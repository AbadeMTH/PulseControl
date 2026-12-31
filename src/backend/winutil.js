'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');

let cachedAdmin = null;
let cachedDataDir = null;

/**
 * Normaliza nomes de hive do Registro do Windows para forma curta.
 * @param {string} hive
 * @returns {'HKLM'|'HKCU'|'HKU'|'HKCR'|'HKCC'}
 */
function normalizeHive(hive) {
  const raw = String(hive || '').trim().toUpperCase();
  const map = {
    HKLM: 'HKLM',
    HKEY_LOCAL_MACHINE: 'HKLM',
    HKCU: 'HKCU',
    HKEY_CURRENT_USER: 'HKCU',
    HKU: 'HKU',
    HKEY_USERS: 'HKU',
    HKCR: 'HKCR',
    HKEY_CLASSES_ROOT: 'HKCR',
    HKCC: 'HKCC',
    HKEY_CURRENT_CONFIG: 'HKCC',
  };
  const normalized = map[raw];
  if (!normalized) {
    throw new Error(`Hive de registro inválido: ${hive}`);
  }
  return normalized;
}

/**
 * Mapeia hive normalizado para o enum .NET Microsoft.Win32.RegistryHive.
 * @param {string} hive
 * @returns {string}
 */
function hiveToDotNet(hive) {
  const map = {
    HKLM: 'LocalMachine',
    HKCU: 'CurrentUser',
    HKU: 'Users',
    HKCR: 'ClassesRoot',
    HKCC: 'CurrentConfig',
  };
  return map[normalizeHive(hive)];
}

/**
 * Escapa uma string literal para uso seguro entre aspas simples no PowerShell.
 * @param {string} value
 * @returns {string}
 */
function psQuote(value) {
  return `'${String(value == null ? '' : value).replace(/'/g, "''")}'`;
}

/**
 * Retorna (e cria se necessário) o diretório de dados locais: %LOCALAPPDATA%\PulseControl
 * @returns {string}
 */
function getDataDir() {
  if (cachedDataDir) return cachedDataDir;
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const dir = path.join(base, 'PulseControl');
  fs.mkdirSync(dir, { recursive: true });
  cachedDataDir = dir;
  return dir;
}

/**
 * Expande variáveis de ambiente no estilo Windows (%VAR%) de forma case-insensitive.
 * @param {string} str
 * @returns {string}
 */
function expandEnv(str) {
  if (typeof str !== 'string' || !str.includes('%')) {
    return String(str == null ? '' : str);
  }
  const envMap = new Map();
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) {
      envMap.set(k.toUpperCase(), v);
    }
  }
  return str.replace(/%([^%]+)%/g, (match, varName) => {
    const found = envMap.get(String(varName).toUpperCase());
    return found !== undefined ? found : match;
  });
}

/**
 * Formata uma quantidade de bytes em formato legível (B, KB, MB, GB, TB).
 * @param {number} bytes
 * @returns {string}
 */
function humanSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let val = n;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  if (idx === 0) return `${Math.round(val)} B`;
  const decimals = val >= 100 ? 0 : val >= 10 ? 1 : 2;
  return `${val.toFixed(decimals)} ${units[idx]}`;
}

/**
 * Executa um comando externo de forma segura (sem shell), com suporte a timeout,
 * AbortSignal, encoding opcional ('utf8' ou 'utf16le') e streaming de linhas via onLine.
 * @param {string} exe
 * @param {string[]} [args]
 * @param {{ timeoutMs?: number, onLine?: (line: string) => void, signal?: AbortSignal, cwd?: string, env?: NodeJS.ProcessEnv, encoding?: 'utf8'|'utf16le' }} [opts]
 * @returns {Promise<{ code: number, stdout: string, stderr: string, timedOut?: boolean, aborted?: boolean }>}
 */
