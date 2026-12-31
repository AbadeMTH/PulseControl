'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const winutil = require('./winutil');
const history = require('./history');
const { TWEAKS, getTweakById } = require('./tweaks-catalog');

let cachedMachineInfo = null;

const SERVICE_START_TO_NUM = {
  boot: 0,
  system: 1,
  auto: 2,
  manual: 3,
  disabled: 4,
};

const NUM_TO_SC_START = {
  0: 'boot',
  1: 'system',
  2: 'auto',
  3: 'demand',
  4: 'disabled',
};

const ACCESS_DENIED_RE = /access is denied|acesso negado|winerror 5|0x80070005|unauthorizedaccessexception/i;

function isAccessDeniedError(errMsg) {
  return ACCESS_DENIED_RE.test(String(errMsg || ''));
}

function blockedHint(errMsg) {
  const msg = String(errMsg || '');
  if (!isAccessDeniedError(msg)) return msg;
  const hint =
    " Dica: o Windows ou seu antivírus (Kaspersky, Avast, Norton, Bitdefender) pode estar protegendo esta chave mesmo como Administrador. Veja 'Defender & IA' → 'Liberar no antivírus'.";
  if (msg.includes('Liberar no antivírus')) return msg;
  return `${msg}${hint}`;
}

function getDefaultWindowsBootName() {
  const parts = String(os.release() || '').split('.');
  const build = Number(parts[2]) || 0;
  return build >= 22000 ? 'Windows 11' : 'Windows 10';
}

const HIVE_TO_DOTNET = {
  HKLM: 'LocalMachine',
  HKCU: 'CurrentUser',
  HKU: 'Users',
  HKCR: 'ClassesRoot',
  HKCC: 'CurrentConfig',
};

const REG_HELPER_CS = `using System;
using System.Text;
using Microsoft.Win32;

public static class PulseRegHelper {
  private static string DecodeB64(string b64) {
    if (string.IsNullOrEmpty(b64)) return "";
    return Encoding.UTF8.GetString(Convert.FromBase64String(b64));
  }

  private static RegistryHive ParseHive(string h) {
    switch ((h ?? "").ToUpperInvariant()) {
      case "HKLM": return RegistryHive.LocalMachine;
      case "HKCU": return RegistryHive.CurrentUser;
      case "HKU":  return RegistryHive.Users;
      case "HKCR": return RegistryHive.ClassesRoot;
      case "HKCC": return RegistryHive.CurrentConfig;
      default: throw new ArgumentException("Unknown hive: " + h);
    }
  }

  public static int Main(string[] args) {
    try {
      if (args.Length < 4) {
        Console.Error.WriteLine("Usage: set|delete <hive> <subkeyB64> <nameB64> [regType] [valueB64]");
        return 2;
      }
      string mode = args[0].ToLowerInvariant();
      RegistryHive hive = ParseHive(args[1]);
      string subkey = DecodeB64(args[2]).Trim('\\\\');
      string valName = DecodeB64(args[3]);
      if (valName == "(Default)") valName = "";

      using (RegistryKey baseKey = RegistryKey.OpenBaseKey(hive, RegistryView.Registry64)) {
        if (mode == "delete") {
          using (RegistryKey k = baseKey.OpenSubKey(subkey, true)) {
            if (k != null) {
              k.DeleteValue(valName, false);
            }
          }
          return 0;
        }
        if (mode == "set") {
          string rt = (args.Length > 4 ? args[4] : "REG_SZ").ToUpperInvariant();
          string valStr = args.Length > 5 ? DecodeB64(args[5]) : "";
          using (RegistryKey k = baseKey.CreateSubKey(subkey, true)) {
            if (k == null) {
              Console.Error.WriteLine("Access is denied");
              return 5;
            }
            if (rt == "REG_DWORD") {
              long parsed;
              if (valStr.StartsWith("0x", StringComparison.OrdinalIgnoreCase)) {
                parsed = Convert.ToInt64(valStr.Substring(2), 16);
              } else {
                parsed = Convert.ToInt64(valStr);
              }
              unchecked {
                k.SetValue(valName, (int)parsed, RegistryValueKind.DWord);
              }
            } else if (rt == "REG_QWORD") {
              long parsed = valStr.StartsWith("0x", StringComparison.OrdinalIgnoreCase)
                ? Convert.ToInt64(valStr.Substring(2), 16)
                : Convert.ToInt64(valStr);
              k.SetValue(valName, parsed, RegistryValueKind.QWord);
            } else if (rt == "REG_BINARY") {
              string hex = valStr.Replace(" ", "").Replace("-", "");
              byte[] bytes = new byte[hex.Length / 2];
              for (int i = 0; i < bytes.Length; i++) {
                bytes[i] = Convert.ToByte(hex.Substring(i * 2, 2), 16);
              }
              k.SetValue(valName, bytes, RegistryValueKind.Binary);
            } else if (rt == "REG_EXPAND_SZ") {
              k.SetValue(valName, valStr, RegistryValueKind.ExpandString);
            } else if (rt == "REG_MULTI_SZ") {
              string[] arr = valStr.Split(new string[] { "\\0" }, StringSplitOptions.None);
              k.SetValue(valName, arr, RegistryValueKind.MultiString);
            } else {
              k.SetValue(valName, valStr, RegistryValueKind.String);
            }
          }
          return 0;
        }
      }
      Console.Error.WriteLine("Invalid mode: " + mode);
      return 2;
    } catch (Exception ex) {
      Console.Error.WriteLine(ex.GetType().Name + ": " + ex.Message);
      return 1;
    }
  }
}
`;

let regHelperExePromise = null;

