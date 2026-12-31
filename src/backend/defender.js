'use strict';

const path = require('path');
const winutil = require('./winutil');

function normalizeDirPath(p) {
  if (!p || typeof p !== 'string') return '';
  return path.resolve(p).replace(/[\\\/]+$/, '');
}

const THIRD_PARTY_AV_GUIDES = [
  {
    id: 'kaspersky',
    match: /kaspersky/i,
    name: 'Kaspersky',
    steps: [
      'Abra o Kaspersky → Configurações (engrenagem) → Configurações de Segurança → Ameaças e Exclusões → Gerenciar exclusões.',
      'Clique em "Adicionar" e selecione a pasta do PulseControl (marque "Incluir subpastas").',
      'Em "Aplicativos confiáveis", adicione o executável PulseControl.exe e marque "Não verificar tráfego / atividade do aplicativo".',
    ],
  },
  {
    id: 'avast_avg',
    match: /avast|avg/i,
    name: 'Avast / AVG',
    steps: [
      'Abra o Avast/AVG → Menu → Configurações → Geral → Exceções.',
      'Clique em "Adicionar exceção", cole o caminho da pasta do PulseControl e confirme.',
      'Se o Módulo Comportamental bloquear ajustes de registro, adicione também PulseControl.exe como exceção.',
    ],
  },
  {
    id: 'norton',
    match: /norton|symantec/i,
    name: 'Norton',
    steps: [
      'Abra o Norton → Configurações → Antivírus → Verificações e riscos → Exclusões / Riscos baixos.',
      'Em "Itens a excluir das verificações" e "Itens a excluir da detecção do Auto-Protect/SONAR", clique em Configurar e adicione a pasta do PulseControl.',
    ],
  },
  {
    id: 'eset',
    match: /eset|nod32/i,
    name: 'ESET',
    steps: [
      'Abra o ESET → Configuração avançada (F5) → Mecanismo de detecção → Exclusões → Exclusões de desempenho.',
      'Adicione a pasta do PulseControl com barra invertida e asterisco no final (ex.: C:\\...\\PulseControl\\*).',
    ],
  },
  {
    id: 'mcafee',
    match: /mcafee/i,
    name: 'McAfee',
    steps: [
      'Abra o McAfee → Minha Proteção → Verificação em Tempo Real → Arquivos excluídos.',
      'Clique em "Adicionar arquivo" e selecione PulseControl.exe na pasta de instalação.',
    ],
  },
  {
    id: 'bitdefender',
    match: /bitdefender/i,
    name: 'Bitdefender',
    steps: [
      'Abra o Bitdefender → Proteção → Antivírus → Abrir → Configurações → Gerenciar exceções.',
      'Clique em "+ Adicionar uma exceção", informe a pasta do PulseControl e habilite Antivírus e Advanced Threat Defense.',
    ],
  },
  {
    id: 'malwarebytes',
    match: /malwarebytes/i,
    name: 'Malwarebytes',
    steps: [
      'Abra o Malwarebytes → Configurações → Lista de permissões → Adicionar → Permitir um arquivo ou pasta.',
      'Selecione a pasta do PulseControl e marque "Excluir de todas as detecções".',
    ],
  },
];

function matchAvGuides(avNames) {
  const matched = [];
  const seen = new Set();
  for (const name of avNames || []) {
    for (const guide of THIRD_PARTY_AV_GUIDES) {
      if (!seen.has(guide.id) && guide.match.test(String(name))) {
        seen.add(guide.id);
        matched.push({
          id: guide.id,
          name: guide.name,
          detectedAs: String(name),
          steps: guide.steps,
        });
      }
    }
  }
  return matched;
}

function resolveTargetPaths(opts = {}) {
  const defaultAppPath = path.resolve(__dirname, '..', '..');
  const rawPath = opts && opts.appPath ? opts.appPath : defaultAppPath;
  const norm = normalizeDirPath(rawPath);
  return norm ? [norm] : [];
}

/**
 * Verifica se as pastas do PulseControl estão na lista de exclusões do Windows Defender.
 * @param {{ appPath?: string, dataDir?: string }} [opts]
 * @returns {Promise<{ available: boolean, excluded: boolean, paths: string[], excludedPaths: string[], missingPaths: string[], requiresAdmin?: boolean, message?: string }>}
 */