function runCommand(exe, args = [], opts = {}) {
  return new Promise((resolve) => {
    const {
      timeoutMs = 60000,
      onLine,
      signal,
      cwd,
      env,
      encoding = 'utf8',
      maxBufferBytes = 4 * 1024 * 1024,
    } = opts || {};
    const decodeEncoding = encoding === 'utf16le' || encoding === 'ucs2' ? 'utf16le' : 'utf8';
    const stdoutDecoder = new StringDecoder(decodeEncoding);
    let stderrDecoder = null;
    const decodeStderrChunk = (chunk) => {
      if (!stderrDecoder) {
        const useUtf16 = decodeEncoding === 'utf16le' && Buffer.isBuffer(chunk) && chunk.includes(0);
        stderrDecoder = new StringDecoder(useUtf16 ? 'utf16le' : 'utf8');
      }
      return stderrDecoder.write(chunk);
    };

    if (signal && signal.aborted) {
      resolve({ code: -2, stdout: '', stderr: 'Operação cancelada pelo usuário.', aborted: true });
      return;
    }

    let child;
    try {
      child = spawn(exe, Array.isArray(args) ? args : [], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        cwd: cwd || undefined,
        env: env || process.env,
      });
    } catch (err) {
      resolve({ code: -1, stdout: '', stderr: err && err.message ? err.message : String(err) });
      return;
    }

    let stdout = '';
    let stderr = '';
    let lineBuf = '';
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let timer = null;

    const appendCapped = (current, str) => {
      if (!str) return current;
      if (maxBufferBytes > 0) {
        const remaining = maxBufferBytes - current.length;
        if (remaining <= 0) return current;
        return current + (str.length > remaining ? str.slice(0, remaining) : str);
      }
      return current + str;
    };

    const flushLineBuf = () => {
      if (onLine && lineBuf.length > 0) {
        try {
          onLine(lineBuf);
        } catch (_) {
          // ignora erro de callback
        }
        lineBuf = '';
      }
    };

    const feedLines = (chunkStr) => {
      if (!onLine) return;
      lineBuf += chunkStr;
      const parts = lineBuf.split(/\r\n|\n|\r/);
      lineBuf = parts.pop() || '';
      for (const line of parts) {
        try {
          onLine(line);
        } catch (_) {
          // ignora erro de callback
        }
      }
    };

    const killChild = () => {
      if (!child || child.killed) return;
      try {
        if (process.platform === 'win32' && child.pid) {
          const tk = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
          });
          tk.on('error', () => {});
        } else {
          child.kill('SIGTERM');
        }
      } catch (_) {
        try {
          child.kill();
        } catch (_) {
          // ignora
        }
      }
    };

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const finish = (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      const remOut = stdoutDecoder.end();
      if (remOut) {
        stdout = appendCapped(stdout, remOut);
        feedLines(remOut);
      }
      const remErr = stderrDecoder ? stderrDecoder.end() : '';
      if (remErr) {
        stderr = appendCapped(stderr, remErr);
        feedLines(remErr);
      }
      flushLineBuf();
      const result = { code: typeof code === 'number' ? code : -1, stdout, stderr };
      if (timedOut) result.timedOut = true;
      if (aborted) result.aborted = true;
      resolve(result);
    };

    const onAbort = () => {
      aborted = true;
      stderr += (stderr ? '\n' : '') + 'Operação cancelada pelo usuário.';
      killChild();
      finish(-2);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    if (timeoutMs && timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        stderr += (stderr ? '\n' : '') + `Tempo limite excedido (${timeoutMs} ms).`;
        killChild();
        finish(-1);
      }, timeoutMs);
    }

    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        const str = stdoutDecoder.write(chunk);
        stdout = appendCapped(stdout, str);
        feedLines(str);
      });
    }

    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        const str = decodeStderrChunk(chunk);
        stderr = appendCapped(stderr, str);
        feedLines(str);
      });
    }

    child.on('error', (err) => {
      stderr += (stderr ? '\n' : '') + (err && err.message ? err.message : String(err));
      finish(-1);
    });

    child.on('close', (code) => {
      finish(code === null ? -1 : code);
    });
  });
}

/**
 * Executa um script PowerShell via arquivo temporário .ps1 com BOM UTF-8
 * (evitando problemas de acentuação/escape de linha de comando) e remove o arquivo no finally.
 * @param {string} script
 * @param {{ timeoutMs?: number, onLine?: (line: string) => void, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ code: number, stdout: string, stderr: string, timedOut?: boolean, aborted?: boolean }>}
 */
