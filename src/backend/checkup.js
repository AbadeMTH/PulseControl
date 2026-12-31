'use strict';

const os = require('os');
const winutil = require('./winutil');
const sysinfo = require('./sysinfo');

const CHECKUP_PS = `
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'

# 1. Firmware (UEFI vs Legacy BIOS) sem compilar C# (instantaneo, funciona sem admin)
$firmwareType = 'Unknown'
try {
  if (Test-Path -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\SecureBoot\\State') {
    $firmwareType = 'UEFI'
  } else {
    $peFw = (Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control' -Name 'PEFirmwareType' -ErrorAction SilentlyContinue).PEFirmwareType
    if ([int]$peFw -eq 2) { $firmwareType = 'UEFI' }
    elseif ([int]$peFw -eq 1) { $firmwareType = 'BIOS' }
    elseif ($env:firmware_type) { $firmwareType = [string]$env:firmware_type }
  }
} catch {
  if ($env:firmware_type) { $firmwareType = [string]$env:firmware_type }
}

# 2. Secure Boot via registro (somente leitura, funciona sem admin)
$secureBootEnabled = $null
try {
  $sb = Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\SecureBoot\\State' -Name 'UEFISecureBootEnabled' -ErrorAction Stop
  if ($null -ne $sb.UEFISecureBootEnabled) {
    $secureBootEnabled = ([int]$sb.UEFISecureBootEnabled -eq 1)
  }
} catch {}

# 3. TPM 2.0 via Win32_Tpm ou fallback tpmtool (funciona sem admin)
$tpmPresent = $null
$tpmReady = $null
$tpmVersion = ''
try {
  $tpm = Get-CimInstance -Namespace 'root\\cimv2\\security\\microsofttpm' -ClassName 'Win32_Tpm' -ErrorAction Stop | Select-Object -First 1
  if ($tpm) {
    $tpmPresent = $true
    $tpmReady = ($tpm.IsEnabled_InitialValue -eq $true -and $tpm.IsActivated_InitialValue -eq $true)
    $tpmVersion = [string]$tpm.SpecVersion
  }
} catch {}

if ($null -eq $tpmPresent) {
  try {
    $rawTpmLines = @(& tpmtool getdeviceinformation 2>&1 | ForEach-Object { [string]$_ } | Where-Object { $_ -match '^\\s*-' })
    if ($rawTpmLines.Count -ge 2) {
      # Ordem posicional fixa do tpmtool (independente de idioma):
      # [0] -TPM Present: True/False, [1] -TPM Version: 2.0, [2+] Ready/Initialized
      $val0 = ($rawTpmLines[0] -replace '^[^:]+:\\s*', '').Trim()
      if ($val0 -match '^(True|False|Verdadeiro|Falso|1|0)$') {
        $tpmPresent = ($val0 -match '^(True|Verdadeiro|1)$')
      }
      $val1 = ($rawTpmLines[1] -replace '^[^:]+:\\s*', '').Trim()
      if ($val1 -match '([0-9]+\\.[0-9]+)') {
        $tpmVersion = $Matches[1]
      }
      $rawTpm = $rawTpmLines -join "\`n"
      if ($rawTpm -match '(?:TPM\\s+Ready|Inicializado|Pronto\\s+para\\s+Armazenamento|Ready\\s+for\\s+Storage)\\s*:\\s*(True|False)') {
        $tpmReady = ($Matches[1] -eq 'True')
      } elseif ($rawTpmLines.Count -ge 5) {
        $valReady = ($rawTpmLines[4] -replace '^[^:]+:\\s*', '').Trim()
        if ($valReady -match '^(True|False)$') { $tpmReady = ($valReady -eq 'True') }
      }
    }
  } catch {}
}

# 4. Antivírus via SecurityCenter2 (filtrando entradas obsoletas cujo executável não existe) + fallback Defender
$avProducts = @()
try {
  $avs = @(Get-CimInstance -Namespace 'root\\SecurityCenter2' -ClassName 'AntiVirusProduct' -ErrorAction Stop)
  foreach ($a in $avs) {
    $exeRaw = [string]$a.pathToSignedProductExe
    if ($exeRaw) {
      $exeExpanded = [Environment]::ExpandEnvironmentVariables($exeRaw.Trim().Trim('"'))
      if ($exeExpanded -and -not ($exeExpanded -match '^windowsdefender://') -and -not (Test-Path -LiteralPath $exeExpanded)) {
        continue
      }
    }
    $state = [int]$a.productState
    $enabled = (($state -band 0x1000) -ne 0)
    $upToDate = (($state -band 0x00F0) -eq 0)
    $avProducts += [pscustomobject]@{
      name = [string]$a.displayName
      enabled = $enabled
      upToDate = $upToDate
      state = $state
    }
  }
} catch {}

$defenderRunning = $null
try {
  $svc = Get-Service -Name 'WinDefend' -ErrorAction Stop
  $defenderRunning = ($svc.Status -eq 'Running')
} catch {}

# 5. Firewall do Windows + Firewalls de terceiros via SecurityCenter2
$fwProfiles = @()
try {
  $fwMap = @(
    @{ Name = 'Domain'; Key = 'DomainProfile' },
    @{ Name = 'Private'; Key = 'StandardProfile' },
    @{ Name = 'Public'; Key = 'PublicProfile' }
  )
  foreach ($m in $fwMap) {
    $p = Get-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Services\\SharedAccess\\Parameters\\FirewallPolicy\\$($m.Key)" -Name 'EnableFirewall' -ErrorAction SilentlyContinue
    if ($null -ne $p -and $null -ne $p.EnableFirewall) {
      $fwProfiles += [pscustomobject]@{ Name = $m.Name; Enabled = ([int]$p.EnableFirewall -ne 0) }
    }
  }
} catch {}

$thirdPartyFirewalls = @()
try {
  $fws = @(Get-CimInstance -Namespace 'root\\SecurityCenter2' -ClassName 'FirewallProduct' -ErrorAction Stop)
  foreach ($fw in $fws) {
    $st = [int]$fw.productState
    $en = (($st -band 0x1000) -ne 0)
    if ($en -and $fw.displayName) {
      $thirdPartyFirewalls += [string]$fw.displayName
    }
  }
} catch {}

# 5b. GPU PCIe Link Width / Gen via Get-PnpDeviceProperty
$gpuPcie = $null
try {
  $gpus = @(Get-PnpDevice -Class Display -Status OK -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -match '^PCI\\\\' })
  foreach ($g in $gpus) {
    $curW = (Get-PnpDeviceProperty -InstanceId $g.InstanceId -KeyName 'DEVPKEY_PciDevice_CurrentLinkWidth' -ErrorAction SilentlyContinue).Data
    $maxW = (Get-PnpDeviceProperty -InstanceId $g.InstanceId -KeyName 'DEVPKEY_PciDevice_MaxLinkWidth' -ErrorAction SilentlyContinue).Data
    $curS = (Get-PnpDeviceProperty -InstanceId $g.InstanceId -KeyName 'DEVPKEY_PciDevice_CurrentLinkSpeed' -ErrorAction SilentlyContinue).Data
    $maxS = (Get-PnpDeviceProperty -InstanceId $g.InstanceId -KeyName 'DEVPKEY_PciDevice_MaxLinkSpeed' -ErrorAction SilentlyContinue).Data
    if ($curW -and $maxW) {
      $gpuPcie = [pscustomobject]@{
        name = [string]$g.FriendlyName
        currentWidth = [int]$curW
        maxWidth = [int]$maxW
        currentGen = if ($curS) { [int]$curS } else { $null }
        maxGen = if ($maxS) { [int]$maxS } else { $null }
      }
      if ([int]$maxW -ge 8) { break }
    }
  }
} catch {}

# 6. Disco físico do volume do sistema (C:) via WMI leve (evita carregar modulo Storage lento)
$systemDriveMedia = ''
$systemDriveBus = ''
$systemDriveModel = ''
$systemDiskIndex = $null
try {
  $sysDrive = if ($env:SystemDrive) { $env:SystemDrive } else { 'C:' }
  $parts = @(Get-CimInstance -Query "ASSOCIATORS OF {Win32_LogicalDisk.DeviceID='$sysDrive'} WHERE AssocClass=Win32_LogicalDiskToPartition" -ErrorAction Stop)
  if ($parts.Count -gt 0) {
    $systemDiskIndex = [int]$parts[0].DiskIndex
    $drives = @(Get-CimInstance -Query "ASSOCIATORS OF {Win32_DiskPartition.DeviceID='$($parts[0].DeviceID)'} WHERE AssocClass=Win32_DiskDriveToDiskPartition" -ErrorAction Stop)
    if ($drives.Count -gt 0) {
      $systemDriveModel = [string]$drives[0].Model
    }
  }
} catch {}

[pscustomobject]@{
  firmwareType = $firmwareType
  secureBootEnabled = $secureBootEnabled
  tpmPresent = $tpmPresent
  tpmReady = $tpmReady
  tpmVersion = $tpmVersion
  avProducts = $avProducts
  defenderRunning = $defenderRunning
  fwProfiles = $fwProfiles
  thirdPartyFirewalls = $thirdPartyFirewalls
  gpuPcie = $gpuPcie
  systemDriveMedia = $systemDriveMedia
  systemDriveBus = $systemDriveBus
  systemDriveModel = $systemDriveModel
  systemDiskIndex = $systemDiskIndex
} | ConvertTo-Json -Depth 4 -Compress
`;

