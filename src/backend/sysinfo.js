'use strict';

const fs = require('fs');
const os = require('os');
const winutil = require('./winutil');
const display = require('./display');

const SMBIOS_MEM_TYPES = {
  20: 'DDR',
  21: 'DDR2',
  22: 'DDR2 FB-DIMM',
  24: 'DDR3',
  26: 'DDR4',
  27: 'LPDDR',
  28: 'LPDDR2',
  29: 'LPDDR3',
  30: 'LPDDR4',
  34: 'DDR5',
  35: 'LPDDR5',
};

const FORM_FACTORS = {
  8: 'DIMM',
  12: 'SO-DIMM',
  13: 'SRIMM',
};

const BUS_TYPE_MAP = {
  1: 'SCSI',
  3: 'ATA',
  7: 'USB',
  8: 'RAID',
  10: 'SAS',
  11: 'SATA',
  12: 'SD',
  17: 'NVMe',
};

const CHIPSET_RE = /(?<![A-Z0-9])([ABHQWXZ]\d{2,3}E?)(?=[^0-9]|$)/i;

function toArray(val) {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function cleanStr(val, fallback = '') {
  if (val === null || val === undefined) return fallback;
  const s = String(val).trim();
  return s.length ? s : fallback;
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

function decodeMemoryType(smbiosType, speedMhz) {
  const code = Number(smbiosType) || 0;
  if (SMBIOS_MEM_TYPES[code]) return SMBIOS_MEM_TYPES[code];
  const spd = Number(speedMhz) || 0;
  if (spd >= 4400) return 'DDR5';
  if (spd >= 2000) return 'DDR4';
  if (spd >= 800) return 'DDR3';
  return 'Desconhecido';
}

function normalizeDriverDate(val) {
  if (!val) return null;
  const s = String(val);
  const msMatch = s.match(/\/Date\((\d+)/);
  if (msMatch) {
    const d = new Date(Number(msMatch[1]));
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  if (/^\d{8}/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s;
}

function extractChipset(product, fallbackModel = '') {
  const candidates = [cleanStr(product), cleanStr(fallbackModel)].filter(Boolean);
  for (const text of candidates) {
    const m = text.match(CHIPSET_RE);
    if (m && m[1]) {
      return m[1].toUpperCase();
    }
  }
  return '';
}

function classifyIntegratedGpu(name, vendor, vramBytes) {
  const n = cleanStr(name);
  const v = cleanStr(vendor);
  if (/microsoft basic display|microsoft remote display|parsec virtual|idd sample/i.test(n)) {
    return true;
  }
  // Intel UHD / Iris / HD Graphics (exclui Intel Arc dedicada A380/A750/B580 etc.)
  if (/intel/i.test(n + ' ' + v)) {
    if (/\barc\s+[ab]\d{3}/i.test(n)) return false;
    if (/(uhd|iris|hd\s+graphics|\bgraphics\b)/i.test(n)) return true;
  }
  // AMD Radeon(TM) Graphics integrada (APU com <= 2 GB VRAM alocada)
  if (/amd|radeon/i.test(n + ' ' + v)) {
    const lowVram = !vramBytes || vramBytes <= 2.2 * (1024 ** 3);
    if (lowVram && (/radeon(\(tm\))?\s+graphics\b/i.test(n) || /vega\s+\d+\s+graphics/i.test(n))) {
      return true;
    }
  }
  return false;
}

function decodePcieGen(speedCode) {
  const n = Number(speedCode) || 0;
  if (n >= 1 && n <= 7) return `PCIe ${n}.0`;
  return null;
}

function normalizeBusType(rawBus) {
  if (rawBus === null || rawBus === undefined) return 'Desconhecido';
  const num = Number(rawBus);
  if (Number.isInteger(num) && BUS_TYPE_MAP[num]) return BUS_TYPE_MAP[num];
  const s = cleanStr(rawBus);
  if (!s) return 'Desconhecido';
  if (/nvme/i.test(s)) return 'NVMe';
  if (/sata|ahci/i.test(s)) return 'SATA';
  if (/usb/i.test(s)) return 'USB';
  if (/raid/i.test(s)) return 'RAID';
  if (/sas/i.test(s)) return 'SAS';
  if (/sd/i.test(s)) return 'SD';
  if (/scsi/i.test(s)) return 'SCSI';
  return s;
}

function inferCpuManufacturer(name) {
  if (/amd|ryzen|athlon|threadripper|epyc/i.test(name)) return 'AMD';
  if (/intel|core|xeon|pentium|celeron/i.test(name)) return 'Intel';
  return 'Desconhecido';
}

/**
 * Estágio 1: coleta ultrarrápida (< 30ms) usando apenas Node.js nativo + Electron screen.
 * Zero PowerShell, zero WMI/CIM — permite pintar a tela Meu PC instantaneamente.
 * @param {Array<object>} [electronDisplays]
 */
function getQuickSystemInfo(electronDisplays = []) {
  const uptimeSeconds = Math.floor(os.uptime());
  const nodeCpus = os.cpus() || [];
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const usedPercent = totalBytes > 0 ? round1((usedBytes / totalBytes) * 100) : 0;

  const cpuName = nodeCpus[0] && nodeCpus[0].model ? nodeCpus[0].model.trim() : 'Processador desconhecido';
  const baseSpeed = nodeCpus[0] ? Number(nodeCpus[0].speed) || 0 : 0;
  const threads = nodeCpus.length || 1;
  const approxCores = Math.max(1, Math.floor(threads / 2));

  const cpu = {
    name: cpuName,
    manufacturer: inferCpuManufacturer(cpuName),
    cores: approxCores,
    threads,
    maxClockMhz: baseSpeed,
    currentClockMhz: baseSpeed,
    l2CacheKb: 0,
    l3CacheKb: 0,
    socket: '',
    architecture: os.arch(),
    virtualization: false,
  };

  const memory = {
    totalBytes,
    totalGb: round1(totalBytes / (1024 ** 3)),
    installedGb: round1(totalBytes / (1024 ** 3)),
    usedBytes,
    freeBytes,
    usedPercent,
    totalSlots: 0,
    usedSlots: 0,
    speedMhz: 0,
    configuredSpeedMhz: 0,
    configuredClockSpeed: 0,
    type: 'Desconhecido',
    modules: [],
  };

  // Disco primário via fs.statfsSync (< 1ms, nativo do Node)
  const sysDrive = cleanStr(process.env.SystemDrive, 'C:').toUpperCase();
  let primary = null;
  let volumes = [];
  try {
    if (typeof fs.statfsSync === 'function') {
      const stat = fs.statfsSync(`${sysDrive}\\`);
      const blockSize = Number(stat.bsize) || 4096;
      const sizeBytes = (Number(stat.blocks) || 0) * blockSize;
      const freeDiskBytes = (Number(stat.bavail) || Number(stat.bfree) || 0) * blockSize;
      const usedDiskBytes = Math.max(0, sizeBytes - freeDiskBytes);
      const usedDiskPct = sizeBytes > 0 ? round1((usedDiskBytes / sizeBytes) * 100) : 0;
      const freeDiskPct = sizeBytes > 0 ? round1((freeDiskBytes / sizeBytes) * 100) : 0;
      const vol = {
        drive: sysDrive,
        label: 'Disco Local',
        fileSystem: 'NTFS',
        sizeBytes,
        freeBytes: freeDiskBytes,
        usedBytes: usedDiskBytes,
        usedPercent: usedDiskPct,
        freePercent: freeDiskPct,
        sizeGb: round1(sizeBytes / (1024 ** 3)),
        freeGb: round1(freeDiskBytes / (1024 ** 3)),
      };
      volumes = [vol];
      primary = {
        ...vol,
        model: `Unidade ${sysDrive}`,
        mediaType: 'SSD',
        busType: 'Desconhecido',
      };
    }
  } catch (_) {
    // ignora falha de statfsSync
  }

  // Monitores normalizados do Electron screen.getAllDisplays()
  const rawDisplays = Array.isArray(electronDisplays) ? electronDisplays : [];
  const displays = rawDisplays.map((d, idx) => {
    const scale = Number(d && d.scaleFactor) || 1;
    const width = Number(d && d.width) || Math.round(((d && d.size && d.size.width) || (d && d.bounds && d.bounds.width) || 0) * scale);
    const height = Number(d && d.height) || Math.round(((d && d.size && d.size.height) || (d && d.bounds && d.bounds.height) || 0) * scale);
    const currentHz = Math.round(Number((d && (d.currentHz || d.displayFrequency)) || 0));
    const maxHz = Math.round(Number((d && (d.maxHz || d.currentHz || d.displayFrequency)) || currentHz));
    const primaryFlag = Boolean(
      (d && d.primary) ||
      (d && d.bounds && d.bounds.x === 0 && d.bounds.y === 0)
    );
    const monName = cleanStr(d && (d.label || d.name || d.adapter), `Monitor ${idx + 1}`);
    return {
      device: cleanStr(d && d.device, `\\\\.\\DISPLAY${idx + 1}`),
      adapter: monName,
      name: monName,
      width,
      height,
      currentHz,
      maxHz,
      primary: primaryFlag,
      needsUpgrade: maxHz > currentHz && (maxHz - currentHz) >= 2,
    };
  });

  const release = os.release();
  const build = Number(release.split('.')[2]) || 0;
  const osSummary = {
    caption: `Windows ${build >= 22000 ? '11' : '10'}`,
    version: release,
    build,
    arch: os.arch(),
    hostname: os.hostname(),
    installDate: null,
  };

  const motherboard = {
    manufacturer: '',
    model: '',
    chipset: '',
    version: '',
    biosVendor: '',
    biosVersion: '',
    biosDate: null,
    systemManufacturer: '',
    systemModel: '',
    isLaptop: false,
  };

  return {
    quick: true,
    cpu,
    gpu: [],
    memory,
    motherboard,
    disks: {
      physical: [],
      volumes,
      primary,
    },
    os: osSummary,
    displays,
    uptimeSeconds,
  };
}

const SYSINFO_PS = `
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'

function Safe-Cim($ClassName, $Filter) {
  try {
    if ($Filter) { return @(Get-CimInstance -ClassName $ClassName -Filter $Filter -ErrorAction Stop) }
    return @(Get-CimInstance -ClassName $ClassName -ErrorAction Stop)
  } catch {
    return @()
  }
}

$cpu = Safe-Cim 'Win32_Processor' $null | Select-Object Name, Manufacturer, NumberOfCores, NumberOfLogicalProcessors, MaxClockSpeed, CurrentClockSpeed, L2CacheSize, L3CacheSize, SocketDesignation, VirtualizationFirmwareEnabled
$gpu = Safe-Cim 'Win32_VideoController' $null | Select-Object Name, AdapterCompatibility, AdapterRAM, DriverVersion, DriverDate, VideoProcessor, CurrentHorizontalResolution, CurrentVerticalResolution, CurrentRefreshRate, MaxRefreshRate, Status, PNPDeviceID
$mem = Safe-Cim 'Win32_PhysicalMemory' $null | Select-Object Manufacturer, PartNumber, Capacity, Speed, ConfiguredClockSpeed, DeviceLocator, BankLabel, SMBIOSMemoryType, FormFactor
$memArr = Safe-Cim 'Win32_PhysicalMemoryArray' $null | Select-Object MemoryDevices, MaxCapacity
$board = Safe-Cim 'Win32_BaseBoard' $null | Select-Object Manufacturer, Product, Version
$bios = Safe-Cim 'Win32_BIOS' $null | Select-Object Manufacturer, SMBIOSBIOSVersion, ReleaseDate
$cs = Safe-Cim 'Win32_ComputerSystem' $null | Select-Object Manufacturer, Model, TotalPhysicalMemory, PCSystemType, HypervisorPresent
$osInfo = Safe-Cim 'Win32_OperatingSystem' $null | Select-Object Caption, Version, BuildNumber, OSArchitecture, InstallDate, LastBootUpTime
$logical = Safe-Cim 'Win32_LogicalDisk' 'DriveType=2 OR DriveType=3' | Select-Object DeviceID, VolumeName, FileSystem, Size, FreeSpace, DriveType

# VRAM real > 4 GB via registro do driver de vídeo (Win32_VideoController.AdapterRAM trunca em 4 GB)
$gpuRegVram = @()
try {
  $regBase = 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}'
  if (-not (Test-Path $regBase)) {
    $regBase = 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}'
  }
  Get-ChildItem -Path $regBase -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^\\d{4}$' } | ForEach-Object {
    $p = Get-ItemProperty -Path $_.PSPath -ErrorAction SilentlyContinue
    if ($p -and $p.DriverDesc) {
      $qw = $p.'HardwareInformation.qwMemorySize'
      if ($null -eq $qw) { $qw = $p.'HardwareInformation.MemorySize' }
      if ($qw -is [byte[]]) {
        if ($qw.Length -ge 8) { $qw = [BitConverter]::ToUInt64($qw, 0) }
        elseif ($qw.Length -ge 4) { $qw = [BitConverter]::ToUInt32($qw, 0) }
      }
      if ($qw -and [double]$qw -gt 0) {
        $gpuRegVram += [pscustomobject]@{
          desc = [string]$p.DriverDesc
          vramBytes = [int64]$qw
        }
      }
    }
  }
} catch {}

# PCIe link width e speed das GPUs via Get-PnpDeviceProperty
$gpuPcie = @()
try {
  $dispDevs = @(Get-PnpDevice -Class Display -PresentOnly -ErrorAction Stop)
  foreach ($dev in $dispDevs) {
    $instId = [string]$dev.InstanceId
    if (-not $instId) { continue }
    $curW = $null; $maxW = $null; $curS = $null; $maxS = $null
    try {
      $props = Get-PnpDeviceProperty -InstanceId $instId -KeyName @(
        'DEVPKEY_PciDevice_CurrentLinkWidth',
        'DEVPKEY_PciDevice_MaxLinkWidth',
        'DEVPKEY_PciDevice_CurrentLinkSpeed',
        'DEVPKEY_PciDevice_MaxLinkSpeed'
      ) -ErrorAction SilentlyContinue
      foreach ($pr in $props) {
        switch ($pr.KeyName) {
          'DEVPKEY_PciDevice_CurrentLinkWidth' { $curW = $pr.Data }
          'DEVPKEY_PciDevice_MaxLinkWidth'     { $maxW = $pr.Data }
          'DEVPKEY_PciDevice_CurrentLinkSpeed' { $curS = $pr.Data }
          'DEVPKEY_PciDevice_MaxLinkSpeed'     { $maxS = $pr.Data }
        }
      }
    } catch {}
    $gpuPcie += [pscustomobject]@{
      instanceId = $instId
      friendlyName = [string]$dev.FriendlyName
      curWidth = $curW
      maxWidth = $maxW
      curSpeed = $curS
      maxSpeed = $maxS
    }
  }
} catch {}

$physical = @()
try {
  $physical = @(Get-PhysicalDisk -ErrorAction Stop | ForEach-Object {
    [pscustomobject]@{
      DeviceId = [string]$_.DeviceId
      FriendlyName = [string]$_.FriendlyName
      Model = [string]$_.Model
      MediaType = [string]$_.MediaType
      BusType = [string]$_.BusType
      HealthStatus = [string]$_.HealthStatus
      OperationalStatus = [string]$_.OperationalStatus
      Size = $_.Size
    }
  })
} catch {
  $physical = @(Safe-Cim 'Win32_DiskDrive' $null | ForEach-Object {
    [pscustomobject]@{
      DeviceId = [string]$_.Index
      FriendlyName = [string]$_.Model
      Model = [string]$_.Model
      MediaType = [string]$_.MediaType
      BusType = [string]$_.InterfaceType
      HealthStatus = [string]$_.Status
      OperationalStatus = [string]$_.Status
      Size = $_.Size
    }
  })
}

# Mapeia letras de unidade por DiskNumber + disco do sistema
$diskLetters = @{}
$sysDiskNumber = $null
try {
  $sysLetter = ($env:SystemDrive -replace '[^A-Za-z]', '').ToUpper()
  $parts = @(Get-Partition -ErrorAction Stop | Where-Object { $_.DriveLetter })
  foreach ($pt in $parts) {
    $dn = [string]$pt.DiskNumber
    $lt = ([string]$pt.DriveLetter).ToUpper() + ':'
    if (-not $diskLetters.ContainsKey($dn)) { $diskLetters[$dn] = @() }
    if ($diskLetters[$dn] -notcontains $lt) { $diskLetters[$dn] += $lt }
    if ($sysLetter -and ([string]$pt.DriveLetter).ToUpper() -eq $sysLetter) {
      $sysDiskNumber = $dn
    }
  }
} catch {}

[pscustomobject]@{
  cpu = $cpu
  gpu = $gpu
  gpuRegVram = $gpuRegVram
  gpuPcie = $gpuPcie
  mem = $mem
  memArr = $memArr
  board = $board
  bios = $bios
  cs = $cs
  osInfo = $osInfo
  physical = $physical
  logical = $logical
  diskLetters = $diskLetters
  sysDiskNumber = $sysDiskNumber
} | ConvertTo-Json -Depth 5 -Compress
`;

/**
 * Estágio 2: coleta inventário completo de hardware, BIOS, PCIe, slots de RAM e discos.
 * Nunca lança exceção caso alguma consulta WMI/CIM falhe.
 * @param {{ skipDisplays?: boolean }} [opts]
 * @returns {Promise<{ quick: boolean, cpu: object, gpu: Array<object>, memory: object, motherboard: object, disks: object, os: object, displays: Array<object>, uptimeSeconds: number }>}
 */
async function getSystemInfo(opts = {}) {
  const uptimeSeconds = Math.floor(os.uptime());
  const nodeCpus = os.cpus() || [];
  const totalMemNode = os.totalmem();
  const freeMemNode = os.freemem();

  const tasks = [
    winutil.runPowerShellJson(SYSINFO_PS, { timeoutMs: 22000 }),
    opts && opts.skipDisplays ? Promise.resolve([]) : display.listDisplays(),
  ];

  const [psResult, displaysResult] = await Promise.allSettled(tasks);

  const data = (psResult.status === 'fulfilled' && psResult.value && typeof psResult.value === 'object')
    ? psResult.value
    : {};
  const displays = (displaysResult.status === 'fulfilled' && Array.isArray(displaysResult.value))
    ? displaysResult.value
    : [];

  // CPU
  const cpuList = toArray(data.cpu);
  const c0 = cpuList[0] || {};
  const csList = toArray(data.cs);
  const cs0 = csList[0] || {};

  const totalCores = cpuList.reduce((acc, c) => acc + (Number(c.NumberOfCores) || 0), 0) || Math.max(1, Math.floor(nodeCpus.length / 2));
  const totalThreads = cpuList.reduce((acc, c) => acc + (Number(c.NumberOfLogicalProcessors) || 0), 0) || nodeCpus.length;
  const fallbackCpuName = nodeCpus[0] && nodeCpus[0].model ? nodeCpus[0].model.trim() : 'Processador desconhecido';
  const cpuName = cleanStr(c0.Name, fallbackCpuName);

  const cpu = {
    name: cpuName,
    manufacturer: cleanStr(c0.Manufacturer, inferCpuManufacturer(cpuName)),
    cores: totalCores,
    threads: totalThreads,
    maxClockMhz: Number(c0.MaxClockSpeed) || (nodeCpus[0] ? Number(nodeCpus[0].speed) : 0) || 0,
    currentClockMhz: Number(c0.CurrentClockSpeed) || (nodeCpus[0] ? Number(nodeCpus[0].speed) : 0) || 0,
    l2CacheKb: Number(c0.L2CacheSize) || 0,
    l3CacheKb: Number(c0.L3CacheSize) || 0,
    socket: cleanStr(c0.SocketDesignation, ''),
    architecture: os.arch(),
    virtualization: c0.VirtualizationFirmwareEnabled === true || cs0.HypervisorPresent === true,
  };

  // GPU + VRAM real + iGPU classification + PCIe link width/speed
  const regVramList = toArray(data.gpuRegVram);
  const pcieList = toArray(data.gpuPcie);
  const gpuRaw = toArray(data.gpu);
  const gpu = gpuRaw
    .filter((g) => g && cleanStr(g.Name))
    .map((g) => {
      const name = cleanStr(g.Name, 'Adaptador de vídeo');
      const vendor = cleanStr(g.AdapterCompatibility, 'Desconhecido');
      const nameLow = name.toLowerCase();
      let vramBytes = Number(g.AdapterRAM) || 0;
      const regMatch =
        regVramList.find(
          (r) => r && r.desc && cleanStr(r.desc).toLowerCase() === nameLow && Number(r.vramBytes) > vramBytes
        ) ||
        regVramList.find(
          (r) => r && r.desc && (
            cleanStr(r.desc).toLowerCase().includes(nameLow) ||
            nameLow.includes(cleanStr(r.desc).toLowerCase())
          ) && Number(r.vramBytes) > vramBytes
        );
      if (regMatch) {
        vramBytes = Number(regMatch.vramBytes);
      }

      const pnpId = cleanStr(g.PNPDeviceID).toUpperCase();
      const pcieMatch =
        (pnpId && pcieList.find((p) => p && cleanStr(p.instanceId).toUpperCase() === pnpId)) ||
        pcieList.find((p) => p && cleanStr(p.friendlyName).toLowerCase() === nameLow) ||
        null;

      const pcieCurrentWidth = pcieMatch && Number(pcieMatch.curWidth) > 0 ? Number(pcieMatch.curWidth) : null;
      const pcieMaxWidth = pcieMatch && Number(pcieMatch.maxWidth) > 0 ? Number(pcieMatch.maxWidth) : null;
      const pcieCurrentGen = pcieMatch ? decodePcieGen(pcieMatch.curSpeed) : null;
      const pcieMaxGen = pcieMatch ? decodePcieGen(pcieMatch.maxSpeed) : null;

      let pcieSummary = null;
      if (pcieCurrentGen || pcieCurrentWidth) {
        const curPart = [pcieCurrentGen, pcieCurrentWidth ? `x${pcieCurrentWidth}` : null].filter(Boolean).join(' ');
        const maxPart = [pcieMaxGen, pcieMaxWidth ? `x${pcieMaxWidth}` : null].filter(Boolean).join(' ');
        pcieSummary = maxPart && maxPart !== curPart ? `${curPart} (Máx ${maxPart})` : curPart;
      }

      const w = Number(g.CurrentHorizontalResolution) || 0;
      const h = Number(g.CurrentVerticalResolution) || 0;
      const isIntegrated = classifyIntegratedGpu(name, vendor, vramBytes);

      return {
        name,
        vendor,
        processor: cleanStr(g.VideoProcessor, name),
        vramBytes,
        vramGb: vramBytes > 0 ? round1(vramBytes / (1024 ** 3)) : 0,
        driverVersion: cleanStr(g.DriverVersion, ''),
        driverDate: normalizeDriverDate(g.DriverDate),
        resolution: w > 0 && h > 0 ? `${w}x${h}` : null,
        currentHz: Number(g.CurrentRefreshRate) || null,
        maxHz: Number(g.MaxRefreshRate) || null,
        status: cleanStr(g.Status, 'OK'),
        isIntegrated,
        pcieCurrentWidth,
        pcieMaxWidth,
        pcieCurrentGen,
        pcieMaxGen,
        pcieSummary,
      };
    })
    .sort((a, b) => {
      const aBasic = /microsoft basic/i.test(a.name) ? 1 : 0;
      const bBasic = /microsoft basic/i.test(b.name) ? 1 : 0;
      if (aBasic !== bBasic) return aBasic - bBasic;
      if (a.isIntegrated !== b.isIntegrated) return a.isIntegrated ? 1 : -1;
      return (b.vramBytes || 0) - (a.vramBytes || 0);
    });

  // Memória RAM
  const memRaw = toArray(data.mem);
  const memArrRaw = toArray(data.memArr);
  const totalSlots = memArrRaw.reduce((acc, a) => acc + (Number(a.MemoryDevices) || 0), 0) || memRaw.length;

  const modules = memRaw.map((m) => {
    const cap = Number(m.Capacity) || 0;
    const speedMhz = Number(m.Speed) || 0;
    const configuredSpeedMhz = Number(m.ConfiguredClockSpeed) || speedMhz;
    return {
      slot: cleanStr(m.DeviceLocator, ''),
      bank: cleanStr(m.BankLabel, ''),
      manufacturer: cleanStr(m.Manufacturer, 'Desconhecido'),
      partNumber: cleanStr(m.PartNumber, ''),
      capacityBytes: cap,
      capacityGb: cap > 0 ? round1(cap / (1024 ** 3)) : 0,
      speedMhz,
      configuredSpeedMhz,
      configuredClockSpeed: configuredSpeedMhz,
      type: decodeMemoryType(m.SMBIOSMemoryType, configuredSpeedMhz || speedMhz),
      formFactor: FORM_FACTORS[Number(m.FormFactor)] || 'Desconhecido',
    };
  });

  const installedBytes = modules.reduce((acc, m) => acc + m.capacityBytes, 0);
  const totalBytes = totalMemNode || installedBytes;
  const usedBytes = Math.max(0, totalBytes - freeMemNode);
  const usedPercent = totalBytes > 0 ? round1((usedBytes / totalBytes) * 100) : 0;
  const primarySpeedMod = modules.find((m) => m.configuredSpeedMhz > 0 || m.speedMhz > 0) || modules[0] || null;
  const primaryTypeMod = modules.find((m) => m.type && m.type !== 'Desconhecido') || modules[0] || null;
  const memConfiguredSpeed = primarySpeedMod ? primarySpeedMod.configuredSpeedMhz : 0;

  const memory = {
    totalBytes,
    totalGb: round1(totalBytes / (1024 ** 3)),
    installedGb: installedBytes > 0 ? round1(installedBytes / (1024 ** 3)) : round1(totalBytes / (1024 ** 3)),
    usedBytes,
    freeBytes: freeMemNode,
    usedPercent,
    totalSlots,
    usedSlots: modules.length,
    speedMhz: primarySpeedMod ? primarySpeedMod.speedMhz : 0,
    configuredSpeedMhz: memConfiguredSpeed,
    configuredClockSpeed: memConfiguredSpeed,
    type: primaryTypeMod ? primaryTypeMod.type : 'Desconhecido',
    modules,
  };

  // Placa-mãe & BIOS + Chipset
  const board0 = toArray(data.board)[0] || {};
  const bios0 = toArray(data.bios)[0] || {};
  const pcSystemType = Number(cs0.PCSystemType) || 0;
  const isLaptop = pcSystemType === 2 || modules.some((m) => m.formFactor === 'SO-DIMM');
  const boardModel = cleanStr(board0.Product, cleanStr(cs0.Model, 'Desconhecido'));
  const chipset = extractChipset(board0.Product, cs0.Model);

  const motherboard = {
    manufacturer: cleanStr(board0.Manufacturer, cleanStr(cs0.Manufacturer, 'Desconhecido')),
    model: boardModel,
    chipset,
    version: cleanStr(board0.Version, ''),
    biosVendor: cleanStr(bios0.Manufacturer, 'Desconhecido'),
    biosVersion: cleanStr(bios0.SMBIOSBIOSVersion, ''),
    biosDate: normalizeDriverDate(bios0.ReleaseDate),
    systemManufacturer: cleanStr(cs0.Manufacturer, ''),
    systemModel: cleanStr(cs0.Model, ''),
    isLaptop,
  };

  // Volumes lógicos
  const volumes = toArray(data.logical).map((v) => {
    const sizeBytes = Number(v.Size) || 0;
    const freeBytes = Number(v.FreeSpace) || 0;
    const usedBytesVol = Math.max(0, sizeBytes - freeBytes);
    const usedPercentVol = sizeBytes > 0 ? round1((usedBytesVol / sizeBytes) * 100) : 0;
    const freePercentVol = sizeBytes > 0 ? round1((freeBytes / sizeBytes) * 100) : 0;
    const driveType = Number(v.DriveType) || 3;
    return {
      drive: cleanStr(v.DeviceID, ''),
      label: cleanStr(v.VolumeName, driveType === 2 ? 'Unidade Removível' : 'Disco Local'),
      fileSystem: cleanStr(v.FileSystem, ''),
      removable: driveType === 2,
      sizeBytes,
      freeBytes,
      usedBytes: usedBytesVol,
      usedPercent: usedPercentVol,
      freePercent: freePercentVol,
      sizeGb: round1(sizeBytes / (1024 ** 3)),
      freeGb: round1(freeBytes / (1024 ** 3)),
    };
  });

  const volByDrive = new Map(volumes.map((v) => [v.drive.toUpperCase(), v]));
  const diskLettersMap = (data.diskLetters && typeof data.diskLetters === 'object') ? data.diskLetters : {};

  // Discos físicos enriquecidos com driveLetters, removable e busType
  const physical = toArray(data.physical).map((d) => {
    const sizeBytes = Number(d.Size) || 0;
    const rawMedia = cleanStr(d.MediaType, 'Unspecified');
    const busType = normalizeBusType(d.BusType);
    const deviceId = d.DeviceId !== undefined && d.DeviceId !== null ? String(d.DeviceId) : null;
    const driveLetters = deviceId && diskLettersMap[deviceId]
      ? toArray(diskLettersMap[deviceId]).map((lt) => cleanStr(lt).toUpperCase()).filter(Boolean)
      : [];

    const hasRemovableVol = driveLetters.some((lt) => {
      const v = volByDrive.get(lt);
      return v && v.removable;
    });
    const removable = busType === 'USB' || busType === 'SD' || hasRemovableVol || /removable|external/i.test(rawMedia);

    let mediaType = rawMedia;
    if (busType === 'NVMe') mediaType = 'NVMe SSD';
    else if (removable && /ssd/i.test(rawMedia)) mediaType = 'SSD Externo';
    else if (removable && /hdd/i.test(rawMedia)) mediaType = 'HD Externo';
    else if (removable) mediaType = 'USB / Removível';
    else if (/ssd/i.test(rawMedia)) mediaType = 'SSD';
    else if (/hdd/i.test(rawMedia)) mediaType = 'HDD';

    return {
      deviceId,
      name: cleanStr(d.FriendlyName, cleanStr(d.Model, 'Disco')),
      model: cleanStr(d.Model, cleanStr(d.FriendlyName, 'Disco')),
      mediaType,
      busType,
      removable,
      driveLetters,
      health: cleanStr(d.HealthStatus, 'Unknown'),
      status: cleanStr(d.OperationalStatus, 'Unknown'),
      sizeBytes,
      sizeGb: round1(sizeBytes / (1024 ** 3)),
    };
  });

  const sysDrive = cleanStr(process.env.SystemDrive, 'C:').toUpperCase();
  const primaryVol = volumes.find((v) => v.drive.toUpperCase() === sysDrive) || volumes[0] || null;
  const sysDiskNum = data.sysDiskNumber !== undefined && data.sysDiskNumber !== null ? String(data.sysDiskNumber) : null;
  const primaryPhys =
    (sysDiskNum !== null ? physical.find((p) => p.deviceId === sysDiskNum) : null) ||
    physical.find((p) => p.driveLetters && p.driveLetters.includes(sysDrive)) ||
    physical[0] ||
    null;

  const primary = primaryVol
    ? {
        drive: primaryVol.drive,
        label: primaryVol.label,
        model: primaryPhys ? primaryPhys.model : primaryVol.label,
        mediaType: primaryPhys ? primaryPhys.mediaType : 'SSD',
        busType: primaryPhys ? primaryPhys.busType : 'Desconhecido',
        removable: primaryPhys ? primaryPhys.removable : false,
        sizeBytes: primaryVol.sizeBytes,
        freeBytes: primaryVol.freeBytes,
        usedBytes: primaryVol.usedBytes,
        usedPercent: primaryVol.usedPercent,
        freePercent: primaryVol.freePercent,
        sizeGb: primaryVol.sizeGb,
        freeGb: primaryVol.freeGb,
      }
    : null;

  const disks = { physical, volumes, primary };

  // Sistema Operacional
  const os0 = toArray(data.osInfo)[0] || {};
  const build = Number(os0.BuildNumber) || Number((os.release().split('.')[2]) || 0);
  const osSummary = {
    caption: cleanStr(os0.Caption, `Windows ${build >= 22000 ? '11' : '10'}`),
    version: cleanStr(os0.Version, os.release()),
    build,
    arch: cleanStr(os0.OSArchitecture, os.arch()),
    hostname: os.hostname(),
    installDate: normalizeDriverDate(os0.InstallDate),
  };

  return {
    quick: false,
    cpu,
    gpu,
    memory,
    motherboard,
    disks,
    os: osSummary,
    displays,
    uptimeSeconds,
  };
}

module.exports = {
  getQuickSystemInfo,
  getSystemInfo,
};