async function runPowerShell(script, opts = {}) {
  const token = crypto.randomBytes(8).toString('hex');
  const tempFile = path.join(os.tmpdir(), `pulsecontrol_${process.pid}_${token}.ps1`);
  const header = [
    '[Console]::InputEncoding = [System.Text.Encoding]::UTF8',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$OutputEncoding = [System.Text.Encoding]::UTF8',
    '',
  ].join('\r\n');

  const fullScript = '\uFEFF' + header + String(script || '');

  try {
    fs.writeFileSync(tempFile, fullScript, { encoding: 'utf8' });
    return await runCommand(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-NoLogo',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        tempFile,
      ],
      opts
    );
  } finally {
    try {
      if (fs.existsSync(tempFile)) {
        fs.unlinkSync(tempFile);
      }
    } catch (_) {
      // ignora falha ao remover temporário
    }
  }
}

/**
 * Executa um script PowerShell que produz JSON na saída padrão e faz o parse com segurança.
 * @param {string} script
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [opts]
 * @returns {Promise<any>}
 */
async function runPowerShellJson(script, opts = {}) {
  const res = await runPowerShell(script, opts);
  const cleaned = String(res.stdout || '').replace(/^\uFEFF/, '').trim();

  if (!cleaned) {
    if (res.code !== 0) {
      throw new Error(res.stderr.trim() || `PowerShell falhou com código ${res.code}`);
    }
    return null;
  }

  try {
    return JSON.parse(cleaned);
  } catch (_) {
    // Tenta extrair o bloco JSON principal caso haja linhas de aviso antes/depois
    const firstObj = cleaned.indexOf('{');
    const firstArr = cleaned.indexOf('[');
    let start = -1;
    let end = -1;

    if (firstObj !== -1 && (firstArr === -1 || firstObj < firstArr)) {
      start = firstObj;
      end = cleaned.lastIndexOf('}');
    } else if (firstArr !== -1) {
      start = firstArr;
      end = cleaned.lastIndexOf(']');
    }

    if (start !== -1 && end > start) {
      const slice = cleaned.slice(start, end + 1);
      try {
        return JSON.parse(slice);
      } catch (innerErr) {
        throw new Error(`Falha ao interpretar JSON do PowerShell: ${innerErr.message}`);
      }
    }

    throw new Error(
      `Saída inválida do PowerShell (código ${res.code}): ${(res.stderr || cleaned).slice(0, 300)}`
    );
  }
}

/**
 * Verifica se o processo atual possui privilégios de Administrador no Windows (resultado em cache).
 * @returns {Promise<boolean>}
 */
async function isAdmin() {
  if (cachedAdmin !== null) return cachedAdmin;

  // Tentativa rápida nativa via fltmc.exe (retorna 0 somente com elevação)
  const fast = await runCommand('fltmc.exe', [], { timeoutMs: 4000 });
  if (fast.code === 0) {
    cachedAdmin = true;
    return true;
  }

  // Fallback definitivo via .NET WindowsPrincipal
  const ps = await runPowerShell(
    '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
    { timeoutMs: 8000 }
  );
  cachedAdmin = /\bTrue\b/i.test(ps.stdout || '');
  return cachedAdmin;
}

/**
 * Relança o aplicativo (ou executável informado) com elevação UAC (Administrador).
 * @param {string} [exePath]
 * @param {string[]} [args]
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
async function relaunchAsAdmin(exePath, args) {
  const targetExe = exePath || process.execPath;
  const targetArgs = Array.isArray(args) ? args : process.argv.slice(1);

  let script;
  if (targetArgs.length > 0) {
    const argArray = targetArgs.map((a) => psQuote(a)).join(', ');
    script = `Start-Process -FilePath ${psQuote(targetExe)} -ArgumentList @(${argArray}) -Verb RunAs`;
  } else {
    script = `Start-Process -FilePath ${psQuote(targetExe)} -Verb RunAs`;
  }

  const res = await runPowerShell(script, { timeoutMs: 15000 });
  if (res.code === 0) {
    return { ok: true };
  }
  return {
    ok: false,
    error: (res.stderr || 'Não foi possível solicitar elevação de Administrador (UAC).').trim(),
  };
}

/**
 * Indica se uma string pode causar problemas de codepage/escape ao passar por reg.exe.
 * @param {string} str
 * @returns {boolean}
 */
function needsDotNetReg(str) {
  if (typeof str !== 'string') return false;
  // Caracteres não-ASCII, quebras de linha, aspas ou barra invertida no final
  return /[^\x20-\x7E]/.test(str) || str.includes('"') || str.endsWith('\\');
}