function toArray(v) {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

function parseSlotInfo(mod, zeroBased = false) {
  const combined = `${mod.bank || ''} ${mod.slot || ''}`.toUpperCase();
  // Padrões explícitos A1/A2/B1/B2
  const abMatch = combined.match(/\b(?:DIMM[_ -]?)?([AB])([12])\b/);
  if (abMatch) {
    return { channel: abMatch[1], slotNum: Number(abMatch[2]), raw: mod.slot || mod.bank || '' };
  }
  // Padrões ChannelA-DIMM0 / ChannelB-DIMM1 (ou 1-based ChannelA-DIMM1 / DIMM2)
  const chDimm = combined.match(/CHANNEL\s*([AB])[^0-9]*DIMM\s*([0123])/);
  if (chDimm) {
    const idx = Number(chDimm[2]);
    const slotNum = zeroBased ? idx + 1 : idx;
    return { channel: chDimm[1], slotNum, raw: mod.slot || mod.bank || '' };
  }
  // P0 CHANNEL A / B
  const chOnly = combined.match(/CHANNEL\s*([AB01])/);
  const dimmOnly = combined.match(/DIMM\s*([0123])/);
  if (chOnly) {
    const ch = chOnly[1] === '0' ? 'A' : (chOnly[1] === '1' ? 'B' : chOnly[1]);
    const sn = dimmOnly ? (zeroBased ? Number(dimmOnly[1]) + 1 : Number(dimmOnly[1])) : null;
    return { channel: ch, slotNum: sn, raw: mod.slot || mod.bank || '' };
  }
  return { channel: null, slotNum: null, raw: mod.slot || mod.bank || '' };
}

function evaluateRamChannelAndSlots(memory, isLaptop) {
  const modules = Array.isArray(memory.modules) ? memory.modules : [];
  const count = modules.length;
  const totalSlots = Number(memory.totalSlots) || count;

  if (count === 0) {
    return {
      id: 'ram-channel',
      group: 'Memória RAM',
      title: 'Dual Channel e Posição dos Slots',
      status: 'info',
      headline: 'Não foi possível ler os módulos físicos via SMBIOS',
      detail: 'Alguns notebooks com memória soldada ou máquinas virtuais não expõem detalhes individuais dos pentes.',
    };
  }

  if (count === 1) {
    if (totalSlots <= 1 && isLaptop) {
      return {
        id: 'ram-channel',
        group: 'Memória RAM',
        title: 'Dual Channel e Posição dos Slots',
        status: 'info',
        headline: '1 módulo detectado (slot único)',
        detail: 'Este equipamento reporta apenas 1 slot disponível para memória.',
      };
    }
    return {
      id: 'ram-channel',
      group: 'Memória RAM',
      title: 'Dual Channel e Posição dos Slots',
      status: 'warn',
      headline: `Single Channel detectado (1 de ${totalSlots} slots ocupados)`,
      detail: 'Operar com apenas 1 pente reduz pela metade a largura de banda da memória. Instalar um segundo módulo idêntico melhora significativamente o desempenho em jogos e multitarefa.',
      actionPage: 'memory',
    };
  }

  if (count === 3) {
    return {
      id: 'ram-channel',
      group: 'Memória RAM',
      title: 'Dual Channel e Posição dos Slots',
      status: 'warn',
      headline: `Configuração assimétrica (3 de ${totalSlots} slots ocupados)`,
      detail: '3 módulos operam em Flex Mode (parte da RAM em Single Channel). Para máxima estabilidade e desempenho, recomenda-se 2 ou 4 pentes idênticos.',
    };
  }

  // 2 módulos em placa de 4 slots -> verifica A2/B2
  if (count === 2 && totalSlots === 4) {
    const zeroBased = modules.some((m) => /DIMM\s*0\b/i.test(`${m.bank || ''} ${m.slot || ''}`));
    const parsed = modules.map((m) => parseSlotInfo(m, zeroBased));
    const [p1, p2] = parsed;
    const labels = modules.map((m) => m.slot || m.bank || 'Slot').join(' + ');

    if (p1.channel && p2.channel) {
      if (p1.channel === p2.channel) {
        return {
          id: 'ram-channel',
          group: 'Memória RAM',
          title: 'Dual Channel e Posição dos Slots',
          status: 'fail',
          headline: `Módulos no mesmo canal (${labels}) — Single Channel!`,
          detail: 'Os 2 pentes estão instalados no mesmo canal de memória. Mova os pentes para os slots A2 e B2 (consulte o manual da placa-mãe) para ativar o Dual Channel.',
        };
      }
      if (p1.slotNum === 2 && p2.slotNum === 2) {
        return {
          id: 'ram-channel',
          group: 'Memória RAM',
          title: 'Dual Channel e Posição dos Slots',
          status: 'ok',
          headline: `Dual Channel ideal em A2/B2 (${labels})`,
          detail: 'Os 2 módulos estão distribuídos nos canais recomendados (A2 e B2), garantindo Dual Channel e melhor estabilidade para XMP/EXPO.',
        };
      }
      if (p1.slotNum === 1 && p2.slotNum === 1) {
        return {
          id: 'ram-channel',
          group: 'Memória RAM',
          title: 'Dual Channel e Posição dos Slots',
          status: 'warn',
          headline: `Dual Channel ativo, mas fora de A2/B2 (${labels})`,
          detail: 'O Dual Channel está funcionando, porém a maioria das placas-mãe de 4 slots recomenda usar A2 e B2 para melhor integridade de sinal e estabilidade de XMP/EXPO.',
        };
      }
    }

    return {
      id: 'ram-channel',
      group: 'Memória RAM',
      title: 'Dual Channel e Posição dos Slots',
      status: 'ok',
      headline: `2 módulos instalados em placa de 4 slots (${labels})`,
      detail: 'Verifique no manual da placa-mãe se os módulos ocupam os slots preferenciais (geralmente A2 e B2) para garantir Dual Channel e melhor estabilidade.',
    };
  }

  return {
    id: 'ram-channel',
    group: 'Memória RAM',
    title: 'Dual Channel e Posição dos Slots',
    status: 'ok',
    headline: `Multi-Channel ativo (${count} módulos em ${totalSlots} slots)`,
    detail: `Configuração simétrica com ${count} pentes de memória instalados.`,
  };
}

function evaluateRamKit(memory) {
  const modules = Array.isArray(memory.modules) ? memory.modules : [];
  if (modules.length < 2) {
    return {
      id: 'ram-kit',
      group: 'Memória RAM',
      title: 'Kit de Memória Idêntico',
      status: 'info',
      headline: modules.length === 1 ? 'Apenas 1 módulo instalado' : 'Sem dados de módulos',
      detail: 'A comparação de compatibilidade entre pentes se aplica quando há 2 ou mais módulos instalados.',
    };
  }

  const caps = new Set(modules.map((m) => m.capacityBytes));
  const parts = new Set(modules.map((m) => (m.partNumber || '').trim().toUpperCase()).filter(Boolean));
  const makers = new Set(modules.map((m) => (m.manufacturer || '').trim().toUpperCase()).filter((x) => x && x !== 'DESCONHECIDO'));
  const speeds = new Set(modules.map((m) => m.speedMhz).filter((s) => s > 0));

  if (caps.size > 1) {
    const desc = modules.map((m) => `${m.capacityGb} GB`).join(' + ');
    return {
      id: 'ram-kit',
      group: 'Memória RAM',
      title: 'Kit de Memória Idêntico',
      status: 'warn',
      headline: `Capacidades diferentes detectadas (${desc})`,
      detail: 'Misturar módulos com capacidades diferentes pode ativar Flex Mode e dificultar perfis XMP/EXPO.',
    };
  }

  if (parts.size > 1 || makers.size > 1 || speeds.size > 1) {
    return {
      id: 'ram-kit',
      group: 'Memória RAM',
      title: 'Kit de Memória Idêntico',
      status: 'warn',
      headline: 'Módulos de modelos ou fabricantes diferentes',
      detail: 'Os pentes têm a mesma capacidade, mas códigos de modelo/fabricante ou frequências nominais distintos. O sistema nivela todos pelo módulo mais lento.',
    };
  }

  const m0 = modules[0];
  return {
    id: 'ram-kit',
    group: 'Memória RAM',
    title: 'Kit de Memória Idêntico',
    status: 'ok',
    headline: `Kit homogêneo (${modules.length}x ${m0.capacityGb} GB ${m0.type})`,
    detail: `Todos os módulos possuem mesma capacidade, fabricante (${m0.manufacturer}) e especificação${m0.partNumber ? ` (${m0.partNumber})` : ''}.`,
  };
}

function evaluateRamSpeed(memory, isLaptop) {
  const modules = Array.isArray(memory.modules) ? memory.modules : [];
  const configured = Number(memory.configuredSpeedMhz) || 0;
  const rated = Number(memory.speedMhz) || 0;
  const memType = memory.type || 'Desconhecido';

  if (!configured && !rated) {
    return {
      id: 'ram-speed',
      group: 'Memória RAM',
      title: 'Velocidade da Memória (XMP / EXPO)',
      status: 'info',
      headline: 'Frequência da RAM não reportada pelo firmware',
      detail: 'Não foi possível ler o clock atual da memória via WMI.',
    };
  }

  const maxRated = modules.reduce((mx, m) => {
    let sp = Number(m.speedMhz) || 0;
    if (m.partNumber) {
      const pnMatch = String(m.partNumber).match(/(\d{4})(?=C\d{2}|[A-Z]|$)/i);
      if (pnMatch) {
        const pnSpeed = Number(pnMatch[1]);
        if (pnSpeed >= 1600 && pnSpeed <= 9600 && pnSpeed > sp) {
          sp = pnSpeed;
        }
      }
    }
    return Math.max(mx, sp);
  }, rated);
  const minConfigured = modules.reduce((mn, m) => {
    const v = m.configuredSpeedMhz || m.speedMhz || 0;
    return v > 0 && (mn === 0 || v < mn) ? v : mn;
  }, configured);

  if (maxRated > 0 && minConfigured > 0 && minConfigured < maxRated - 100) {
    return {
      id: 'ram-speed',
      group: 'Memória RAM',
      title: 'Velocidade da Memória (XMP / EXPO)',
      status: 'warn',
      headline: `Operando em ${minConfigured} MT/s (nominal: ${maxRated} MT/s)`,
      detail: 'A memória está rodando abaixo da velocidade nominal dos módulos. Ative o perfil XMP, DOCP ou EXPO na BIOS para liberar a frequência total.',
    };
  }

  if (!isLaptop && memType === 'DDR4' && minConfigured > 0 && minConfigured <= 2133) {
    return {
      id: 'ram-speed',
      group: 'Memória RAM',
      title: 'Velocidade da Memória (XMP / EXPO)',
      status: 'warn',
      headline: `DDR4 em ${minConfigured} MT/s (padrão JEDEC — possível XMP desligado)`,
      detail: '2133 MT/s é o clock base de fábrica de memórias DDR4 sem XMP/DOCP. Se seu kit for de 3000/3200/3600 MT/s, ative o perfil XMP na BIOS.',
    };
  }

  if (!isLaptop && memType === 'DDR5' && minConfigured > 0 && minConfigured <= 4800) {
    return {
      id: 'ram-speed',
      group: 'Memória RAM',
      title: 'Velocidade da Memória (XMP / EXPO)',
      status: 'warn',
      headline: `DDR5 em ${minConfigured} MT/s (padrão JEDEC — verifique XMP/EXPO)`,
      detail: '4800 MT/s é o clock base de memórias DDR5. Caso seu kit suporte 5600/6000+ MT/s, ative XMP ou EXPO na BIOS.',
    };
  }

  return {
    id: 'ram-speed',
    group: 'Memória RAM',
    title: 'Velocidade da Memória (XMP / EXPO)',
    status: 'ok',
    headline: `${memType} operando em ${minConfigured || maxRated} MT/s`,
    detail: 'A memória está operando em frequência compatível com sua especificação.',
  };
}

/**
 * Executa auditoria completa e somente leitura da saúde do PC.
 * @param {{ onProgress?: (info: { step: number, total: number, label: string }) => void }} [opts]
 * @returns {Promise<{ score: { ok: number, warn: number, fail: number, total: number }, items: Array<object> }>}
 */
async function runCheckup(opts = {}) {
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
  const totalSteps = 4;

  const emit = (step, label) => {
    try {
      onProgress({ step, total: totalSteps, label });
    } catch {
      // Ignora erros de callback
    }
  };

  emit(1, 'Coletando inventário de hardware e monitores...');
  const hwPromise = opts && opts.sysinfoData
    ? Promise.resolve(opts.sysinfoData)
    : sysinfo.getSystemInfo();
  const [hwRes, secRes] = await Promise.allSettled([
    hwPromise,
    winutil.runPowerShellJson(CHECKUP_PS, { timeoutMs: 20000 }),
  ]);

  emit(2, 'Analisando segurança, UEFI, Secure Boot e TPM 2.0...');
  const hw = hwRes.status === 'fulfilled' && hwRes.value ? hwRes.value : {
    cpu: {}, gpu: [], memory: { totalGb: Math.round(os.totalmem() / (1024 ** 3)), modules: [] },
    motherboard: {}, disks: { physical: [], volumes: [] }, os: {}, displays: [],
  };
  const sec = secRes.status === 'fulfilled' && secRes.value ? secRes.value : {};

  const items = [];

  // 1. Secure Boot & UEFI
  const firmware = sec.firmwareType || 'Unknown';
  const isUefi = firmware === 'UEFI';
  const sbEnabled = sec.secureBootEnabled;

  if (isUefi && sbEnabled === true) {
    items.push({
      id: 'secure-boot',
      group: 'Segurança e Plataforma',
      title: 'Secure Boot e Firmware UEFI',
      status: 'ok',
      headline: 'UEFI ativo com Secure Boot habilitado',
      detail: 'Inicialização segura ativa. Atende aos requisitos de segurança do Windows 11 e sistemas anti-cheat modernos.',
    });
  } else if (isUefi && sbEnabled === false) {
    items.push({
      id: 'secure-boot',
      group: 'Segurança e Plataforma',
      title: 'Secure Boot e Firmware UEFI',
      status: 'warn',
      headline: 'UEFI ativo, mas Secure Boot está desligado',
      detail: 'Alguns jogos competitivos (ex.: Valorant/Vanguard, EA Javelin) e o Windows 11 exigem Secure Boot habilitado na BIOS.',
    });
  } else if (firmware === 'BIOS') {
    items.push({
      id: 'secure-boot',
      group: 'Segurança e Plataforma',
      title: 'Secure Boot e Firmware UEFI',
      status: 'fail',
      headline: 'Modo Legacy BIOS detectado (Secure Boot indisponível)',
      detail: 'O sistema iniciou em modo Legacy/CSM em vez de UEFI. Isso impede o uso do Secure Boot e limita compatibilidade com Windows 11 e anti-cheats.',
    });
  } else {
    items.push({
      id: 'secure-boot',
      group: 'Segurança e Plataforma',
      title: 'Secure Boot e Firmware UEFI',
      status: 'info',
      headline: 'Estado do Secure Boot não pôde ser confirmado',
      detail: 'Não foi possível ler a chave de estado do Secure Boot neste ambiente.',
    });
  }

  // 2. TPM 2.0
  const tpmPresent = sec.tpmPresent;
  const tpmReady = sec.tpmReady;
  const tpmVersion = String(sec.tpmVersion || '').trim();
  const isTpm2 = /^2\./.test(tpmVersion) || tpmVersion.includes('2.0');

  if (tpmPresent === true && isTpm2 && tpmReady !== false) {
    items.push({
      id: 'tpm-2',
      group: 'Segurança e Plataforma',
      title: 'Módulo TPM 2.0',
      status: 'ok',
      headline: `TPM 2.0 ativo e pronto (versão ${tpmVersion})`,
      detail: 'O módulo de segurança de hardware TPM 2.0 está funcionando corretamente.',
    });
  } else if (tpmPresent === true && isTpm2 && tpmReady === false) {
    items.push({
      id: 'tpm-2',
      group: 'Segurança e Plataforma',
      title: 'Módulo TPM 2.0',
      status: 'warn',
      headline: `TPM 2.0 presente, mas não inicializado (${tpmVersion})`,
      detail: 'Verifique na BIOS se o fTPM (AMD) ou PTT (Intel) está totalmente habilitado e inicializado no Windows.',
    });
  } else if (tpmPresent === true && tpmVersion) {
    items.push({
      id: 'tpm-2',
      group: 'Segurança e Plataforma',
      title: 'Módulo TPM 2.0',
      status: 'fail',
      headline: `TPM versão ${tpmVersion} detectado (não é 2.0)`,
      detail: 'O Windows 11 e vários sistemas anti-cheat requerem TPM 2.0.',
    });
  } else if (tpmPresent === false) {
    items.push({
      id: 'tpm-2',
      group: 'Segurança e Plataforma',
      title: 'Módulo TPM 2.0',
      status: 'fail',
      headline: 'TPM 2.0 não detectado ou desabilitado na BIOS',
      detail: 'Ative AMD fTPM ou Intel PTT nas configurações de segurança da BIOS/UEFI.',
    });
  } else {
    items.push({
      id: 'tpm-2',
      group: 'Segurança e Plataforma',
      title: 'Módulo TPM 2.0',
      status: 'info',
      headline: 'Status do TPM indisponível sem privilégios elevados',
      detail: 'Execute o PulseControl como Administrador para leitura completa via WMI do módulo TPM.',
    });
  }

  // 3. Plataforma Windows 11 (UEFI + Secure Boot + TPM 2.0)
  const win11Ready = isUefi && sbEnabled === true && tpmPresent === true && isTpm2;
  const win11HardFail = firmware === 'BIOS' || tpmPresent === false;
  if (win11Ready) {
    items.push({
      id: 'win11-platform',
      group: 'Segurança e Plataforma',
      title: 'Plataforma Windows 11',
      status: 'ok',
      headline: 'Pronto para Windows 11 e anti-cheats modernos',
      detail: 'UEFI, Secure Boot e TPM 2.0 estão todos habilitados e em conformidade.',
    });
  } else if (win11HardFail) {
    items.push({
      id: 'win11-platform',
      group: 'Segurança e Plataforma',
      title: 'Plataforma Windows 11',
      status: 'fail',
      headline: 'Requisitos essenciais de plataforma pendentes',
      detail: 'O Windows 11 requer UEFI + Secure Boot + TPM 2.0 ativos simultaneamente.',
    });
  } else {
    items.push({
      id: 'win11-platform',
      group: 'Segurança e Plataforma',
      title: 'Plataforma Windows 11',
      status: 'warn',
      headline: 'Conformidade parcial (verifique Secure Boot / TPM)',
      detail: 'Um ou mais requisitos (UEFI, Secure Boot ou TPM 2.0) estão desligados ou não puderam ser confirmados.',
    });
  }

  // 4. Virtualização habilitada na BIOS
  if (hw.cpu && hw.cpu.virtualization === true) {
    items.push({
      id: 'virtualization',
      group: 'Segurança e Plataforma',
      title: 'Virtualização na BIOS (VT-x / AMD-V)',
      status: 'ok',
      headline: 'Virtualização de hardware habilitada',
      detail: 'Suporte a WSL2, máquinas virtuais, emuladores e isolamento de núcleo disponível.',
    });
  } else {
    items.push({
      id: 'virtualization',
      group: 'Segurança e Plataforma',
      title: 'Virtualização na BIOS (VT-x / AMD-V)',
      status: 'warn',
      headline: 'Virtualização desabilitada na BIOS (ou não reportada)',
      detail: 'Se você utiliza WSL2, Docker ou emuladores, habilite Intel VT-x ou AMD SVM na BIOS.',
    });
  }

  // 5. Antivírus ativo
  const avList = toArray(sec.avProducts);
  const activeAvs = avList.filter((a) => a && a.enabled);
  if (activeAvs.length > 0) {
    const names = activeAvs.map((a) => a.name).join(', ');
    const outdated = activeAvs.every((a) => !a.upToDate);
    items.push({
      id: 'antivirus',
      group: 'Segurança e Plataforma',
      title: 'Antivírus Ativo',
      status: outdated ? 'warn' : 'ok',
      headline: outdated ? `${names} ativo (assinaturas desatualizadas)` : `Proteção ativa: ${names}`,
      detail: outdated
        ? 'O antivírus está ativo, mas suas definições podem estar desatualizadas. Atualize pelo Windows Update ou pelo painel do antivírus.'
        : 'Proteção em tempo real detectada e em funcionamento.',
    });
  } else if (sec.defenderRunning === true) {
    items.push({
      id: 'antivirus',
      group: 'Segurança e Plataforma',
      title: 'Antivírus Ativo',
      status: 'ok',
      headline: 'Serviço Microsoft Defender em execução',
      detail: 'O serviço WinDefend está ativo protegendo o sistema.',
    });
  } else {
    items.push({
      id: 'antivirus',
      group: 'Segurança e Plataforma',
      title: 'Antivírus Ativo',
      status: 'fail',
      headline: 'Nenhum antivírus ativo detectado',
      detail: 'Ative o Microsoft Defender ou uma solução antivírus confiável para proteger o sistema.',
    });
  }

  // 6. Firewall do Windows ou de terceiros
  const fwProfiles = toArray(sec.fwProfiles);
  const thirdPartyFws = toArray(sec.thirdPartyFirewalls).filter(Boolean);
  if (thirdPartyFws.length > 0) {
    items.push({
      id: 'firewall',
      group: 'Segurança e Plataforma',
      title: 'Firewall do Sistema',
      status: 'ok',
      headline: `Firewall ativo: ${thirdPartyFws.join(', ')}`,
      detail: 'Firewall dedicado de terceiros detectado e ativo na Central de Segurança do Windows.',
    });
  } else if (fwProfiles.length > 0) {
    const enabledCount = fwProfiles.filter((p) => p && (p.Enabled === true || p.Enabled === 1)).length;
    const disabledNames = fwProfiles
      .filter((p) => p && !(p.Enabled === true || p.Enabled === 1))
      .map((p) => p.Name);

    if (enabledCount === fwProfiles.length) {
      items.push({
        id: 'firewall',
        group: 'Segurança e Plataforma',
        title: 'Firewall do Windows',
        status: 'ok',
        headline: 'Todos os perfis do Firewall estão ativos',
        detail: 'Os perfis Domínio, Privado e Público do Windows Defender Firewall estão ativados.',
      });
    } else if (enabledCount === 0) {
      items.push({
        id: 'firewall',
        group: 'Segurança e Plataforma',
        title: 'Firewall do Windows',
        status: 'fail',
        headline: 'Firewall do Windows totalmente desativado',
        detail: 'Nenhum perfil de firewall está ativo. Reative-o nas configurações de Segurança do Windows (a menos que utilize firewall dedicado de terceiros).',
      });
    } else {
      items.push({
        id: 'firewall',
        group: 'Segurança e Plataforma',
        title: 'Firewall do Windows',
        status: 'warn',
        headline: `Firewall desativado em: ${disabledNames.join(', ')}`,
        detail: 'Recomenda-se manter ao menos os perfis Privado e Público habilitados.',
      });
    }
  } else {
    items.push({
      id: 'firewall',
      group: 'Segurança e Plataforma',
      title: 'Firewall do Windows',
      status: 'info',
      headline: 'Não foi possível consultar os perfis do Firewall',
      detail: 'Verifique manualmente em Segurança do Windows > Firewall e proteção de rede.',
    });
  }

  emit(3, 'Analisando memória RAM, Dual Channel, XMP/EXPO e discos...');

  // 7 & 8. Memória: Dual Channel/Slots, Kit Idêntico, Velocidade/XMP, Quantidade >= 16 GB
  const isLaptop = Boolean(hw.motherboard && hw.motherboard.isLaptop);
  items.push(evaluateRamChannelAndSlots(hw.memory || {}, isLaptop));
  items.push(evaluateRamKit(hw.memory || {}));
  items.push(evaluateRamSpeed(hw.memory || {}, isLaptop));

  const ramGb = Number(hw.memory && hw.memory.totalGb) || Math.round(os.totalmem() / (1024 ** 3));
  if (ramGb >= 15.5) {
    items.push({
      id: 'ram-capacity',
      group: 'Memória RAM',
      title: 'Quantidade de Memória RAM',
      status: 'ok',
      headline: `${Math.round(ramGb)} GB de RAM instalados`,
      detail: 'Capacidade adequada para jogos modernos, navegadores e multitarefa no Windows 10/11.',
    });
  } else if (ramGb >= 7.5) {
    items.push({
      id: 'ram-capacity',
      group: 'Memória RAM',
      title: 'Quantidade de Memória RAM',
      status: 'warn',
      headline: `${Math.round(ramGb)} GB de RAM (recomendado: 16 GB ou mais)`,
      detail: 'Sistemas com menos de 16 GB podem sofrer travamentos em jogos atuais e uso intenso de abas. Use a limpeza de RAM antes de jogar.',
      actionPage: 'memory',
    });
  } else {
    items.push({
      id: 'ram-capacity',
      group: 'Memória RAM',
      title: 'Quantidade de Memória RAM',
      status: 'fail',
      headline: `Apenas ${ramGb} GB de RAM instalados`,
      detail: 'Menos de 8 GB causa uso pesado de arquivo de paginação no disco e quedas severas de desempenho.',
      actionPage: 'memory',
    });
  }

  // 9. Saúde dos Discos (Get-PhysicalDisk HealthStatus + SSD vs HDD)
  const physicalDisks = (hw.disks && Array.isArray(hw.disks.physical)) ? hw.disks.physical : [];
  if (physicalDisks.length > 0) {
    const unhealthy = physicalDisks.filter((d) => /unhealthy|error|fail/i.test(d.health || ''));
    const warning = physicalDisks.filter((d) => /warn|degrad/i.test(d.health || ''));
    if (unhealthy.length > 0) {
      items.push({
        id: 'disk-health',
        group: 'Armazenamento',
        title: 'Saúde dos Discos',
        status: 'fail',
        headline: `Alerta crítico em ${unhealthy.map((d) => d.name).join(', ')}`,
        detail: 'O Windows reportou falha de saúde (HealthStatus: Unhealthy). Faça backup dos seus arquivos imediatamente!',
        actionPage: 'repair',
      });
    } else if (warning.length > 0) {
      items.push({
        id: 'disk-health',
        group: 'Armazenamento',
        title: 'Saúde dos Discos',
        status: 'warn',
        headline: `Atenção recomendada em ${warning.map((d) => d.name).join(', ')}`,
        detail: 'Um ou mais discos reportaram status de aviso. Verifique a integridade SMART e mantenha backups atualizados.',
        actionPage: 'repair',
      });
    } else {
      items.push({
        id: 'disk-health',
        group: 'Armazenamento',
        title: 'Saúde dos Discos',
        status: 'ok',
        headline: `${physicalDisks.length} disco(s) saudável(is)`,
        detail: physicalDisks.map((d) => `${d.name} (${d.mediaType}, ${d.sizeGb} GB)`).join(' • '),
      });
    }
  } else {
    items.push({
      id: 'disk-health',
      group: 'Armazenamento',
      title: 'Saúde dos Discos',
      status: 'info',
      headline: 'Não foi possível ler o status físico dos discos',
      detail: 'Execute como Administrador ou verifique o armazenamento em Configurações do Windows.',
    });
  }

  // SSD vs HDD para o drive do sistema
  const sysModel = String(sec.systemDriveModel || '').trim();
  const primaryDisk = hw.disks && hw.disks.primary ? hw.disks.primary : null;
  const matchedSysDisk =
    primaryDisk ||
    physicalDisks.find(
      (d) =>
        typeof sec.systemDiskIndex === 'number' &&
        (Number(d.deviceId) === sec.systemDiskIndex ||
          String(d.deviceId || '') === String(sec.systemDiskIndex))
    ) ||
    physicalDisks.find(
      (d) =>
        sysModel &&
        String(d.model || d.name || '')
          .toLowerCase()
          .includes(sysModel.toLowerCase())
    ) ||
    null;
  const sysMedia = String(sec.systemDriveMedia || (matchedSysDisk && matchedSysDisk.mediaType) || '').trim();
  const sysBus = String(sec.systemDriveBus || (matchedSysDisk && matchedSysDisk.busType) || '').trim();
  const isSystemSsd = /ssd/i.test(sysMedia) || /nvme/i.test(sysBus);
  const isSystemHdd = /hdd/i.test(sysMedia);

  if (isSystemSsd) {
    const tipo = /nvme/i.test(sysBus) ? 'SSD NVMe' : 'SSD';
    items.push({
      id: 'disk-ssd',
      group: 'Armazenamento',
      title: 'Tipo de Disco do Sistema (C:)',
      status: 'ok',
      headline: `Windows instalado em ${tipo}${sysModel ? ` (${sysModel})` : ''}`,
      detail: 'Armazenamento em estado sólido garante inicialização rápida e carregamento ágil de programas e jogos.',
    });
  } else if (isSystemHdd) {
    items.push({
      id: 'disk-ssd',
      group: 'Armazenamento',
      title: 'Tipo de Disco do Sistema (C:)',
      status: 'warn',
      headline: `Sistema instalado em disco mecânico (HDD)${sysModel ? ` (${sysModel})` : ''}`,
      detail: 'Rodar o Windows 10/11 em um HD mecânico causa lentidão geral. Migrar o sistema para um SSD SATA ou NVMe é o maior upgrade de responsividade possível.',
    });
  } else {
    const hasAnySsd = physicalDisks.some((d) => /ssd|nvme/i.test(d.mediaType || ''));
    const hasOnlyHdd = physicalDisks.length > 0 && physicalDisks.every((d) => /hdd/i.test(d.mediaType || ''));
    items.push({
      id: 'disk-ssd',
      group: 'Armazenamento',
      title: 'Tipo de Disco do Sistema (C:)',
      status: hasOnlyHdd ? 'warn' : (hasAnySsd ? 'ok' : 'info'),
      headline: hasOnlyHdd
        ? 'Apenas HDDs mecânicos detectados'
        : (hasAnySsd ? 'SSD detectado no sistema' : 'Tipo de mídia do drive do sistema não especificado'),
      detail: hasOnlyHdd
        ? 'Considere instalar o Windows em um SSD para reduzir drasticamente o tempo de boot e travamentos.'
        : 'Armazenamento compatível detectado.',
    });
  }

  // 10. Espaço livre em disco (>= 15% livre)
  const volumes = (hw.disks && Array.isArray(hw.disks.volumes)) ? hw.disks.volumes : [];
  if (volumes.length > 0) {
    const criticalVols = volumes.filter((v) => v.freePercent < 10 || (v.drive === 'C:' && v.freeGb < 10));
    const lowVols = volumes.filter((v) => v.freePercent < 15 && !criticalVols.includes(v));

    if (criticalVols.length > 0) {
      items.push({
        id: 'disk-space',
        group: 'Armazenamento',
        title: 'Espaço Livre em Disco',
        status: 'fail',
        headline: `Espaço crítico em ${criticalVols.map((v) => `${v.drive} (${v.freeGb} GB / ${v.freePercent}%)`).join(', ')}`,
        detail: 'Menos de 10% livre prejudica o cache de SSDs, impede atualizações do Windows e causa travamentos. Execute a Limpeza de Disco.',
        actionPage: 'cleanup',
      });
    } else if (lowVols.length > 0) {
      items.push({
        id: 'disk-space',
        group: 'Armazenamento',
        title: 'Espaço Livre em Disco',
        status: 'warn',
        headline: `Pouco espaço livre em ${lowVols.map((v) => `${v.drive} (${v.freeGb} GB / ${v.freePercent}%)`).join(', ')}`,
        detail: 'Recomenda-se manter pelo menos 15% de espaço livre em cada unidade (especialmente SSDs).',
        actionPage: 'cleanup',
      });
    } else {
      items.push({
        id: 'disk-space',
        group: 'Armazenamento',
        title: 'Espaço Livre em Disco',
        status: 'ok',
        headline: 'Todos os volumes com mais de 15% de espaço livre',
        detail: volumes.map((v) => `${v.drive} ${v.freeGb} GB livres (${v.freePercent}%)`).join(' • '),
      });
    }
  } else {
    items.push({
      id: 'disk-space',
      group: 'Armazenamento',
      title: 'Espaço Livre em Disco',
      status: 'info',
      headline: 'Nenhum volume local enumerado',
      detail: 'Não foi possível verificar o espaço livre das partições.',
    });
  }

  emit(4, 'Verificando taxa de atualização dos monitores...');

  // 11. Taxa de atualização do monitor
  const displays = Array.isArray(hw.displays) ? hw.displays : [];
  if (displays.length > 0) {
    const subOptimal = displays.filter((d) => d.needsUpgrade);
    if (subOptimal.length > 0) {
      items.push({
        id: 'display-hz',
        group: 'Vídeo e Monitor',
        title: 'Taxa de Atualização do Monitor (Hz)',
        status: 'warn',
        headline: `${subOptimal.length} monitor(es) abaixo do máximo suportado`,
        detail: subOptimal.map((d) => `${d.device} (${d.width}x${d.height}): usando ${d.currentHz} Hz, mas suporta até ${d.maxHz} Hz`).join(' • '),
        actionPage: 'dashboard',
      });
    } else {
      items.push({
        id: 'display-hz',
        group: 'Vídeo e Monitor',
        title: 'Taxa de Atualização do Monitor (Hz)',
        status: 'ok',
        headline: 'Todos os monitores na taxa máxima suportada',
        detail: displays.map((d) => `${d.device}: ${d.width}x${d.height} @ ${d.currentHz} Hz`).join(' • '),
      });
    }
  } else {
    items.push({
      id: 'display-hz',
      group: 'Vídeo e Monitor',
      title: 'Taxa de Atualização do Monitor (Hz)',
      status: 'info',
      headline: 'Nenhum monitor ativo detectado',
      detail: 'Não foi possível consultar as taxas de atualização dos monitores.',
    });
  }

  // 12. GPU PCIe Link Width / Gen
  if (sec.gpuPcie && sec.gpuPcie.currentWidth && sec.gpuPcie.maxWidth) {
    const g = sec.gpuPcie;
    const curW = Number(g.currentWidth);
    const maxW = Number(g.maxWidth);
    const genInfo = g.currentGen ? ` (PCIe Gen ${g.currentGen}${g.maxGen ? `/Max Gen ${g.maxGen}` : ''})` : '';
    if (curW < maxW) {
      items.push({
        id: 'gpu-pcie',
        group: 'Vídeo e Monitor',
        title: 'Barramento PCIe da GPU',
        status: 'warn',
        headline: `${g.name}: operando em x${curW} (máx. x${maxW})${genInfo}`,
        detail: 'A placa de vídeo está usando menos pistas PCIe do que suporta. Verifique se ela está no slot PCIe x16 principal (mais próximo da CPU) e bem encaixada.',
      });
    } else {
      items.push({
        id: 'gpu-pcie',
        group: 'Vídeo e Monitor',
        title: 'Barramento PCIe da GPU',
        status: 'ok',
        headline: `${g.name}: PCIe x${curW} completo${genInfo}`,
        detail: 'A placa de vídeo está operando com toda a largura de pistas PCIe disponível.',
      });
    }
  }

  const score = {
    ok: items.filter((i) => i.status === 'ok').length,
    warn: items.filter((i) => i.status === 'warn').length,
    fail: items.filter((i) => i.status === 'fail').length,
    total: items.length,
  };

  return { score, items };
}

module.exports = {
  runCheckup,
};
