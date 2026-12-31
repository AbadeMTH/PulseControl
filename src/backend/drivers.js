'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const winutil = require('./winutil');

const CATEGORY_LABELS = {
  video: 'Placa de Vídeo',
  network: 'Rede & Wi-Fi',
  audio: 'Áudio',
  chipset: 'Chipset & Placa-mãe',
  storage: 'Armazenamento',
  usb: 'USB',
  bluetooth: 'Bluetooth',
  monitor: 'Monitor',
};

const CATEGORY_ORDER = ['video', 'network', 'audio', 'chipset', 'storage', 'usb', 'bluetooth', 'monitor'];

const SKIP_DESC_RE = /^(WAN Miniport|Microsoft Kernel|Microsoft Basic Display|Microsoft Basic Render|Root Print|Microsoft Streaming|Microsoft RRAS|Generic Non-PnP|Composite Bus|Plug and Play Software|Microsoft Hyper-V|Remote Desktop|NDIS Virtual|UMBus|Volume Manager|Microsoft Virtual)/i;

function parseDriverDate(raw) {
  if (!raw || typeof raw !== 'string') {
    return { iso: '', formatted: '—', ageMonths: 0, isWindowsInbox2006: false };
  }
  const m = raw.trim().match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (!m) {
    return { iso: '', formatted: raw.trim(), ageMonths: 0, isWindowsInbox2006: false };
  }
  const month = Number(m[1]);
  const day = Number(m[2]);
  const year = Number(m[3]);
  const isWindowsInbox2006 = year === 2006 && month === 6 && day === 21;
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const formatted = `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
  const dt = new Date(year, month - 1, day);
  const ageMonths = Number.isFinite(dt.getTime())
    ? Math.max(0, Math.round((Date.now() - dt.getTime()) / (1000 * 60 * 60 * 24 * 30.44)))
    : 0;
  return { iso, formatted, ageMonths, isWindowsInbox2006 };
}

function detectOfficialVendors(drivers) {
  const hay = drivers
    .map((d) => `${d.name} ${d.provider}`)
    .join(' ')
    .toLowerCase();

  const vendors = [];
  if (/\b(radeon|amd|advanced micro devices)\b/i.test(hay)) {
    vendors.push({
      id: 'amd',
      name: 'AMD Adrenalin & Chipset',
      desc: 'Drivers oficiais de GPU Radeon e Chipset Ryzen direto da AMD.',
      url: 'https://www.amd.com/pt/support/download/drivers.html',
    });
  }
  if (/\b(nvidia|geforce|rtx|gtx)\b/i.test(hay)) {
    vendors.push({
      id: 'nvidia',
      name: 'NVIDIA GeForce Drivers',
      desc: 'Drivers oficiais Game Ready / Studio direto da NVIDIA.',
      url: 'https://www.nvidia.com/pt-br/drivers/',
    });
  }
  if (/\bintel\b/i.test(hay)) {
    vendors.push({
      id: 'intel',
      name: 'Intel Driver & Support Assistant',
      desc: 'Drivers oficiais de vídeo Arc/UHD, Wi-Fi, Bluetooth e Chipset Intel.',
      url: 'https://www.intel.com.br/content/www/br/pt/support/detect.html',
    });
  }
  if (/\brealtek\b/i.test(hay)) {
    vendors.push({
      id: 'realtek',
      name: 'Realtek (Rede / Áudio)',
      desc: 'Downloads oficiais de controladores Realtek PCIe GbE e HD Audio.',
      url: 'https://www.realtek.com/Download/Index?cate_id=194',
    });
  }
  return vendors;
}

/**
 * Lista todos os drivers de hardware instalados lendo diretamente HKLM\SYSTEM\CurrentControlSet\Control\Class (~150 ms).
 */
async function listDrivers() {
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$classes = @(
  @{ Guid='{4d36e968-e325-11ce-bfc1-08002be10318}'; Cat='video' },
  @{ Guid='{4d36e972-e325-11ce-bfc1-08002be10318}'; Cat='network' },
  @{ Guid='{4d36e96c-e325-11ce-bfc1-08002be10318}'; Cat='audio' },
  @{ Guid='{4d36e97d-e325-11ce-bfc1-08002be10318}'; Cat='chipset' },
  @{ Guid='{4d36e97b-e325-11ce-bfc1-08002be10318}'; Cat='storage' },
  @{ Guid='{36fc9e60-c465-11cf-8056-444553540000}'; Cat='usb' },
  @{ Guid='{e0cbf06c-cd8b-4647-bb8a-263b43f0f974}'; Cat='bluetooth' },
  @{ Guid='{4d36e96e-e325-11ce-bfc1-08002be10318}'; Cat='monitor' }
)
$out = New-Object System.Collections.Generic.List[object]
foreach ($c in $classes) {
  $p = "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\$($c.Guid)"
  if (-not (Test-Path $p)) { continue }
  Get-ChildItem $p -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^\\d{4}$' } | ForEach-Object {
    $pr = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
    if (-not $pr.DriverDesc -or -not $pr.DriverVersion) { return }
    $prov = [string]$pr.ProviderName
    if ($c.Cat -eq 'chipset' -and $prov -match '^Microsoft$' -and $pr.DriverDesc -notmatch 'AMD|Intel|SMBus|Chipset|PCI Express') { return }
    $out.Add([PSCustomObject]@{
      category = $c.Cat
      name     = ([string]$pr.DriverDesc).Trim()
      provider = $prov.Trim()
      version  = ([string]$pr.DriverVersion).Trim()
      dateRaw  = ([string]$pr.DriverDate).Trim()
      infName  = ([string]$pr.InfPath).Trim()
      deviceId = ([string]$pr.MatchingDeviceId).Trim()
    })
  }
}
if ($out.Count -eq 0) { '[]' } else { $out | ConvertTo-Json -Depth 3 -Compress }
`;

  const raw = await winutil.runPowerShellJson(script, { timeoutMs: 15000 });
  const list = Array.isArray(raw) ? raw : (raw ? [raw] : []);

  const dedup = new Map();
  for (const item of list) {
    if (!item || !item.name || SKIP_DESC_RE.test(item.name)) continue;
    const cat = CATEGORY_LABELS[item.category] ? item.category : 'chipset';
    const key = `${cat}|${item.name.toLowerCase()}|${String(item.version || '').toLowerCase()}`;
    if (dedup.has(key)) continue;

    const dt = parseDriverDate(item.dateRaw);
    const isOld = !dt.isWindowsInbox2006 && dt.ageMonths >= 24;

    dedup.set(key, {
      id: key,
      category: cat,
      categoryLabel: CATEGORY_LABELS[cat],
      name: item.name,
      provider: item.provider || 'Desconhecido',
      version: item.version || '—',
      driverDateIso: dt.iso,
      driverDateFormatted: dt.isWindowsInbox2006 ? 'Nativo Windows' : dt.formatted,
      ageMonths: dt.isWindowsInbox2006 ? 0 : dt.ageMonths,
      isWindowsInbox: dt.isWindowsInbox2006,
      isOld,
      infName: item.infName || '',
      deviceId: item.deviceId || '',
    });
  }

  const drivers = Array.from(dedup.values()).sort((a, b) => {
    const ca = CATEGORY_ORDER.indexOf(a.category);
    const cb = CATEGORY_ORDER.indexOf(b.category);
    if (ca !== cb) return ca - cb;
    return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
  });

  const vendors = detectOfficialVendors(drivers);
  const oldCount = drivers.filter((d) => d.isOld).length;

  return {
    ok: true,
    checkedAt: Date.now(),
    total: drivers.length,
    oldCount,
    drivers,
    vendors,
  };
}