/**
 * Lê um valor do Registro (visão 64-bit).
 * @param {'HKLM'|'HKCU'|'HKU'} hive
 * @param {string} subkey
 * @param {string} name
 * @returns {Promise<{ exists: boolean, type: string|null, value: any }>}
 */
async function regGet(hive, subkey, name) {
  const normHive = normalizeHive(hive);
  const cleanSubkey = String(subkey || '').replace(/^\\+|\\+$/g, '');
  const valName = name == null ? '' : String(name);
  const isDefault = valName === '' || valName === '(Default)';

  // Para valor padrão ou caminhos com caracteres especiais, usa .NET Registry64 (100% preciso e independente de idioma)
  if (isDefault || needsDotNetReg(cleanSubkey) || needsDotNetReg(valName)) {
    return regGetDotNet(normHive, cleanSubkey, isDefault ? '' : valName);
  }

  const fullKey = `${normHive}\\${cleanSubkey}`;
  const res = await runCommand('reg.exe', ['query', fullKey, '/v', valName, '/reg:64'], {
    timeoutMs: 8000,
  });

  if (res.code !== 0) {
    return { exists: false, type: null, value: null };
  }

  const lines = String(res.stdout || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const match = rawLine.match(/^\s+(.+?)\s{4}(REG_[A-Z0-9_]+)\s{4}(.*)$/);
    if (!match) continue;
    const foundName = match[1];
    const regType = match[2];
    const rawVal = match[3];
    if (foundName.toLowerCase() !== valName.toLowerCase()) continue;

    if (regType === 'REG_DWORD') {
      const parsed = parseInt(rawVal.trim(), rawVal.trim().startsWith('0x') ? 16 : 10);
      return { exists: true, type: regType, value: Number.isNaN(parsed) ? 0 : (parsed >>> 0) };
    }
    if (regType === 'REG_QWORD') {
      const t = rawVal.trim();
      const big = BigInt(t.startsWith('0x') || t.startsWith('0X') ? t : t);
      const val = big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big.toString();
      return { exists: true, type: regType, value: val };
    }
    if (regType === 'REG_BINARY') {
      return { exists: true, type: regType, value: rawVal.trim().toUpperCase() };
    }
    return { exists: true, type: regType, value: rawVal };
  }

  return { exists: false, type: null, value: null };
}

/**
 * Leitura de Registro 64-bit via .NET RegistryKey (suporte completo a Unicode e valor padrão).
 * @param {'HKLM'|'HKCU'|'HKU'|'HKCR'|'HKCC'} hive
 * @param {string} subkey
 * @param {string} name
 * @returns {Promise<{ exists: boolean, type: string|null, value: any }>}
 */
async function regGetDotNet(hive, subkey, name) {
  const dnHive = hiveToDotNet(hive);
  const script = `
$ErrorActionPreference = 'Stop'
$base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::${dnHive}, [Microsoft.Win32.RegistryView]::Registry64)
try {
  $k = $base.OpenSubKey(${psQuote(subkey)}, $false)
  if ($null -eq $k) {
    @{ exists = $false; type = $null; value = $null } | ConvertTo-Json -Compress
    exit 0
  }
  try {
    $val = $k.GetValue(${psQuote(name)}, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    if ($null -eq $val) {
      @{ exists = $false; type = $null; value = $null } | ConvertTo-Json -Compress
      exit 0
    }
    $kind = $k.GetValueKind(${psQuote(name)})
    $typeMap = @{
      'DWord' = 'REG_DWORD'
      'QWord' = 'REG_QWORD'
      'String' = 'REG_SZ'
      'ExpandString' = 'REG_EXPAND_SZ'
      'Binary' = 'REG_BINARY'
      'MultiString' = 'REG_MULTI_SZ'
    }
    $regType = $typeMap[$kind.ToString()]
    if ($kind -eq [Microsoft.Win32.RegistryValueKind]::DWord) {
      $u = [BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$val), 0)
      $outVal = $u
    } elseif ($kind -eq [Microsoft.Win32.RegistryValueKind]::Binary) {
      $outVal = ([BitConverter]::ToString([byte[]]$val)).Replace('-', '')
    } else {
      $outVal = $val
    }
    @{ exists = $true; type = $regType; value = $outVal } | ConvertTo-Json -Compress
  } finally {
    $k.Close()
  }
} finally {
  $base.Close()
}
`;
  try {
    const parsed = await runPowerShellJson(script, { timeoutMs: 10000 });
    return parsed || { exists: false, type: null, value: null };
  } catch (_) {
    return { exists: false, type: null, value: null };
  }
}