async function getDefenderStatus(opts = {}) {
  const targetPaths = resolveTargetPaths(opts);

  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$avProducts = @()
try {
  $prods = @(Get-CimInstance -Namespace 'root/SecurityCenter2' -ClassName AntiVirusProduct -ErrorAction SilentlyContinue)
  foreach ($p in $prods) {
    if ($p.displayName) {
      $st = [int]$p.productState
      $enabled = (($st -band 0x1000) -ne 0) -or (($st -band 0x0010) -ne 0)
      $avProducts += [PSCustomObject]@{
        name    = [string]$p.displayName
        state   = $st
        enabled = [bool]$enabled
        exe     = [string]$p.pathToSignedProductExe
      }
    }
  }
} catch {}

$amServiceEnabled = $null
$realTimeEnabled = $null
$tamperProtected = $null
try {
  if (Get-Command Get-MpComputerStatus -ErrorAction SilentlyContinue) {
    $st = Get-MpComputerStatus -ErrorAction Stop
    $amServiceEnabled = [bool]$st.AMServiceEnabled
    $realTimeEnabled = [bool]$st.RealTimeProtectionEnabled
    $tamperProtected = [bool]$st.IsTamperProtected
  }
} catch {}

try {
  $cmd = Get-Command Get-MpPreference -ErrorAction SilentlyContinue
  if (-not $cmd) {
    [PSCustomObject]@{
      available = $false; exclusions = @(); reason = 'Windows Defender não está disponível neste sistema.'
      amServiceEnabled = $amServiceEnabled; realTimeEnabled = $realTimeEnabled; tamperProtected = $tamperProtected
      avProducts = $avProducts
    } | ConvertTo-Json -Depth 4 -Compress
    exit 0
  }
  $pref = Get-MpPreference -ErrorAction Stop
  $excl = @()
  if ($pref -and $pref.ExclusionPath) {
    $excl = @($pref.ExclusionPath | Where-Object { $_ } | ForEach-Object { [string]$_ })
  }
  [PSCustomObject]@{
    available = $true; exclusions = $excl; reason = ''
    amServiceEnabled = $amServiceEnabled; realTimeEnabled = $realTimeEnabled; tamperProtected = $tamperProtected
    avProducts = $avProducts
  } | ConvertTo-Json -Depth 4 -Compress
} catch {
  $msg = $_.Exception.Message
  [PSCustomObject]@{
    available = $false; exclusions = @(); reason = $msg
    amServiceEnabled = $amServiceEnabled; realTimeEnabled = $realTimeEnabled; tamperProtected = $tamperProtected
    avProducts = $avProducts
  } | ConvertTo-Json -Depth 4 -Compress
}
`;

  let data = null;
  try {
    data = await winutil.runPowerShellJson(script, { timeoutMs: 12000 });
  } catch (err) {
    return {
      available: false,
      excluded: false,
      paths: targetPaths,
      excludedPaths: [],
      missingPaths: targetPaths,
      thirdPartyAvs: [],
      avGuides: THIRD_PARTY_AV_GUIDES.map((g) => ({ id: g.id, name: g.name, steps: g.steps })),
      message: err && err.message ? err.message : 'Não foi possível consultar o Windows Defender.',
    };
  }

  const rawAvs = Array.isArray(data && data.avProducts)
    ? data.avProducts
    : data && data.avProducts
      ? [data.avProducts]
      : [];
  const thirdPartyAvs = rawAvs
    .filter((p) => p && p.name && !/windows defender|microsoft defender/i.test(p.name))
    .map((p) => ({ name: String(p.name), enabled: Boolean(p.enabled) }));
  const detectedGuides = matchAvGuides(thirdPartyAvs.map((a) => a.name));
  const avGuides =
    detectedGuides.length > 0
      ? detectedGuides
      : THIRD_PARTY_AV_GUIDES.map((g) => ({ id: g.id, name: g.name, steps: g.steps }));
  const defenderPassive =
    (data && data.realTimeEnabled === false && thirdPartyAvs.some((a) => a.enabled)) ||
    (data && data.amServiceEnabled === false && thirdPartyAvs.length > 0);
  const tamperProtected = Boolean(data && data.tamperProtected);

  if (!data || !data.available) {
    const reason = (data && data.reason) || 'Windows Defender indisponível ou gerenciado por outro antivírus.';
    const requiresAdmin = /access|denied|negado|permission|admin/i.test(reason);
    return {
      available: false,
      excluded: false,
      paths: targetPaths,
      excludedPaths: [],
      missingPaths: targetPaths,
      requiresAdmin,
      defenderPassive,
      tamperProtected,
      thirdPartyAvs,
      avGuides,
      message: requiresAdmin
        ? 'Execute o PulseControl como Administrador para consultar as exclusões do Windows Defender.'
        : reason,
    };
  }

  const rawExcl = Array.isArray(data.exclusions)
    ? data.exclusions
    : data.exclusions
      ? [data.exclusions]
      : [];

  const normalizedExcl = new Set(
    rawExcl
      .map((p) => normalizeDirPath(String(p || '')).toLowerCase())
      .filter(Boolean)
  );

  const excludedPaths = [];
  const missingPaths = [];

  for (const tp of targetPaths) {
    if (normalizedExcl.has(tp.toLowerCase())) {
      excludedPaths.push(tp);
    } else {
      missingPaths.push(tp);
    }
  }

  return {
    available: true,
    excluded: targetPaths.length > 0 && missingPaths.length === 0,
    paths: targetPaths,
    excludedPaths,
    missingPaths,
    defenderPassive,
    tamperProtected,
    thirdPartyAvs,
    avGuides,
    message:
      missingPaths.length === 0
        ? 'PulseControl já está na lista de exclusões do Windows Defender.'
        : defenderPassive && thirdPartyAvs.length > 0
          ? `Windows Defender está em modo passivo (antivírus ativo: ${thirdPartyAvs.map((a) => a.name).join(', ')}). Veja o guia abaixo para liberar o PulseControl no seu antivírus.`
          : 'PulseControl ainda não está totalmente excluído no Windows Defender.',
  };
}

/**
 * Adiciona as pastas do PulseControl às exclusões do Windows Defender (Add-MpPreference).
 * Requer privilégios de Administrador. Suporta dryRun.
 * @param {{ appPath?: string, dataDir?: string, dryRun?: boolean }} [opts]
 */
async function allowAppInDefender(opts = {}) {
  const dryRun = Boolean(opts && opts.dryRun);
  const targetPaths = resolveTargetPaths(opts);

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      excluded: false,
      paths: targetPaths,
      message: `[Simulação] Adicionaria ${targetPaths.length} pasta(s) às exclusões do Windows Defender: ${targetPaths.join(', ')}`,
    };
  }

  const admin = await winutil.isAdmin();
  if (!admin) {
    return {
      ok: false,
      requiresAdmin: true,
      excluded: false,
      paths: targetPaths,
      message: 'Permissão negada: execute o PulseControl como Administrador para adicionar exclusões no Windows Defender.',
    };
  }

  const quotedList = targetPaths.map((p) => winutil.psQuote(p)).join(', ');
  const script = `
$ErrorActionPreference = 'Stop'
$paths = @(${quotedList})
foreach ($p in $paths) {
  Add-MpPreference -ExclusionPath $p -ErrorAction Stop
}
Write-Output 'OK'
`;

  const res = await winutil.runPowerShell(script, { timeoutMs: 15000 });
  if (res.code !== 0) {
    return {
      ok: false,
      excluded: false,
      paths: targetPaths,
      message: `Não foi possível adicionar exclusão no Windows Defender: ${(res.stderr || res.stdout || `código ${res.code}`).trim()}`,
    };
  }

  const status = await getDefenderStatus(opts);
  return {
    ok: true,
    excluded: status.excluded,
    paths: targetPaths,
    excludedPaths: status.excludedPaths,
    missingPaths: status.missingPaths,
    message: 'Pastas do PulseControl adicionadas às exclusões do Windows Defender com sucesso.',
  };
}

/**
 * Remove as pastas do PulseControl das exclusões do Windows Defender (Remove-MpPreference).
 * 100% reversível. Requer privilégios de Administrador. Suporta dryRun.
 * @param {{ appPath?: string, dataDir?: string, dryRun?: boolean }} [opts]
 */
async function removeAppExclusion(opts = {}) {
  const dryRun = Boolean(opts && opts.dryRun);
  const targetPaths = resolveTargetPaths(opts);

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      excluded: false,
      paths: targetPaths,
      message: `[Simulação] Removeria ${targetPaths.length} pasta(s) das exclusões do Windows Defender: ${targetPaths.join(', ')}`,
    };
  }

  const admin = await winutil.isAdmin();
  if (!admin) {
    return {
      ok: false,
      requiresAdmin: true,
      excluded: true,
      paths: targetPaths,
      message: 'Permissão negada: execute o PulseControl como Administrador para remover exclusões do Windows Defender.',
    };
  }

  const quotedList = targetPaths.map((p) => winutil.psQuote(p)).join(', ');
  const script = `
$ErrorActionPreference = 'Stop'
$paths = @(${quotedList})
foreach ($p in $paths) {
  try {
    Remove-MpPreference -ExclusionPath $p -ErrorAction Stop
  } catch {
    if ($_.Exception.Message -notmatch 'not found|não encontrado|does not exist') {
      throw
    }
  }
}
Write-Output 'OK'
`;

  const res = await winutil.runPowerShell(script, { timeoutMs: 15000 });
  if (res.code !== 0) {
    return {
      ok: false,
      paths: targetPaths,
      message: `Não foi possível remover exclusão do Windows Defender: ${(res.stderr || res.stdout || `código ${res.code}`).trim()}`,
    };
  }

  const status = await getDefenderStatus(opts);
  return {
    ok: true,
    excluded: status.excluded,
    paths: targetPaths,
    excludedPaths: status.excludedPaths,
    missingPaths: status.missingPaths,
    message: 'Exclusões do PulseControl removidas do Windows Defender com sucesso.',
  };
}

const GENERIC_MOUSE_PATTERNS = [
  /^hid-compliant mouse$/i,
  /^mouse compat[ií]vel com hid$/i,
  /^usb input device$/i,
  /^dispositivo de entrada usb$/i,
  /^ps\/2 compatible mouse$/i,
  /^mouse compat[ií]vel com ps\/2$/i,
];

const GENERIC_KEYBOARD_PATTERNS = [
  /^hid keyboard device$/i,
  /^dispositivo de teclado hid$/i,
  /^standard ps\/2 keyboard$/i,
  /^teclado padr[aã]o ps\/2$/i,
  /^enhanced \(101- or 102-key\)$/i,
  /^aperfei[çc]oado \(101 ou 102 teclas\)$/i,
  /^usb input device$/i,
  /^dispositivo de entrada usb$/i,
];

function isGenericName(name, patterns) {
  const clean = String(name || '').trim();
  if (!clean) return true;
  return patterns.some((re) => re.test(clean));
}

function cleanDeviceList(rawList, genericPatterns, fallbackName) {
  const items = Array.isArray(rawList) ? rawList : rawList ? [rawList] : [];
  const dedup = new Map();

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || item.description || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (!dedup.has(key)) {
      dedup.set(key, {
        name,
        manufacturer: String(item.manufacturer || '').trim(),
        status: String(item.status || 'OK').trim(),
        pnpId: String(item.pnpId || '').trim(),
      });
    }
  }

  const all = Array.from(dedup.values());
  const rich = all.filter((d) => !isGenericName(d.name, genericPatterns));

  if (rich.length > 0) {
    return rich;
  }
  if (all.length > 0) {
    return all;
  }
  return [
    {
      name: fallbackName,
      manufacturer: '',
      status: 'OK',
      pnpId: '',
    },
  ];
}

/**
 * Consulta mouses e teclados conectados via Win32_PointingDevice e Win32_Keyboard
 * em uma única chamada PowerShell rápida.
 * @returns {Promise<{ mice: Array<{ name: string, manufacturer: string, status: string, pnpId: string }>, keyboards: Array<{ name: string, manufacturer: string, status: string, pnpId: string }> }>}
 */
async function getInputDevices() {
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$mice = @(Get-CimInstance -ClassName Win32_PointingDevice | ForEach-Object {
  [PSCustomObject]@{
    name         = if ($_.Name) { [string]$_.Name } else { [string]$_.Description }
    description  = [string]$_.Description
    manufacturer = [string]$_.Manufacturer
    status       = if ($_.Status) { [string]$_.Status } else { 'OK' }
    pnpId        = [string]$_.PNPDeviceID
  }
})
$keyboards = @(Get-CimInstance -ClassName Win32_Keyboard | ForEach-Object {
  [PSCustomObject]@{
    name         = if ($_.Name) { [string]$_.Name } else { [string]$_.Description }
    description  = [string]$_.Description
    manufacturer = [string]$_.Manufacturer
    status       = if ($_.Status) { [string]$_.Status } else { 'OK' }
    pnpId        = [string]$_.PNPDeviceID
  }
})
[PSCustomObject]@{
  mice      = $mice
  keyboards = $keyboards
} | ConvertTo-Json -Depth 4 -Compress
`;

  try {
    const data = await winutil.runPowerShellJson(script, { timeoutMs: 8000 });
    return {
      mice: cleanDeviceList(data && data.mice, GENERIC_MOUSE_PATTERNS, 'Mouse USB / HID'),
      keyboards: cleanDeviceList(data && data.keyboards, GENERIC_KEYBOARD_PATTERNS, 'Teclado Padrão'),
    };
  } catch (_) {
    return {
      mice: [{ name: 'Mouse USB / HID', manufacturer: '', status: 'OK', pnpId: '' }],
      keyboards: [{ name: 'Teclado Padrão', manufacturer: '', status: 'OK', pnpId: '' }],
    };
  }
}

module.exports = {
  THIRD_PARTY_AV_GUIDES,
  getDefenderStatus,
  allowAppInDefender,
  removeAppExclusion,
  getInputDevices,
};
