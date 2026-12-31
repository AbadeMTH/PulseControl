(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  const SUB_TABS = [
    { id: 'overview', label: 'Resumo' },
    { id: 'cpu', label: 'Processador' },
    { id: 'mobo', label: 'Placa-Mãe & BIOS' },
    { id: 'ram', label: 'Memória & Slots' },
    { id: 'gpu', label: 'Placa de Vídeo' },
    { id: 'storage_monitors', label: 'Armazenamento & Monitores' },
  ];

  function getTempColor(tempC) {
    if (typeof tempC !== 'number' || !Number.isFinite(tempC)) return 'var(--text-muted, #667080)';
    if (tempC > 82) return 'var(--status-err, #ef4444)';
    if (tempC >= 70) return 'var(--status-warn, #f59e0b)';
    return 'var(--status-ok, #22c55e)';
  }

  function getUsageColor(pct) {
    const n = Number(pct);
    if (!Number.isFinite(n)) return 'var(--accent)';
    if (n >= 88) return 'var(--status-err, #ef4444)';
    if (n >= 72) return 'var(--status-warn, #f59e0b)';
    return 'var(--accent)';
  }

  function formatGb(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '0.0 GB';
    return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }

  function cleanCpuShort(name) {
    const s = String(name || '').trim();
    if (!s) return 'x64';
    return s
      .replace(/\(R\)|\(TM\)|Processor|CPU|with Radeon.*|@.*$/gi, '')
      .replace(/\b(AMD|Intel|Core|Ryzen)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim() || s;
  }

  function cleanGpuShort(name) {
    const s = String(name || '').trim();
    if (!s) return 'GPU';
    const rtxMatch = s.match(/\b(RTX|GTX|RX|Arc)\s+[A-Z0-9-]+(?:\s+(?:Ti|SUPER|XT|XTX|GRE|M))?/i);
    if (rtxMatch) return rtxMatch[0].replace(/\s+/g, ' ').trim();
    return s
      .replace(/NVIDIA|GeForce|AMD|Radeon|\(TM\)|\(R\)|Graphics|Series/gi, '')
      .replace(/\s+/g, ' ')
      .trim() || s;
  }

  function detectBiosAdvisor(mobo) {
    const combined = `${(mobo && mobo.manufacturer) || ''} ${(mobo && mobo.systemManufacturer) || ''} ${(mobo && mobo.biosVendor) || ''}`.toLowerCase();
    if (/asus|rog|tuf/i.test(combined)) {
      return { vendor: 'ASUS', biosKey: 'F2 ou Del', bootKey: 'F8', note: 'Pressione repetidamente logo ao ligar o PC antes do logo do Windows.' };
    }
    if (/asrock/i.test(combined)) {
      return { vendor: 'ASRock', biosKey: 'F2 ou Del', bootKey: 'F11', note: 'Segure ou aperte F2/Del rapidamente ao ligar a máquina.' };
    }
    if (/msi|micro-star/i.test(combined)) {
      return { vendor: 'MSI', biosKey: 'Del', bootKey: 'F11', note: 'A tecla Del abre o MSI Click BIOS; F11 escolhe o disco de boot.' };
    }
    if (/gigabyte|aorus/i.test(combined)) {
      return { vendor: 'Gigabyte / AORUS', biosKey: 'Del', bootKey: 'F12', note: 'Aperte Del repetidamente ao ligar; F12 abre o menu de inicialização.' };
    }
    if (/dell|alienware/i.test(combined)) {
      return { vendor: 'Dell / Alienware', biosKey: 'F2', bootKey: 'F12', note: 'Pressione F2 no logo da Dell para entrar na UEFI.' };
    }
    if (/lenovo|thinkpad|ideapad|legion/i.test(combined)) {
      return { vendor: 'Lenovo', biosKey: 'F2 (ou Fn+F2)', bootKey: 'F12', note: 'Em notebooks Lenovo, alguns modelos usam F1 ou o botão Novo lateral.' };
    }
    if (/\bhp\b|hewlett|compaq|omen|pavilion/i.test(combined)) {
      return { vendor: 'HP', biosKey: 'F10 (ou Esc)', bootKey: 'F9', note: 'Aperte Esc para o menu de inicialização ou F10 direto para a BIOS.' };
    }
    if (/acer|predator|nitro/i.test(combined)) {
      return { vendor: 'Acer', biosKey: 'F2 ou Del', bootKey: 'F12', note: 'Pressione F2 assim que a tela acender.' };
    }
    if (/biostar/i.test(combined)) {
      return { vendor: 'Biostar', biosKey: 'Del', bootKey: 'F9', note: 'Aperte Del repetidamente durante o POST.' };
    }
    return {
      vendor: (mobo && mobo.manufacturer && mobo.manufacturer !== 'Desconhecido') ? mobo.manufacturer : 'Padrão UEFI / PC',
      biosKey: 'Del ou F2',
      bootKey: 'F11 ou F12',
      note: 'A maioria das placas desktop usa Del ou F2 ao ligar o computador.',
    };
  }

  function buildSpecReportText(sysData, displays, A) {
    if (!sysData) return '';
    const cpu = sysData.cpu || {};
    const gpus = Array.isArray(sysData.gpu) ? sysData.gpu : sysData.gpu ? [sysData.gpu] : [];
    const mem = sysData.memory || {};
    const modules = Array.isArray(mem.modules) ? mem.modules : [];
    const mobo = sysData.motherboard || {};
    const osInfo = sysData.os || {};
    const disks = Array.isArray(sysData.disks)
      ? sysData.disks
      : Array.isArray(sysData.disks && sysData.disks.physical)
        ? sysData.disks.physical
        : [];
    const volumes = Array.isArray(sysData.disks && sysData.disks.volumes) ? sysData.disks.volumes : [];

    const lines = [
      '==================================================',
      '       RELATÓRIO DE HARDWARE — PULSECONTROL       ',
      '==================================================',
      `Gerado em: ${new Date().toLocaleString('pt-BR')}`,
      '',
      '[PROCESSADOR]',
      `Modelo: ${cpu.name || cpu.model || 'N/D'}`,
      `Núcleos / Threads: ${cpu.cores || '?'} núcleos / ${cpu.threads || cpu.logicalProcessors || '?'} threads`,
      `Clock Máximo: ${cpu.maxClockMhz ? `${cpu.maxClockMhz} MHz` : 'N/D'}`,
      `Socket: ${cpu.socket || 'N/D'} | Virtualização: ${cpu.virtualization ? 'Ativada' : 'Desativada/N/D'}`,
      '',
      '[PLACA DE VÍDEO]',
      ...(gpus.length
        ? gpus.map((g, i) =>
            `GPU ${i + 1}: ${g.name || 'N/D'} (${g.isIntegrated ? 'Integrada' : 'Dedicada'}) | VRAM: ${g.vramGb ? `${g.vramGb} GB` : A.formatBytes(g.vramBytes || 0)}${g.pcieSummary ? ` | ${g.pcieSummary}` : ''}${g.driverVersion ? ` | Driver ${g.driverVersion}` : ''}`
          )
        : ['Nenhuma GPU reportada.']),
      '',
      '[MEMÓRIA RAM]',
      `Total: ${mem.totalHuman || A.formatBytes(mem.totalBytes || 0)} | Tipo: ${mem.type || 'N/D'} | Velocidade: ${mem.configuredSpeedMhz || mem.speedMhz ? `${mem.configuredSpeedMhz || mem.speedMhz} MT/s` : 'N/D'}`,
      `Slots ocupados: ${mem.usedSlots != null && mem.totalSlots ? `${mem.usedSlots} de ${mem.totalSlots}` : `${modules.length} módulo(s)`}`,
      ...modules.map((m, idx) =>
        `  - Slot ${idx + 1} (${m.slot || 'DIMM'}): ${m.capacityGb ? `${m.capacityGb} GB` : A.formatBytes(m.capacityBytes || 0)} ${m.type || ''} @ ${m.configuredSpeedMhz || m.speedMhz || '?'} MT/s (${m.manufacturer || 'N/D'})`
      ),
      '',
      '[PLACA-MÃE & BIOS]',
      `Placa-Mãe: ${[mobo.manufacturer, mobo.product || mobo.model].filter(Boolean).join(' ') || 'N/D'}${mobo.chipset ? ` (Chipset ${mobo.chipset})` : ''}`,
      `BIOS: ${mobo.biosVersion || 'N/D'}${mobo.biosDate ? ` (${mobo.biosDate})` : ''} | Fabricante BIOS: ${mobo.biosVendor || 'N/D'}`,
      '',
      '[ARMAZENAMENTO]',
      ...(disks.length
        ? disks.map((d) =>
            `  - ${d.model || d.name || 'Disco'} | ${d.mediaType || d.busType || 'Unidade'} (${d.busType || 'N/D'}) | ${d.sizeGb ? `${d.sizeGb} GB` : A.formatBytes(d.sizeBytes || 0)}${d.driveLetters && d.driveLetters.length ? ` [${d.driveLetters.join(', ')}]` : ''} | Saúde: ${d.health || 'OK'}`
          )
        : ['Nenhum disco físico detalhado.']),
      ...(volumes.length
        ? ['', 'Volumes:', ...volumes.map((v) => `  - ${v.drive} (${v.label || 'Local'}): ${v.freeGb} GB livres de ${v.sizeGb} GB (${v.freePercent}% livre)`)]
        : []),
      '',
      '[MONITORES]',
      ...(displays.length
        ? displays.map((d, i) => `  - Tela ${i + 1}: ${d.adapter || d.name || d.device || 'Monitor'} | ${d.width || '?'}x${d.height || '?'} @ ${d.currentHz || '?'} Hz (Máx ${d.maxHz || '?'} Hz)`)
        : ['Nenhum monitor reportado.']),
      '',
      '[SISTEMA OPERACIONAL]',
      `Sistema: ${osInfo.caption || osInfo.name || 'Windows'} (${osInfo.arch || 'x64'})`,
      `Build: ${osInfo.build || osInfo.version || 'N/D'} | Hostname: ${osInfo.hostname || 'N/D'} | Tempo ligado: ${A.formatUptime(sysData.uptimeSeconds || 0)}`,
    ];
    return lines.join('\n');
  }

  window.PulsePages.mypc = {
    async render(root) {
      const A = window.PulseUI || window.PulseApp;
      const esc = A.escapeHtml;
      const isDryRun = () =>
        typeof A.isDryRun === 'function' ? A.isDryRun() : !!(A.state && A.state.settings && A.state.settings.dryRun);

      let alive = true;
      let telemetryTimerId = null;
      let pollInFlight = false;
      let lastGpuGaugeSig = '';
      let lastCpuGaugeSig = '';
      let lastRamGaugeSig = '';
      let sysData = null;
      let displays = [];
      let liveTelemetry = null;
      let activeTab = 'overview';
      let hydrating = true;
      let loadError = null;

      // Carousel indices for multi-GPU, multi-disk, multi-monitor PartCards
      let gpuIdx = 0;
      let diskIdx = 0;
      let monIdx = 0;

      root.innerHTML = `
        <div class="page-header">
          <div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <h1 class="page-title" style="margin:0;">Meu PC</h1>
              <span id="mypcHydratePill" class="badge badge-accent" style="display:none;font-size:11.5px;">Carregando detalhes da BIOS e slots...</span>
            </div>
            <p class="page-subtitle">Visão interativa do seu hardware em linguagem simples, com sensores ao vivo e guia offline de BIOS.</p>
          </div>
          <div class="page-actions">
            <button id="mypcCopyBtn" class="btn btn-secondary btn-sm" type="button" disabled>Copiar resumo do PC</button>
            <button id="mypcExportBtn" class="btn btn-secondary btn-sm" type="button" disabled>Exportar relatório .txt</button>
            <button id="mypcRefreshBtn" class="btn btn-primary btn-sm" type="button">Atualizar dados</button>
          </div>
        </div>

        <div id="mypcContent"></div>
      `;

      const hydratePill = root.querySelector('#mypcHydratePill');
      const copyBtn = root.querySelector('#mypcCopyBtn');
      const exportBtn = root.querySelector('#mypcExportBtn');
      const refreshBtn = root.querySelector('#mypcRefreshBtn');

      function setHydrating(flag, text = 'Carregando detalhes da BIOS e slots...') {
        hydrating = Boolean(flag);
        if (hydratePill) {
          hydratePill.textContent = text;
          hydratePill.style.display = hydrating ? 'inline-flex' : 'none';
        }
      }

      function isPageActive() {
        return alive && !document.hidden && document.hasFocus();
      }

      function stopTelemetryPolling() {
        if (telemetryTimerId) {
          clearInterval(telemetryTimerId);
          telemetryTimerId = null;
        }
      }

      function getGpus() {
        if (!sysData) return [];
        return Array.isArray(sysData.gpu) ? sysData.gpu : sysData.gpu ? [sysData.gpu] : [];
      }

      function getDisks() {
        if (!sysData) return [];
        const phys = Array.isArray(sysData.disks)
          ? sysData.disks
          : Array.isArray(sysData.disks && sysData.disks.physical)
            ? sysData.disks.physical
            : [];
        if (phys.length) return phys;
        const primary = sysData.disks && sysData.disks.primary;
        return primary ? [primary] : [];
      }

      function getLiveRamPercent() {
        if (!liveTelemetry) return null;
        if (typeof liveTelemetry.ramUsedPercent === 'number' && Number.isFinite(liveTelemetry.ramUsedPercent)) {
          return Math.round(liveTelemetry.ramUsedPercent);
        }
        if (typeof liveTelemetry.memPercent === 'number' && Number.isFinite(liveTelemetry.memPercent)) {
          return Math.round(liveTelemetry.memPercent);
        }
        return null;
      }

      function buildGpuGaugesHtml(Art) {
        if (!Art || typeof Art.miniGauge !== 'function') return '';
        const hasGpuUse = liveTelemetry && typeof liveTelemetry.gpuPercent === 'number' && Number.isFinite(liveTelemetry.gpuPercent);
        const hasGpuTemp = liveTelemetry && typeof liveTelemetry.gpuTempC === 'number' && Number.isFinite(liveTelemetry.gpuTempC);
        const usePct = hasGpuUse ? Math.max(0, Math.min(100, Math.round(liveTelemetry.gpuPercent))) : 0;
        const tempVal = hasGpuTemp ? Math.round(liveTelemetry.gpuTempC) : null;
        const tempTip = hasGpuTemp
          ? liveTelemetry.gpuTempSource
            ? `Sensor da GPU: ${liveTelemetry.gpuTempSource}`
            : 'Temperatura da GPU'
          : 'Temperatura da GPU indisponível';
        return (
          Art.miniGauge(usePct, hasGpuUse ? `${usePct}%` : '—', 'USO', hasGpuUse ? getUsageColor(usePct) : 'var(--text-muted, #667080)') +
          Art.miniGauge(
            tempVal != null ? Math.min(100, tempVal) : 0,
            tempVal != null ? `${tempVal}°` : '—',
            'TEMP',
            getTempColor(tempVal),
            tempTip
          )
        );
      }

      function buildCpuGaugesHtml(Art) {
        if (!Art || typeof Art.miniGauge !== 'function') return '';
        const hasCpuUse = liveTelemetry && typeof liveTelemetry.cpuPercent === 'number' && Number.isFinite(liveTelemetry.cpuPercent);
        const hasCpuTemp = liveTelemetry && typeof liveTelemetry.cpuTempC === 'number' && Number.isFinite(liveTelemetry.cpuTempC);
        const cpuPct = hasCpuUse ? Math.max(0, Math.min(100, Math.round(liveTelemetry.cpuPercent))) : 0;
        const tempVal = hasCpuTemp ? Math.round(liveTelemetry.cpuTempC) : null;
        const tempTip = hasCpuTemp
          ? liveTelemetry.cpuTempSource
            ? `Sensor da CPU: ${liveTelemetry.cpuTempSource}`
            : 'Temperatura da CPU (PawnIO / HWiNFO / ACPI)'
          : 'Instale o driver PawnIO ou abra o HWiNFO para temperatura da CPU';
        return (
          Art.miniGauge(cpuPct, hasCpuUse ? `${cpuPct}%` : '—', 'USO', hasCpuUse ? getUsageColor(cpuPct) : 'var(--text-muted, #667080)') +
          Art.miniGauge(
            tempVal != null ? Math.min(100, tempVal) : 0,
            tempVal != null ? `${tempVal}°` : '—',
            'TEMP',
            getTempColor(tempVal),
            tempTip
          )
        );
      }

      function updateLiveTelemetryDOM() {
        if (!liveTelemetry) return;
        const Art = window.PulseArt;

        // Live GPU readout inside GPU tab / summary
        const tempEl = root.querySelector('#mypcLiveGpuTemp');
        const useEl = root.querySelector('#mypcLiveGpuUse');
        const extraEl = root.querySelector('#mypcLiveGpuExtra');
        const hasTemp = typeof liveTelemetry.gpuTempC === 'number' && Number.isFinite(liveTelemetry.gpuTempC);
        const hasUse = typeof liveTelemetry.gpuPercent === 'number' && Number.isFinite(liveTelemetry.gpuPercent);

        if (tempEl) {
          tempEl.textContent = hasTemp ? `${Math.round(liveTelemetry.gpuTempC)} °C` : 'N/D';
          tempEl.style.color = getTempColor(liveTelemetry.gpuTempC);
        }
        if (useEl) {
          useEl.textContent = hasUse ? `${Math.round(liveTelemetry.gpuPercent)}%` : 'N/D';
        }
        if (extraEl) {
          const parts = [];
          if (
            typeof liveTelemetry.gpuVramUsedBytes === 'number' &&
            typeof liveTelemetry.gpuVramTotalBytes === 'number' &&
            liveTelemetry.gpuVramTotalBytes > 0
          ) {
            parts.push(`VRAM ${formatGb(liveTelemetry.gpuVramUsedBytes)} / ${formatGb(liveTelemetry.gpuVramTotalBytes)}`);
          }
          if (typeof liveTelemetry.gpuPowerW === 'number' && Number.isFinite(liveTelemetry.gpuPowerW)) {
            parts.push(`${Math.round(liveTelemetry.gpuPowerW)} W`);
          }
          if (typeof liveTelemetry.gpuFanRpm === 'number' && Number.isFinite(liveTelemetry.gpuFanRpm) && liveTelemetry.gpuFanRpm > 0) {
            parts.push(`${Math.round(liveTelemetry.gpuFanRpm)} RPM`);
          }
          extraEl.textContent = parts.join(' · ') || (liveTelemetry.gpuTempSource ? `Sensor: ${liveTelemetry.gpuTempSource}` : '—');
        }

        // Live CPU readout inside CPU sub-tab
        const cpuUseEl = root.querySelector('#mypcLiveCpuUse');
        const cpuTempEl = root.querySelector('#mypcLiveCpuTemp');
        const hasCpuUse = typeof liveTelemetry.cpuPercent === 'number' && Number.isFinite(liveTelemetry.cpuPercent);
        const hasCpuTemp = typeof liveTelemetry.cpuTempC === 'number' && Number.isFinite(liveTelemetry.cpuTempC);
        if (cpuUseEl) {
          cpuUseEl.textContent = hasCpuUse ? `${Math.round(liveTelemetry.cpuPercent)}%` : 'N/D';
        }
        if (cpuTempEl) {
          cpuTempEl.textContent = hasCpuTemp ? `${Math.round(liveTelemetry.cpuTempC)} °C` : 'N/D';
          cpuTempEl.style.color = getTempColor(hasCpuTemp ? liveTelemetry.cpuTempC : null);
          cpuTempEl.title = hasCpuTemp
            ? liveTelemetry.cpuTempSource
              ? `Sensor da CPU: ${liveTelemetry.cpuTempSource}`
              : 'Temperatura da CPU'
            : 'Instale o driver PawnIO ou abra o HWiNFO para temperatura da CPU';
        }

        // Live RAM readout inside Overview sub-tab
        const liveRamPct = getLiveRamPercent();
        const ovRamPctEl = root.querySelector('#mypcOverviewRamPct');
        if (ovRamPctEl && liveRamPct !== null) {
          ovRamPctEl.textContent = `RAM: ${liveRamPct}%`;
        }
        const ovRamUsedEl = root.querySelector('#mypcOverviewRamUsed');
        if (ovRamUsedEl && typeof liveTelemetry.ramUsedBytes === 'number' && Number.isFinite(liveTelemetry.ramUsedBytes)) {
          const totalBytes = Number(liveTelemetry.ramTotalBytes) || (sysData && sysData.memory && Number(sysData.memory.totalBytes)) || 0;
          const totalStr = (sysData && sysData.memory && sysData.memory.totalHuman) || A.formatBytes(totalBytes);
          ovRamUsedEl.textContent = `${formatGb(liveTelemetry.ramUsedBytes)} / ${totalStr}`;
        }

        // Update mini gauges on PartCards smoothly without full re-render
        if (Art && typeof Art.miniGauge === 'function') {
          const gpuGaugeSlot = root.querySelector('#mypcCardGpuGauge');
          if (gpuGaugeSlot) {
            const gpuUseSig = hasUse ? Math.max(0, Math.min(100, Math.round(liveTelemetry.gpuPercent))) : 'n';
            const gpuTempSig = hasTemp ? Math.round(liveTelemetry.gpuTempC) : 'n';
            const gpuSig = `${gpuUseSig}|${gpuTempSig}|${liveTelemetry.gpuTempSource || ''}`;
            if (gpuSig !== lastGpuGaugeSig) {
              lastGpuGaugeSig = gpuSig;
              gpuGaugeSlot.innerHTML = buildGpuGaugesHtml(Art);
            }
          }

          const cpuGaugeSlot = root.querySelector('#mypcCardCpuGauge');
          if (cpuGaugeSlot) {
            const cpuUseSig = hasCpuUse ? Math.max(0, Math.min(100, Math.round(liveTelemetry.cpuPercent))) : 'n';
            const cpuTempSig = hasCpuTemp ? Math.round(liveTelemetry.cpuTempC) : 'n';
            const cpuSig = `${cpuUseSig}|${cpuTempSig}|${liveTelemetry.cpuTempSource || ''}`;
            if (cpuSig !== lastCpuGaugeSig) {
              lastCpuGaugeSig = cpuSig;
              cpuGaugeSlot.innerHTML = buildCpuGaugesHtml(Art);
            }
          }

          const ramGaugeSlot = root.querySelector('#mypcCardRamGauge');
          if (ramGaugeSlot && liveRamPct !== null) {
            const ramSig = `${liveRamPct}`;
            if (ramSig !== lastRamGaugeSig) {
              lastRamGaugeSig = ramSig;
              ramGaugeSlot.innerHTML = Art.miniGauge(liveRamPct, `${liveRamPct}%`, 'USO', getUsageColor(liveRamPct));
            }
          }
        }
      }

      async function pollTelemetry() {
        if (!isPageActive() || pollInFlight) return;
        pollInFlight = true;
        try {
          const res = await window.pulse.sampleTelemetry();
          if (!alive || !res || !res.ok || !res.data) return;
          liveTelemetry = res.data;
          updateLiveTelemetryDOM();
        } catch {
          // ignore transient telemetry errors
        } finally {
          pollInFlight = false;
        }
      }

      function startTelemetryPolling() {
        stopTelemetryPolling();
        if (isPageActive()) {
          pollTelemetry();
        }
        telemetryTimerId = setInterval(() => {
          if (isPageActive()) {
            pollTelemetry();
          }
        }, 3000);
      }

      const onVisibilityOrFocus = () => {
        if (isPageActive()) {
          pollTelemetry();
        }
      };

      document.addEventListener('visibilitychange', onVisibilityOrFocus);
      window.addEventListener('focus', onVisibilityOrFocus);

      function buildPartCardsHtml() {
        const Art = window.PulseArt || {};
        const cpu = (sysData && sysData.cpu) || {};
        const gpus = getGpus();
        const mem = (sysData && sysData.memory) || {};
        const mobo = (sysData && sysData.motherboard) || {};
        const disks = getDisks();
        const primaryDisk = sysData && sysData.disks && sysData.disks.primary;

        if (gpuIdx >= gpus.length) gpuIdx = 0;
        if (diskIdx >= disks.length) diskIdx = 0;
        if (monIdx >= displays.length) monIdx = 0;

        const curGpu = gpus[gpuIdx] || null;
        const curDisk = disks[diskIdx] || null;
        const curMon = displays[monIdx] || null;

        const gpuSvg = curGpu
          ? (curGpu.isIntegrated && Art.igpuChip
              ? Art.igpuChip(curGpu.vendor || 'iGPU', cleanGpuShort(curGpu.name))
              : Art.gpuCard
                ? Art.gpuCard(curGpu.vendor || curGpu.name, cleanGpuShort(curGpu.name))
                : '')
          : (Art.gpuCard ? Art.gpuCard('GPU', hydrating ? 'LENDO...' : 'GPU') : '');

        const cpuSvg = Art.cpuChip ? Art.cpuChip(cpu.manufacturer || cpu.name || 'CPU', cleanCpuShort(cpu.name)) : '';
        const ramBadge = mem.type && mem.type !== 'Desconhecido'
          ? `${mem.type}${mem.configuredSpeedMhz ? ` ${mem.configuredSpeedMhz}` : ''}`
          : `${mem.totalGb ? `${Math.round(mem.totalGb)} GB` : 'RAM'}`;
        const ramSvg = Art.ramSticks ? Art.ramSticks(ramBadge) : '';
        const diskSvg = curDisk
          ? (Art.storageArt ? Art.storageArt(curDisk) : (Art.ssdDrive ? Art.ssdDrive(true, curDisk.model) : ''))
          : (Art.ssdDrive ? Art.ssdDrive(true, 'SSD') : '');
        const moboSvg = Art.motherboard ? Art.motherboard(mobo.chipset || '') : '';
        const monRes = curMon && curMon.width && curMon.height ? `${curMon.width}×${curMon.height}` : '—';
        const monHz = curMon && curMon.currentHz ? `${curMon.currentHz} Hz` : '-- Hz';
        const monSvg = Art.monitor ? Art.monitor(monRes, monHz) : '';

        // Gauges
        const gpuGaugeHtml = buildGpuGaugesHtml(Art);
        const cpuGaugeHtml = buildCpuGaugesHtml(Art);

        const liveRamPct = getLiveRamPercent();
        const ramPct = liveRamPct !== null
          ? liveRamPct
          : (typeof mem.usedPercent === 'number' ? Math.round(mem.usedPercent) : 0);
        const ramGaugeHtml = Art.miniGauge
          ? Art.miniGauge(ramPct, `${ramPct}%`, 'USO', getUsageColor(ramPct))
          : '';

        const volumes = Array.isArray(sysData && sysData.disks && sysData.disks.volumes) ? sysData.disks.volumes : [];
        const curLetters = curDisk && Array.isArray(curDisk.driveLetters) ? curDisk.driveLetters.map((l) => String(l).toUpperCase()) : [];
        const matchedVol = curLetters.length
          ? volumes.find((v) => curLetters.includes(String(v.drive || '').toUpperCase()))
          : (diskIdx === 0 ? primaryDisk : null);
        const volForGauge = matchedVol || (diskIdx === 0 ? primaryDisk : null);
        let diskUsedPct = null;
        let diskGaugeLabel = 'DISCO';
        if (volForGauge) {
          if (typeof volForGauge.usedPercent === 'number' && Number.isFinite(volForGauge.usedPercent)) {
            diskUsedPct = Math.round(volForGauge.usedPercent);
          } else if (Number(volForGauge.sizeGb) > 0) {
            diskUsedPct = Math.max(0, Math.min(100, Math.round(((Number(volForGauge.sizeGb) - (Number(volForGauge.freeGb) || 0)) / Number(volForGauge.sizeGb)) * 100)));
          }
          diskGaugeLabel = volForGauge.drive || 'DISCO';
        }
        const diskGaugeHtml = Art.miniGauge
          ? Art.miniGauge(
              diskUsedPct != null ? diskUsedPct : 0,
              diskUsedPct != null ? `${diskUsedPct}%` : '—',
              diskGaugeLabel,
              diskUsedPct != null ? getUsageColor(diskUsedPct) : 'var(--text-muted, #667080)'
            )
          : '';

        const monPct = curMon && curMon.maxHz > 0 ? Math.min(100, Math.round((curMon.currentHz / curMon.maxHz) * 100)) : 100;
        const monCol = curMon && curMon.needsUpgrade ? 'var(--status-warn)' : 'var(--status-ok)';
        const monGaugeHtml = Art.miniGauge
          ? Art.miniGauge(monPct, curMon && curMon.currentHz ? `${curMon.currentHz}` : '--', 'HZ', monCol)
          : '';

        function carouselHtml(type, idx, total) {
          if (total <= 1) return '';
          return `
            <span class="hw-switcher" data-carousel-wrap>
              <button type="button" class="hw-switch-btn" data-carousel="${type}" data-dir="-1" aria-label="Anterior">&lsaquo;</button>
              <span>${idx + 1}/${total}</span>
              <button type="button" class="hw-switch-btn" data-carousel="${type}" data-dir="1" aria-label="Próximo">&rsaquo;</button>
            </span>
          `;
        }

        const cards = [
          {
            tab: 'gpu',
            title: curGpu && curGpu.isIntegrated ? 'Vídeo Integrado' : 'Placa de Vídeo',
            sub: curGpu ? curGpu.name : (hydrating ? 'Detectando GPU...' : 'Nenhuma GPU detectada'),
            spec: curGpu
              ? [
                  curGpu.vramGb ? `${curGpu.vramGb} GB VRAM` : null,
                  curGpu.pcieSummary || (curGpu.driverVersion ? `Driver ${curGpu.driverVersion}` : null),
                ].filter(Boolean).join(' · ') || 'Adaptador de vídeo'
              : 'Aguardando detalhes...',
            svg: gpuSvg,
            gaugeId: 'mypcCardGpuGauge',
            gauge: gpuGaugeHtml,
            carousel: carouselHtml('gpu', gpuIdx, gpus.length),
          },
          {
            tab: 'cpu',
            title: 'Processador',
            sub: cpu.name || 'Processador',
            spec: `${cpu.cores || '?'} núcleos · ${cpu.threads || '?'} threads${cpu.maxClockMhz ? ` · ${(cpu.maxClockMhz / 1000).toFixed(2)} GHz` : ''}`,
            svg: cpuSvg,
            gaugeId: 'mypcCardCpuGauge',
            gauge: cpuGaugeHtml,
            carousel: '',
          },
          {
            tab: 'ram',
            title: 'Memória RAM',
            sub: `${mem.totalHuman || A.formatBytes(mem.totalBytes || 0)}${mem.type && mem.type !== 'Desconhecido' ? ` ${mem.type}` : ''}`,
            spec: mem.configuredSpeedMhz
              ? `${mem.configuredSpeedMhz} MT/s · ${mem.usedSlots || '?'} de ${mem.totalSlots || '?'} slots`
              : (hydrating ? 'Lendo velocidade e slots...' : `${formatGb(mem.usedBytes)} em uso`),
            svg: ramSvg,
            gaugeId: 'mypcCardRamGauge',
            gauge: ramGaugeHtml,
            carousel: '',
          },
          {
            tab: 'storage_monitors',
            title: 'Armazenamento',
            sub: curDisk ? (curDisk.model || curDisk.name || 'Unidade') : 'Disco local',
            spec: curDisk
              ? `${curDisk.mediaType || curDisk.busType || 'Unidade'} · ${curDisk.sizeGb ? `${curDisk.sizeGb} GB` : A.formatBytes(curDisk.sizeBytes || 0)}${curDisk.driveLetters && curDisk.driveLetters.length ? ` (${curDisk.driveLetters.join(', ')})` : ''}`
              : (primaryDisk ? `${primaryDisk.drive} · ${primaryDisk.freeGb} GB livres` : 'Lendo discos...'),
            svg: diskSvg,
            gaugeId: 'mypcCardDiskGauge',
            gauge: diskGaugeHtml,
            carousel: carouselHtml('disk', diskIdx, disks.length),
          },
          {
            tab: 'mobo',
            title: 'Placa-Mãe & BIOS',
            sub: [mobo.manufacturer, mobo.model].filter((x) => x && x !== 'Desconhecido').join(' ') || (hydrating ? 'Lendo placa-mãe...' : 'Placa-Mãe'),
            spec: mobo.biosVersion
              ? `${mobo.chipset ? `Chipset ${mobo.chipset} · ` : ''}BIOS ${mobo.biosVersion}`
              : (hydrating ? 'Consultando SMBIOS...' : 'Ver guia de BIOS'),
            svg: moboSvg,
            gaugeId: '',
            gauge: mobo.chipset ? `<span class="badge badge-accent mono" style="font-size:11px;">${esc(mobo.chipset)}</span>` : '',
            carousel: '',
          },
          {
            tab: 'storage_monitors',
            title: 'Monitor',
            sub: curMon ? (curMon.name || curMon.adapter || curMon.device || 'Monitor') : 'Tela principal',
            spec: curMon
              ? `${curMon.width || '?'}×${curMon.height || '?'} · ${curMon.currentHz || '?'} Hz${curMon.maxHz && curMon.maxHz > curMon.currentHz ? ` (Máx ${curMon.maxHz} Hz)` : ''}`
              : 'Lendo monitores...',
            svg: monSvg,
            gaugeId: 'mypcCardMonGauge',
            gauge: monGaugeHtml,
            carousel: carouselHtml('mon', monIdx, displays.length),
          },
        ];

        return `
          <div class="grid-3" id="mypcPartCards">
            ${cards
              .map((c) => {
                const isSelected = activeTab === c.tab;
                return `
                  <div class="hw-art-card" data-select-tab="${c.tab}" role="button" tabindex="0"
                    style="cursor:pointer;${isSelected ? 'border-color:var(--accent);background:var(--bg-card-hover);' : ''}">
                    <div class="hw-art-header">
                      <span class="hw-art-title">${esc(c.title)}</span>
                      ${c.carousel}
                    </div>
                    <div class="hw-art-body">
                      <div class="hw-art-visual" style="min-height:80px;">${c.svg}</div>
                      ${c.gauge ? `<div class="hw-mini-gauges" ${c.gaugeId ? `id="${c.gaugeId}"` : ''}>${c.gauge}</div>` : ''}
                    </div>
                    <div>
                      <div class="hw-art-sub" style="color:var(--text-primary);font-weight:600;font-size:12.5px;" title="${esc(c.sub)}">${esc(c.sub)}</div>
                      <div class="hw-art-sub tabular" style="margin-top:2px;" title="${esc(c.spec)}">${esc(c.spec)}</div>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        `;
      }

      function buildSubTabPanelHtml() {
        const cpu = (sysData && sysData.cpu) || {};
        const gpus = getGpus();
        const mem = (sysData && sysData.memory) || {};
        const modules = Array.isArray(mem.modules) ? mem.modules : [];
        const mobo = (sysData && sysData.motherboard) || {};
        const osInfo = (sysData && sysData.os) || {};
        const disks = getDisks();
        const volumes = Array.isArray(sysData && sysData.disks && sysData.disks.volumes) ? sysData.disks.volumes : [];
        const needsHzUpgrade = displays.some((d) => d.needsUpgrade || (d.maxHz && d.currentHz && d.maxHz > d.currentHz));

        if (activeTab === 'overview') {
          const liveRamPct = getLiveRamPercent();
          const ramPct = liveRamPct !== null ? liveRamPct : (typeof mem.usedPercent === 'number' ? mem.usedPercent : 0);
          const ramUsedVal = liveTelemetry && typeof liveTelemetry.ramUsedBytes === 'number' && Number.isFinite(liveTelemetry.ramUsedBytes)
            ? liveTelemetry.ramUsedBytes
            : mem.usedBytes;
          const segBar = window.PulseArt && window.PulseArt.segmentedBar
            ? window.PulseArt.segmentedBar([
                { label: 'Em uso', percent: ramPct, color: getUsageColor(ramPct) },
                { label: 'Livre', percent: Math.max(0, 100 - ramPct), color: 'var(--track-bg)' },
              ], 36)
            : '';

          return `
            <div class="grid-2">
              <div class="card">
                <div class="card-header" style="margin-bottom:10px;">
                  <h2 class="card-title" style="margin:0;font-size:15px;">Sistema Operacional</h2>
                  <span class="badge badge-muted">${esc(osInfo.arch || 'x64')}</span>
                </div>
                <div class="kv-list">
                  <div class="kv-row"><span class="kv-key">Windows</span><span class="kv-val">${esc(osInfo.caption || 'Windows')}</span></div>
                  <div class="kv-row"><span class="kv-key">Build / Versão</span><span class="kv-val mono tabular">${esc(`${osInfo.build || '—'} (${osInfo.version || '—'})`)}</span></div>
                  <div class="kv-row"><span class="kv-key">Nome do PC</span><span class="kv-val mono">${esc(osInfo.hostname || '—')}</span></div>
                  <div class="kv-row"><span class="kv-key">Tempo ligado</span><span class="kv-val tabular">${esc(A.formatUptime((sysData && sysData.uptimeSeconds) || 0))}</span></div>
                </div>
              </div>

              <div class="card">
                <div class="card-header" style="margin-bottom:10px;">
                  <h2 class="card-title" style="margin:0;font-size:15px;">Uso Atual de Memória & Vídeo</h2>
                  <span id="mypcOverviewRamPct" class="tabular" style="font-size:12.5px;color:var(--text-secondary);">RAM: ${Math.round(ramPct)}%</span>
                </div>
                ${segBar}
                <div class="kv-list" style="margin-top:12px;">
                  <div class="kv-row"><span class="kv-key">RAM em uso / Total</span><span id="mypcOverviewRamUsed" class="kv-val tabular">${esc(`${formatGb(ramUsedVal)} / ${mem.totalHuman || A.formatBytes(mem.totalBytes || 0)}`)}</span></div>
                  <div class="kv-row"><span class="kv-key">GPU (Temperatura / Uso)</span><span class="kv-val tabular"><span id="mypcLiveGpuTemp" style="font-weight:700;">N/D</span> · <span id="mypcLiveGpuUse">N/D</span></span></div>
                  <div class="kv-row"><span class="kv-key">Sensores GPU</span><span id="mypcLiveGpuExtra" class="kv-val tabular" style="color:var(--text-secondary);">—</span></div>
                </div>
              </div>
            </div>
          `;
        }

        if (activeTab === 'cpu') {
          const hasCpuUse = liveTelemetry && typeof liveTelemetry.cpuPercent === 'number' && Number.isFinite(liveTelemetry.cpuPercent);
          const hasCpuTemp = liveTelemetry && typeof liveTelemetry.cpuTempC === 'number' && Number.isFinite(liveTelemetry.cpuTempC);
          const cpuTempTip = hasCpuTemp
            ? liveTelemetry.cpuTempSource
              ? `Sensor da CPU: ${liveTelemetry.cpuTempSource}`
              : 'Temperatura da CPU'
            : 'Instale o driver PawnIO ou abra o HWiNFO para temperatura da CPU';
          return `
            <div class="card">
              <div class="card-header" style="margin-bottom:10px;">
                <h2 class="card-title" style="margin:0;font-size:15px;">Processador (CPU)</h2>
                <div style="display:flex;align-items:center;gap:12px;" class="tabular">
                  <span id="mypcLiveCpuTemp" title="${esc(cpuTempTip)}" style="font-size:13.5px;font-weight:750;color:${getTempColor(hasCpuTemp ? liveTelemetry.cpuTempC : null)};">${hasCpuTemp ? `${Math.round(liveTelemetry.cpuTempC)} °C` : 'N/D'}</span>
                  <span style="font-size:12.5px;color:var(--text-secondary);">Uso: <strong id="mypcLiveCpuUse" style="color:var(--text-primary);">${hasCpuUse ? `${Math.round(liveTelemetry.cpuPercent)}%` : 'N/D'}</strong></span>
                  <span class="badge badge-muted">${esc(cpu.architecture || 'x64')}</span>
                </div>
              </div>
              <div class="kv-list">
                <div class="kv-row"><span class="kv-key">Modelo completo</span><span class="kv-val">${esc(cpu.name || '—')}</span></div>
                <div class="kv-row"><span class="kv-key">Fabricante</span><span class="kv-val">${esc(cpu.manufacturer || '—')}</span></div>
                <div class="kv-row"><span class="kv-key">Núcleos físicos / Threads</span><span class="kv-val tabular">${esc(`${cpu.cores || '—'} núcleos / ${cpu.threads || '—'} threads`)}</span></div>
                <div class="kv-row"><span class="kv-key">Clock base / máximo</span><span class="kv-val tabular">${cpu.maxClockMhz ? esc(`${cpu.maxClockMhz} MHz (${(cpu.maxClockMhz / 1000).toFixed(2)} GHz)`) : '—'}</span></div>
                <div class="kv-row"><span class="kv-key">Cache L2 / L3</span><span class="kv-val tabular">${cpu.l2CacheKb || cpu.l3CacheKb ? esc(`L2 ${Math.round((cpu.l2CacheKb || 0) / 1024)} MB · L3 ${Math.round((cpu.l3CacheKb || 0) / 1024)} MB`) : (hydrating ? 'Carregando...' : '—')}</span></div>
                <div class="kv-row"><span class="kv-key">Socket</span><span class="kv-val mono">${esc(cpu.socket || (hydrating ? 'Carregando...' : '—'))}</span></div>
                <div class="kv-row"><span class="kv-key">Virtualização (VT-x / SVM)</span><span class="kv-val"><span class="badge ${cpu.virtualization ? 'badge-ok' : 'badge-muted'}">${cpu.virtualization ? 'Ativada' : (hydrating ? 'Lendo...' : 'Desativada / N/D')}</span></span></div>
              </div>
            </div>
          `;
        }

        if (activeTab === 'mobo') {
          const advisor = detectBiosAdvisor(mobo);
          return `
            <div class="stack-md">
              <div class="card">
                <div class="card-header" style="margin-bottom:10px;">
                  <h2 class="card-title" style="margin:0;font-size:15px;">Placa-Mãe & Firmware BIOS / UEFI</h2>
                  ${mobo.chipset ? `<span class="badge badge-accent mono">Chipset ${esc(mobo.chipset)}</span>` : ''}
                </div>
                <div class="kv-list">
                  <div class="kv-row"><span class="kv-key">Fabricante</span><span class="kv-val">${esc(mobo.manufacturer || (hydrating ? 'Carregando...' : '—'))}</span></div>
                  <div class="kv-row"><span class="kv-key">Modelo</span><span class="kv-val">${esc(mobo.model || (hydrating ? 'Carregando...' : '—'))}</span></div>
                  <div class="kv-row"><span class="kv-key">Chipset detectado</span><span class="kv-val mono">${esc(mobo.chipset || (hydrating ? 'Carregando...' : 'Não identificado'))}</span></div>
                  <div class="kv-row"><span class="kv-key">Versão da BIOS</span><span class="kv-val mono">${esc(mobo.biosVersion || (hydrating ? 'Carregando...' : '—'))}</span></div>
                  <div class="kv-row"><span class="kv-key">Data da BIOS</span><span class="kv-val tabular">${esc(mobo.biosDate || (hydrating ? 'Carregando...' : '—'))}</span></div>
                  <div class="kv-row"><span class="kv-key">Fabricante da BIOS</span><span class="kv-val">${esc(mobo.biosVendor || (hydrating ? 'Carregando...' : '—'))}</span></div>
                  <div class="kv-row"><span class="kv-key">Formato do sistema</span><span class="kv-val">${mobo.isLaptop ? 'Notebook / Portátil' : 'Desktop / Torre'}</span></div>
                </div>
              </div>

              <!-- Offline BIOS / UEFI Advisor Card -->
              <div class="card" style="border-color:var(--border-strong);">
                <div class="card-header" style="margin-bottom:10px;">
                  <div>
                    <h2 class="card-title" style="margin:0;font-size:15px;">Guia Offline de BIOS / UEFI</h2>
                    <p class="card-subtitle" style="margin-top:3px;">Atalhos e explicações em linguagem simples para sua placa ${esc(advisor.vendor)}.</p>
                  </div>
                  <span class="badge badge-accent">${esc(advisor.vendor)}</span>
                </div>

                <div class="grid-2" style="margin-bottom:12px;">
                  <div class="tweak-row-card" style="padding:12px 14px;">
                    <div style="font-size:11.5px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.4px;font-weight:700;">Tecla para entrar na BIOS</div>
                    <div class="mono" style="margin-top:4px;font-size:18px;font-weight:800;color:var(--accent);">${esc(advisor.biosKey)}</div>
                    <div style="margin-top:4px;font-size:12px;color:var(--text-secondary);">${esc(advisor.note)}</div>
                  </div>
                  <div class="tweak-row-card" style="padding:12px 14px;">
                    <div style="font-size:11.5px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.4px;font-weight:700;">Menu de Boot & Atalho Windows</div>
                    <div class="mono" style="margin-top:4px;font-size:18px;font-weight:800;color:var(--text-primary);">${esc(advisor.bootKey)}</div>
                    <div style="margin-top:4px;font-size:12px;color:var(--text-secondary);">Dica: segure <strong>Shift</strong> ao clicar em Reiniciar no Windows &rsaquo; Solução de Problemas &rsaquo; Configurações de Firmware UEFI.</div>
                  </div>
                </div>

                <div class="stack-sm">
                  <details class="tweak-row-card" style="padding:11px 14px;cursor:pointer;">
                    <summary style="font-weight:700;font-size:13.5px;color:var(--text-primary);">O que melhora na BIOS?</summary>
                    <ul style="margin:8px 0 2px 18px;padding:0;color:var(--text-secondary);font-size:12.5px;line-height:1.6;">
                      <li><strong>XMP / DOCP / EXPO:</strong> ativa a velocidade real anunciada da sua memória RAM (sem isso, DDR4 costuma rodar travada em 2133/2400 MT/s e DDR5 em 4800 MT/s).</li>
                      <li><strong>Above 4G Decoding + Resizable BAR (ou Smart Access Memory):</strong> libera o processador para acessar toda a VRAM da GPU de uma vez, trazendo ganhos reais de FPS em jogos modernos.</li>
                      <li><strong>Virtualização (Intel VT-x / AMD SVM):</strong> acelera emuladores Android, WSL2 e máquinas virtuais sem perda de desempenho no dia a dia.</li>
                      <li><strong>Curva de Ventoinhas (Fan Control):</strong> mantém o PC mais silencioso em tarefas leves e evita superaquecimento em jogos.</li>
                    </ul>
                  </details>

                  <details class="tweak-row-card" style="padding:11px 14px;cursor:pointer;">
                    <summary style="font-weight:700;font-size:13.5px;color:var(--text-primary);">O que pode resetar a BIOS?</summary>
                    <ul style="margin:8px 0 2px 18px;padding:0;color:var(--text-secondary);font-size:12.5px;line-height:1.6;">
                      <li><strong>Bateria CMOS (CR2032) fraca ou removida:</strong> se o relógio do PC atrasa ou as opções voltam ao padrão ao tirar da tomada, a pilha redonda da placa-mãe precisa ser trocada.</li>
                      <li><strong>Perfil XMP ou overclock instável:</strong> se a placa-mãe não conseguir iniciar após uma mudança, ela reinicia 2 ou 3 vezes e volta automaticamente ao padrão seguro de fábrica.</li>
                      <li><strong>Atualização de BIOS:</strong> quase sempre zera todas as configurações personalizadas — lembre de reativar XMP/EXPO e Resizable BAR depois de atualizar.</li>
                      <li><strong>Botão ou jumper Clear CMOS:</strong> restaura manualmente a BIOS caso o PC não dê vídeo após um ajuste incorreto.</li>
                    </ul>
                  </details>
                </div>
              </div>
            </div>
          `;
        }

        if (activeTab === 'ram') {
          const totalSlots = mem.totalSlots || modules.length;
          return `
            <div class="card">
              <div class="card-header" style="margin-bottom:10px;">
                <h2 class="card-title" style="margin:0;font-size:15px;">Memória RAM & Slots Físicos</h2>
                ${mem.type && mem.type !== 'Desconhecido' ? `<span class="badge badge-accent">${esc(mem.type)}</span>` : ''}
              </div>
              <div class="kv-list" style="margin-bottom:14px;">
                <div class="kv-row"><span class="kv-key">Capacidade Total</span><span class="kv-val tabular">${esc(mem.totalHuman || A.formatBytes(mem.totalBytes || 0))}</span></div>
                <div class="kv-row"><span class="kv-key">Velocidade Configurada</span><span class="kv-val tabular">${mem.configuredSpeedMhz || mem.speedMhz ? esc(`${mem.configuredSpeedMhz || mem.speedMhz} MT/s`) : (hydrating ? 'Carregando...' : '—')}</span></div>
                <div class="kv-row"><span class="kv-key">Slots Ocupados</span><span class="kv-val tabular">${esc(totalSlots ? `${mem.usedSlots || modules.length} de ${totalSlots} slots` : (hydrating ? 'Carregando...' : '—'))}</span></div>
                <div class="kv-row"><span class="kv-key">Modo de Canal</span><span class="kv-val">${esc(modules.length >= 2 ? 'Dual / Multi-Channel' : modules.length === 1 ? 'Single-Channel' : (hydrating ? 'Lendo...' : '—'))}</span></div>
              </div>

              ${
                modules.length
                  ? `<div class="table-wrap">
                      <table class="data-table">
                        <thead>
                          <tr>
                            <th>Slot</th>
                            <th>Capacidade</th>
                            <th>Tipo</th>
                            <th>Velocidade</th>
                            <th>Fabricante / Modelo</th>
                          </tr>
                        </thead>
                        <tbody>
                          ${modules
                            .map(
                              (m, i) => `
                              <tr>
                                <td class="mono">${esc(m.slot || `Slot ${i + 1}`)}</td>
                                <td class="tabular" style="font-weight:600;">${esc(m.capacityGb ? `${m.capacityGb} GB` : A.formatBytes(m.capacityBytes || 0))}</td>
                                <td>${esc(m.type || '—')}</td>
                                <td class="mono tabular">${m.configuredSpeedMhz || m.speedMhz ? esc(`${m.configuredSpeedMhz || m.speedMhz} MT/s`) : '—'}</td>
                                <td style="color:var(--text-secondary);">${esc([m.manufacturer, m.partNumber].filter((x) => x && x !== 'Desconhecido').join(' · ') || '—')}</td>
                              </tr>
                            `
                            )
                            .join('')}
                        </tbody>
                      </table>
                    </div>`
                  : `<div class="card-subtitle">${hydrating ? 'Consultando módulos físicos instalados...' : 'Nenhum módulo individual reportado pelo SMBIOS.'}</div>`
              }
            </div>
          `;
        }

        if (activeTab === 'gpu') {
          const hasTemp = liveTelemetry && typeof liveTelemetry.gpuTempC === 'number' && Number.isFinite(liveTelemetry.gpuTempC);
          const hasUse = liveTelemetry && typeof liveTelemetry.gpuPercent === 'number' && Number.isFinite(liveTelemetry.gpuPercent);

          return `
            <div class="stack-md">
              <div class="card">
                <div class="card-header" style="margin-bottom:10px;">
                  <h2 class="card-title" style="margin:0;font-size:15px;">Placas de Vídeo Detectadas (${gpus.length})</h2>
                  <div style="display:flex;align-items:center;gap:12px;" class="tabular">
                    <span style="font-size:13.5px;font-weight:750;color:${getTempColor(liveTelemetry && liveTelemetry.gpuTempC)};" id="mypcLiveGpuTemp">${hasTemp ? `${Math.round(liveTelemetry.gpuTempC)} °C` : 'N/D'}</span>
                    <span style="font-size:12.5px;color:var(--text-secondary);">Uso: <strong id="mypcLiveGpuUse" style="color:var(--text-primary);">${hasUse ? `${Math.round(liveTelemetry.gpuPercent)}%` : 'N/D'}</strong></span>
                  </div>
                </div>
                <div class="kv-row" style="margin-bottom:12px;"><span class="kv-key">Telemetria ao vivo</span><span id="mypcLiveGpuExtra" class="kv-val tabular" style="color:var(--text-secondary);">—</span></div>
                ${
                  gpus.length
                    ? `<div class="stack-sm">${gpus
                        .map(
                          (g) => `
                          <div class="tweak-row-card" style="padding:12px 14px;">
                            <div class="row-between" style="gap:10px;margin-bottom:8px;">
                              <strong style="font-size:14px;color:var(--text-primary);">${esc(g.name || 'Adaptador de vídeo')}</strong>
                              <span class="badge ${g.isIntegrated ? 'badge-muted' : 'badge-accent'}">${g.isIntegrated ? 'Integrada (iGPU)' : 'Dedicada (dGPU)'}</span>
                            </div>
                            <div class="kv-list">
                              <div class="kv-row"><span class="kv-key">VRAM</span><span class="kv-val tabular">${g.vramGb ? esc(`${g.vramGb} GB`) : (g.vramBytes ? esc(A.formatBytes(g.vramBytes)) : 'Compartilhada / N/D')}</span></div>
                              <div class="kv-row"><span class="kv-key">Barramento PCIe</span><span class="kv-val mono">${esc(g.pcieSummary || (g.isIntegrated ? 'Integrada ao processador' : 'N/D'))}</span></div>
                              <div class="kv-row"><span class="kv-key">Driver</span><span class="kv-val mono">${esc(g.driverVersion || '—')}${g.driverDate ? ` (${esc(g.driverDate)})` : ''}</span></div>
                            </div>
                          </div>
                        `
                        )
                        .join('')}</div>`
                    : `<div class="card-subtitle">${hydrating ? 'Carregando detalhes das placas de vídeo e barramento PCIe...' : 'Nenhuma GPU reportada.'}</div>`
                }
              </div>
            </div>
          `;
        }

        // storage_monitors
        return `
          <div class="stack-md">
            <div class="card">
              <div class="card-header" style="margin-bottom:10px;">
                <div>
                  <h2 class="card-title" style="margin:0;font-size:15px;">Monitores Conectados</h2>
                  <p class="card-subtitle" style="margin-top:3px;">Resolução e taxa de atualização (Hz) de cada tela ativa.</p>
                </div>
                <div class="row" style="gap:8px;">
                  <button id="mypcGoMonitorTestBtn" class="btn btn-ghost btn-sm" type="button">Teste de monitor &rsaquo;</button>
                  <button id="mypcMaxHzBtn" class="btn ${needsHzUpgrade ? 'btn-primary' : 'btn-secondary'} btn-sm" type="button">
                    Ativar Hz Máximo
                  </button>
                </div>
              </div>
              ${
                displays.length
                  ? `<div class="grid-2">${displays
                      .map((d) => {
                        const canBoost = d.needsUpgrade || (d.maxHz && d.currentHz && d.maxHz > d.currentHz);
                        return `
                          <div class="tweak-row-card" style="padding:12px 14px;">
                            <div class="row-between" style="gap:10px;">
                              <span style="font-weight:600;font-size:13.5px;color:var(--text-primary);">${esc(d.adapter || d.name || d.device || 'Monitor')}</span>
                              <span class="badge ${canBoost ? 'badge-warn' : 'badge-ok'} tabular">${esc(d.currentHz || '--')} Hz / Máx ${esc(d.maxHz || '--')} Hz</span>
                            </div>
                            <div style="margin-top:4px;font-size:12.5px;color:var(--text-secondary);" class="tabular">${esc(`${d.width || '--'} × ${d.height || '--'}${d.primary ? ' · Principal' : ''}${d.device ? ` · ${d.device}` : ''}`)}</div>
                          </div>
                        `;
                      })
                      .join('')}</div>`
                  : '<div class="card-subtitle">Nenhum monitor detalhado disponível.</div>'
              }
            </div>

            <div class="card">
              <div class="card-header" style="margin-bottom:10px;">
                <h2 class="card-title" style="margin:0;font-size:15px;">Armazenamento (SSDs, HDs & USB)</h2>
                <span class="tabular" style="font-size:12px;color:var(--text-muted);">${disks.length} unidade(s)</span>
              </div>
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Modelo</th>
                      <th>Tipo / Barramento</th>
                      <th>Letras</th>
                      <th>Tamanho</th>
                      <th>Saúde</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${
                      disks.length
                        ? disks
                            .map(
                              (dk) => `
                              <tr>
                                <td style="font-weight:600;">${esc(dk.model || dk.name || 'Disco')}</td>
                                <td style="color:var(--text-secondary);">${esc(dk.mediaType || 'Unidade')}${dk.busType && dk.busType !== 'Desconhecido' ? ` (${esc(dk.busType)})` : ''}</td>
                                <td class="mono">${dk.driveLetters && dk.driveLetters.length ? esc(dk.driveLetters.join(', ')) : (dk.drive ? esc(dk.drive) : '—')}</td>
                                <td class="mono tabular">${esc(dk.sizeGb ? `${dk.sizeGb} GB` : A.formatBytes(dk.sizeBytes || 0))}</td>
                                <td><span class="badge ${/healthy|ok|saud/i.test(String(dk.health || dk.status || 'OK')) ? 'badge-ok' : 'badge-warn'}">${esc(dk.health || dk.status || 'OK')}</span></td>
                              </tr>
                            `
                            )
                            .join('')
                        : `<tr><td colspan="5" style="text-align:center;color:var(--text-secondary);">${hydrating ? 'Carregando discos físicos...' : 'Nenhum disco reportado.'}</td></tr>`
                    }
                  </tbody>
                </table>
              </div>
              ${
                volumes.length
                  ? `<div style="margin-top:12px;display:flex;flex-wrap:wrap;gap:8px;">${volumes
                      .map(
                        (v) =>
                          `<span class="badge ${v.freePercent < 15 ? 'badge-warn' : 'badge-muted'} mono tabular">${esc(v.drive)} ${esc(v.freeGb)} GB livres / ${esc(v.sizeGb)} GB (${esc(v.freePercent)}%)</span>`
                      )
                      .join('')}</div>`
                  : ''
              }
            </div>
          </div>
        `;
      }

      function renderAll() {
        const panel = root.querySelector('#mypcContent');
        if (!panel) return;

        if (!sysData && loadError) {
          panel.innerHTML = `
            <div class="card empty-state">
              <div class="empty-state-title">Não foi possível coletar informações de hardware</div>
              <p class="page-subtitle">${esc(loadError)}</p>
            </div>
          `;
          return;
        }

        if (!sysData) {
          panel.innerHTML = '';
          return;
        }

        panel.innerHTML = `
          <div class="stack-md">
            ${buildPartCardsHtml()}

            <div class="tabs" role="tablist" aria-label="Detalhes do hardware" style="flex-wrap:wrap;">
              ${SUB_TABS.map(
                (t) =>
                  `<button type="button" role="tab" class="tab-btn ${activeTab === t.id ? 'active' : ''}" data-tab="${t.id}" aria-selected="${activeTab === t.id ? 'true' : 'false'}">${esc(t.label)}</button>`
              ).join('')}
            </div>

            <div id="mypcTabPanel">
              ${buildSubTabPanelHtml()}
            </div>
          </div>
        `;

        lastGpuGaugeSig = '';
        lastCpuGaugeSig = '';
        lastRamGaugeSig = '';
        bindPanelEvents(panel);
        updateLiveTelemetryDOM();
      }

      function bindPanelEvents(panel) {
        // Carousel buttons on PartCards
        panel.querySelectorAll('[data-carousel]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const type = btn.getAttribute('data-carousel');
            const dir = Number(btn.getAttribute('data-dir')) || 1;
            if (type === 'gpu') {
              const len = getGpus().length;
              if (len > 1) gpuIdx = (gpuIdx + dir + len) % len;
            } else if (type === 'disk') {
              const len = getDisks().length;
              if (len > 1) diskIdx = (diskIdx + dir + len) % len;
            } else if (type === 'mon') {
              const len = displays.length;
              if (len > 1) monIdx = (monIdx + dir + len) % len;
            }
            renderAll();
          });
        });

        // Clicking a PartCard selects its matching sub-tab
        panel.querySelectorAll('[data-select-tab]').forEach((card) => {
          const selectFn = () => {
            const target = card.getAttribute('data-select-tab');
            if (target && target !== activeTab) {
              activeTab = target;
              renderAll();
            }
          };
          card.addEventListener('click', selectFn);
          card.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              selectFn();
            }
          });
        });

        // Sub-tab buttons
        panel.querySelectorAll('[data-tab]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const id = btn.getAttribute('data-tab');
            if (id && id !== activeTab) {
              activeTab = id;
              renderAll();
            }
          });
        });

        // Monitor test shortcut
        const goMonBtn = panel.querySelector('#mypcGoMonitorTestBtn');
        if (goMonBtn) {
          goMonBtn.addEventListener('click', () => A.navigate('monitor_test'));
        }

        // Max refresh rate button
        const hzBtn = panel.querySelector('#mypcMaxHzBtn');
        if (hzBtn) {
          hzBtn.addEventListener('click', async () => {
            hzBtn.disabled = true;
            try {
              const dryRun = isDryRun();
              const res = await window.pulse.setMaxRefreshRates({ dryRun });
              if (!alive) return;
              if (res && res.ok && res.data) {
                const changed = Array.isArray(res.data.changed) ? res.data.changed : [];
                if (changed.length) {
                  A.toast(
                    dryRun
                      ? `[Simulação] ${changed.length} monitor(es) podem subir para Hz máximo.`
                      : `${changed.length} monitor(es) ajustado(s) para o Hz máximo!`,
                    'success'
                  );
                } else {
                  A.toast('Todos os monitores já estão na taxa máxima.', 'info');
                }
                await hydrateFull(true);
              } else {
                A.toast((res && res.error) || 'Não foi possível ajustar taxa de atualização.', 'error');
              }
            } catch (err) {
              if (alive) A.toast(`Erro ao ajustar Hz: ${err && err.message ? err.message : err}`, 'error');
            } finally {
              if (alive && hzBtn) hzBtn.disabled = false;
            }
          });
        }
      }

      async function hydrateFull(force = false) {
        setHydrating(true, force ? 'Atualizando dados do hardware...' : 'Carregando detalhes da BIOS e slots...');
        if (refreshBtn) refreshBtn.disabled = true;
        loadError = null;

        try {
          const [sysRes, dispRes] = await Promise.all([
            window.pulse.getSystemInfo(force ? { force: true } : undefined),
            window.pulse.listDisplays().catch(() => null),
          ]);
          if (!alive) return;

          if (sysRes && sysRes.ok && sysRes.data) {
            sysData = sysRes.data;
          } else if (!sysData) {
            loadError = (sysRes && sysRes.error) || 'Falha ao consultar especificações do sistema.';
          }

          if (dispRes && dispRes.ok && Array.isArray(dispRes.data) && dispRes.data.length) {
            displays = dispRes.data;
          } else if (sysData && Array.isArray(sysData.displays) && sysData.displays.length) {
            displays = sysData.displays;
          }

          if (copyBtn) copyBtn.disabled = !sysData;
          if (exportBtn) exportBtn.disabled = !sysData;
        } catch (err) {
          if (!alive) return;
          if (!sysData) {
            loadError = (err && err.message) || 'Erro inesperado ao ler hardware.';
          } else {
            A.toast('Não foi possível atualizar todos os detalhes da BIOS agora.', 'warn');
          }
        } finally {
          if (alive) {
            setHydrating(false);
            if (refreshBtn) refreshBtn.disabled = false;
            renderAll();
          }
        }
      }

      async function loadTwoStage() {
        // Estágio 1: pintura instantânea (< 30ms) sem bloquear em WMI/PowerShell ou telemetria
        try {
          if (typeof window.pulse.getSystemInfoQuick === 'function') {
            const quickRes = await window.pulse.getSystemInfoQuick();
            if (alive && quickRes && quickRes.ok && quickRes.data) {
              sysData = quickRes.data;
              if (Array.isArray(quickRes.data.displays) && quickRes.data.displays.length) {
                displays = quickRes.data.displays;
              }
              if (copyBtn) copyBtn.disabled = false;
              if (exportBtn) exportBtn.disabled = false;
              setHydrating(true);
              renderAll();
            }
          }
        } catch {
          // Segue diretamente para o Estágio 2
        }

        // Inicia polling de telemetria em background (não bloqueia pintura inicial)
        startTelemetryPolling();

        // Estágio 2: hidratação completa em background (BIOS, slots, PCIe, discos)
        await hydrateFull(false);
      }

      copyBtn.addEventListener('click', async () => {
        if (!sysData) return;
        const text = buildSpecReportText(sysData, displays, A);
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text);
          } else {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
          }
          A.toast('Resumo do seu PC copiado para a área de transferência!', 'success');
        } catch {
          A.toast('Não foi possível copiar o resumo automaticamente.', 'warn');
        }
      });

      exportBtn.addEventListener('click', async () => {
        if (!sysData) return;
        exportBtn.disabled = true;
        try {
          const content = buildSpecReportText(sysData, displays, A);
          const res = await window.pulse.saveFileDialog({
            title: 'Exportar relatório do PC',
            defaultPath: 'PulseControl-MeuPC.txt',
            filters: [
              { name: 'Texto (.txt)', extensions: ['txt'] },
              { name: 'Todos os arquivos', extensions: ['*'] },
            ],
            content,
          });
          if (!alive) return;
          if (res && res.ok && res.data && !res.data.canceled && res.data.filePath) {
            A.toast('Relatório .txt salvo com sucesso!', 'success');
          } else if (res && !res.ok) {
            A.toast(res.error || 'Não foi possível salvar o relatório.', 'error');
          }
        } catch (err) {
          if (alive) A.toast(`Erro ao exportar relatório: ${err && err.message ? err.message : err}`, 'error');
        } finally {
          if (alive && exportBtn) exportBtn.disabled = !sysData;
        }
      });

      refreshBtn.addEventListener('click', () => hydrateFull(true));

      await loadTwoStage();

      return () => {
        alive = false;
        stopTelemetryPolling();
        document.removeEventListener('visibilitychange', onVisibilityOrFocus);
        window.removeEventListener('focus', onVisibilityOrFocus);
      };
    },
  };
})();