/**
 * Grava um valor no Registro (visão 64-bit), criando a subchave se necessário.
 * @param {'HKLM'|'HKCU'|'HKU'} hive
 * @param {string} subkey
 * @param {string} name
 * @param {'REG_DWORD'|'REG_QWORD'|'REG_SZ'|'REG_EXPAND_SZ'|'REG_BINARY'} type
 * @param {any} value
 * @returns {Promise<void>}
 */
async function regSet(hive, subkey, name, type, value) {
  const normHive = normalizeHive(hive);
  const cleanSubkey = String(subkey || '').replace(/^\\+|\\+$/g, '');
  const valName = name == null ? '' : String(name);
  const isDefault = valName === '' || valName === '(Default)';
  const regType = String(type || 'REG_SZ').toUpperCase();

  let formattedVal = '';
  if (regType === 'REG_DWORD') {
    const num = typeof value === 'string' && value.trim().startsWith('0x')
      ? parseInt(value.trim(), 16) >>> 0
      : (Number(value) >>> 0);
    formattedVal = String(num);
  } else if (regType === 'REG_QWORD') {
    formattedVal = String(value);
  } else if (regType === 'REG_BINARY') {
    formattedVal = String(value || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  } else {
    formattedVal = String(value == null ? '' : value);
  }

  // Se houver caracteres especiais/Unicode ou REG_MULTI_SZ, escreve via .NET Registry64
  if (
    needsDotNetReg(cleanSubkey) ||
    needsDotNetReg(valName) ||
    (regType !== 'REG_DWORD' && regType !== 'REG_QWORD' && regType !== 'REG_BINARY' && needsDotNetReg(formattedVal)) ||
    regType === 'REG_MULTI_SZ'
  ) {
    await regSetDotNet(normHive, cleanSubkey, isDefault ? '' : valName, regType, value);
    return;
  }

  const fullKey = `${normHive}\\${cleanSubkey}`;
  const args = ['add', fullKey];
  if (isDefault) {
    args.push('/ve');
  } else {
    args.push('/v', valName);
  }
  args.push('/t', regType, '/d', formattedVal, '/f', '/reg:64');

  const res = await runCommand('reg.exe', args, { timeoutMs: 10000 });
  if (res.code !== 0) {
    throw new Error(
      `Falha ao gravar registro ${fullKey}\\${isDefault ? '(Padrão)' : valName}: ${(res.stderr || res.stdout || `código ${res.code}`).trim()}`
    );
  }
}

/**
 * Gravação no Registro 64-bit via .NET RegistryKey.
 */
async function regSetDotNet(hive, subkey, name, regType, value) {
  const dnHive = hiveToDotNet(hive);
  let valueExpr;
  let kindExpr;

  if (regType === 'REG_DWORD') {
    const u32 = (Number(value) >>> 0);
    const i32 = u32 > 0x7fffffff ? u32 - 0x100000000 : u32;
    valueExpr = `[int](${i32})`;
    kindExpr = '[Microsoft.Win32.RegistryValueKind]::DWord';
  } else if (regType === 'REG_QWORD') {
    valueExpr = `[long](${String(value)})`;
    kindExpr = '[Microsoft.Win32.RegistryValueKind]::QWord';
  } else if (regType === 'REG_BINARY') {
    const hex = String(value || '').replace(/[^0-9a-fA-F]/g, '');
    const bytes = [];
    for (let i = 0; i < hex.length; i += 2) {
      bytes.push(`0x${hex.slice(i, i + 2)}`);
    }
    valueExpr = bytes.length ? `[byte[]]@(${bytes.join(',')})` : '[byte[]]@()';
    kindExpr = '[Microsoft.Win32.RegistryValueKind]::Binary';
  } else if (regType === 'REG_EXPAND_SZ') {
    valueExpr = psQuote(String(value == null ? '' : value));
    kindExpr = '[Microsoft.Win32.RegistryValueKind]::ExpandString';
  } else if (regType === 'REG_MULTI_SZ') {
    const arr = Array.isArray(value) ? value : [String(value == null ? '' : value)];
    valueExpr = `[string[]]@(${arr.map((s) => psQuote(s)).join(',')})`;
    kindExpr = '[Microsoft.Win32.RegistryValueKind]::MultiString';
  } else {
    valueExpr = psQuote(String(value == null ? '' : value));
    kindExpr = '[Microsoft.Win32.RegistryValueKind]::String';
  }

  const script = `
$ErrorActionPreference = 'Stop'
$base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::${dnHive}, [Microsoft.Win32.RegistryView]::Registry64)
try {
  $k = $base.CreateSubKey(${psQuote(subkey)}, $true)
  if ($null -eq $k) { throw 'Não foi possível abrir ou criar a subchave de registro.' }
  try {
    $k.SetValue(${psQuote(name)}, ${valueExpr}, ${kindExpr})
  } finally {
    $k.Close()
  }
} finally {
  $base.Close()
}
`;
  const res = await runPowerShell(script, { timeoutMs: 10000 });
  if (res.code !== 0) {
    throw new Error(
      `Falha ao gravar registro ${hive}\\${subkey}\\${name || '(Padrão)'}: ${(res.stderr || res.stdout).trim()}`
    );
  }
}

/**
 * Remove um valor do Registro (visão 64-bit). Não lança erro se a chave/valor já não existir.
 * @param {'HKLM'|'HKCU'|'HKU'} hive
 * @param {string} subkey
 * @param {string} name
 * @returns {Promise<void>}
 */
async function regDelete(hive, subkey, name) {
  const normHive = normalizeHive(hive);
  const cleanSubkey = String(subkey || '').replace(/^\\+|\\+$/g, '');
  const valName = name == null ? '' : String(name);
  const isDefault = valName === '' || valName === '(Default)';
  const fullKey = `${normHive}\\${cleanSubkey}`;

  const args = ['delete', fullKey];
  if (isDefault) {
    args.push('/ve');
  } else {
    args.push('/v', valName);
  }
  args.push('/f', '/reg:64');

  const res = await runCommand('reg.exe', args, { timeoutMs: 8000 });
  if (res.code === 0) return;

  // Verifica de forma independente de idioma se o valor ainda existe
  const check = await regGet(normHive, cleanSubkey, valName);
  if (!check.exists) return;

  throw new Error(
    `Falha ao remover valor de registro ${fullKey}\\${valName}: ${(res.stderr || res.stdout).trim()}`
  );
}

/**
 * Remove uma subchave inteira do Registro (visão 64-bit). Não lança erro se a chave não existir.
 * @param {'HKLM'|'HKCU'|'HKU'} hive
 * @param {string} subkey
 * @returns {Promise<void>}
 */
async function regDeleteKey(hive, subkey) {
  const normHive = normalizeHive(hive);
  const cleanSubkey = String(subkey || '').replace(/^\\+|\\+$/g, '');
  const fullKey = `${normHive}\\${cleanSubkey}`;

  const res = await runCommand('reg.exe', ['delete', fullKey, '/f', '/reg:64'], {
    timeoutMs: 8000,
  });
  if (res.code === 0) return;

  const exists = await regKeyExists(normHive, cleanSubkey);
  if (!exists) return;

  throw new Error(
    `Falha ao remover chave de registro ${fullKey}: ${(res.stderr || res.stdout).trim()}`
  );
}

/**
 * Verifica se uma subchave do Registro existe (visão 64-bit).
 * @param {'HKLM'|'HKCU'|'HKU'} hive
 * @param {string} subkey
 * @returns {Promise<boolean>}
 */
async function regKeyExists(hive, subkey) {
  const normHive = normalizeHive(hive);
  const cleanSubkey = String(subkey || '').replace(/^\\+|\\+$/g, '');
  const fullKey = `${normHive}\\${cleanSubkey}`;
  const res = await runCommand('reg.exe', ['query', fullKey, '/ve', '/reg:64'], {
    timeoutMs: 8000,
  });
  return res.code === 0;
}

/**
 * Captura um snapshot completo de um valor de Registro para posterior restauração.
 * @param {'HKLM'|'HKCU'|'HKU'} hive
 * @param {string} subkey
 * @param {string} name
 * @returns {Promise<{ hive: string, subkey: string, name: string, exists: boolean, type: string|null, value: any }>}
 */
async function regSnapshot(hive, subkey, name) {
  const normHive = normalizeHive(hive);
  const cleanSubkey = String(subkey || '').replace(/^\\+|\\+$/g, '');
  const valName = name == null ? '' : String(name);
  const state = await regGet(normHive, cleanSubkey, valName);
  return {
    hive: normHive,
    subkey: cleanSubkey,
    name: valName,
    exists: state.exists,
    type: state.type,
    value: state.value,
  };
}

/**
 * Restaura um valor de Registro a partir de um snapshot previamente capturado.
 * @param {{ hive: string, subkey: string, name: string, exists: boolean, type: string|null, value: any }} snapshot
 * @returns {Promise<void>}
 */
async function regRestore(snapshot) {
  if (!snapshot || !snapshot.hive || !snapshot.subkey) {
    throw new Error('Snapshot de registro inválido.');
  }
  if (snapshot.exists && snapshot.type) {
    await regSet(snapshot.hive, snapshot.subkey, snapshot.name, snapshot.type, snapshot.value);
  } else {
    await regDelete(snapshot.hive, snapshot.subkey, snapshot.name);
  }
}

/**
 * Cria um Ponto de Restauração do Sistema Windows.
 * Requer privilégios de Administrador.
 * @param {string} [description]
 * @returns {Promise<{ ok: boolean, output: string }>}
 */
async function createRestorePoint(description = 'PulseControl - Ponto de Restauração') {
  const admin = await isAdmin();
  if (!admin) {
    return {
      ok: false,
      output: 'Permissão negada: é necessário executar o PulseControl como Administrador para criar um Ponto de Restauração.',
    };
  }

  const desc = String(description || 'PulseControl - Ponto de Restauração').slice(0, 200);
  const script = `
$ErrorActionPreference = 'Stop'
try {
  $sysDrive = $env:SystemDrive
  if (-not $sysDrive) { $sysDrive = 'C:' }
  try {
    Enable-ComputerRestore -Drive "$sysDrive\\" -ErrorAction SilentlyContinue
  } catch {}
  $srKey = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\SystemRestore'
  $prevFreq = $null
  $hadFreq = $false
  if (Test-Path $srKey) {
    $prop = Get-ItemProperty -Path $srKey -Name 'SystemRestorePointCreationFrequency' -ErrorAction SilentlyContinue
    if ($null -ne $prop) {
      $hadFreq = $true
      $prevFreq = $prop.SystemRestorePointCreationFrequency
    }
    Set-ItemProperty -Path $srKey -Name 'SystemRestorePointCreationFrequency' -Value 0 -Type DWord -ErrorAction SilentlyContinue
  }
  try {
    Checkpoint-Computer -Description ${psQuote(desc)} -RestorePointType 'MODIFY_SETTINGS' -ErrorAction Stop
    Write-Output "Ponto de Restauração criado com sucesso: ${desc.replace(/"/g, "'")}"
  } finally {
    if (Test-Path $srKey) {
      if ($hadFreq) {
        Set-ItemProperty -Path $srKey -Name 'SystemRestorePointCreationFrequency' -Value $prevFreq -Type DWord -ErrorAction SilentlyContinue
      } else {
        Remove-ItemProperty -Path $srKey -Name 'SystemRestorePointCreationFrequency' -ErrorAction SilentlyContinue
      }
    }
  }
} catch {
  Write-Error $_.Exception.Message
  exit 1
}
`;

  const res = await runPowerShell(script, { timeoutMs: 60000 });
  if (res.code === 0) {
    return {
      ok: true,
      output: (res.stdout || `Ponto de Restauração criado com sucesso: ${desc}`).trim(),
    };
  }
  return {
    ok: false,
    output: (res.stderr || res.stdout || 'Não foi possível criar o Ponto de Restauração.').trim(),
  };
}

module.exports = {
  getDataDir,
  isAdmin,
  relaunchAsAdmin,
  runCommand,
  runPowerShell,
  runPowerShellJson,
  regGet,
  regSet,
  regDelete,
  regDeleteKey,
  regKeyExists,
  regSnapshot,
  regRestore,
  createRestorePoint,
  humanSize,
  expandEnv,
  // Helpers úteis para módulos internos
  normalizeHive,
  psQuote,
};
