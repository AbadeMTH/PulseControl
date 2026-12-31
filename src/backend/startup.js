'use strict';

const fs = require('fs');
const path = require('path');
const winutil = require('./winutil');
const history = require('./history');

/**
 * Mapeamento das fontes de inicialização do Windows e suas respectivas chaves StartupApproved.
 */
const STARTUP_SOURCES = [
  {
    key: 'hkcu_run',
    source: 'Registro (Usuário)',
    hive: 'HKCU',
    regPath: 'Software\\Microsoft\\Windows\\CurrentVersion\\Run',
    approvedHive: 'HKCU',
    approvedPath:
      'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run',
    isFolder: false,
  },
  {
    key: 'hklm_run',
    source: 'Registro (Sistema 64-bit)',
    hive: 'HKLM',
    regPath: 'Software\\Microsoft\\Windows\\CurrentVersion\\Run',
    approvedHive: 'HKLM',
    approvedPath:
      'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run',
    isFolder: false,
  },
  {
    key: 'hklm_run32',
    source: 'Registro (Sistema 32-bit)',
    hive: 'HKLM',
    regPath: 'Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run',
    approvedHive: 'HKLM',
    approvedPath:
      'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run32',
    isFolder: false,
  },
  {
    key: 'user_folder',
    source: 'Pasta Inicializar (Usuário)',
    hive: 'HKCU',
    regPath: '',
    folderEnv: '%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup',
    approvedHive: 'HKCU',
    approvedPath:
      'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder',
    isFolder: true,
  },
  {
    key: 'common_folder',
    source: 'Pasta Inicializar (Todos os Usuários)',
    hive: 'HKLM',
    regPath: '',
    folderEnv: '%ProgramData%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup',
    approvedHive: 'HKLM',
    approvedPath:
      'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder',
    isFolder: true,
  },
];

/**
 * Interpreta o valor binário de 12 bytes em StartupApproved.
 * Ausência de valor => habilitado.
 * Primeiro byte par (0x02, 0x06, 0x00) => habilitado; ímpar (0x03, 0x01, 0x07) => desabilitado.
 */
function parseApprovedEnabled(hexOrBytes) {
  if (!hexOrBytes) return true;

  if (Array.isArray(hexOrBytes) && hexOrBytes.length > 0) {
    const firstByte = Number(hexOrBytes[0]);
    if (!Number.isFinite(firstByte)) return true;
    return (firstByte & 1) === 0;
  }

  if (typeof hexOrBytes === 'string' && hexOrBytes.length >= 2) {
    const cleaned = hexOrBytes.replace(/[^0-9a-fA-F]/g, '');
    if (cleaned.length < 2) return true;
    const firstByte = parseInt(cleaned.slice(0, 2), 16);
    if (!Number.isFinite(firstByte)) return true;
    return (firstByte & 1) === 0;
  }

  return true;
}

/**
 * Gera os 12 bytes em hexadecimal (24 chars) para REG_BINARY em StartupApproved:
 * - Habilitado:  02 00 00 00 00 00 00 00 00 00 00 00
 * - Desabilitado: 03 00 00 00 + FILETIME (8 bytes little-endian)
 */
function buildApprovedBinaryHex(enabled) {
  if (enabled) {
    return '020000000000000000000000';
  }
  const buf = Buffer.alloc(12, 0);
  buf.writeUInt32LE(3, 0);
  // Windows FILETIME: intervalos de 100ns desde 01/01/1601 UTC
  const filetime = (BigInt(Date.now()) + 11644473600000n) * 10000n;
  buf.writeBigUInt64LE(filetime, 4);
  return buf.toString('hex').toUpperCase();
}

/**
 * Lista todos os itens de inicialização do Windows (HKCU Run, HKLM Run, WOW6432Node Run e Pastas Startup),
 * verificando o estado habilitado/desabilitado via Explorer\StartupApproved.
 */