function findCscExeForReg() {
  const windir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
  const candidates = [
    path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

async function ensureRegHelper() {
  if (regHelperExePromise) return regHelperExePromise;
  regHelperExePromise = (async () => {
    const csc = findCscExeForReg();
    if (!csc) return null;
    const baseDir = path.join(
      process.env.LOCALAPPDATA || os.tmpdir(),
      'PulseControl'
    );
    fs.mkdirSync(baseDir, { recursive: true });
    const exePath = path.join(baseDir, 'pulse_reg_helper_v1.exe');
    const hashPath = path.join(baseDir, 'pulse_reg_helper_v1.sha256');
    const wantedHash = crypto.createHash('sha256').update(REG_HELPER_CS).digest('hex');

    try {
      if (
        fs.existsSync(exePath) &&
        fs.existsSync(hashPath) &&
        fs.readFileSync(hashPath, 'utf8').trim() === wantedHash
      ) {
        return exePath;
      }
    } catch {
      // rebuild
    }

    const stamp = `${process.pid}_${Date.now()}`;
    const srcPath = path.join(baseDir, `pulse_reg_helper_${stamp}.cs`);
    const tmpExePath = path.join(baseDir, `pulse_reg_helper_${stamp}.exe`);
    try {
      fs.writeFileSync(srcPath, '\uFEFF' + REG_HELPER_CS, 'utf8');
      const res = await winutil.runCommand(
        csc,
        ['/nologo', '/optimize+', '/target:exe', `/out:${tmpExePath}`, srcPath],
        { timeoutMs: 25000 }
      );
      if (res.code !== 0 || !fs.existsSync(tmpExePath)) {
        return null;
      }
      try {
        fs.renameSync(tmpExePath, exePath);
      } catch {
        fs.copyFileSync(tmpExePath, exePath);
        try { fs.unlinkSync(tmpExePath); } catch {}
      }
      try {
        fs.writeFileSync(hashPath, wantedHash, 'utf8');
      } catch {}
      return exePath;
    } finally {
      try { if (fs.existsSync(srcPath)) fs.unlinkSync(srcPath); } catch {}
      try { if (fs.existsSync(tmpExePath)) fs.unlinkSync(tmpExePath); } catch {}
    }
  })()
    .then((exe) => {
      if (!exe) regHelperExePromise = null;
      return exe;
    })
    .catch(() => {
      regHelperExePromise = null;
      return null;
    });
  return regHelperExePromise;
}

/**
 * Fallback de escrita/remoção no Registro via helper nativo Win32 (pulse_reg_helper_v1.exe, advapi32.dll direto).
 * Evita bloqueios do driver UCPD.sys do Windows 11 e de antivírus que restringem reg.exe/powershell.exe.
 */
async function regDotNetFallback(mode, hive, subkey, name, regType, value) {
  const normHive = winutil.normalizeHive(hive);
  const dnHive = HIVE_TO_DOTNET[normHive];
  const cleanSubkey = String(subkey || '').replace(/^\\+|\\+$/g, '');
  const valName = name == null || name === '(Default)' ? '' : String(name);
  const rt = String(regType || 'REG_SZ').toUpperCase();

  // 1) Tenta primeiro via helper nativo compilado (pulse_reg_helper_v1.exe)
  const helperExe = await ensureRegHelper();
  if (helperExe) {
    const subkeyB64 = Buffer.from(cleanSubkey, 'utf8').toString('base64');
    const nameB64 = Buffer.from(valName, 'utf8').toString('base64');
    const args = [mode === 'delete' ? 'delete' : 'set', normHive, subkeyB64, nameB64];
    if (mode !== 'delete') {
      const valStr = Array.isArray(value)
        ? value.map((s) => String(s)).join('\0')
        : String(value == null ? '' : value);
      args.push(rt, Buffer.from(valStr, 'utf8').toString('base64'));
    }
    const res = await winutil.runCommand(helperExe, args, { timeoutMs: 12000 });
    if (res.code === 0) return;
    throw new Error(
      `Falha ao ${mode === 'delete' ? 'remover' : 'gravar'} registro (helper nativo) ${normHive}\\${cleanSubkey}\\${valName || '(Padrão)'}: ${(res.stderr || res.stdout).trim()}`
    );
  }

  // 2) Fallback secundário via PowerShell .NET caso csc.exe não exista na máquina
  if (mode === 'delete') {
    const script = `
$ErrorActionPreference = 'Stop'
$base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::${dnHive}, [Microsoft.Win32.RegistryView]::Registry64)
try {
  $k = $base.OpenSubKey(${winutil.psQuote(cleanSubkey)}, $true)
  if ($null -ne $k) {
    try {
      $k.DeleteValue(${winutil.psQuote(valName)}, $false)
    } finally {
      $k.Close()
    }
  }
} finally {
  $base.Close()
}
`;
    const res = await winutil.runPowerShell(script, { timeoutMs: 12000 });
    if (res.code !== 0) {
      throw new Error(
        `Falha ao remover registro (fallback .NET) ${normHive}\\${cleanSubkey}\\${valName || '(Padrão)'}: ${(res.stderr || res.stdout).trim()}`
      );
    }
    return;
  }

  let valueExpr;
  let kindExpr;
  if (rt === 'REG_DWORD') {
    const num = typeof value === 'string' && value.trim().startsWith('0x')
      ? parseInt(value.trim(), 16) >>> 0
      : (Number(value) >>> 0);
    const i32 = num > 0x7fffffff ? num - 0x100000000 : num;
    valueExpr = `[int](${i32})`;
    kindExpr = '[Microsoft.Win32.RegistryValueKind]::DWord';
  } else if (rt === 'REG_QWORD') {
    valueExpr = `[long](${String(value)})`;
    kindExpr = '[Microsoft.Win32.RegistryValueKind]::QWord';
  } else if (rt === 'REG_BINARY') {
    const hex = String(value || '').replace(/[^0-9a-fA-F]/g, '');
    const bytes = [];
    for (let i = 0; i < hex.length; i += 2) {
      bytes.push(`0x${hex.slice(i, i + 2)}`);
    }
    valueExpr = bytes.length ? `[byte[]]@(${bytes.join(',')})` : '[byte[]]@()';
    kindExpr = '[Microsoft.Win32.RegistryValueKind]::Binary';
  } else if (rt === 'REG_EXPAND_SZ') {
    valueExpr = winutil.psQuote(String(value == null ? '' : value));
    kindExpr = '[Microsoft.Win32.RegistryValueKind]::ExpandString';
  } else if (rt === 'REG_MULTI_SZ') {
    const arr = Array.isArray(value) ? value : [String(value == null ? '' : value)];
    valueExpr = `[string[]]@(${arr.map((s) => winutil.psQuote(s)).join(',')})`;
    kindExpr = '[Microsoft.Win32.RegistryValueKind]::MultiString';
  } else {
    valueExpr = winutil.psQuote(String(value == null ? '' : value));
    kindExpr = '[Microsoft.Win32.RegistryValueKind]::String';
  }

  const script = `
$ErrorActionPreference = 'Stop'
$base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::${dnHive}, [Microsoft.Win32.RegistryView]::Registry64)
try {
  $k = $base.CreateSubKey(${winutil.psQuote(cleanSubkey)}, $true)
  if ($null -eq $k) { throw 'Access is denied' }
  try {
    $k.SetValue(${winutil.psQuote(valName)}, ${valueExpr}, ${kindExpr})
  } finally {
    $k.Close()
  }
} finally {
  $base.Close()
}
`;
  const res = await winutil.runPowerShell(script, { timeoutMs: 12000 });
  if (res.code !== 0) {
    throw new Error(
      `Falha ao gravar registro (fallback .NET) ${normHive}\\${cleanSubkey}\\${valName || '(Padrão)'}: ${(res.stderr || res.stdout).trim()}`
    );
  }
}

/**
 * Emite log com segurança via callback onLog (se fornecido).
 * @param {Function|undefined} onLog
 * @param {string} message
 * @param {'info'|'success'|'warn'|'error'} [level]
 * @param {number} [progress]
 */
function emitLog(onLog, message, level = 'info', progress) {
  if (typeof onLog !== 'function') return;
  try {
    onLog(message, level, progress);
  } catch (_) {
    // ignora erro no callback
  }
}

/**
 * Resolve valores dinâmicos de registro (ex.: __RAM_KB__).
 * @param {any} value
 * @returns {any}
 */
function resolveDynamicValue(value) {
  if (value === '__RAM_KB__') {
    return Math.round(os.totalmem() / 1024);
  }
  return value;
}

/**
 * Tenta carregar display.js de forma preguiçosa (opcional).
 */
function getDisplayModule() {
  try {
    return require('./display');
  } catch (_) {
    return null;
  }
}

/**
 * Coleta informações básicas da máquina (em cache): notebook, build, Win11, RAM e SSD.
 * @returns {Promise<{ isLaptop: boolean, build: number, win11: boolean, ramGb: number, isSsd: boolean }>}
 */
async function getMachineInfo() {
  if (cachedMachineInfo) return cachedMachineInfo;

  const ramGb = Math.max(1, Math.round(os.totalmem() / (1024 ** 3)));
  const fallbackBuild = (() => {
    const parts = String(os.release() || '').split('.');
    return Number(parts[2]) || 0;
  })();

  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$build = [Environment]::OSVersion.Version.Build
try {
  $cv = Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion' -ErrorAction SilentlyContinue
  if ($cv.CurrentBuildNumber) { $build = [int]$cv.CurrentBuildNumber }
} catch {}

$isLaptop = $false
try {
  $bat = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue
  if ($bat) { $isLaptop = $true }
  if (-not $isLaptop) {
    $enc = Get-CimInstance -ClassName Win32_SystemEnclosure -ErrorAction SilentlyContinue
    $laptopTypes = @(8, 9, 10, 11, 14, 30, 31, 32)
    foreach ($e in $enc) {
      foreach ($ct in $e.ChassisTypes) {
        if ($laptopTypes -contains [int]$ct) { $isLaptop = $true; break }
      }
    }
  }
} catch {}

$isSsd = $true
try {
  $disks = @(Get-PhysicalDisk -ErrorAction SilentlyContinue)
  if ($disks.Count -gt 0) {
    $hasSsd = ($disks | Where-Object { $_.MediaType -eq 'SSD' -or $_.BusType -eq 'NVMe' }).Count -gt 0
    $isSsd = $hasSsd
  }
} catch {}

@{
  isLaptop = [bool]$isLaptop
  build = [int]$build
  win11 = ([int]$build -ge 22000)
  isSsd = [bool]$isSsd
} | ConvertTo-Json -Compress
`;

  try {
    const info = await winutil.runPowerShellJson(script, { timeoutMs: 12000 });
    const build = (info && Number(info.build)) || fallbackBuild;
    cachedMachineInfo = {
      isLaptop: Boolean(info && info.isLaptop),
      build,
      win11: build >= 22000,
      ramGb,
      isSsd: info && typeof info.isSsd === 'boolean' ? info.isSsd : true,
    };
  } catch (_) {
    cachedMachineInfo = {
      isLaptop: false,
      build: fallbackBuild,
      win11: fallbackBuild >= 22000,
      ramGb,
      isSsd: true,
    };
  }

  return cachedMachineInfo;
}

/**
 * Lê um valor aninhado em um arquivo JSON local.
 * @param {string} rawPath
 * @param {string[]} keyPath
 * @returns {{ fileExists: boolean, keyExists: boolean, value: any }}
 */
function readJsonKey(rawPath, keyPath) {
  const fullPath = winutil.expandEnv(rawPath);
  if (!fs.existsSync(fullPath)) {
    return { fileExists: false, keyExists: false, value: undefined };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    let cur = parsed;
    for (const seg of keyPath) {
      if (cur == null || typeof cur !== 'object' || !(seg in cur)) {
        return { fileExists: true, keyExists: false, value: undefined };
      }
      cur = cur[seg];
    }
    return { fileExists: true, keyExists: true, value: cur };
  } catch (_) {
    return { fileExists: true, keyExists: false, value: undefined };
  }
}

/**
 * Atualiza (ou restaura) uma chave aninhada em um arquivo JSON local.
 * @param {string} rawPath
 * @param {string[]} keyPath
 * @param {any} value
 * @param {boolean} [removeKey]
 */
function writeJsonKey(rawPath, keyPath, value, removeKey = false) {
  const fullPath = winutil.expandEnv(rawPath);
  let root = {};
  if (fs.existsSync(fullPath)) {
    try {
      root = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      if (!root || typeof root !== 'object') root = {};
    } catch (_) {
      root = {};
    }
  } else {
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  }

  let cur = root;
  for (let i = 0; i < keyPath.length - 1; i += 1) {
    const seg = keyPath[i];
    if (!cur[seg] || typeof cur[seg] !== 'object') {
      if (removeKey) return;
      cur[seg] = {};
    }
    cur = cur[seg];
  }
  const leaf = keyPath[keyPath.length - 1];
  if (removeKey) {
    delete cur[leaf];
  } else {
    cur[leaf] = value;
  }

  const tmp = `${fullPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(root, null, 2), 'utf8');
  try {
    fs.renameSync(tmp, fullPath);
  } catch (_) {
    fs.copyFileSync(tmp, fullPath);
    try {
      fs.unlinkSync(tmp);
    } catch (_) {
      // ignora
    }
  }
}

/**
 * Compara valor atual do Registro com o valor esperado do tweak.
 */
function regValueMatches(current, action) {
  if (!current || !current.exists) {
    return action.value === null;
  }
  if (action.value === null) return false;

  const regType = String(action.regType || 'REG_SZ').toUpperCase();
  const targetVal = resolveDynamicValue(action.value);

  if (action.value === '__RAM_KB__') {
    const curNum = Number(current.value);
    return Number.isFinite(curNum) && curNum >= Math.floor(Number(targetVal) * 0.9);
  }

  if (Array.isArray(action.matchValues) && action.matchValues.length > 0) {
    if (regType === 'REG_DWORD') {
      const curNum = Number(current.value) >>> 0;
      return action.matchValues.some((mv) => (Number(mv) >>> 0) === curNum);
    }
    if (regType === 'REG_QWORD') {
      const curStr = String(current.value);
      return action.matchValues.some((mv) => String(mv) === curStr);
    }
    if (regType === 'REG_BINARY') {
      const a = String(current.value || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
      return action.matchValues.some(
        (mv) => a === String(mv || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase()
      );
    }
    const curLower = String(current.value == null ? '' : current.value).trim().toLowerCase();
    return action.matchValues.some(
      (mv) => curLower === String(mv == null ? '' : mv).trim().toLowerCase()
    );
  }

  if (regType === 'REG_DWORD') {
    return (Number(current.value) >>> 0) === (Number(targetVal) >>> 0);
  }
  if (regType === 'REG_QWORD') {
    return String(current.value) === String(targetVal);
  }
  if (regType === 'REG_BINARY') {
    const a = String(current.value || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
    const b = String(targetVal || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
    return a === b;
  }
  return String(current.value == null ? '' : current.value).toLowerCase() ===
    String(targetVal == null ? '' : targetVal).toLowerCase();
}

/**
 * Executa uma única sondagem em lote via PowerShell para ler o estado real de todos os tweaks rapidamente.
 * @returns {Promise<object>}
 */
async function runBatchedProbe() {
  const regMap = new Map();
  const regKeyMap = new Map();
  const powerMap = new Map();
  const taskSet = new Set();

  const addRegProbe = (hive, subkey, name) => {
    const h = winutil.normalizeHive(hive);
    const sk = String(subkey || '').replace(/^\\+|\\+$/g, '');
    const nm = name == null ? '' : String(name);
    const id = `${h}\\${sk}::${nm}`;
    if (!regMap.has(id)) {
      regMap.set(id, { id, hive: h, subkey: sk, name: nm });
    }
    return id;
  };

  // Probes fixos rápidos via Registro (hibernação e .NET 3.5 sem precisar de DISM)
  addRegProbe('HKLM', 'SYSTEM\\CurrentControlSet\\Control\\Power', 'HibernateEnabled');
  addRegProbe('HKLM', 'SOFTWARE\\Microsoft\\NET Framework Setup\\NDP\\v3.5', 'Install');

  for (const tweak of TWEAKS) {
    for (const action of tweak.actions || []) {
      if (action.type === 'reg') {
        addRegProbe(action.hive, action.subkey, action.name);
      } else if (action.type === 'service') {
        addRegProbe('HKLM', `SYSTEM\\CurrentControlSet\\Services\\${action.name}`, 'Start');
      } else if (action.type === 'regKey') {
        const h = winutil.normalizeHive(action.hive);
        const sk = String(action.subkey || '').replace(/^\\+|\\+$/g, '');
        const id = `${h}\\${sk}`;
        if (!regKeyMap.has(id)) {
          regKeyMap.set(id, { id, hive: h, subkey: sk });
        }
      } else if (action.type === 'power') {
        const id = `${action.subGroup}::${action.setting}`;
        if (!powerMap.has(id)) {
          powerMap.set(id, { id, subGroup: action.subGroup, setting: action.setting });
        }
      } else if (action.type === 'schedTasks') {
        for (const t of action.tasks || []) {
          taskSet.add(t);
        }
      }
    }
  }

  const manifest = {
    reg: Array.from(regMap.values()),
    regKey: Array.from(regKeyMap.values()),
    power: Array.from(powerMap.values()),
    tasks: Array.from(taskSet),
  };

  const manifestPath = path.join(
    os.tmpdir(),
    `pulsecontrol_probe_${process.pid}_${crypto.randomBytes(6).toString('hex')}.json`
  );

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$manifest = Get-Content -LiteralPath ${winutil.psQuote(manifestPath)} -Raw -Encoding UTF8 | ConvertFrom-Json

$hiveMap = @{
  'HKLM' = [Microsoft.Win32.RegistryHive]::LocalMachine
  'HKCU' = [Microsoft.Win32.RegistryHive]::CurrentUser
  'HKU'  = [Microsoft.Win32.RegistryHive]::Users
  'HKCR' = [Microsoft.Win32.RegistryHive]::ClassesRoot
  'HKCC' = [Microsoft.Win32.RegistryHive]::CurrentConfig
}

$openBases = @{}
function Get-BaseKey([string]$h) {
  if (-not $openBases.ContainsKey($h)) {
    $openBases[$h] = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hiveMap[$h], [Microsoft.Win32.RegistryView]::Registry64)
  }
  return $openBases[$h]
}

$regOut = @{}
foreach ($item in $manifest.reg) {
  try {
    $base = Get-BaseKey $item.hive
    $k = $base.OpenSubKey($item.subkey, $false)
    if ($null -eq $k) {
      $regOut[$item.id] = @{ exists = $false; type = $null; value = $null }
      continue
    }
    try {
      $val = $k.GetValue($item.name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
      if ($null -eq $val) {
        $regOut[$item.id] = @{ exists = $false; type = $null; value = $null }
      } else {
        $kind = $k.GetValueKind($item.name)
        $outVal = $val
        $tName = 'REG_SZ'
        if ($kind -eq [Microsoft.Win32.RegistryValueKind]::DWord) {
          $tName = 'REG_DWORD'
          $outVal = [BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$val), 0)
        } elseif ($kind -eq [Microsoft.Win32.RegistryValueKind]::QWord) {
          $tName = 'REG_QWORD'
          $outVal = $val.ToString()
        } elseif ($kind -eq [Microsoft.Win32.RegistryValueKind]::Binary) {
          $tName = 'REG_BINARY'
          $outVal = ([BitConverter]::ToString([byte[]]$val)).Replace('-', '')
        } elseif ($kind -eq [Microsoft.Win32.RegistryValueKind]::ExpandString) {
          $tName = 'REG_EXPAND_SZ'
        }
        $regOut[$item.id] = @{ exists = $true; type = $tName; value = $outVal }
      }
    } finally {
      $k.Close()
    }
  } catch {
    $regOut[$item.id] = @{ exists = $false; type = $null; value = $null }
  }
}

$regKeyOut = @{}
foreach ($rk in $manifest.regKey) {
  try {
    $base = Get-BaseKey $rk.hive
    $k = $base.OpenSubKey($rk.subkey, $false)
    if ($null -ne $k) {
      $k.Close()
      $regKeyOut[$rk.id] = $true
    } else {
      $regKeyOut[$rk.id] = $false
    }
  } catch {
    $regKeyOut[$rk.id] = $false
  }
}

foreach ($b in $openBases.Values) {
  try { $b.Close() } catch {}
}

# Plano de energia ativo
$powerPlan = @{ guid = $null; name = $null }
try {
  $schemeOut = (powercfg /getactivescheme 2>$null) -join ' '
  if ($schemeOut -match '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})') {
    $powerPlan.guid = $matches[1].ToLowerInvariant()
  }
  if ($schemeOut -match '\\(([^\\)]+)\\)') {
    $powerPlan.name = $matches[1].Trim()
  }
} catch {}

# Valores de configurações de energia no plano ativo (independente de idioma + fallback registro para configs ocultas como CPMINCORES)
$powerOut = @{}
$powerAliasToGuid = @{
  'SUB_PROCESSOR' = '54533251-82be-4824-96c1-47b60b740d00'
  'CPMINCORES'    = '0cc5b647-c1df-4637-891a-dec35c318583'
  'SUB_PCIEXPRESS'= '501a4d13-42af-4429-9fd1-a8218c268e20'
  'ASPM'          = 'ee12f906-d277-404b-b6da-e5fa1a576df5'
  '19cbb8fa-5279-450e-9fac-8a3d5fedd0c1' = '19cbb8fa-5279-450e-9fac-8a3d5fedd0c1'
  '12bbebe6-58d6-4636-95bb-3217ef867c1a' = '12bbebe6-58d6-4636-95bb-3217ef867c1a'
}
foreach ($p in $manifest.power) {
  try {
    $lines = @(powercfg /q SCHEME_CURRENT $p.subGroup $p.setting 2>$null)
    $hexMatches = @()
    foreach ($ln in $lines) {
      if ($ln -match ':\\s*0x([0-9a-fA-F]+)\\s*$') {
        $hexMatches += [Convert]::ToInt32($matches[1], 16)
      }
    }
    if ($hexMatches.Count -ge 2) {
      $ac = $hexMatches[$hexMatches.Count - 2]
      $dc = $hexMatches[$hexMatches.Count - 1]
      $powerOut[$p.id] = @{ ac = $ac; dc = $dc }
    } elseif ($powerPlan.guid) {
      $sgGuid = if ($powerAliasToGuid.ContainsKey($p.subGroup)) { $powerAliasToGuid[$p.subGroup] } else { $p.subGroup }
      $stGuid = if ($powerAliasToGuid.ContainsKey($p.setting)) { $powerAliasToGuid[$p.setting] } else { $p.setting }
      $regPath1 = "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Power\\User\\PowerSchemes\\$($powerPlan.guid)\\$sgGuid\\$stGuid"
      $regPath2 = "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Power\\PowerSettings\\$sgGuid\\$stGuid\\DefaultPowerSchemeValues\\$($powerPlan.guid)"
      $prop = Get-ItemProperty -LiteralPath $regPath1 -ErrorAction SilentlyContinue
      if ($null -eq $prop) { $prop = Get-ItemProperty -LiteralPath $regPath2 -ErrorAction SilentlyContinue }
      if ($null -ne $prop -and ($null -ne $prop.ACSettingIndex -or $null -ne $prop.DCSettingIndex)) {
        $acVal = if ($null -ne $prop.ACSettingIndex) { [int]$prop.ACSettingIndex } else { [int]$prop.DCSettingIndex }
        $dcVal = if ($null -ne $prop.DCSettingIndex) { [int]$prop.DCSettingIndex } else { $acVal }
        $powerOut[$p.id] = @{ ac = $acVal; dc = $dcVal }
      } else {
        $powerOut[$p.id] = $null
      }
    } else {
      $powerOut[$p.id] = $null
    }
  } catch {
    $powerOut[$p.id] = $null
  }
}

# Tarefas agendadas (uma única consulta em lote)
$tasksOut = @{}
try {
  $allTasks = @{}
  foreach ($t in (Get-ScheduledTask -ErrorAction SilentlyContinue)) {
    $full = ($t.TaskPath + $t.TaskName).ToLowerInvariant()
    $allTasks[$full] = $t.State.ToString()
  }
  foreach ($tp in $manifest.tasks) {
    $norm = $tp.ToLowerInvariant()
    if ($allTasks.ContainsKey($norm)) {
      $tasksOut[$tp] = $allTasks[$norm]
    } else {
      $tasksOut[$tp] = $null
    }
  }
} catch {}

# Sondas especiais leves
$cmdOut = @{}

try {
  $mm = Get-MMAgent -ErrorAction Stop
  $cmdOut['memory_compression_off'] = (-not [bool]$mm.MemoryCompression)
} catch {
  $cmdOut['memory_compression_off'] = $null
}

try {
  $rs = Get-WindowsReservedStorageState -ErrorAction Stop
  $rsVal = if ($null -ne $rs -and $null -ne $rs.ReservedStorageState) { $rs.ReservedStorageState.ToString() } else { $rs.ToString() }
  $cmdOut['reserved_storage_off'] = ($rsVal -eq 'Disabled')
} catch {
  $cmdOut['reserved_storage_off'] = $null
}

try {
  $teredo = Get-NetTeredoConfiguration -ErrorAction Stop
  $cmdOut['teredo_off'] = ($teredo.Type.ToString() -eq 'Disabled')
} catch {
  $cmdOut['teredo_off'] = $null
}

try {
  $bindings = @(Get-NetAdapterBinding -ComponentID ms_tcpip6 -ErrorAction Stop)
  if ($bindings.Count -gt 0) {
    $enabledCount = @($bindings | Where-Object { $_.Enabled }).Count
    $cmdOut['ipv6_off'] = ($enabledCount -eq 0)
  } else {
    $cmdOut['ipv6_off'] = $null
  }
} catch {
  $cmdOut['ipv6_off'] = $null
}

try {
  $ep = (Get-ExecutionPolicy -Scope LocalMachine -ErrorAction Stop).ToString()
  $cmdOut['ps_remotesigned'] = ($ep -in @('RemoteSigned', 'Unrestricted', 'Bypass'))
} catch {
  $cmdOut['ps_remotesigned'] = $null
}

try {
  $cop = @(Get-AppxPackage -Name '*Microsoft.Copilot*' -ErrorAction SilentlyContinue)
  $cmdOut['copilot_appx_removed'] = ($cop.Count -eq 0)
} catch {
  $cmdOut['copilot_appx_removed'] = $null
}

try {
  $bcd = @(bcdedit /enum '{current}' 2>$null)
  $descLine = $bcd | Where-Object { $_ -match '(?i)^\\s*(description|descri\\S{1,4}o|descripci\\S{1,3}n|beschreibung|descrizione|opis)\\s+' } | Select-Object -First 1
  if ($descLine) {
    $cmdOut['boot_name'] = ($descLine -replace '^\\s*\\S+\\s+', '').Trim()
  } else {
    $cmdOut['boot_name'] = $null
  }
} catch {
  $cmdOut['boot_name'] = $null
}

@{
  reg = $regOut
  regKey = $regKeyOut
  powerPlan = $powerPlan
  power = $powerOut
  tasks = $tasksOut
  cmd = $cmdOut
} | ConvertTo-Json -Depth 6 -Compress
`;

  try {
    fs.writeFileSync(manifestPath, JSON.stringify(manifest), 'utf8');
    const data = await winutil.runPowerShellJson(psScript, { timeoutMs: 25000 });
    return data || { reg: {}, regKey: {}, powerPlan: {}, power: {}, tasks: {}, cmd: {} };
  } finally {
    try {
      if (fs.existsSync(manifestPath)) fs.unlinkSync(manifestPath);
    } catch (_) {
      // ignora
    }
  }
}

/**
 * Avalia se um tweak específico está aplicado com base nos dados coletados pelo probe em lote.
 * Retorna true (aplicado), false (não aplicado) ou null (indeterminado).
 */
function evaluateTweakState(tweak, probe, displayInfo) {
  const results = [];

  for (const action of tweak.actions || []) {
    if (action.probe === false) continue;

    if (action.type === 'reg') {
      const h = winutil.normalizeHive(action.hive);
      const sk = String(action.subkey || '').replace(/^\\+|\\+$/g, '');
      const nm = action.name == null ? '' : String(action.name);
      const id = `${h}\\${sk}::${nm}`;
      const cur = probe.reg ? probe.reg[id] : null;
      const matched = regValueMatches(cur, action);
      if (!matched && action.optionalIfDenied) continue;
      results.push(matched);
    } else if (action.type === 'regKey') {
      const h = winutil.normalizeHive(action.hive);
      const sk = String(action.subkey || '').replace(/^\\+|\\+$/g, '');
      const exists = Boolean(probe.regKey && probe.regKey[`${h}\\${sk}`]);
      results.push(action.mode === 'delete' ? !exists : exists);
    } else if (action.type === 'service') {
      const id = `HKLM\\SYSTEM\\CurrentControlSet\\Services\\${action.name}::Start`;
      const cur = probe.reg ? probe.reg[id] : null;
      if (!cur || !cur.exists) {
        if (action.optional) continue;
        results.push(null);
      } else {
        const expected = SERVICE_START_TO_NUM[action.startType];
        results.push(Number(cur.value) === expected);
      }
    } else if (action.type === 'powerPlan') {
      const name = probe.powerPlan && probe.powerPlan.name;
      if (!name) {
        results.push(null);
      } else {
        results.push(name.toLowerCase().includes(String(action.name || 'PulseControl').toLowerCase()));
      }
    } else if (action.type === 'power') {
      const id = `${action.subGroup}::${action.setting}`;
      const cur = probe.power ? probe.power[id] : null;
      if (!cur) {
        results.push(null);
      } else {
        results.push(
          Number(cur.ac) === Number(action.acValue) &&
            (action.dcValue === undefined || Number(cur.dc) === Number(action.dcValue))
        );
      }
    } else if (action.type === 'schedTasks') {
      const found = [];
      for (const tp of action.tasks || []) {
        const state = probe.tasks ? probe.tasks[tp] : null;
        if (state !== null && state !== undefined) {
          found.push(state);
        }
      }
      if (found.length === 0) {
        if (action.optional) continue;
        results.push(null);
      } else {
        const wantDisabled = action.state === 'disabled';
        results.push(
          found.every((st) => (wantDisabled ? st === 'Disabled' : st !== 'Disabled'))
        );
      }
    } else if (action.type === 'cmd') {
      if (action.probeType === 'hibernation_off') {
        const cur = probe.reg && probe.reg['HKLM\\SYSTEM\\CurrentControlSet\\Control\\Power::HibernateEnabled'];
        results.push(cur && cur.exists ? Number(cur.value) === 0 : null);
      } else if (action.probeType && probe.cmd && action.probeType in probe.cmd) {
        const v = probe.cmd[action.probeType];
        results.push(typeof v === 'boolean' ? v : null);
      } else {
        results.push(null);
      }
    } else if (action.type === 'feature') {
      if (action.name === 'NetFx3') {
        const cur = probe.reg && probe.reg['HKLM\\SOFTWARE\\Microsoft\\NET Framework Setup\\NDP\\v3.5::Install'];
        const installed = Boolean(cur && cur.exists && Number(cur.value) === 1);
        results.push(action.state === 'enabled' ? installed : !installed);
      } else if (action.optional) {
        // Recursos opcionais como Recall em builds antigas são avaliados junto com as políticas de registro
        continue;
      } else {
        results.push(null);
      }
    } else if (action.type === 'capability') {
      // Probe instantaneo para Steps Recorder (psr.exe) sem DISM lento
      if (String(action.name || '').toLowerCase().includes('stepsrecorder')) {
        const psrPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'psr.exe');
        const exists = fs.existsSync(psrPath);
        results.push(action.state === 'removed' || action.state === 'absent' ? !exists : exists);
      } else {
        results.push(null);
      }
    } else if (action.type === 'jsonKey') {
      const info = readJsonKey(action.filePath, action.keyPath);
      if (!info.fileExists) {
        if (action.optional) continue;
        results.push(false);
      } else {
        results.push(info.keyExists && info.value === action.value);
      }
    } else if (action.type === 'bootName') {
      const curName = probe.cmd ? probe.cmd.boot_name : null;
      if (!curName) {
        results.push(null);
      } else {
        results.push(curName.toLowerCase() === String(action.description || '').toLowerCase());
      }
    } else if (action.type === 'refreshRate') {
      if (!Array.isArray(displayInfo) || displayInfo.length === 0) {
        results.push(null);
      } else {
        results.push(displayInfo.every((d) => !d.needsUpgrade));
      }
    }
  }

  if (results.length === 0) return null;
  const known = results.filter((r) => typeof r === 'boolean');
  if (known.length === 0) return null;
  return known.every(Boolean);
}

/**
 * Lê o estado atual de todos os tweaks do catálogo em uma única sondagem em lote,
 * calcula a pontuação recomendada e retorna informações da máquina.
 * @returns {Promise<{ states: Record<string, boolean|null>, score: { applied: number, recommended: number, percent: number }, machine: object }>}
 */
async function readAllStates() {
  const displayMod = getDisplayModule();

  const [machine, probe, displays] = await Promise.all([
    getMachineInfo(),
    runBatchedProbe(),
    displayMod && typeof displayMod.listDisplays === 'function'
      ? displayMod.listDisplays().catch(() => [])
      : Promise.resolve([]),
  ]);

  const states = {};
  let recommended = 0;
  let applied = 0;

  for (const tweak of TWEAKS) {
    const st = evaluateTweakState(tweak, probe, displays);
    states[tweak.id] = st;
    if (tweak.recommended) {
      recommended += 1;
      if (st === true) applied += 1;
    }
  }

  const percent = recommended > 0 ? Math.round((applied / recommended) * 100) : 0;

  return {
    states,
    score: { applied, recommended, percent },
    machine,
  };
}

const POWER_ALIAS_TO_GUID = {
  SUB_PROCESSOR: '54533251-82be-4824-96c1-47b60b740d00',
  CPMINCORES: '0cc5b647-c1df-4637-891a-dec35c318583',
  SUB_PCIEXPRESS: '501a4d13-42af-4429-9fd1-a8218c268e20',
  ASPM: 'ee12f906-d277-404b-b6da-e5fa1a576df5',
};

/**
 * Lê o valor atual AC/DC de uma configuração de energia no plano ativo.
 * Inclui fallback no Registro para configurações ocultas (ex.: CPMINCORES).
 */
async function readSinglePowerSetting(subGroup, setting) {
  const res = await winutil.runCommand('powercfg.exe', ['/q', 'SCHEME_CURRENT', subGroup, setting], {
    timeoutMs: 8000,
  });
  if (res.code === 0) {
    const hexes = [];
    for (const ln of String(res.stdout || '').split(/\r?\n/)) {
      const m = ln.match(/:\s*0x([0-9a-fA-F]+)\s*$/);
      if (m) hexes.push(parseInt(m[1], 16));
    }
    if (hexes.length >= 2) {
      return { ac: hexes[hexes.length - 2], dc: hexes[hexes.length - 1] };
    }
  }

  // Fallback via Registro para configurações ocultas que powercfg /q não exibe
  const activeGuid = await getActivePowerPlanGuid();
  if (!activeGuid) return null;
  const sgGuid = POWER_ALIAS_TO_GUID[subGroup] || subGroup;
  const stGuid = POWER_ALIAS_TO_GUID[setting] || setting;
  const paths = [
    `SYSTEM\\CurrentControlSet\\Control\\Power\\User\\PowerSchemes\\${activeGuid}\\${sgGuid}\\${stGuid}`,
    `SYSTEM\\CurrentControlSet\\Control\\Power\\PowerSettings\\${sgGuid}\\${stGuid}\\DefaultPowerSchemeValues\\${activeGuid}`,
  ];
  for (const subkey of paths) {
    const [acReg, dcReg] = await Promise.all([
      winutil.regGet('HKLM', subkey, 'ACSettingIndex'),
      winutil.regGet('HKLM', subkey, 'DCSettingIndex'),
    ]);
    if (acReg.exists || dcReg.exists) {
      const ac = acReg.exists ? Number(acReg.value) : Number(dcReg.value);
      const dc = dcReg.exists ? Number(dcReg.value) : ac;
      return { ac, dc };
    }
  }
  return null;
}

/**
 * Lê o GUID do plano de energia ativo atualmente.
 */
async function getActivePowerPlanGuid() {
  const res = await winutil.runCommand('powercfg.exe', ['/getactivescheme'], { timeoutMs: 8000 });
  const m = String(res.stdout || '').match(
    /([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/
  );
  return m ? m[1].toLowerCase() : null;
}

/**
 * Cria/ativa o plano de energia PulseControl duplicando o plano base disponível.
 */
async function applyPowerPlanAction(action, dryRun, onLog) {
  const targetName = action.name || 'PulseControl';
  if (dryRun) {
    emitLog(onLog, `[SIMULAÇÃO] Criaria/ativaria o plano de energia "${targetName}".`, 'info');
    return null;
  }

  const prevGuid = await getActivePowerPlanGuid();

  // Verifica se já existe um plano com esse nome
  const listRes = await winutil.runCommand('powercfg.exe', ['/list'], { timeoutMs: 8000 });
  let existingGuid = null;
  for (const line of String(listRes.stdout || '').split(/\r?\n/)) {
    if (line.toLowerCase().includes(`(${targetName.toLowerCase()})`)) {
      const m = line.match(
        /([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/
      );
      if (m) {
        existingGuid = m[1].toLowerCase();
        break;
      }
    }
  }

  let finalGuid = existingGuid;
  if (!finalGuid) {
    const baseGuids = Array.isArray(action.baseGuids) && action.baseGuids.length
      ? action.baseGuids
      : ['e9a42b02-d5df-448d-aa00-03f14749eb61', '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'];

    for (const base of baseGuids) {
      const dup = await winutil.runCommand('powercfg.exe', ['/duplicatescheme', base], {
        timeoutMs: 10000,
      });
      if (dup.code === 0) {
        const m = String(dup.stdout || '').match(
          /([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/
        );
        if (m) {
          finalGuid = m[1].toLowerCase();
          break;
        }
      }
    }

    if (!finalGuid) {
      throw new Error('Não foi possível duplicar o plano de energia base (Ultimate/High Performance).');
    }

    await winutil.runCommand(
      'powercfg.exe',
      ['/changename', finalGuid, targetName, 'Plano otimizado criado pelo PulseControl'],
      { timeoutMs: 8000 }
    );
  }

  const act = await winutil.runCommand('powercfg.exe', ['/setactive', finalGuid], {
    timeoutMs: 8000,
  });
  if (act.code !== 0) {
    throw new Error(`Falha ao ativar plano de energia ${targetName}: ${(act.stderr || act.stdout).trim()}`);
  }

  return prevGuid ? { type: 'powerPlanRestore', guid: prevGuid } : null;
}

/**
 * Aplica uma única ação declarativa de tweak e retorna a operação de undo correspondente (ou null).
 */
async function executeAction(action, opts) {
  const { dryRun = false, onLog } = opts || {};

  switch (action.type) {
    case 'reg': {
      const resolvedVal = resolveDynamicValue(action.value);
      const label = `${action.hive}\\${action.subkey}\\${action.name || '(Padrão)'}`;
      if (dryRun) {
        emitLog(
          onLog,
          `[SIMULAÇÃO] Registro ${label} -> ${resolvedVal === null ? '(remover)' : `${action.regType}=${resolvedVal}`}`,
          'info'
        );
        return null;
      }
      const snap = await winutil.regSnapshot(action.hive, action.subkey, action.name);
      try {
        if (resolvedVal === null) {
          await winutil.regDelete(action.hive, action.subkey, action.name);
        } else {
          await winutil.regSet(action.hive, action.subkey, action.name, action.regType, resolvedVal);
        }
      } catch (regErr) {
        const regErrMsg = regErr && regErr.message ? regErr.message : String(regErr);
        if (isAccessDeniedError(regErrMsg)) {
          try {
            await regDotNetFallback(
              resolvedVal === null ? 'delete' : 'set',
              action.hive,
              action.subkey,
              action.name,
              action.regType,
              resolvedVal
            );
          } catch (fbErr) {
            const fbMsg = fbErr && fbErr.message ? fbErr.message : String(fbErr);
            if (action.optionalIfDenied && isAccessDeniedError(fbMsg)) {
              emitLog(
                onLog,
                `Aviso: chave protegida ignorada (${label}) — prosseguindo com os demais ajustes.`,
                'warn'
              );
              return null;
            }
            throw fbErr;
          }
        } else {
          throw regErr;
        }
      }
      return { type: 'regRestore', snapshot: snap };
    }

    case 'regKey': {
      const label = `${action.hive}\\${action.subkey}`;
      if (dryRun) {
        emitLog(
          onLog,
          `[SIMULAÇÃO] Chave de registro ${label} -> ${action.mode === 'delete' ? 'remover' : 'criar'}`,
          'info'
        );
        return null;
      }
      const existed = await winutil.regKeyExists(action.hive, action.subkey);
      if (action.mode === 'delete') {
        await winutil.regDeleteKey(action.hive, action.subkey);
      } else {
        const defVal = action.defaultValue !== undefined ? action.defaultValue : '';
        await winutil.regSet(action.hive, action.subkey, '', 'REG_SZ', defVal);
      }
      return {
        type: 'regKeyRestore',
        hive: action.hive,
        subkey: action.subkey,
        existed,
        defaultValue: action.defaultValue !== undefined ? action.defaultValue : '',
      };
    }

    case 'service': {
      if (dryRun) {
        emitLog(
          onLog,
          `[SIMULAÇÃO] Serviço "${action.name}" -> tipo "${action.startType}"${action.stop ? ' e encerrar' : ''}`,
          'info'
        );
        return null;
      }
      const regSnap = await winutil.regSnapshot(
        'HKLM',
        `SYSTEM\\CurrentControlSet\\Services\\${action.name}`,
        'Start'
      );
      if (!regSnap.exists) {
        if (action.optional) {
          emitLog(onLog, `Serviço opcional "${action.name}" não encontrado neste sistema — ignorado.`, 'info');
          return null;
        }
        throw new Error(`Serviço "${action.name}" não encontrado.`);
      }

      const scStart = NUM_TO_SC_START[SERVICE_START_TO_NUM[action.startType]] || 'demand';
      const cfg = await winutil.runCommand('sc.exe', ['config', action.name, `start=`, scStart], {
        timeoutMs: 10000,
      });
      if (cfg.code !== 0) {
        // Alguns serviços protegidos permitem ajuste direto no valor Start do registro
        await winutil.regSet(
          'HKLM',
          `SYSTEM\\CurrentControlSet\\Services\\${action.name}`,
          'Start',
          'REG_DWORD',
          SERVICE_START_TO_NUM[action.startType]
        );
      }
      if (action.stop) {
        await winutil.runCommand('sc.exe', ['stop', action.name], { timeoutMs: 10000 });
      }
      return {
        type: 'serviceRestore',
        name: action.name,
        startValue: Number(regSnap.value),
        wasStopped: Boolean(action.stop),
      };
    }

    case 'powerPlan': {
      return applyPowerPlanAction(action, dryRun, onLog);
    }

    case 'power': {
      if (dryRun) {
        emitLog(
          onLog,
          `[SIMULAÇÃO] Powercfg subgrupo ${action.subGroup} config ${action.setting} -> AC=${action.acValue}`,
          'info'
        );
        return null;
      }
      const prev = await readSinglePowerSetting(action.subGroup, action.setting);
      const acRes = await winutil.runCommand(
        'powercfg.exe',
        ['/setacvalueindex', 'SCHEME_CURRENT', action.subGroup, action.setting, String(action.acValue)],
        { timeoutMs: 8000 }
      );
      if (acRes.code !== 0) {
        throw new Error(`Falha ao configurar energia AC: ${(acRes.stderr || acRes.stdout).trim()}`);
      }
      if (action.dcValue !== undefined) {
        await winutil.runCommand(
          'powercfg.exe',
          ['/setdcvalueindex', 'SCHEME_CURRENT', action.subGroup, action.setting, String(action.dcValue)],
          { timeoutMs: 8000 }
        );
      }
      await winutil.runCommand('powercfg.exe', ['/setactive', 'SCHEME_CURRENT'], { timeoutMs: 8000 });
      return {
        type: 'powerRestore',
        subGroup: action.subGroup,
        setting: action.setting,
        acValue: prev ? prev.ac : action.defaultAc,
        dcValue: prev ? prev.dc : action.defaultDc,
      };
    }

    case 'schedTasks': {
      const tasks = Array.isArray(action.tasks) ? action.tasks : [];
      if (dryRun) {
        emitLog(
          onLog,
          `[SIMULAÇÃO] ${action.state === 'disabled' ? 'Desativaria' : 'Ativaria'} ${tasks.length} tarefa(s) agendada(s).`,
          'info'
        );
        return null;
      }

      const wantDisabled = action.state === 'disabled';
      const taskArrayPs = tasks.map((t) => winutil.psQuote(t)).join(', ');
      const script = `
$ErrorActionPreference = 'SilentlyContinue'
$targets = @(${taskArrayPs})
$prevStates = @()
foreach ($full in $targets) {
  $lastSlash = $full.LastIndexOf('\\')
  if ($lastSlash -lt 0) { continue }
  $tPath = $full.Substring(0, $lastSlash + 1)
  $tName = $full.Substring($lastSlash + 1)
  $task = Get-ScheduledTask -TaskPath $tPath -TaskName $tName -ErrorAction SilentlyContinue
  if ($null -eq $task) { continue }
  $wasEnabled = ($task.State.ToString() -ne 'Disabled')
  $prevStates += @{ path = $tPath; name = $tName; wasEnabled = $wasEnabled }
  if (${wantDisabled ? '$true' : '$false'}) {
    Disable-ScheduledTask -TaskPath $tPath -TaskName $tName -ErrorAction SilentlyContinue | Out-Null
  } else {
    Enable-ScheduledTask -TaskPath $tPath -TaskName $tName -ErrorAction SilentlyContinue | Out-Null
  }
}
ConvertTo-Json -InputObject @($prevStates) -Compress
`;
      const prevStates = await winutil.runPowerShellJson(script, { timeoutMs: 20000 });
      const list = Array.isArray(prevStates) ? prevStates : prevStates ? [prevStates] : [];
      if (list.length === 0) return null;
      return { type: 'schedTasksRestore', tasks: list };
    }

    case 'cmd': {
      if (dryRun) {
        emitLog(onLog, `[SIMULAÇÃO] Comando PowerShell: ${action.summary || action.applyPs}`, 'info');
        return null;
      }
      const res = await winutil.runPowerShell(action.applyPs, { timeoutMs: 45000 });
      if (res.code !== 0) {
        throw new Error((res.stderr || res.stdout || `Comando falhou (código ${res.code})`).trim());
      }
      if (action.revertPs) {
        return { type: 'cmdRevert', script: action.revertPs, summary: action.summary || '' };
      }
      return null;
    }

    case 'feature': {
      if (dryRun) {
        emitLog(
          onLog,
          `[SIMULAÇÃO] Recurso opcional "${action.name}" -> ${action.state === 'enabled' ? 'ativar' : 'desativar'}`,
          'info'
        );
        return null;
      }
      const checkScript = `
$ErrorActionPreference = 'SilentlyContinue'
$f = Get-WindowsOptionalFeature -Online -FeatureName ${winutil.psQuote(action.name)} -ErrorAction SilentlyContinue
if ($null -eq $f) { @{ exists = $false; state = $null } | ConvertTo-Json -Compress }
else { @{ exists = $true; state = $f.State.ToString() } | ConvertTo-Json -Compress }
`;
      const info = await winutil.runPowerShellJson(checkScript, { timeoutMs: 30000 });
      if (!info || !info.exists) {
        if (action.optional) {
          emitLog(onLog, `Recurso opcional "${action.name}" não presente nesta edição do Windows — ignorado.`, 'info');
          return null;
        }
        throw new Error(`Recurso opcional "${action.name}" não encontrado.`);
      }
      const curState = String(info.state || '').toLowerCase();
      if (
        (action.state === 'disabled' && (curState === 'disabled' || curState === 'disabledwithpayloadremoved')) ||
        (action.state === 'enabled' && curState === 'enabled')
      ) {
        emitLog(onLog, `Recurso opcional "${action.name}" já está no estado desejado (${info.state}).`, 'info');
        return null;
      }
      const psCmd =
        action.state === 'enabled'
          ? `Enable-WindowsOptionalFeature -Online -FeatureName ${winutil.psQuote(action.name)} -All -NoRestart -ErrorAction Stop`
          : `Disable-WindowsOptionalFeature -Online -FeatureName ${winutil.psQuote(action.name)} -NoRestart -ErrorAction Stop`;
      const res = await winutil.runPowerShell(psCmd, { timeoutMs: 180000 });
      if (res.code !== 0) {
        if (action.optional) {
          emitLog(
            onLog,
            `Aviso: recurso opcional "${action.name}" não pôde ser alterado agora (${(res.stderr || res.stdout || 'timeout').trim().slice(0, 120)}) — demais ajustes mantidos.`,
            'warn'
          );
          return null;
        }
        throw new Error(`Falha ao alterar recurso opcional "${action.name}": ${(res.stderr || res.stdout).trim()}`);
      }
      return {
        type: 'featureRestore',
        name: action.name,
        previousState: info.state === 'Enabled' ? 'enabled' : 'disabled',
      };
    }

    case 'capability': {
      if (dryRun) {
        emitLog(
          onLog,
          `[SIMULAÇÃO] Capability "${action.name}" -> ${action.state === 'removed' ? 'remover' : 'instalar'}`,
          'info'
        );
        return null;
      }
      const checkScript = `
$ErrorActionPreference = 'SilentlyContinue'
$c = Get-WindowsCapability -Online -Name ${winutil.psQuote(action.name)} -ErrorAction SilentlyContinue
if ($null -eq $c) { @{ exists = $false; state = $null } | ConvertTo-Json -Compress }
else { @{ exists = $true; state = $c.State.ToString() } | ConvertTo-Json -Compress }
`;
      const info = await winutil.runPowerShellJson(checkScript, { timeoutMs: 30000 });
      if (!info || !info.exists) {
        if (action.optional) {
          emitLog(onLog, `Capability "${action.name}" não disponível neste sistema — ignorado.`, 'info');
          return null;
        }
        throw new Error(`Capability "${action.name}" não encontrada.`);
      }
      const psCmd =
        action.state === 'removed'
          ? `Remove-WindowsCapability -Online -Name ${winutil.psQuote(action.name)} -ErrorAction Stop`
          : `Add-WindowsCapability -Online -Name ${winutil.psQuote(action.name)} -ErrorAction Stop`;
      const res = await winutil.runPowerShell(psCmd, { timeoutMs: 120000 });
      if (res.code !== 0) {
        throw new Error((res.stderr || res.stdout || 'Falha ao modificar capability.').trim());
      }
      return {
        type: 'capabilityRestore',
        name: action.name,
        previousState: info.state === 'Installed' ? 'installed' : 'removed',
      };
    }

    case 'jsonKey': {
      const fullPath = winutil.expandEnv(action.filePath);
      if (dryRun) {
        emitLog(
          onLog,
          `[SIMULAÇÃO] JSON ${fullPath} [${action.keyPath.join('.')}] -> ${JSON.stringify(action.value)}`,
          'info'
        );
        return null;
      }
      const prev = readJsonKey(action.filePath, action.keyPath);
      if (!prev.fileExists && action.optional) {
        emitLog(onLog, `Arquivo opcional não encontrado (${fullPath}) — ignorado.`, 'info');
        return null;
      }
      writeJsonKey(action.filePath, action.keyPath, action.value, false);
      return {
        type: 'jsonRestore',
        filePath: action.filePath,
        keyPath: action.keyPath,
        existed: prev.keyExists,
        previousValue: prev.value,
      };
    }

    case 'bootName': {
      if (dryRun) {
        emitLog(onLog, `[SIMULAÇÃO] bcdedit /set {current} description "${action.description}"`, 'info');
        return null;
      }
      const enumRes = await winutil.runCommand('bcdedit.exe', ['/enum', '{current}'], {
        timeoutMs: 10000,
      });
      if (enumRes.code !== 0) {
        throw new Error((enumRes.stderr || enumRes.stdout || 'Falha ao ler BCD (requer Administrador).').trim());
      }
      let prevDesc = getDefaultWindowsBootName();
      for (const line of String(enumRes.stdout || '').split(/\r?\n/)) {
        const m = line.match(/^\s*(?:description|descri\S{1,4}o|descripci\S{1,3}n|beschreibung|descrizione|opis)\s+(.+)$/i);
        if (m) {
          prevDesc = m[1].trim();
          break;
        }
      }
      const setRes = await winutil.runCommand(
        'bcdedit.exe',
        ['/set', '{current}', 'description', action.description],
        { timeoutMs: 10000 }
      );
      if (setRes.code !== 0) {
        throw new Error((setRes.stderr || setRes.stdout || 'Falha ao atualizar descrição do BCD.').trim());
      }
      return { type: 'bootNameRestore', description: prevDesc };
    }

    case 'refreshRate': {
      if (dryRun) {
        emitLog(onLog, '[SIMULAÇÃO] Ajustaria monitores para a taxa de atualização máxima (Hz).', 'info');
        return null;
      }
      const displayMod = getDisplayModule();
      if (displayMod && typeof displayMod.setMaxRefreshRates === 'function') {
        const res = await displayMod.setMaxRefreshRates({ dryRun: false, onLog });
        if (!res.ok) {
          throw new Error('Não foi possível ajustar a taxa de atualização dos monitores.');
        }
        if (Array.isArray(res.changed) && res.changed.length > 0) {
          return { type: 'refreshRateRestore', changed: res.changed };
        }
        return null;
      }
      // Fallback autônomo via Win32 API ChangeDisplaySettingsEx
      const changed = await applyMaxRefreshFallback();
      if (changed.length > 0) {
        return { type: 'refreshRateRestore', changed };
      }
      return null;
    }

    default:
      throw new Error(`Tipo de ação desconhecido: ${action.type}`);
  }
}

/**
 * Fallback autônomo para aplicar taxa de atualização máxima nos monitores caso display.js não esteja presente.
 */
async function applyMaxRefreshFallback() {
  const script = `
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public class PulseDispHelper {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DISPLAY_DEVICE {
    public int cb;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceString;
    public int StateFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceID;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DeviceKey;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra;
    public int dmFields;
    public int dmPositionX; public int dmPositionY; public int dmDisplayOrientation; public int dmDisplayFixedOutput;
    public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight;
    public int dmDisplayFlags; public int dmDisplayFrequency;
    public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType;
    public int dmReserved1; public int dmReserved2; public int dmPanningWidth; public int dmPanningHeight;
  }

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern bool EnumDisplayDevices(string lpDevice, uint iDevNum, ref DISPLAY_DEVICE lpDisplayDevice, uint dwFlags);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern bool EnumDisplaySettings(string deviceName, int modeNum, ref DEVMODE devMode);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int ChangeDisplaySettingsEx(string lpszDeviceName, ref DEVMODE lpDevMode, IntPtr hwnd, uint dwflags, IntPtr lParam);

  public static string SetMaxAll() {
    var changed = new List<string>();
    var dd = new DISPLAY_DEVICE();
    dd.cb = Marshal.SizeOf(dd);
    for (uint i = 0; EnumDisplayDevices(null, i, ref dd, 0); i++) {
      if ((dd.StateFlags & 1) == 0) continue; // DISPLAY_DEVICE_ACTIVE
      var cur = new DEVMODE(); cur.dmSize = (short)Marshal.SizeOf(cur);
      if (!EnumDisplaySettings(dd.DeviceName, -1, ref cur)) continue;
      int maxHz = cur.dmDisplayFrequency;
      DEVMODE best = cur;
      var probe = new DEVMODE(); probe.dmSize = (short)Marshal.SizeOf(probe);
      for (int m = 0; EnumDisplaySettings(dd.DeviceName, m, ref probe); m++) {
        if (probe.dmPelsWidth == cur.dmPelsWidth && probe.dmPelsHeight == cur.dmPelsHeight &&
            probe.dmBitsPerPel == cur.dmBitsPerPel && probe.dmDisplayFrequency > maxHz) {
          maxHz = probe.dmDisplayFrequency;
          best = probe;
        }
      }
      if (maxHz > cur.dmDisplayFrequency) {
        best.dmFields = 0x400000; // DM_DISPLAYFREQUENCY
        int rc = ChangeDisplaySettingsEx(dd.DeviceName, ref best, IntPtr.Zero, 1, IntPtr.Zero); // CDS_UPDATEREGISTRY
        if (rc == 0) {
          changed.Add(dd.DeviceName + "|" + cur.dmDisplayFrequency + "|" + maxHz);
        }
      }
    }
    return string.Join(";", changed);
  }
}
"@
[PulseDispHelper]::SetMaxAll()
`;
  const res = await winutil.runPowerShell(script, { timeoutMs: 20000 });
  const out = String(res.stdout || '').trim();
  if (!out) return [];
  return out
    .split(';')
    .filter(Boolean)
    .map((entry) => {
      const [device, fromHz, toHz] = entry.split('|');
      return { device, fromHz: Number(fromHz), toHz: Number(toHz) };
    });
}

/**
 * Reinicia o explorer.exe para aplicar ajustes visuais e de menu de contexto imediatamente.
 */
async function restartExplorer(onLog) {
  emitLog(onLog, 'Reiniciando Explorador do Windows (explorer.exe) para aplicar alterações visuais...', 'info');
  await winutil.runCommand('taskkill.exe', ['/F', '/IM', 'explorer.exe'], { timeoutMs: 8000 });
  await winutil.runPowerShell('Start-Process explorer.exe', { timeoutMs: 8000 });
}

/**
 * Executa uma lista de operações de reversão (undoOps) gravadas no histórico ou geradas como fallback.
 * @param {Array<object>} ops
 * @param {{ dryRun?: boolean, onLog?: Function }} [opts]
 * @returns {Promise<void>}
 */
async function runUndoOps(ops, opts = {}) {
  const { dryRun = false, onLog } = opts || {};
  if (!Array.isArray(ops) || ops.length === 0) return;

  for (const op of ops) {
    if (!op || !op.type) continue;

    switch (op.type) {
      case 'reg':
      case 'regRestore': {
        const s = op.snapshot;
        if (!s) break;
        const label = `${s.hive}\\${s.subkey}\\${s.name || '(Padrão)'}`;
        if (dryRun) {
          emitLog(
            onLog,
            `[SIMULAÇÃO] Restauraria registro ${label} -> ${s.exists ? `${s.type}=${s.value}` : '(remover)'}`,
            'info'
          );
          break;
        }
        try {
          await winutil.regRestore(s);
        } catch (restoreErr) {
          const msg = restoreErr && restoreErr.message ? restoreErr.message : String(restoreErr);
          if (isAccessDeniedError(msg)) {
            await regDotNetFallback(
              s.exists ? 'set' : 'delete',
              s.hive,
              s.subkey,
              s.name,
              s.type,
              s.value
            );
          } else {
            throw restoreErr;
          }
        }
        break;
      }

      case 'regKeyRestore': {
        const label = `${op.hive}\\${op.subkey}`;
        if (dryRun) {
          emitLog(
            onLog,
            `[SIMULAÇÃO] ${op.existed ? 'Recriaria' : 'Removeria'} chave de registro ${label}`,
            'info'
          );
          break;
        }
        if (op.existed) {
          await winutil.regSet(op.hive, op.subkey, '', 'REG_SZ', op.defaultValue || '');
        } else {
          await winutil.regDeleteKey(op.hive, op.subkey);
        }
        break;
      }

      case 'serviceRestore': {
        const startNum = Number(op.startValue);
        const scStart = NUM_TO_SC_START[startNum] || 'demand';
        if (dryRun) {
          emitLog(onLog, `[SIMULAÇÃO] Restauraria serviço "${op.name}" para "${scStart}"`, 'info');
          break;
        }
        const cfg = await winutil.runCommand('sc.exe', ['config', op.name, 'start=', scStart], {
          timeoutMs: 10000,
        });
        if (cfg.code !== 0 && Number.isFinite(startNum)) {
          await winutil.regSet(
            'HKLM',
            `SYSTEM\\CurrentControlSet\\Services\\${op.name}`,
            'Start',
            'REG_DWORD',
            startNum
          );
        }
        if (startNum === 2 && op.wasStopped) {
          await winutil.runCommand('sc.exe', ['start', op.name], { timeoutMs: 10000 });
        }
        break;
      }

      case 'powerPlanRestore': {
        if (!op.guid) break;
        if (dryRun) {
          emitLog(onLog, `[SIMULAÇÃO] Restauraria plano de energia anterior (${op.guid})`, 'info');
          break;
        }
        await winutil.runCommand('powercfg.exe', ['/setactive', op.guid], { timeoutMs: 8000 });
        break;
      }

      case 'powerRestore': {
        if (dryRun) {
          emitLog(
            onLog,
            `[SIMULAÇÃO] Restauraria configuração de energia ${op.setting} (AC=${op.acValue})`,
            'info'
          );
          break;
        }
        if (op.acValue !== undefined && op.acValue !== null) {
          await winutil.runCommand(
            'powercfg.exe',
            ['/setacvalueindex', 'SCHEME_CURRENT', op.subGroup, op.setting, String(op.acValue)],
            { timeoutMs: 8000 }
          );
        }
        if (op.dcValue !== undefined && op.dcValue !== null) {
          await winutil.runCommand(
            'powercfg.exe',
            ['/setdcvalueindex', 'SCHEME_CURRENT', op.subGroup, op.setting, String(op.dcValue)],
            { timeoutMs: 8000 }
          );
        }
        await winutil.runCommand('powercfg.exe', ['/setactive', 'SCHEME_CURRENT'], { timeoutMs: 8000 });
        break;
      }

      case 'schedTasksRestore': {
        const list = Array.isArray(op.tasks) ? op.tasks : [];
        if (dryRun) {
          emitLog(onLog, `[SIMULAÇÃO] Restauraria estado de ${list.length} tarefa(s) agendada(s).`, 'info');
          break;
        }
        const lines = list.map((t) => {
          const cmd = t.wasEnabled ? 'Enable-ScheduledTask' : 'Disable-ScheduledTask';
          return `${cmd} -TaskPath ${winutil.psQuote(t.path)} -TaskName ${winutil.psQuote(t.name)} -ErrorAction SilentlyContinue | Out-Null`;
        });
        if (lines.length > 0) {
          await winutil.runPowerShell(lines.join('\r\n'), { timeoutMs: 20000 });
        }
        break;
      }

      case 'cmdRevert': {
        if (!op.script) break;
        if (dryRun) {
          emitLog(onLog, `[SIMULAÇÃO] Reverteria comando: ${op.summary || op.script}`, 'info');
          break;
        }
        const res = await winutil.runPowerShell(op.script, { timeoutMs: 45000 });
        if (res.code !== 0) {
          throw new Error((res.stderr || res.stdout || 'Falha ao reverter comando.').trim());
        }
        break;
      }

      case 'featureRestore': {
        if (dryRun) {
          emitLog(onLog, `[SIMULAÇÃO] Restauraria recurso opcional "${op.name}" -> ${op.previousState}`, 'info');
          break;
        }
        const cmd =
          op.previousState === 'enabled'
            ? `Enable-WindowsOptionalFeature -Online -FeatureName ${winutil.psQuote(op.name)} -All -NoRestart -ErrorAction Stop`
            : `Disable-WindowsOptionalFeature -Online -FeatureName ${winutil.psQuote(op.name)} -NoRestart -ErrorAction Stop`;
        await winutil.runPowerShell(cmd, { timeoutMs: 180000 });
        break;
      }

      case 'capabilityRestore': {
        if (dryRun) {
          emitLog(onLog, `[SIMULAÇÃO] Restauraria capability "${op.name}" -> ${op.previousState}`, 'info');
          break;
        }
        const cmd =
          op.previousState === 'installed'
            ? `Add-WindowsCapability -Online -Name ${winutil.psQuote(op.name)} -ErrorAction Stop`
            : `Remove-WindowsCapability -Online -Name ${winutil.psQuote(op.name)} -ErrorAction Stop`;
        await winutil.runPowerShell(cmd, { timeoutMs: 120000 });
        break;
      }

      case 'jsonRestore': {
        if (dryRun) {
          emitLog(onLog, `[SIMULAÇÃO] Restauraria chave JSON [${(op.keyPath || []).join('.')}]`, 'info');
          break;
        }
        writeJsonKey(op.filePath, op.keyPath, op.previousValue, !op.existed);
        break;
      }

      case 'bootNameRestore': {
        if (!op.description) break;
        if (dryRun) {
          emitLog(onLog, `[SIMULAÇÃO] Restauraria descrição de boot para "${op.description}"`, 'info');
          break;
        }
        await winutil.runCommand('bcdedit.exe', ['/set', '{current}', 'description', op.description], {
          timeoutMs: 10000,
        });
        break;
      }

      case 'refreshRateRestore': {
        const items = Array.isArray(op.changed) ? op.changed : [];
        if (dryRun) {
          emitLog(onLog, `[SIMULAÇÃO] Restauraria taxa de atualização de ${items.length} monitor(es).`, 'info');
          break;
        }
        for (const item of items) {
          if (!item.device || !item.fromHz) continue;
          const script = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class PulseDispRestore {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra;
    public int dmFields;
    public int dmPositionX; public int dmPositionY; public int dmDisplayOrientation; public int dmDisplayFixedOutput;
    public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight;
    public int dmDisplayFlags; public int dmDisplayFrequency;
    public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType;
    public int dmReserved1; public int dmReserved2; public int dmPanningWidth; public int dmPanningHeight;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern bool EnumDisplaySettings(string deviceName, int modeNum, ref DEVMODE devMode);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int ChangeDisplaySettingsEx(string lpszDeviceName, ref DEVMODE lpDevMode, IntPtr hwnd, uint dwflags, IntPtr lParam);
  public static void SetHz(string dev, int hz) {
    var cur = new DEVMODE(); cur.dmSize = (short)Marshal.SizeOf(cur);
    if (!EnumDisplaySettings(dev, -1, ref cur)) return;
    cur.dmDisplayFrequency = hz;
    cur.dmFields = 0x400000;
    ChangeDisplaySettingsEx(dev, ref cur, IntPtr.Zero, 1, IntPtr.Zero);
  }
}
"@
[PulseDispRestore]::SetHz(${winutil.psQuote(item.device)}, ${Number(item.fromHz)})
`;
          await winutil.runPowerShell(script, { timeoutMs: 15000 });
        }
        break;
      }

      default:
        emitLog(onLog, `Operação de reversão ignorada (tipo desconhecido: ${op.type}).`, 'warn');
    }
  }
}

/**
 * Constrói operações de reversão padrão a partir da definição do catálogo quando não há snapshot no histórico.
 */
function buildFallbackRevertOps(tweak) {
  const ops = [];
  for (const action of tweak.actions || []) {
    if (action.type === 'reg') {
      if (action.deleteOnRevert || action.defaultValue === undefined) {
        ops.push({
          type: 'regRestore',
          snapshot: {
            hive: action.hive,
            subkey: action.subkey,
            name: action.name,
            exists: false,
            type: null,
            value: null,
          },
        });
      } else {
        ops.push({
          type: 'regRestore',
          snapshot: {
            hive: action.hive,
            subkey: action.subkey,
            name: action.name,
            exists: true,
            type: action.regType,
            value: action.defaultValue,
          },
        });
      }
    } else if (action.type === 'regKey') {
      ops.push({
        type: 'regKeyRestore',
        hive: action.hive,
        subkey: action.subkey,
        existed: action.mode === 'delete',
        defaultValue: action.defaultValue || '',
      });
    } else if (action.type === 'service') {
      const def = action.defaultStartType || 'manual';
      ops.push({
        type: 'serviceRestore',
        name: action.name,
        startValue: SERVICE_START_TO_NUM[def] || 3,
        wasStopped: def === 'auto',
      });
    } else if (action.type === 'powerPlan') {
      // Equilibrado padrão do Windows
      ops.push({ type: 'powerPlanRestore', guid: '381b4222-f694-41f0-9685-ff5bb260df2e' });
    } else if (action.type === 'power') {
      ops.push({
        type: 'powerRestore',
        subGroup: action.subGroup,
        setting: action.setting,
        acValue: action.defaultAc !== undefined ? action.defaultAc : 0,
        dcValue: action.defaultDc !== undefined ? action.defaultDc : 0,
      });
    } else if (action.type === 'schedTasks') {
      const list = (action.tasks || []).map((full) => {
        const idx = full.lastIndexOf('\\');
        return {
          path: full.slice(0, idx + 1),
          name: full.slice(idx + 1),
          wasEnabled: action.state === 'disabled',
        };
      });
      ops.push({ type: 'schedTasksRestore', tasks: list });
    } else if (action.type === 'cmd' && action.revertPs) {
      ops.push({ type: 'cmdRevert', script: action.revertPs, summary: action.summary || '' });
    } else if (action.type === 'feature') {
      ops.push({
        type: 'featureRestore',
        name: action.name,
        previousState: action.state === 'enabled' ? 'disabled' : 'enabled',
      });
    } else if (action.type === 'capability') {
      ops.push({
        type: 'capabilityRestore',
        name: action.name,
        previousState: action.state === 'removed' ? 'installed' : 'removed',
      });
    } else if (action.type === 'jsonKey') {
      ops.push({
        type: 'jsonRestore',
        filePath: action.filePath,
        keyPath: action.keyPath,
        existed: action.defaultValue !== undefined,
        previousValue: action.defaultValue,
      });
    } else if (action.type === 'bootName') {
      ops.push({ type: 'bootNameRestore', description: getDefaultWindowsBootName() });
    }
  }
  return ops;
}

/**
 * Aplica uma lista de tweaks por ID, gravando snapshots reversíveis no histórico.
 * Suporta dryRun (simulação), criação opcional de Ponto de Restauração e AbortSignal.
 * @param {string[]} ids
 * @param {{ dryRun?: boolean, createRestorePoint?: boolean, onLog?: Function, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ ok: boolean, applied: string[], skipped: string[], failed: Array<{ id: string, title?: string, error: string }>, rebootNeeded: boolean, explorerRestarted: boolean }>}
 */
async function applyTweaks(ids, opts = {}) {
  const {
    dryRun = false,
    createRestorePoint: shouldCreateRestore = false,
    onLog,
    signal,
  } = opts || {};

  const uniqueIds = Array.from(new Set(Array.isArray(ids) ? ids : []));
  const applied = [];
  const skipped = [];
  const failed = [];
  let rebootNeeded = false;
  let needsExplorerRestart = false;
  let explorerRestarted = false;

  if (uniqueIds.length === 0) {
    return { ok: true, applied, skipped, failed, rebootNeeded, explorerRestarted };
  }

  if (shouldCreateRestore && !dryRun) {
    emitLog(onLog, 'Criando Ponto de Restauração do Windows antes das alterações...', 'info', 2);
    const rp = await winutil.createRestorePoint('PulseControl - Antes de aplicar ajustes');
    if (rp.ok) {
      emitLog(onLog, rp.output, 'success', 5);
    } else {
      emitLog(onLog, `Aviso (Ponto de Restauração): ${rp.output}`, 'warn', 5);
    }
  } else if (shouldCreateRestore && dryRun) {
    emitLog(onLog, '[SIMULAÇÃO] Criaria um Ponto de Restauração antes de aplicar os ajustes.', 'info', 2);
  }

  const admin = dryRun ? true : await winutil.isAdmin();

  for (let i = 0; i < uniqueIds.length; i += 1) {
    const id = uniqueIds[i];
    const progress = Math.round(((i + 1) / uniqueIds.length) * 100);

    if (signal && signal.aborted) {
      emitLog(onLog, 'Aplicação interrompida pelo usuário.', 'warn', progress);
      break;
    }

    const tweak = getTweakById(id);
    if (!tweak) {
      skipped.push(id);
      emitLog(onLog, `Ajuste desconhecido ignorado: ${id}`, 'warn', progress);
      continue;
    }

    if (tweak.admin && !admin && !dryRun) {
      const msg = 'Requer privilégios de Administrador. Reinicie o PulseControl como Administrador.';
      failed.push({ id: tweak.id, title: tweak.title, error: msg });
      emitLog(onLog, `Falha em "${tweak.title}": ${msg}`, 'error', progress);
      continue;
    }

    emitLog(
      onLog,
      `${dryRun ? '[SIMULAÇÃO] ' : ''}Aplicando (${i + 1}/${uniqueIds.length}): ${tweak.title}`,
      'info',
      progress
    );

    const undoOps = [];
    try {
      for (const action of tweak.actions || []) {
        if (signal && signal.aborted) {
          throw new Error('Operação cancelada pelo usuário.');
        }
        const undoOp = await executeAction(action, { dryRun, onLog });
        if (undoOp) {
          undoOps.push(undoOp);
        }
      }

      if (!dryRun && undoOps.length > 0) {
        history.recordChange({
          kind: 'tweak',
          title: tweak.title,
          category: tweak.category,
          tweakId: tweak.id,
          ops: undoOps.reverse(),
          reversible: true,
        });
      }

      applied.push(tweak.id);
      if (tweak.reboot) rebootNeeded = true;
      if (tweak.explorer) needsExplorerRestart = true;

      emitLog(
        onLog,
        `${dryRun ? '[SIMULAÇÃO] ' : ''}Concluído: ${tweak.title}`,
        'success',
        progress
      );
    } catch (err) {
      const errMsg = blockedHint(err && err.message ? err.message : String(err));
      if (undoOps.length > 0 && !dryRun) {
        emitLog(
          onLog,
          `Revertendo alterações parciais de "${tweak.title}" após falha...`,
          'warn',
          progress
        );
        try {
          await runUndoOps([...undoOps].reverse(), { dryRun: false, onLog });
          emitLog(onLog, `Alterações parciais de "${tweak.title}" revertidas com segurança.`, 'info', progress);
        } catch (rbErr) {
          const rbMsg = rbErr && rbErr.message ? rbErr.message : String(rbErr);
          emitLog(onLog, `Aviso: falha ao reverter alteração parcial de "${tweak.title}": ${rbMsg}`, 'warn', progress);
        }
      }
      failed.push({ id: tweak.id, title: tweak.title, error: errMsg });
      emitLog(onLog, `Erro em "${tweak.title}": ${errMsg}`, 'error', progress);
    }
  }

  if (!dryRun && needsExplorerRestart && applied.length > 0 && !(signal && signal.aborted)) {
    try {
      await restartExplorer(onLog);
      explorerRestarted = true;
    } catch (err) {
      emitLog(onLog, `Aviso ao reiniciar Explorer: ${err.message}`, 'warn');
    }
  }

  return {
    ok: failed.length === 0,
    applied,
    skipped,
    failed,
    rebootNeeded,
    explorerRestarted,
  };
}

/**
 * Reverte uma lista de tweaks por ID (priorizando snapshots exatos do histórico;
 * usando padrões do catálogo como fallback).
 * @param {string[]} ids
 * @param {{ dryRun?: boolean, onLog?: Function, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ ok: boolean, reverted: string[], failed: Array<{ id: string, title?: string, error: string }>, rebootNeeded: boolean }>}
 */
async function revertTweaks(ids, opts = {}) {
  const { dryRun = false, onLog, signal } = opts || {};
  const uniqueIds = Array.from(new Set(Array.isArray(ids) ? ids : []));
  const reverted = [];
  const failed = [];
  let rebootNeeded = false;
  let needsExplorerRestart = false;

  const admin = dryRun ? true : await winutil.isAdmin();

  for (let i = 0; i < uniqueIds.length; i += 1) {
    const id = uniqueIds[i];
    const progress = Math.round(((i + 1) / Math.max(1, uniqueIds.length)) * 100);

    if (signal && signal.aborted) {
      emitLog(onLog, 'Reversão interrompida pelo usuário.', 'warn', progress);
      break;
    }

    const tweak = getTweakById(id);
    if (!tweak) {
      failed.push({ id, error: 'Ajuste não encontrado no catálogo.' });
      continue;
    }

    if (tweak.admin && !admin && !dryRun) {
      const msg = 'Requer privilégios de Administrador para reverter este ajuste.';
      failed.push({ id: tweak.id, title: tweak.title, error: msg });
      emitLog(onLog, `Falha ao reverter "${tweak.title}": ${msg}`, 'error', progress);
      continue;
    }

    const latest = history.getLatestEntryForTweak(tweak.id);
    if (latest && latest.reversible && Array.isArray(latest.ops) && latest.ops.length > 0) {
      const res = await history.undoEntry(latest.id, runUndoOps, { dryRun, onLog });
      if (res.ok) {
        reverted.push(tweak.id);
        if (tweak.reboot) rebootNeeded = true;
        if (tweak.explorer) needsExplorerRestart = true;
      } else {
        failed.push({ id: tweak.id, title: tweak.title, error: res.error || 'Erro ao reverter.' });
      }
    } else {
      try {
        emitLog(
          onLog,
          `${dryRun ? '[SIMULAÇÃO] ' : ''}Revertendo "${tweak.title}" para o padrão do Windows...`,
          'info',
          progress
        );
        const fallbackOps = buildFallbackRevertOps(tweak);
        await runUndoOps(fallbackOps, { dryRun, onLog });
        reverted.push(tweak.id);
        if (tweak.reboot) rebootNeeded = true;
        if (tweak.explorer) needsExplorerRestart = true;
        emitLog(
          onLog,
          `${dryRun ? '[SIMULAÇÃO] ' : ''}Revertido para padrão: ${tweak.title}`,
          'success',
          progress
        );
      } catch (err) {
        const msg = blockedHint(err && err.message ? err.message : String(err));
        failed.push({ id: tweak.id, title: tweak.title, error: msg });
        emitLog(onLog, `Erro ao reverter "${tweak.title}": ${msg}`, 'error', progress);
      }
    }
  }

  if (!dryRun && needsExplorerRestart && reverted.length > 0 && !(signal && signal.aborted)) {
    try {
      await restartExplorer(onLog);
    } catch (_) {
      // ignora
    }
  }

  return {
    ok: failed.length === 0,
    reverted,
    failed,
    rebootNeeded,
  };
}

/**
 * Reverte todas as alterações ativas e reversíveis registradas no histórico (da mais recente para a mais antiga).
 * @param {{ dryRun?: boolean, onLog?: Function, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ ok: boolean, reverted: string[], failed: Array<{ id: string, title?: string, error: string }>, rebootNeeded: boolean }>}
 */
async function revertAll(opts = {}) {
  const { dryRun = false, onLog, signal } = opts || {};
  const entries = history
    .loadHistory()
    .filter((e) => e && !e.undone && e.reversible && Array.isArray(e.ops) && e.ops.length > 0);

  const reverted = [];
  const failed = [];
  let rebootNeeded = false;
  let needsExplorerRestart = false;

  if (entries.length === 0) {
    emitLog(onLog, 'Nenhuma alteração pendente para reverter no histórico.', 'info', 100);
    return { ok: true, reverted, failed, rebootNeeded };
  }

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const progress = Math.round(((i + 1) / entries.length) * 100);

    if (signal && signal.aborted) {
      emitLog(onLog, 'Reversão geral cancelada pelo usuário.', 'warn', progress);
      break;
    }

    const tweak = entry.tweakId ? getTweakById(entry.tweakId) : null;
    const res = await history.undoEntry(entry.id, runUndoOps, { dryRun, onLog });
    if (res.ok) {
      reverted.push(entry.tweakId || entry.id);
      if (tweak && tweak.reboot) rebootNeeded = true;
      if (tweak && tweak.explorer) needsExplorerRestart = true;
    } else {
      failed.push({
        id: entry.tweakId || entry.id,
        title: entry.title,
        error: res.error || 'Falha ao desfazer entrada.',
      });
    }
  }

  if (!dryRun && needsExplorerRestart && reverted.length > 0 && !(signal && signal.aborted)) {
    try {
      await restartExplorer(onLog);
    } catch (_) {
      // ignora
    }
  }

  return {
    ok: failed.length === 0,
    reverted,
    failed,
    rebootNeeded,
  };
}

module.exports = {
  getMachineInfo,
  readAllStates,
  applyTweaks,
  revertTweaks,
  revertAll,
  runUndoOps,
};