/**
 * Consulta atualizações oficiais de drivers assinados WHQL via Microsoft Update COM API (Windows Update).
 */
async function checkDriverUpdates() {
  const script = `
$ErrorActionPreference = 'Stop'
$session = New-Object -ComObject Microsoft.Update.Session
$searcher = $session.CreateUpdateSearcher()
$searcher.Online = $true
$res = $searcher.Search("IsInstalled=0 and Type='Driver'")
$out = New-Object System.Collections.Generic.List[object]
foreach ($u in $res.Updates) {
  $verDate = ''
  try {
    if ($u.DriverVerDate) { $verDate = ([DateTime]$u.DriverVerDate).ToString('yyyy-MM-dd') }
  } catch {}
  $out.Add([PSCustomObject]@{
    id                   = [string]$u.Identity.UpdateID
    title                = [string]$u.Title
    description          = [string]$u.Description
    driverClass          = [string]$u.DriverClass
    manufacturer         = [string]$u.DriverManufacturer
    model                = [string]$u.DriverModel
    driverVerDate        = $verDate
    maxDownloadSizeBytes = [int64]$u.MaxDownloadSize
    isMandatory          = [bool]$u.IsMandatory
    rebootRequired       = [bool]$u.RebootRequired
  })
}
if ($out.Count -eq 0) { '[]' } else { $out | ConvertTo-Json -Depth 3 -Compress }
`;

  const raw = await winutil.runPowerShellJson(script, { timeoutMs: 90000 });
  const list = Array.isArray(raw) ? raw : (raw ? [raw] : []);

  const updates = list.map((u) => ({
    id: String(u.id || ''),
    title: String(u.title || 'Atualização de driver'),
    description: String(u.description || ''),
    driverClass: String(u.driverClass || 'Driver'),
    manufacturer: String(u.manufacturer || ''),
    model: String(u.model || ''),
    driverVerDate: String(u.driverVerDate || ''),
    maxDownloadSizeBytes: Number(u.maxDownloadSizeBytes) || 0,
    isMandatory: Boolean(u.isMandatory),
    rebootRequired: Boolean(u.rebootRequired),
  }));

  return {
    ok: true,
    checkedAt: Date.now(),
    count: updates.length,
    updates,
  };
}