async function listStartupItems() {
  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'

function Read-RegValues([string]$path, [bool]$stringsOnly = $false) {
  $dict = @{}
  if (-not (Test-Path -LiteralPath $path)) { return $dict }
  $item = Get-Item -LiteralPath $path
  if (-not $item) { return $dict }
  foreach ($valName in $item.GetValueNames()) {
    if ([string]::IsNullOrEmpty($valName)) { continue }
    if ($stringsOnly) {
      $kind = $item.GetValueKind($valName)
      if ($kind -ne [Microsoft.Win32.RegistryValueKind]::String -and $kind -ne [Microsoft.Win32.RegistryValueKind]::ExpandString) {
        continue
      }
    }
    $val = $item.GetValue($valName, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    if ($val -is [byte[]]) {
      $dict[$valName] = [System.BitConverter]::ToString($val).Replace('-', '')
    } else {
      $dict[$valName] = [string]$val
    }
  }
  return $dict
}

$result = [PSCustomObject]@{
  hkcu_run           = Read-RegValues 'Registry::HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' $true
  hklm_run           = Read-RegValues 'Registry::HKEY_LOCAL_MACHINE\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' $true
  hklm_run32         = Read-RegValues 'Registry::HKEY_LOCAL_MACHINE\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run' $true
  app_hkcu_run       = Read-RegValues 'Registry::HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
  app_hklm_run       = Read-RegValues 'Registry::HKEY_LOCAL_MACHINE\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
  app_hklm_run32     = Read-RegValues 'Registry::HKEY_LOCAL_MACHINE\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run32'
  app_hkcu_folder    = Read-RegValues 'Registry::HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder'
  app_hklm_folder    = Read-RegValues 'Registry::HKEY_LOCAL_MACHINE\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder'
}

$result | ConvertTo-Json -Depth 4 -Compress
`;

  const regData = (await winutil.runPowerShellJson(psScript, { timeoutMs: 12000 })) || {};

  function findApprovedHex(approvedMap, entryName) {
    if (!approvedMap || typeof approvedMap !== 'object') return null;
    if (Object.prototype.hasOwnProperty.call(approvedMap, entryName)) {
      return approvedMap[entryName];
    }
    const lower = entryName.toLowerCase();
    for (const k of Object.keys(approvedMap)) {
      if (k.toLowerCase() === lower) {
        return approvedMap[k];
      }
    }
    return null;
  }

  const approvedBySource = {
    hkcu_run: regData.app_hkcu_run || {},
    hklm_run: regData.app_hklm_run || {},
    hklm_run32: regData.app_hklm_run32 || {},
    user_folder: regData.app_hkcu_folder || {},
    common_folder: regData.app_hklm_folder || {},
  };

  const items = [];

  for (const src of STARTUP_SOURCES) {
    const approvedMap = approvedBySource[src.key] || {};

    if (!src.isFolder) {
      const entries = regData[src.key] || {};
      for (const [name, command] of Object.entries(entries)) {
        const hex = findApprovedHex(approvedMap, name);
        items.push({
          id: `${src.key}::${name}`,
          name,
          command: String(command || ''),
          source: src.source,
          hive: src.hive,
          regPath: src.regPath,
          approvedHive: src.approvedHive,
          approvedPath: src.approvedPath,
          enabled: parseApprovedEnabled(hex),
          isFolder: false,
        });
      }
    } else {
      let folderPath = winutil.expandEnv(src.folderEnv);
      if (folderPath.includes('%ProgramData%')) {
        folderPath = folderPath.replace(/%ProgramData%/gi, 'C:\\ProgramData');
      }
      if (folderPath && fs.existsSync(folderPath)) {
        let files = [];
        try {
          files = fs.readdirSync(folderPath);
        } catch {
          files = [];
        }

        for (const fileName of files) {
          if (fileName.toLowerCase() === 'desktop.ini') continue;
          const fullPath = path.join(folderPath, fileName);
          try {
            const st = fs.lstatSync(fullPath);
            if (st.isDirectory()) continue;
          } catch {
            continue;
          }

          const hex = findApprovedHex(approvedMap, fileName);
          items.push({
            id: `${src.key}::${fileName}`,
            name: fileName,
            command: fullPath,
            source: src.source,
            hive: src.hive,
            regPath: folderPath,
            approvedHive: src.approvedHive,
            approvedPath: src.approvedPath,
            enabled: parseApprovedEnabled(hex),
            isFolder: true,
          });
        }
      }
    }
  }

  items.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  return items;
}

const ALLOWED_APPROVED_PATHS = new Set([
  'software\\microsoft\\windows\\currentversion\\explorer\\startupapproved\\run',
  'software\\microsoft\\windows\\currentversion\\explorer\\startupapproved\\run32',
  'software\\microsoft\\windows\\currentversion\\explorer\\startupapproved\\startupfolder',
]);

/**
 * Habilita ou desabilita um item de inicialização escrevendo o valor REG_BINARY de 12 bytes
 * em Explorer\StartupApproved\{Run,Run32,StartupFolder} e registrando snapshot no histórico.
 */
async function setStartupEnabled(item, enabled, opts = {}) {
  if (!item || !item.name || !item.approvedHive || !item.approvedPath) {
    return {
      ok: false,
      enabled: Boolean(item && item.enabled),
      message: 'Item de inicialização inválido.',
    };
  }

  const targetEnabled = Boolean(enabled);
  const dryRun = Boolean((opts && opts.dryRun) || item.dryRun);
  const validHives = new Set(['HKCU', 'HKLM', 'HKU']);
  if (!validHives.has(item.approvedHive)) {
    return {
      ok: false,
      enabled: Boolean(item.enabled),
      message: 'Hive de registro inválida para item de inicialização.',
    };
  }

  const normApprovedPath = String(item.approvedPath).replace(/^\\+|\\+$/g, '').toLowerCase();
  if (!ALLOWED_APPROVED_PATHS.has(normApprovedPath)) {
    return {
      ok: false,
      enabled: Boolean(item.enabled),
      message: 'Caminho StartupApproved não permitido.',
    };
  }

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      enabled: targetEnabled,
      message: `[Simulação] ${targetEnabled ? 'Ativaria' : 'Desativaria'} "${item.name}" na inicialização.`,
    };
  }

  if (item.approvedHive === 'HKLM') {
    const admin = await winutil.isAdmin();
    if (!admin) {
      return {
        ok: false,
        enabled: Boolean(item.enabled),
        message:
          'Permissão de administrador necessária para alterar itens de inicialização do sistema (HKLM).',
      };
    }
  }

  try {
    const snapshot = await winutil.regSnapshot(
      item.approvedHive,
      item.approvedPath,
      item.name
    );

    const binaryHex = buildApprovedBinaryHex(targetEnabled);
    await winutil.regSet(
      item.approvedHive,
      item.approvedPath,
      item.name,
      'REG_BINARY',
      binaryHex
    );

    try {
      history.recordChange({
        kind: 'startup',
        title: `${targetEnabled ? 'Ativar' : 'Desativar'} inicialização: ${item.name}`,
        category: 'inicializacao',
        ops: [{ type: 'regRestore', snapshot }],
        reversible: true,
      });
    } catch {
      // Falha no log de histórico não anula a operação já aplicada
    }

    return {
      ok: true,
      enabled: targetEnabled,
      message: targetEnabled
        ? `"${item.name}" ativado na inicialização do Windows.`
        : `"${item.name}" desativado na inicialização do Windows.`,
    };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    return {
      ok: false,
      enabled: Boolean(item.enabled),
      message: `Não foi possível alterar "${item.name}": ${msg}`,
    };
  }
}

module.exports = {
  buildApprovedBinaryHex,
  parseApprovedEnabled,
  listStartupItems,
  setStartupEnabled,
};