/**
 * Baixa e instala apenas os drivers WHQL selecionados via Microsoft Update COM API,
 * criando Ponto de Restauração antes (quando habilitado).
 */
async function installDriverUpdates(updateIds, opts = {}) {
  const ids = Array.isArray(updateIds) ? updateIds.map((x) => String(x || '').trim()).filter(Boolean) : [];
  const dryRun = Boolean(opts.dryRun);
  const createRestorePoint = opts.createRestorePoint !== false;
  const onLog = typeof opts.onLog === 'function' ? opts.onLog : () => {};
  const signal = opts.signal || null;

  if (!ids.length) {
    return { ok: false, error: 'Nenhum driver selecionado para atualização.', installedCount: 0, failedCount: 0, rebootRequired: false };
  }

  if (dryRun) {
    onLog(`[Simulação] Criaria Ponto de Restauração e instalaria ${ids.length} driver(s) oficial(is) via Windows Update.`, 'info', 40);
    ids.forEach((id) => onLog(`[Simulação] UpdateID: ${id}`, 'info'));
    onLog('[Simulação] Concluído sem alterações reais.', 'success', 100);
    return { ok: true, dryRun: true, installedCount: ids.length, failedCount: 0, rebootRequired: false };
  }

  const admin = await winutil.isAdmin();
  if (!admin) {
    throw new Error('Instalar atualizações de drivers exige privilégios de Administrador.');
  }

  if (createRestorePoint) {
    try {
      onLog('Criando Ponto de Restauração de segurança antes de atualizar drivers...', 'info', 10);
      const history = require('./history');
      if (typeof history.createRestorePoint === 'function') {
        await history.createRestorePoint('PulseControl — Antes de atualizar drivers');
        onLog('Ponto de Restauração criado com sucesso.', 'success', 18);
      }
    } catch (rpErr) {
      onLog(`Aviso: não foi possível criar ponto de restauração agora (${rpErr.message}) — prosseguindo.`, 'warn', 18);
    }
  }

  const idsPs = ids.map((id) => winutil.psQuote(id)).join(', ');
  const script = `
$ErrorActionPreference = 'Stop'
$wanted = @(${idsPs})
Write-Output 'Buscando drivers selecionados no Catálogo Oficial Microsoft Update...'
$session = New-Object -ComObject Microsoft.Update.Session
$searcher = $session.CreateUpdateSearcher()
$searcher.Online = $true
$res = $searcher.Search("IsInstalled=0 and Type='Driver'")

$toInstall = New-Object -ComObject Microsoft.Update.UpdateColl
foreach ($u in $res.Updates) {
  if ($wanted -contains [string]$u.Identity.UpdateID) {
    if (-not $u.EulaAccepted) { $u.AcceptEula() }
    [void]$toInstall.Add($u)
    Write-Output ("Selecionado: " + $u.Title)
  }
}

if ($toInstall.Count -eq 0) {
  Write-Output 'RESULT_JSON:{"ok":true,"installedCount":0,"failedCount":0,"rebootRequired":false,"message":"Os drivers selecionados já estão instalados ou não estão mais pendentes."}'
  exit 0
}

Write-Output ("Baixando " + $toInstall.Count + " driver(s) assinado(s) WHQL...")
$downloader = $session.CreateUpdateDownloader()
$downloader.Updates = $toInstall
$dlRes = $downloader.Download()
Write-Output ("Download concluído (código " + $dlRes.ResultCode + "). Instalando...")

$installer = $session.CreateUpdateInstaller()
$installer.Updates = $toInstall
$instRes = $installer.Install()

$okCount = 0
$failCount = 0
for ($i = 0; $i -lt $toInstall.Count; $i++) {
  $r = $instRes.GetUpdateResult($i)
  $t = $toInstall.Item($i).Title
  if ($r.ResultCode -eq 2 -or $r.ResultCode -eq 3) {
    $okCount++
    Write-Output ("OK: " + $t)
  } else {
    $failCount++
    Write-Output ("FALHA (código " + $r.ResultCode + "): " + $t)
  }
}
$summary = @{
  ok = ($failCount -eq 0)
  installedCount = $okCount
  failedCount = $failCount
  rebootRequired = [bool]$instRes.RebootRequired
} | ConvertTo-Json -Compress
Write-Output ("RESULT_JSON:" + $summary)
`;

  onLog(`Iniciando download e instalação oficial de ${ids.length} driver(s)...`, 'info', 25);
  let parsedSummary = null;
  const res = await winutil.runPowerShell(script, {
    timeoutMs: 900000,
    signal,
    onLine: (line) => {
      const clean = String(line || '').trim();
      if (!clean) return;
      if (clean.startsWith('RESULT_JSON:')) {
        try {
          parsedSummary = JSON.parse(clean.slice('RESULT_JSON:'.length));
        } catch {}
        return;
      }
      if (clean.startsWith('OK:')) onLog(clean, 'success');
      else if (clean.startsWith('FALHA')) onLog(clean, 'error');
      else onLog(clean, 'info');
    },
  });

  if (res.code !== 0 && !parsedSummary) {
    throw new Error(`Falha ao instalar drivers via Windows Update: ${(res.stderr || res.stdout).trim()}`);
  }

  return {
    ok: parsedSummary ? Boolean(parsedSummary.ok) : res.code === 0,
    dryRun: false,
    installedCount: parsedSummary ? parsedSummary.installedCount : 0,
    failedCount: parsedSummary ? parsedSummary.failedCount : 0,
    rebootRequired: parsedSummary ? Boolean(parsedSummary.rebootRequired) : false,
    message: parsedSummary && parsedSummary.message ? parsedSummary.message : undefined,
  };
}

/**
 * Faz backup oficial de todos os drivers de terceiros instalados usando pnputil /export-driver.
 */
async function backupDrivers(opts = {}) {
  const dryRun = Boolean(opts.dryRun);
  const onLog = typeof opts.onLog === 'function' ? opts.onLog : () => {};
  const signal = opts.signal || null;

  const stamp = new Date().toISOString().slice(0, 10);
  const defaultDir = path.join(os.homedir(), 'Documents', `PulseControl-Drivers-Backup-${stamp}`);
  const destDir = opts.destDir && typeof opts.destDir === 'string' ? path.resolve(opts.destDir) : defaultDir;

  if (dryRun) {
    onLog(`[Simulação] Exportaria todos os drivers OEM via pnputil.exe /export-driver * "${destDir}"`, 'info', 50);
    return { ok: true, dryRun: true, destDir };
  }

  const admin = await winutil.isAdmin();
  if (!admin) {
    throw new Error('Fazer backup de drivers exige privilégios de Administrador.');
  }

  fs.mkdirSync(destDir, { recursive: true });
  onLog(`Exportando drivers instalados para: ${destDir}`, 'info', 15);
  const res = await winutil.runCommand('pnputil.exe', ['/export-driver', '*', destDir], {
    timeoutMs: 300000,
    signal,
    onLine: (line) => {
      const clean = String(line || '').trim();
      if (clean) onLog(clean, 'info');
    },
  });

  if (res.code !== 0) {
    throw new Error(`pnputil falhou (código ${res.code}): ${(res.stderr || res.stdout).trim()}`);
  }

  onLog(`Backup de drivers concluído em: ${destDir}`, 'success', 100);
  return { ok: true, dryRun: false, destDir };
}

module.exports = {
  listDrivers,
  checkDriverUpdates,
  installDriverUpdates,
  backupDrivers,
  CATEGORY_LABELS,
};
