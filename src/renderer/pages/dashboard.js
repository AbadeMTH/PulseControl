(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  const RADIAL_SLICES = [
    { id: 'gpu', label: 'GPU', page: 'tweaks_gpu', navOpts: null },
    { id: 'debloat', label: 'DEBLOAT', page: 'debloat', navOpts: null },
    { id: 'desempenho', label: 'DESEMPENHO', page: 'tweaks', navOpts: { category: 'desempenho' } },
    { id: 'rede', label: 'REDE', page: 'tweaks', navOpts: { category: 'rede' } },
    { id: 'jogos', label: 'JOGOS', page: 'tweaks', navOpts: { category: 'jogos' } },
    { id: 'privacidade', label: 'PRIVACIDADE', page: 'defender_ai', navOpts: { section: 'privacidade' } },
    { id: 'teclado', label: 'TECLADO', page: 'tweaks_keyboard', navOpts: null },
    { id: 'mouse', label: 'MOUSE', page: 'tweaks_mouse', navOpts: null },
  ];

  const FALLBACK_ICONS = {
    bolt: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
    refresh: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M23 4v6h-6"/><path d="M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>',
    ram: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="10" rx="2"/><path d="M6 17v3M10 17v3M14 17v3M18 17v3"/></svg>',
  };

  function getGreeting() {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return 'Bom dia.';
    if (h >= 12 && h < 18) return 'Boa tarde.';
    return 'Boa noite.';
  }

  function getTempLevel(tempC) {
    if (typeof tempC !== 'number' || !Number.isFinite(tempC)) return 'none';
    if (tempC > 82) return 'hot';
    if (tempC >= 70) return 'warm';
    return 'normal';
  }

  function getTempColor(level) {
    if (level === 'hot') return 'var(--status-err, #ef4444)';
    if (level === 'warm') return 'var(--status-warn, #f59e0b)';
    if (level === 'normal') return 'var(--status-ok, #22c55e)';
    return 'var(--text-muted, #667080)';
  }

  function formatGbNum(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '0,0';
    return (n / (1024 * 1024 * 1024)).toFixed(1).replace('.', ',');
  }

  function formatGb(bytes) {
    return `${formatGbNum(bytes)} GB`;
  }

  function formatMbPtBr(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '0 MB';
    const gb = n / (1024 * 1024 * 1024);
    if (gb >= 1) {
      return `${gb.toFixed(gb >= 10 ? 1 : 2).replace('.', ',')} GB`;
    }
    const mb = n / (1024 * 1024);
    if (mb >= 0.1) {
      return `${mb.toFixed(mb >= 100 ? 0 : 1).replace('.', ',')} MB`;
    }
    const kb = Math.max(1, Math.round(n / 1024));
    return `${kb} KB`;
  }

  function polarToCartesian(cx, cy, r, angleDeg) {
    const rad = (angleDeg * Math.PI) / 180;
    return {
      x: cx + r * Math.cos(rad),
      y: cy + r * Math.sin(rad),
    };
  }

  function describeArc(cx, cy, r, startAngle, endAngle) {
    const start = polarToCartesian(cx, cy, r, startAngle);
    const end = polarToCartesian(cx, cy, r, endAngle);
    const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
    return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  }

  function describeSector(cx, cy, rIn, rOut, startAngle, endAngle) {
    const p1 = polarToCartesian(cx, cy, rOut, startAngle);
    const p2 = polarToCartesian(cx, cy, rOut, endAngle);
    const p3 = polarToCartesian(cx, cy, rIn, endAngle);
    const p4 = polarToCartesian(cx, cy, rIn, startAngle);
    const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
    return [
      `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
      `A ${rOut} ${rOut} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
      `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
      `A ${rIn} ${rIn} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
      'Z',
    ].join(' ');
  }

  function classifyDeviceGroupSafe(tweak) {
    if (window.PulseTweakCard && typeof window.PulseTweakCard.classifyDeviceGroup === 'function') {
      return window.PulseTweakCard.classifyDeviceGroup(tweak);
    }
    return (tweak && tweak.deviceGroup) || '';
  }

  function isDedicatedGpu(gpu) {
    const name = String(typeof gpu === 'string' ? gpu : (gpu && (gpu.name || gpu.model)) || '').toLowerCase();
    if (!name) return true;
    if (/(rtx|gtx|radeon rx|radeon pro|arc a|arc b|geforce|quadro|titan)/i.test(name)) return true;
    if (/(uhd graphics|iris|vega \d|radeon\(tm\) graphics|microsoft basic)/i.test(name)) return false;
    return true;
  }

  function getDiskTag(disk) {
    if (!disk) return 'SSD';
    const bus = String(disk.busType || '').toUpperCase();
    const media = String(disk.mediaType || disk.type || '').toUpperCase();
    const model = String(disk.model || disk.name || '').toUpperCase();
    if (bus.includes('NVME') || model.includes('NVME')) return 'NVMe';
    if (media.includes('SSD') || model.includes('SSD')) return 'SSD';
    if (media.includes('HDD')) return 'HDD';
    return disk.mediaType || 'Disco';
  }

  // =========================================================================
  // Resilient PulseArt Wrappers (graceful SVG fallbacks if PulseArt undefined)
  // =========================================================================

  function fallbackMiniGauge({ value, max, label, display, color, title }) {
    const safeMax = Number(max) > 0 ? Number(max) : 100;
    const hasVal = typeof value === 'number' && Number.isFinite(value);
    const ratio = hasVal ? Math.max(0, Math.min(1, value / safeMax)) : 0;
    const r = 15;
    const circ = 2 * Math.PI * r;
    const dash = (circ * ratio).toFixed(2);
    const strokeColor = color || 'var(--accent, #1a9dff)';
    const textVal = display !== undefined && display !== null ? String(display) : hasVal ? `${Math.round(value)}` : '—';
    const titleAttr = title ? ` title="${String(title).replace(/"/g, '&quot;')}"` : '';
    return `
      <div class="hw-mini-gauge"${titleAttr} style="display:flex;align-items:center;gap:8px;">
        <svg width="38" height="38" viewBox="0 0 38 38" aria-hidden="true" style="flex-shrink:0;">
          <circle cx="19" cy="19" r="${r}" fill="none" stroke="var(--track-bg, rgba(255,255,255,0.09))" stroke-width="3.2" />
          <circle cx="19" cy="19" r="${r}" fill="none" stroke="${strokeColor}" stroke-width="3.2" stroke-linecap="round"
            stroke-dasharray="${dash} ${circ.toFixed(2)}" transform="rotate(-90 19 19)" />
          <text x="19" y="21.5" text-anchor="middle" fill="var(--text-primary, #eef0f4)" font-size="9" font-weight="700" class="tabular">${textVal}</text>
        </svg>
        <span style="font-size:10.5px;color:var(--text-muted, #667080);font-weight:600;text-transform:uppercase;letter-spacing:0.35px;white-space:nowrap;">${label || ''}</span>
      </div>
    `;
  }

  function extractCpuShort(fullName) {
    const s = String(fullName || '').trim();
    if (!s) return '';
    const m = s.match(/(?:Ryzen\s+\d+\s+[A-Za-z0-9-]+|Core(?:\(TM\))?\s+i\d[-\s][A-Za-z0-9]+|Ultra\s+\d+\s+[A-Za-z0-9]+|Xeon\s+[A-Za-z0-9-]+)/i);
    if (m) return m[0].replace(/\(TM\)/gi, '').replace(/\s+/g, ' ').trim();
    return s.replace(/AMD|Intel|\(R\)|\(TM\)|CPU|Processor|with Radeon Graphics/gi, '').replace(/\s+/g, ' ').trim().slice(0, 15);
  }

  function extractGpuShort(fullName) {
    const s = String(fullName || '').trim();
    if (!s) return '';
    const rtxMatch = s.match(/\b(RTX|GTX|RX|Arc)\s+[A-Z0-9-]+(?:\s+(?:Ti|SUPER|XT|XTX|GRE|M))?/i);
    if (rtxMatch) return rtxMatch[0].replace(/\s+/g, ' ').trim();
    return s
      .replace(/NVIDIA|GeForce|AMD|Radeon|\(TM\)|\(R\)|Graphics|Series/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 14);
  }

  function renderMiniGauge(opts) {
    const safeMax = Number(opts.max) > 0 ? Number(opts.max) : 100;
    const hasVal = typeof opts.value === 'number' && Number.isFinite(opts.value);
    const pct = hasVal ? Math.max(0, Math.min(100, (opts.value / safeMax) * 100)) : 0;
    const valText = opts.display !== undefined && opts.display !== null ? String(opts.display) : hasVal ? `${Math.round(opts.value)}` : '—';
    const Art = window.PulseArt;
    if (Art && typeof Art.miniGauge === 'function') {
      try {
        return Art.miniGauge(pct, valText, opts.label || '', opts.color || 'var(--accent)', opts.title || '');
      } catch {
        // fallback below
      }
    }
    return fallbackMiniGauge(opts);
  }

  function renderCpuArt(fullName) {
    const Art = window.PulseArt;
    if (Art && typeof Art.cpuChip === 'function') {
      try {
        return Art.cpuChip(fullName || 'CPU', extractCpuShort(fullName));
      } catch {
        // fallback below
      }
    }
    const tag = /amd|ryzen/i.test(String(fullName || '')) ? 'RYZEN' : /intel/i.test(String(fullName || '')) ? 'CORE' : 'CPU';
    return `
      <svg width="56" height="56" viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <rect x="12" y="12" width="40" height="40" rx="7" fill="rgba(26,157,255,0.10)" stroke="rgba(26,157,255,0.45)" stroke-width="1.5"/>
        <rect x="20" y="20" width="24" height="24" rx="4" fill="rgba(26,157,255,0.18)" stroke="rgba(26,157,255,0.75)" stroke-width="1.2"/>
        <path d="M22 6v6M32 6v6M42 6v6M22 52v6M32 52v6M42 52v6M6 22h6M6 32h6M6 42h6M52 22h6M52 32h6M52 42h6" stroke="rgba(148,163,184,0.45)" stroke-width="1.6" stroke-linecap="round"/>
        <text x="32" y="34.5" text-anchor="middle" fill="#7cc4ff" font-size="8" font-weight="700" font-family="var(--font-mono)">${tag}</text>
      </svg>
    `;
  }

  function renderGpuArt(brandHint, modelShort = '', isDedicated = true) {
    const Art = window.PulseArt;
    if (!isDedicated && Art && typeof Art.igpuChip === 'function') {
      try {
        return Art.igpuChip(brandHint || 'iGPU', modelShort || '');
      } catch {
        // fallback below
      }
    }
    if (Art && typeof Art.gpuCard === 'function') {
      try {
        return Art.gpuCard(brandHint || 'GPU', modelShort || '');
      } catch {
        // fallback below
      }
    }
    return `
      <svg width="64" height="48" viewBox="0 0 72 52" fill="none" aria-hidden="true">
        <rect x="4" y="10" width="64" height="32" rx="6" fill="rgba(26,157,255,0.10)" stroke="rgba(26,157,255,0.45)" stroke-width="1.5"/>
        <circle cx="24" cy="26" r="10" fill="rgba(15,23,42,0.55)" stroke="rgba(124,196,255,0.65)" stroke-width="1.4"/>
        <circle cx="24" cy="26" r="3" fill="#1a9dff"/>
        <circle cx="48" cy="26" r="10" fill="rgba(15,23,42,0.55)" stroke="rgba(124,196,255,0.65)" stroke-width="1.4"/>
        <circle cx="48" cy="26" r="3" fill="#1a9dff"/>
        <path d="M16 42v5M26 42v5M36 42v5" stroke="rgba(148,163,184,0.5)" stroke-width="2" stroke-linecap="round"/>
      </svg>
    `;
  }

  function renderRamArt(speedText) {
    const Art = window.PulseArt;
    if (Art && typeof Art.ramSticks === 'function') {
      try {
        return Art.ramSticks(speedText || 'DDR4');
      } catch {
        // fallback below
      }
    }
    return `
      <svg width="56" height="48" viewBox="0 0 64 52" fill="none" aria-hidden="true">
        <rect x="6" y="12" width="52" height="12" rx="3" fill="rgba(26,157,255,0.12)" stroke="rgba(26,157,255,0.5)" stroke-width="1.3"/>
        <rect x="12" y="15" width="7" height="6" rx="1" fill="#1a9dff" opacity="0.8"/>
        <rect x="23" y="15" width="7" height="6" rx="1" fill="#1a9dff" opacity="0.8"/>
        <rect x="34" y="15" width="7" height="6" rx="1" fill="#1a9dff" opacity="0.8"/>
        <rect x="45" y="15" width="7" height="6" rx="1" fill="#1a9dff" opacity="0.5"/>
        <rect x="6" y="29" width="52" height="12" rx="3" fill="rgba(26,157,255,0.08)" stroke="rgba(148,163,184,0.35)" stroke-width="1.3"/>
        <rect x="12" y="32" width="7" height="6" rx="1" fill="#7cc4ff" opacity="0.6"/>
        <rect x="23" y="32" width="7" height="6" rx="1" fill="#7cc4ff" opacity="0.6"/>
        <rect x="34" y="32" width="7" height="6" rx="1" fill="#7cc4ff" opacity="0.4"/>
      </svg>
    `;
  }

  function renderSsdArt(isNvme, modelShort) {
    const Art = window.PulseArt;
    if (Art && typeof Art.ssdDrive === 'function') {
      try {
        return Art.ssdDrive(isNvme, modelShort || '');
      } catch {
        // fallback below
      }
    }
    return isNvme
      ? `
        <svg width="62" height="44" viewBox="0 0 68 48" fill="none" aria-hidden="true">
          <rect x="4" y="13" width="60" height="22" rx="4" fill="rgba(26,157,255,0.10)" stroke="rgba(26,157,255,0.5)" stroke-width="1.4"/>
          <rect x="12" y="18" width="12" height="12" rx="2" fill="rgba(26,157,255,0.28)" stroke="#7cc4ff" stroke-width="1"/>
          <rect x="28" y="18" width="12" height="12" rx="2" fill="rgba(26,157,255,0.28)" stroke="#7cc4ff" stroke-width="1"/>
          <rect x="44" y="18" width="12" height="12" rx="2" fill="rgba(26,157,255,0.18)" stroke="rgba(148,163,184,0.45)" stroke-width="1"/>
        </svg>
      `
      : `
        <svg width="54" height="46" viewBox="0 0 60 50" fill="none" aria-hidden="true">
          <rect x="8" y="6" width="44" height="38" rx="5" fill="rgba(26,157,255,0.10)" stroke="rgba(26,157,255,0.45)" stroke-width="1.4"/>
          <line x1="14" y1="32" x2="46" y2="32" stroke="rgba(148,163,184,0.35)" stroke-width="1.2"/>
          <circle cx="42" cy="38" r="2" fill="#22c55e"/>
          <text x="30" y="23" text-anchor="middle" fill="#7cc4ff" font-size="9" font-weight="700" font-family="var(--font-mono)">SSD</text>
        </svg>
      `;
  }

  function renderMoboArt() {
    const Art = window.PulseArt;
    if (Art && typeof Art.motherboard === 'function') {
      try {
        return Art.motherboard();
      } catch {
        // fallback below
      }
    }
    return `
      <svg width="46" height="46" viewBox="0 0 52 52" fill="none" aria-hidden="true">
        <rect x="6" y="6" width="40" height="40" rx="6" fill="rgba(26,157,255,0.09)" stroke="rgba(26,157,255,0.4)" stroke-width="1.4"/>
        <rect x="13" y="13" width="14" height="14" rx="2.5" fill="rgba(26,157,255,0.22)" stroke="#7cc4ff" stroke-width="1.1"/>
        <line x1="33" y1="13" x2="33" y2="27" stroke="rgba(124,196,255,0.65)" stroke-width="2" stroke-linecap="round"/>
        <line x1="38" y1="13" x2="38" y2="27" stroke="rgba(124,196,255,0.4)" stroke-width="2" stroke-linecap="round"/>
        <rect x="13" y="33" width="26" height="5" rx="1.5" fill="rgba(148,163,184,0.35)"/>
      </svg>
    `;
  }

  function renderMonitorArt(res, hz) {
    const hzText = hz ? `${hz} Hz` : '—';
    const Art = window.PulseArt;
    if (Art && typeof Art.monitor === 'function') {
      try {
        return Art.monitor(res || '1920×1080', hzText);
      } catch {
        // fallback below
      }
    }
    const shortHz = hz ? `${hz}Hz` : '—';
    return `
      <svg width="52" height="46" viewBox="0 0 58 50" fill="none" aria-hidden="true">
        <rect x="4" y="6" width="50" height="31" rx="4" fill="rgba(26,157,255,0.10)" stroke="rgba(26,157,255,0.48)" stroke-width="1.4"/>
        <line x1="29" y1="37" x2="29" y2="44" stroke="rgba(148,163,184,0.55)" stroke-width="2"/>
        <line x1="19" y1="44" x2="39" y2="44" stroke="rgba(148,163,184,0.55)" stroke-width="2" stroke-linecap="round"/>
        <text x="29" y="24.5" text-anchor="middle" fill="#7cc4ff" font-size="9" font-weight="700" font-family="var(--font-mono)">${shortHz}</text>
      </svg>
    `;
  }

  window.PulsePages.dashboard = {
    async render(root) {
      const A = window.PulseUI || window.PulseApp;
      const esc = A.escapeHtml;
      const getIcon = (name, size = 16) =>
        typeof A.icon === 'function' ? A.icon(name, size) : FALLBACK_ICONS[name] || '';
      const isDryRun = () =>
        typeof A.isDryRun === 'function' ? A.isDryRun() : !!(A.state && A.state.settings && A.state.settings.dryRun);
      const confirmAction = (opts) =>
        typeof A.confirm === 'function' ? A.confirm(opts) : A.confirmModal(opts);

      let alive = true;
      let timerId = null;
      let lazyCleanupTimer = null;

      let missingRecIds = [];
      let overallPct = 0;
      let isFullyOptimized = false;
      let sliceStats = RADIAL_SLICES.map((s) => ({ ...s, active: 0, total: 0 }));

      let disksList = [];
      let volumesList = [];
      let diskIndex = 0;

      let displaysList = [];
      let monitorIndex = 0;

      let lastTelemetry = null;
      let sampleInFlight = false;
      let lastCpuGaugeSig = '';
      let lastGpuGaugeSig = '';
      let hwCache = {
        cpuName: 'Detectando processador...',
        cpuCoresThreads: 'Lendo núcleos...',
        cpuMaxClockMhz: null,
        cpuArch: 'x64',
        gpuName: 'Detectando placa de vídeo...',
        gpuDedicated: true,
        gpuVramStaticBytes: null,
        ramTotalBytes: 0,
        ramSpecLabel: 'Memória RAM',
        ramBadge: 'RAM',
        moboName: 'Detectando placa-mãe...',
        moboBios: 'Lendo BIOS...',
      };

      root.innerHTML = `
        <div class="dash-v2-wrap stack-md">
          <!-- Top Header -->
          <div class="dash-greeting" style="display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:2px;">
            <div>
              <div class="dash-eyebrow" style="display:inline-flex;align-items:center;gap:7px;font-family:var(--font-mono);font-size:11px;font-weight:700;letter-spacing:1.1px;text-transform:uppercase;color:var(--accent, #1a9dff);margin-bottom:4px;">
                <span id="dashEyebrowDot" style="width:7px;height:7px;border-radius:50%;background:var(--accent, #1a9dff);display:inline-block;"></span>
                <span id="dashEyebrowText">PC ANALISADO</span>
              </div>
              <h1 class="page-title" style="margin:0;font-size:28px;font-weight:800;letter-spacing:-0.6px;line-height:1.12;">${esc(getGreeting())}</h1>
            </div>
            <div class="page-actions" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span id="dashUptimeChip" class="badge badge-muted tabular" title="Tempo ligado desde a última inicialização">Ligado há --</span>
              <span id="dashStatusPill" class="badge badge-accent" style="display:inline-flex;align-items:center;gap:6px;">
                <span id="dashStatusDot" style="width:6px;height:6px;border-radius:50%;background:currentColor;display:inline-block;"></span>
                <span id="dashStatusText">Analisando...</span>
              </span>
              <button id="dashRefreshBtn" class="btn btn-ghost btn-sm" type="button" title="Atualizar dados do painel" aria-label="Atualizar">
                ${getIcon('refresh', 14)}
              </button>
            </div>
          </div>

          <!-- Main 3-Column Hub -->
          <div class="dash-hub-layout">
            <!-- Left Column: CPU + RAM -->
            <div class="dash-side-stack">
              <!-- CPU Card -->
              <div class="card hw-art-card" id="dashCpuCard" data-nav-page="mypc" style="cursor:pointer;" title="Abrir detalhes do Processador em Meu PC">
                <div class="hw-art-head" style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
                  <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:var(--text-muted);">Processador</span>
                  <span id="hwCpuArchBadge" class="badge badge-muted tabular">CPU</span>
                </div>
                <div class="hw-art-body" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
                  <div style="display:flex;flex-direction:column;gap:8px;min-width:0;flex:1;">
                    <div id="hwCpuArt" class="hw-art-visual" style="justify-content:flex-start;max-width:86px;">${renderCpuArt('')}</div>
                    <div id="hwCpuModel" style="font-size:13.5px;font-weight:700;color:var(--text-primary);line-height:1.25;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;">Detectando processador...</div>
                    <div id="hwCpuSub" class="tabular" style="font-size:11.8px;color:var(--text-secondary);">Lendo núcleos e threads...</div>
                  </div>
                  <div id="hwCpuGauges" class="hw-mini-gauges" style="display:flex;flex-direction:column;gap:6px;flex-shrink:0;">
                    ${renderMiniGauge({ value: 0, max: 100, label: 'Uso', unit: '%', display: '--%', color: 'var(--accent, #1a9dff)' })}
                    ${renderMiniGauge({ value: null, max: 100, label: 'Temp', unit: '°C', display: '—', color: 'var(--text-muted, #667080)', title: 'Instale o driver PawnIO ou abra o HWiNFO para temperatura da CPU' })}
                    ${renderMiniGauge({ value: null, max: 5500, label: 'Máx MHz', unit: 'MHz', display: '—', color: 'var(--badge-indigo-fg, #a5b4fc)' })}
                  </div>
                </div>
              </div>

              <!-- RAM Card -->
              <div class="card hw-art-card" id="dashRamCard" data-nav-page="memory" style="cursor:pointer;display:flex;flex-direction:column;gap:10px;" title="Abrir gerenciamento de Memória RAM">
                <div class="hw-art-head" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                  <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:var(--text-muted);">Memória</span>
                  <span id="hwRamBadge" class="badge badge-muted tabular">--%</span>
                </div>
                <div style="display:flex;align-items:center;gap:12px;">
                  <div id="hwRamArt" class="hw-art-visual" style="flex:0 0 auto;max-width:110px;">${renderRamArt('DDR4')}</div>
                  <div style="min-width:0;flex:1;">
                    <div id="hwRamSpec" style="font-size:13.5px;font-weight:700;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Detectando memória...</div>
                    <div id="hwRamPctLine" class="tabular" style="font-size:12.2px;color:var(--accent, #1a9dff);font-weight:650;margin-top:2px;">--% em uso</div>
                    <div id="hwRamUsedLine" class="tabular" style="font-size:11.8px;color:var(--text-secondary);margin-top:1px;">-- de -- GB</div>
                  </div>
                </div>
                <div class="hw-part-bar" style="height:5px;margin:0;">
                  <div id="hwRamBar" class="hw-part-bar-fill" style="width:0%;"></div>
                </div>
                <div style="display:flex;flex-direction:column;gap:6px;margin-top:auto;">
                  <button id="qaCleanRamBtn" class="btn btn-secondary btn-sm" type="button" style="width:100%;justify-content:center;gap:7px;">
                    ${getIcon('ram', 14)}
                    <span>Liberar memória</span>
                  </button>
                  <div id="qaRamFreed" class="tabular" style="font-size:11.5px;color:var(--status-ok, #22c55e);font-weight:600;text-align:center;min-height:0;"></div>
                </div>
              </div>
            </div>

            <!-- Center Column: Interactive 8-Slice Radial Hub + BOOST CTA -->
            <div class="dash-center-hub" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;">
              <div id="dashRadialMount" class="dash-radial-mount" style="width:100%;display:flex;align-items:center;justify-content:center;"></div>
              <button id="dashPrimaryCta" class="btn btn-primary dash-boost-btn" type="button" disabled style="width:100%;max-width:260px;justify-content:center;gap:8px;font-weight:750;letter-spacing:0.6px;height:42px;">
                ${getIcon('bolt', 16)}
                <span>BOOST</span>
              </button>
            </div>

            <!-- Right Column: GPU + Storage -->
            <div class="dash-side-stack">
              <!-- GPU Card (preserves data-nav-page="tweaks_gpu" for regression tests) -->
              <div class="card hw-art-card" id="dashGpuCard" data-nav-page="tweaks_gpu" style="cursor:pointer;" title="Abrir otimizações da Placa de Vídeo">
                <div class="hw-art-head" style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
                  <span id="hwGpuHeaderLabel" style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:var(--text-muted);">Placa de vídeo · Dedicada</span>
                  <span id="hwGpuUseBadge" class="badge badge-muted tabular">GPU</span>
                </div>
                <div class="hw-art-body" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
                  <div style="display:flex;flex-direction:column;gap:8px;min-width:0;flex:1;">
                    <div id="hwGpuArt" class="hw-art-visual" style="justify-content:flex-start;max-width:136px;">${renderGpuArt('')}</div>
                    <div id="hwGpuModel" style="font-size:13.5px;font-weight:700;color:var(--text-primary);line-height:1.25;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;">Detectando placa de vídeo...</div>
                    <div id="hwGpuVram" class="tabular" style="font-size:11.8px;color:var(--text-secondary);">VRAM: --</div>
                  </div>
                  <div id="hwGpuGauges" class="hw-mini-gauges" style="display:flex;flex-direction:column;gap:6px;flex-shrink:0;">
                    ${renderMiniGauge({ value: null, max: 100, label: 'Uso', unit: '%', display: '—', color: 'var(--accent, #1a9dff)' })}
                    ${renderMiniGauge({ value: null, max: 100, label: 'Temp', unit: '°C', display: '—', color: 'var(--text-muted, #667080)' })}
                    ${renderMiniGauge({ value: null, max: 250, label: 'Potência', unit: 'W', display: '—', color: 'var(--status-warn, #f59e0b)' })}
                  </div>
                </div>
              </div>

              <!-- Storage Card with ‹ 1/N › switcher -->
              <div class="card hw-art-card" id="dashDiskCard" data-nav-page="mypc" style="cursor:pointer;display:flex;flex-direction:column;gap:10px;" title="Abrir detalhes de Armazenamento em Meu PC">
                <div class="hw-art-head" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                  <span id="hwDiskHeaderLabel" style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:var(--text-muted);">Armazenamento · SSD</span>
                  <div id="dashDiskPager" class="hw-switcher">
                    <button id="dashDiskPrev" class="hw-switch-btn" type="button" aria-label="Disco anterior">‹</button>
                    <span id="dashDiskCounter" class="tabular">1/1</span>
                    <button id="dashDiskNext" class="hw-switch-btn" type="button" aria-label="Próximo disco">›</button>
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:12px;">
                  <div id="hwDiskArt" class="hw-art-visual" style="flex:0 0 auto;max-width:110px;">${renderSsdArt(true, 'NVMe')}</div>
                  <div style="min-width:0;flex:1;">
                    <div id="hwDiskModel" style="font-size:13.5px;font-weight:700;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Detectando armazenamento...</div>
                    <div id="hwDiskUsageLine" class="tabular" style="font-size:12.2px;color:var(--accent, #1a9dff);font-weight:650;margin-top:2px;">Volume C: --%</div>
                    <div id="hwDiskFreeLine" class="tabular" style="font-size:11.8px;color:var(--text-secondary);margin-top:1px;">Lendo espaço livre...</div>
                  </div>
                </div>
                <div class="hw-part-bar" style="height:5px;margin:0;margin-top:auto;">
                  <div id="hwDiskBar" class="hw-part-bar-fill" style="width:0%;"></div>
                </div>
              </div>
            </div>
          </div>

          <!-- Bottom Row: 4 Compact Equal Cards -->
          <div class="dash-bottom-4">
            <!-- 1. Placa-mãe -->
            <div class="card hw-art-card dash-compact-card" data-nav-page="mypc" style="cursor:pointer;display:flex;flex-direction:column;gap:8px;" title="Ver detalhes da Placa-mãe em Meu PC">
              <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:var(--text-muted);">Placa-mãe</div>
              <div style="display:flex;align-items:center;gap:11px;min-width:0;">
                <div id="hwMoboArt" class="hw-art-visual" style="flex:0 0 auto;max-width:56px;">${renderMoboArt()}</div>
                <div style="min-width:0;flex:1;">
                  <div id="hwMoboModel" style="font-size:13px;font-weight:700;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Detectando...</div>
                  <div id="hwMoboBios" class="tabular" style="font-size:11.5px;color:var(--text-secondary);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">BIOS --</div>
                </div>
              </div>
            </div>

            <!-- 2. Monitor with ‹ 1/N › switcher -->
            <div class="card hw-art-card dash-compact-card" id="dashMonCard" data-nav-page="monitor_test" style="cursor:pointer;display:flex;flex-direction:column;gap:8px;" title="Abrir Teste de Monitor e taxa de atualização">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <span id="hwMonHeaderLabel" style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:var(--text-muted);">Monitor · Principal</span>
                <div id="dashMonPager" class="hw-switcher">
                  <button id="dashMonPrev" class="hw-switch-btn" type="button" aria-label="Monitor anterior">‹</button>
                  <span id="dashMonCounter" class="tabular">1/1</span>
                  <button id="dashMonNext" class="hw-switch-btn" type="button" aria-label="Próximo monitor">›</button>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:11px;min-width:0;">
                <div id="hwMonArt" class="hw-art-visual" style="flex:0 0 auto;max-width:74px;">${renderMonitorArt('', 0)}</div>
                <div style="min-width:0;flex:1;">
                  <div id="hwMonRes" class="tabular" style="font-size:13px;font-weight:700;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Detectando...</div>
                  <div id="hwMonHz" class="tabular" style="font-size:11.5px;color:var(--text-secondary);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Lendo taxa de Hz...</div>
                </div>
              </div>
            </div>

            <!-- 3. CHECK-UP -->
            <div class="card hw-art-card dash-compact-card" data-nav-page="checkup" style="cursor:pointer;display:flex;flex-direction:column;justify-content:space-between;gap:6px;" title="Abrir Check-up completo do PC">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <span style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:var(--text-muted);">CHECK-UP</span>
                <span style="font-size:11.5px;color:var(--accent, #1a9dff);font-weight:650;">Ver check-up ›</span>
              </div>
              <div id="dashCheckupBig" class="tabular" style="font-size:24px;font-weight:800;color:var(--accent, #1a9dff);line-height:1.1;letter-spacing:-0.4px;">Verificar</div>
              <div id="dashCheckupDots" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:11.2px;color:var(--text-secondary);">
                <span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:6px;height:6px;border-radius:50%;background:var(--accent, #1a9dff);"></span>Saúde do Windows</span>
              </div>
            </div>

            <!-- 4. ARQUIVOS PARA LIMPAR -->
            <div class="card hw-art-card dash-compact-card" data-nav-page="cleanup" style="cursor:pointer;display:flex;flex-direction:column;justify-content:space-between;gap:6px;" title="Abrir Limpeza de Disco">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <span style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:var(--text-muted);">ARQUIVOS PARA LIMPAR</span>
                <span style="font-size:11.5px;color:var(--status-warn, #f59e0b);font-weight:650;">Limpar ›</span>
              </div>
              <div id="dashCleanupBig" class="tabular" style="font-size:24px;font-weight:800;color:var(--status-warn, #f59e0b);line-height:1.1;letter-spacing:-0.4px;">—</div>
              <div id="dashCleanupSub" style="font-size:11.5px;color:var(--text-secondary);">Arquivos do Windows</div>
            </div>
          </div>
        </div>
      `;

      // =====================================================================
      // 8-Slice Interactive Radial Score Ring Renderer
      // =====================================================================
      function renderRadialHub() {
        const mount = root.querySelector('#dashRadialMount');
        if (!mount) return;

        const cx = 220;
        const cy = 190;
        const rIn = 96;
        const rOut = 138;
        const rArc = 120;
        const rLbl = 156;
        const rInner = 82;
        const innerCirc = 2 * Math.PI * rInner;
        const innerDash = ((innerCirc * Math.max(0, Math.min(100, overallPct))) / 100).toFixed(2);
        const defaultStatusText = isFullyOptimized ? 'OTIMIZADO' : 'PENDENTE';
        const defaultStatusColor = isFullyOptimized ? 'var(--status-ok, #22c55e)' : 'var(--accent, #1a9dff)';

        const slicesSvg = sliceStats
          .map((s, idx) => {
            const centerDeg = -90 + idx * 45;
            const startDeg = centerDeg - 19.5;
            const endDeg = centerDeg + 19.5;
            const ratio = s.total > 0 ? Math.max(0, Math.min(1, s.active / s.total)) : 0;
            const activeSpan = ratio > 0 ? Math.max(3.5, (endDeg - startDeg) * ratio) : 0;

            const sectorPath = describeSector(cx, cy, rIn, rOut, startDeg, endDeg);
            const trackArc = describeArc(cx, cy, rArc, startDeg, endDeg);
            const activeArc = activeSpan > 0 ? describeArc(cx, cy, rArc, startDeg, startDeg + activeSpan) : '';

            const rad = (centerDeg * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            const lx = cx + rLbl * cos;
            const ly = cy + rLbl * sin;
            const anchor = Math.abs(cos) < 0.2 ? 'middle' : cos > 0 ? 'start' : 'end';
            const dy = Math.abs(sin) > 0.85 ? (sin < 0 ? '0' : '8') : '3.5';

            return `
              <g class="radial-slice" data-slice-idx="${idx}" tabindex="0" role="button" aria-label="${esc(s.label)}: ${s.active} de ${s.total} ajustes ativos" style="cursor:pointer;outline:none;">
                <path class="radial-slice-hit" d="${sectorPath}" fill="var(--hover-bg)" stroke="var(--border-subtle)" stroke-width="1" style="transition:fill 150ms ease, stroke 150ms ease;" />
                <path class="radial-slice-track" d="${trackArc}" fill="none" stroke="var(--track-bg)" stroke-width="9.5" stroke-linecap="round" />
                ${
                  activeArc
                    ? `<path class="radial-slice-fill" d="${activeArc}" fill="none" stroke="var(--accent)" stroke-width="9.5" stroke-linecap="round" style="transition:stroke 150ms ease, filter 150ms ease;" />`
                    : ''
                }
                <text class="radial-slice-label" x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" dy="${dy}" text-anchor="${anchor}" fill="var(--text-secondary)" font-size="9.5" font-weight="700" letter-spacing="0.6" style="transition:fill 150ms ease;pointer-events:none;">${esc(s.label)}</text>
              </g>
            `;
          })
          .join('');

        mount.innerHTML = `
          <svg class="radial-hub-svg dash-radial-svg" viewBox="0 0 440 380" role="img" aria-label="Pontuação de otimização ${overallPct}%">
            <defs>
              <radialGradient id="dashHubCenterGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="var(--accent-soft)" />
                <stop offset="100%" stop-color="transparent" />
              </radialGradient>
            </defs>

            ${slicesSvg}

            <!-- Central Score Circle -->
            <g class="radial-center" style="pointer-events:none;">
              <circle cx="${cx}" cy="${cy}" r="88" fill="url(#dashHubCenterGlow)" stroke="var(--border-subtle)" stroke-width="1" />
              <circle cx="${cx}" cy="${cy}" r="${rInner}" fill="none" stroke="var(--track-bg)" stroke-width="4.5" />
              <circle id="radInnerRing" cx="${cx}" cy="${cy}" r="${rInner}" fill="none" stroke="${defaultStatusColor}" stroke-width="4.5" stroke-linecap="round"
                stroke-dasharray="${innerDash} ${innerCirc.toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" style="transition:stroke-dasharray 320ms ease, stroke 180ms ease;" />

              <text id="radCenterTop" x="${cx}" y="${cy - 34}" text-anchor="middle" fill="var(--text-muted, #667080)" font-size="8.8" font-weight="700" letter-spacing="0.9">PONTUAÇÃO DE</text>
              <text id="radCenterSub" x="${cx}" y="${cy - 22}" text-anchor="middle" fill="var(--text-secondary, #98a1b0)" font-size="8.8" font-weight="700" letter-spacing="0.9">OTIMIZAÇÃO</text>
              <text id="radCenterBig" x="${cx}" y="${cy + 14}" text-anchor="middle" fill="var(--text-primary, #eef0f4)" font-size="36" font-weight="800" class="tabular" letter-spacing="-1">${overallPct}%</text>
              <text id="radCenterFoot" x="${cx}" y="${cy + 38}" text-anchor="middle" fill="${defaultStatusColor}" font-size="10" font-weight="750" letter-spacing="1.1">${defaultStatusText}</text>
            </g>
          </svg>
        `;

        const topEl = mount.querySelector('#radCenterTop');
        const subEl = mount.querySelector('#radCenterSub');
        const bigEl = mount.querySelector('#radCenterBig');
        const footEl = mount.querySelector('#radCenterFoot');

        function setDefaultCenter() {
          if (topEl) {
            topEl.textContent = 'PONTUAÇÃO DE';
            topEl.setAttribute('fill', 'var(--text-muted, #667080)');
          }
          if (subEl) subEl.textContent = 'OTIMIZAÇÃO';
          if (bigEl) bigEl.textContent = `${overallPct}%`;
          if (footEl) {
            footEl.textContent = defaultStatusText;
            footEl.setAttribute('fill', defaultStatusColor);
          }
        }

        function highlightSlice(g, active) {
          const hit = g.querySelector('.radial-slice-hit');
          const fill = g.querySelector('.radial-slice-fill');
          const lbl = g.querySelector('.radial-slice-label');
          g.classList.toggle('is-hovered', active);
          if (hit) {
            hit.setAttribute('fill', active ? 'var(--accent-soft)' : 'var(--hover-bg)');
            hit.setAttribute('stroke', active ? 'var(--accent)' : 'var(--border-subtle)');
          }
          if (fill) {
            fill.setAttribute('stroke', active ? 'var(--accent-hover)' : 'var(--accent)');
          }
          if (lbl) {
            lbl.setAttribute('fill', active ? 'var(--accent)' : 'var(--text-secondary)');
          }
        }

        mount.querySelectorAll('.radial-slice[data-slice-idx]').forEach((g) => {
          const idx = Number(g.getAttribute('data-slice-idx'));
          const slice = sliceStats[idx];
          if (!slice) return;

          const onEnter = () => {
            highlightSlice(g, true);
            if (topEl) {
              topEl.textContent = slice.label;
              topEl.setAttribute('fill', 'var(--accent)');
            }
            if (subEl) subEl.textContent = 'AJUSTES ATIVOS';
            if (bigEl) bigEl.textContent = `${slice.active}/${slice.total}`;
            if (footEl) {
              footEl.textContent = 'ABRIR ›';
              footEl.setAttribute('fill', 'var(--accent)');
            }
          };

          const onLeave = () => {
            highlightSlice(g, false);
            setDefaultCenter();
          };

          const onOpen = () => {
            if (slice.page === 'tweaks' && slice.navOpts && slice.navOpts.category && A.state) {
              A.state.tweaksInitialCategory = slice.navOpts.category;
            }
            A.navigate(slice.page, slice.navOpts || undefined);
          };

          g.addEventListener('mouseenter', onEnter);
          g.addEventListener('mouseleave', onLeave);
          g.addEventListener('focus', onEnter);
          g.addEventListener('blur', onLeave);
          g.addEventListener('click', onOpen);
          g.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpen();
            }
          });
        });
      }

      // Render initial radial skeleton immediately
      renderRadialHub();

      // =====================================================================
      // Card Navigation & Pager Event Bindings
      // =====================================================================
      root.querySelectorAll('[data-nav-page]').forEach((card) => {
        card.addEventListener('click', () => {
          const target = card.getAttribute('data-nav-page');
          if (target) A.navigate(target);
        });
      });

      function renderActiveDisk() {
        const headerEl = root.querySelector('#hwDiskHeaderLabel');
        const counterEl = root.querySelector('#dashDiskCounter');
        const artEl = root.querySelector('#hwDiskArt');
        const modelEl = root.querySelector('#hwDiskModel');
        const usageEl = root.querySelector('#hwDiskUsageLine');
        const freeEl = root.querySelector('#hwDiskFreeLine');
        const barEl = root.querySelector('#hwDiskBar');
        const prevBtn = root.querySelector('#dashDiskPrev');
        const nextBtn = root.querySelector('#dashDiskNext');

        const total = disksList.length;
        if (!total) {
          if (counterEl) counterEl.textContent = '1/1';
          return;
        }
        diskIndex = ((diskIndex % total) + total) % total;
        const disk = disksList[diskIndex];
        const tag = getDiskTag(disk);
        const isNvme = tag === 'NVMe';
        const model = disk.model || disk.name || `Disco ${diskIndex + 1}`;

        if (headerEl) headerEl.textContent = `Armazenamento · ${tag}`;
        if (counterEl) counterEl.textContent = `${diskIndex + 1}/${total}`;
        if (prevBtn) prevBtn.disabled = total <= 1;
        if (nextBtn) nextBtn.disabled = total <= 1;
        if (modelEl) {
          modelEl.textContent = model;
          modelEl.title = model;
        }

        // Match volume against disk.driveLetters first, then fallback to C: on primary disk
        const letters = Array.isArray(disk.driveLetters) ? disk.driveLetters.map((l) => String(l).toUpperCase()) : [];
        let matchedVol = letters.length
          ? volumesList.find((v) => letters.includes(String(v.drive || '').toUpperCase()))
          : null;
        if (!matchedVol && diskIndex === 0) {
          matchedVol = volumesList.find((v) => String(v.drive || '').toUpperCase().startsWith('C')) || volumesList[0] || null;
        }

        let pct = null;
        if (matchedVol && Number(matchedVol.sizeGb) > 0) {
          const sizeGb = Number(matchedVol.sizeGb);
          const freeGb = Number(matchedVol.freeGb) || 0;
          pct = Math.max(0, Math.min(100, Math.round(((sizeGb - freeGb) / sizeGb) * 100)));
          const driveLabel = matchedVol.drive || 'C:';
          if (usageEl) usageEl.textContent = `${driveLabel} ${pct}% em uso`;
          if (freeEl) freeEl.textContent = `${String(freeGb).replace('.', ',')} GB livres de ${String(sizeGb).replace('.', ',')} GB`;
        } else {
          if (diskIndex === 0 && lastTelemetry && typeof lastTelemetry.diskPercent === 'number') {
            pct = Math.max(0, Math.min(100, Math.round(lastTelemetry.diskPercent)));
          }
          const cap = disk.sizeHuman || (disk.sizeBytes ? formatGb(disk.sizeBytes) : 'Capacidade N/D');
          if (usageEl) usageEl.textContent = pct !== null ? `${pct}% atividade` : cap;
          if (freeEl) freeEl.textContent = disk.interfaceType ? `${cap} · ${disk.interfaceType}` : cap;
        }

        if (artEl) artEl.innerHTML = renderSsdArt(isNvme, model);
        if (barEl) barEl.style.width = `${pct !== null ? pct : 0}%`;
      }

      function renderActiveMonitor() {
        const headerEl = root.querySelector('#hwMonHeaderLabel');
        const counterEl = root.querySelector('#dashMonCounter');
        const artEl = root.querySelector('#hwMonArt');
        const resEl = root.querySelector('#hwMonRes');
        const hzEl = root.querySelector('#hwMonHz');
        const prevBtn = root.querySelector('#dashMonPrev');
        const nextBtn = root.querySelector('#dashMonNext');

        const total = displaysList.length;
        if (!total) {
          if (counterEl) counterEl.textContent = '1/1';
          if (resEl) resEl.textContent = 'Monitor padrão';
          if (hzEl) hzEl.textContent = 'Clique para testar Hz';
          return;
        }
        monitorIndex = ((monitorIndex % total) + total) % total;
        const mon = displaysList[monitorIndex];
        const isPrimary = mon.primary || monitorIndex === 0;
        const curHz = Number(mon.currentHz) || 0;
        const maxHz = Number(mon.maxHz) || curHz;
        const resStr = mon.width && mon.height ? `${mon.width} × ${mon.height}` : mon.name || `DISPLAY${monitorIndex + 1}`;
        const dispTag = mon.deviceName ? String(mon.deviceName).replace(/^\\\\\.\\/, '') : `DISPLAY${monitorIndex + 1}`;

        if (headerEl) headerEl.textContent = isPrimary ? 'Monitor · Principal' : `Monitor · ${dispTag}`;
        if (counterEl) counterEl.textContent = `${monitorIndex + 1}/${total}`;
        if (prevBtn) prevBtn.disabled = total <= 1;
        if (nextBtn) nextBtn.disabled = total <= 1;
        if (artEl) artEl.innerHTML = renderMonitorArt(resStr, curHz || maxHz);
        if (resEl) {
          resEl.textContent = resStr;
          resEl.title = `${dispTag} · ${resStr}`;
        }
        if (hzEl) {
          if (curHz > 0 && maxHz > curHz) {
            hzEl.textContent = `${curHz} Hz · Máx ${maxHz} Hz`;
            hzEl.style.color = 'var(--status-warn, #f59e0b)';
          } else if (curHz > 0) {
            hzEl.textContent = `${curHz} Hz na taxa máxima`;
            hzEl.style.color = 'var(--status-ok, #22c55e)';
          } else {
            hzEl.textContent = `${dispTag} conectado`;
            hzEl.style.color = 'var(--text-secondary)';
          }
        }
      }

      function renderQuickCheckupSummary() {
        const bigEl = root.querySelector('#dashCheckupBig');
        const dotsEl = root.querySelector('#dashCheckupDots');
        if (!bigEl || !dotsEl) return;

        // If user already ran Check-up in this session and cached it in state, show exact score
        const cached = A.state && A.state.lastCheckup && A.state.lastCheckup.score;
        if (cached && Number(cached.total) > 0) {
          bigEl.textContent = `${cached.ok || 0}/${cached.total}`;
          const warnCount = Number(cached.warn) || 0;
          const failCount = Number(cached.fail) || 0;
          dotsEl.innerHTML = `
            <span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:6px;height:6px;border-radius:50%;background:var(--status-ok, #22c55e);"></span>${cached.ok || 0} OK</span>
            ${warnCount ? `<span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:6px;height:6px;border-radius:50%;background:var(--status-warn, #f59e0b);"></span>${warnCount} atenção</span>` : ''}
            ${failCount ? `<span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:6px;height:6px;border-radius:50%;background:var(--status-err, #ef4444);"></span>${failCount} crítico</span>` : ''}
          `;
          return;
        }

        // Otherwise build instant non-blocking quick indicators from already-loaded hardware & displays
        const dots = [];
        if (displaysList.length) {
          const needsHz = displaysList.some((d) => d.maxHz && d.currentHz && d.maxHz > d.currentHz);
          dots.push({
            ok: !needsHz,
            label: needsHz ? 'Hz abaixo' : 'Hz OK',
          });
        }
        const cVol = volumesList.find((v) => String(v.drive || '').toUpperCase().startsWith('C')) || volumesList[0];
        if (cVol && Number(cVol.sizeGb) > 0) {
          const freePct = ((Number(cVol.freeGb) || 0) / Number(cVol.sizeGb)) * 100;
          dots.push({
            ok: freePct >= 15,
            label: freePct >= 15 ? 'Disco OK' : 'Disco cheio',
          });
        }
        if (hwCache.ramTotalBytes > 0) {
          dots.push({ ok: true, label: 'RAM OK' });
        }

        if (dots.length) {
          const okCount = dots.filter((d) => d.ok).length;
          bigEl.textContent = `${okCount}/${dots.length}`;
          dotsEl.innerHTML = dots
            .slice(0, 3)
            .map(
              (d) =>
                `<span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:6px;height:6px;border-radius:50%;background:${d.ok ? 'var(--status-ok, #22c55e)' : 'var(--status-warn, #f59e0b)'};"></span>${esc(d.label)}</span>`
            )
            .join('');
        }
      }

      // Disk switcher buttons (stopPropagation so card does not navigate)
      root.querySelector('#dashDiskPrev').addEventListener('click', (e) => {
        e.stopPropagation();
        if (disksList.length > 1) {
          diskIndex -= 1;
          renderActiveDisk();
        }
      });
      root.querySelector('#dashDiskNext').addEventListener('click', (e) => {
        e.stopPropagation();
        if (disksList.length > 1) {
          diskIndex += 1;
          renderActiveDisk();
        }
      });

      // Monitor switcher buttons (stopPropagation so card does not navigate)
      root.querySelector('#dashMonPrev').addEventListener('click', (e) => {
        e.stopPropagation();
        if (displaysList.length > 1) {
          monitorIndex -= 1;
          renderActiveMonitor();
        }
      });
      root.querySelector('#dashMonNext').addEventListener('click', (e) => {
        e.stopPropagation();
        if (displaysList.length > 1) {
          monitorIndex += 1;
          renderActiveMonitor();
        }
      });

      // Inline RAM Clean button (stopPropagation so card does not navigate)
      root.querySelector('#qaCleanRamBtn').addEventListener('click', async (e) => {
        e.stopPropagation();
        const btn = root.querySelector('#qaCleanRamBtn');
        const freedEl = root.querySelector('#qaRamFreed');
        if (btn) {
          btn.disabled = true;
          btn.innerHTML = `${getIcon('ram', 14)}<span>Liberando...</span>`;
        }
        try {
          const dryRun = isDryRun();
          const res = await window.pulse.cleanMemory({ dryRun });
          if (!alive) return;
          if (res && res.ok && res.data) {
            const d = res.data;
            const freedMb = Math.max(0, Math.round((Number(d.freedBytes) || 0) / (1024 * 1024)));
            const freedText = d.freedHuman || `${freedMb} MB`;
            if (freedEl) {
              freedEl.textContent = dryRun ? `[Simulação] ${freedText}` : `✓ ${freedText} liberados`;
            }
            A.toast(
              dryRun
                ? `[Simulação] Limpeza de RAM simulada (${d.beforePercent ?? '--'}% → ${d.afterPercent ?? '--'}%).`
                : `Memória liberada: ${freedText} (${d.beforePercent ?? '--'}% → ${d.afterPercent ?? '--'}%).`,
              'success'
            );
            sampleNow();
          } else {
            A.toast((res && res.error) || 'Não foi possível liberar memória.', 'error');
          }
        } catch (err) {
          if (alive) A.toast((err && err.message) || 'Erro inesperado ao liberar memória.', 'error');
        } finally {
          if (alive && btn) {
            btn.disabled = false;
            btn.innerHTML = `${getIcon('ram', 14)}<span>Liberar memória</span>`;
          }
        }
      });

      // BOOST CTA button
      root.querySelector('#dashPrimaryCta').addEventListener('click', async () => {
        if (!missingRecIds.length) {
          A.navigate('tweaks');
          return;
        }
        const dryRun = isDryRun();
        const ok = await confirmAction({
          title: dryRun
            ? `Simular BOOST (${missingRecIds.length} otimizações)?`
            : `Aplicar BOOST (${missingRecIds.length} otimizações recomendadas)?`,
          body: dryRun
            ? 'Modo simulação ativo: nenhuma alteração real será feita no Windows.'
            : 'Aplica apenas ajustes seguros e recomendados. Tudo fica salvo no Histórico para desfazer em 1 clique.',
          confirmText: dryRun ? 'Simular BOOST' : 'Aplicar BOOST',
        });
        if (!ok) return;

        await A.runTask({
          title: 'BOOST — Otimizações recomendadas',
          dryRun,
          executor: (taskId) =>
            window.pulse.applyTweaks({
              ids: missingRecIds,
              dryRun,
              createRestorePoint: !!(A.state && A.state.settings && A.state.settings.autoRestorePoint),
              taskId,
            }),
        });
        if (alive) loadOptimizationSummary();
      });

      // =====================================================================
      // Data Loaders (Instant First Paint + Progressive Hydration)
      // =====================================================================
      function matchSlice(sliceId, t) {
        const dg = classifyDeviceGroupSafe(t);
        const cat = String(t.category || 'geral').toLowerCase();
        switch (sliceId) {
          case 'gpu':
            return dg === 'gpu';
          case 'teclado':
            return dg === 'keyboard';
          case 'mouse':
            return dg === 'mouse';
          case 'desempenho':
            return cat === 'desempenho';
          case 'rede':
            return cat === 'rede';
          case 'jogos':
            return cat === 'jogos';
          case 'privacidade':
            return cat === 'privacidade' || cat === 'ia' || dg === 'privacy' || dg === 'ai';
          case 'debloat':
            return cat === 'aparencia' || cat === 'debloat' || /bloat|widget|cortana|copilot|onedrive|xbox/i.test(`${t.id || ''} ${t.title || ''}`);
          default:
            return false;
        }
      }

      async function loadOptimizationSummary(force = false) {
        try {
          // Stage 1: Instant catalog load (< 20ms) so radial slice totals appear immediately
          const catRes = await window.pulse.getTweaksCatalog();
          if (!alive) return;
          const tweaks = catRes && catRes.ok && catRes.data && Array.isArray(catRes.data.tweaks) ? catRes.data.tweaks : [];
          sliceStats = RADIAL_SLICES.map((s) => {
            const list = tweaks.filter((t) => matchSlice(s.id, t));
            return { ...s, active: 0, total: list.length };
          });
          renderRadialHub();

          // Stage 2: Hydrate real Windows states in background
          const stRes = await window.pulse.getTweaksStates(force ? { force: true } : undefined);
          if (!alive) return;

          const states = stRes && stRes.ok && stRes.data && stRes.data.states ? stRes.data.states : {};
          const scoreData = stRes && stRes.ok && stRes.data && stRes.data.score ? stRes.data.score : null;

          const recTweaks = tweaks.filter((t) => t.recommended);
          const appliedRec = recTweaks.filter((t) => states[t.id] === true).length;
          missingRecIds = recTweaks.filter((t) => !t.caution && states[t.id] !== true).map((t) => t.id);

          const totalRec = scoreData && scoreData.recommended ? scoreData.recommended : recTweaks.length;
          const doneRec = scoreData && typeof scoreData.applied === 'number' ? scoreData.applied : appliedRec;
          overallPct =
            scoreData && typeof scoreData.percent === 'number'
              ? Math.max(0, Math.min(100, Math.round(scoreData.percent)))
              : totalRec > 0
                ? Math.round((doneRec / totalRec) * 100)
                : 0;
          isFullyOptimized = overallPct >= 100 || missingRecIds.length === 0;

          sliceStats = RADIAL_SLICES.map((s) => {
            const list = tweaks.filter((t) => matchSlice(s.id, t));
            const active = list.filter((t) => states[t.id] === true).length;
            return { ...s, active, total: list.length };
          });

          // Update Top Status Pill
          const statusPill = root.querySelector('#dashStatusPill');
          const statusText = root.querySelector('#dashStatusText');
          if (statusPill && statusText) {
            if (isFullyOptimized) {
              statusPill.className = 'badge badge-ok';
              statusText.textContent = 'Tudo certo';
            } else {
              statusPill.className = 'badge badge-accent';
              statusText.textContent = 'Otimizações disponíveis';
            }
          }

          // Update BOOST CTA button
          const ctaBtn = root.querySelector('#dashPrimaryCta');
          if (ctaBtn) {
            ctaBtn.disabled = false;
            if (missingRecIds.length > 0) {
              ctaBtn.className = 'btn btn-primary dash-boost-btn';
              ctaBtn.innerHTML = isDryRun()
                ? `${getIcon('bolt', 16)}<span>SIMULAR BOOST (${missingRecIds.length})</span>`
                : `${getIcon('bolt', 16)}<span>BOOST (${missingRecIds.length})</span>`;
            } else {
              ctaBtn.className = 'btn btn-secondary dash-boost-btn';
              ctaBtn.innerHTML = `${getIcon('bolt', 16)}<span>OTIMIZADO · VER AJUSTES</span>`;
            }
          }

          renderRadialHub();
        } catch (err) {
          if (alive) A.toast((err && err.message) || 'Erro ao carregar resumo de otimização.', 'error');
        }
      }

      function applyHardwareInfoToDom(info, dispOverride) {
        if (!info || typeof info !== 'object') return;

        // CPU
        const cpu = info.cpu || {};
        if (cpu.name || cpu.model || typeof cpu === 'string') {
          hwCache.cpuName = cpu.name || cpu.model || String(cpu);
        }
        const coresNum = cpu.cores || null;
        const threadsNum = cpu.threads || cpu.logicalProcessors || null;
        const ctParts = [];
        if (coresNum) ctParts.push(`${coresNum} núcleos`);
        if (threadsNum) ctParts.push(`${threadsNum} threads`);
        if (ctParts.length) hwCache.cpuCoresThreads = ctParts.join(' · ');
        if (Number(cpu.maxClockMhz) > 0) hwCache.cpuMaxClockMhz = Number(cpu.maxClockMhz);

        const cpuArtEl = root.querySelector('#hwCpuArt');
        const cpuModelEl = root.querySelector('#hwCpuModel');
        const cpuSubEl = root.querySelector('#hwCpuSub');
        const cpuArchEl = root.querySelector('#hwCpuArchBadge');
        if (cpuArtEl) cpuArtEl.innerHTML = renderCpuArt(hwCache.cpuName);
        if (cpuModelEl) {
          cpuModelEl.textContent = hwCache.cpuName;
          cpuModelEl.title = hwCache.cpuName;
        }
        if (cpuSubEl) cpuSubEl.textContent = hwCache.cpuCoresThreads;
        if (cpu.architecture) hwCache.cpuArch = cpu.architecture;
        if (cpuArchEl && cpu.architecture && !(lastTelemetry && typeof lastTelemetry.cpuTempC === 'number')) {
          cpuArchEl.textContent = cpu.architecture;
        }

        // GPU
        const gpuList = Array.isArray(info.gpu) ? info.gpu : info.gpu ? [info.gpu] : [];
        if (gpuList.length) {
          const primaryGpu = gpuList.find((g) => isDedicatedGpu(g)) || gpuList[0] || {};
          hwCache.gpuName =
            typeof primaryGpu === 'string'
              ? primaryGpu
              : primaryGpu.name || primaryGpu.model || hwCache.gpuName;
          hwCache.gpuDedicated = isDedicatedGpu(primaryGpu);
          if (primaryGpu.vramBytes) hwCache.gpuVramStaticBytes = primaryGpu.vramBytes;

          const gpuHeaderEl = root.querySelector('#hwGpuHeaderLabel');
          const gpuArtEl = root.querySelector('#hwGpuArt');
          const gpuModelEl = root.querySelector('#hwGpuModel');
          const gpuVramEl = root.querySelector('#hwGpuVram');
          const shortModel = extractGpuShort(hwCache.gpuName);
          const gpuVendorHint = (typeof primaryGpu === 'object' && primaryGpu.vendor) || hwCache.gpuName;
          if (gpuHeaderEl) gpuHeaderEl.textContent = hwCache.gpuDedicated ? 'Placa de vídeo · Dedicada' : 'Placa de vídeo · Integrada';
          if (gpuArtEl) gpuArtEl.innerHTML = renderGpuArt(gpuVendorHint, shortModel, hwCache.gpuDedicated);
          if (gpuModelEl) {
            gpuModelEl.textContent = hwCache.gpuName;
            gpuModelEl.title = hwCache.gpuName;
          }
          if (gpuVramEl && hwCache.gpuVramStaticBytes) {
            gpuVramEl.textContent = `VRAM: ${formatGb(hwCache.gpuVramStaticBytes)}`;
          }
        }

        // RAM
        const mem = info.memory || {};
        if (Number(mem.totalBytes) > 0) {
          hwCache.ramTotalBytes = Number(mem.totalBytes);
          const speed = mem.configuredSpeedMhz || mem.speedMhz;
          const ramType = mem.type && mem.type !== 'Desconhecido' ? mem.type : '';
          const totalGbRounded = `${Math.round(hwCache.ramTotalBytes / (1024 * 1024 * 1024))} GB`;
          hwCache.ramSpecLabel = [totalGbRounded, ramType, speed ? `${speed}` : ''].filter(Boolean).join(' ') || 'Memória do sistema';
          const ramSpecEl = root.querySelector('#hwRamSpec');
          const ramArtStatic = root.querySelector('#hwRamArt');
          hwCache.ramBadge = [ramType, speed ? `${speed}` : ''].filter(Boolean).join(' ') || 'DDR4';
          if (ramSpecEl) ramSpecEl.textContent = hwCache.ramSpecLabel;
          if (ramArtStatic) ramArtStatic.innerHTML = renderRamArt(hwCache.ramBadge);
        }

        // Disks & Volumes
        const nextDisks = Array.isArray(info.disks)
          ? info.disks
          : Array.isArray(info.disks && info.disks.physical)
            ? info.disks.physical
            : null;
        if (nextDisks && nextDisks.length) {
          disksList = nextDisks;
          if (diskIndex >= disksList.length) diskIndex = 0;
        }
        if (Array.isArray(info.disks && info.disks.volumes) && info.disks.volumes.length) {
          volumesList = info.disks.volumes;
        }
        if (disksList.length) renderActiveDisk();

        // Motherboard
        const mobo = info.motherboard || {};
        const moboFull = [mobo.manufacturer, mobo.product || mobo.model].filter(Boolean).join(' ');
        if (moboFull) hwCache.moboName = moboFull;
        if (mobo.biosVersion) hwCache.moboBios = `BIOS ${mobo.biosVersion}`;
        const moboModelEl = root.querySelector('#hwMoboModel');
        const moboBiosEl = root.querySelector('#hwMoboBios');
        if (moboModelEl && moboFull) {
          moboModelEl.textContent = hwCache.moboName;
          moboModelEl.title = hwCache.moboName;
        }
        if (moboBiosEl && mobo.biosVersion) {
          moboBiosEl.textContent = hwCache.moboBios;
          moboBiosEl.title = hwCache.moboBios;
        }

        // Monitors
        if (Array.isArray(dispOverride) && dispOverride.length) {
          displaysList = dispOverride;
          if (monitorIndex >= displaysList.length) monitorIndex = 0;
          renderActiveMonitor();
        } else if (Array.isArray(info.displays) && info.displays.length) {
          displaysList = info.displays;
          if (monitorIndex >= displaysList.length) monitorIndex = 0;
          renderActiveMonitor();
        }

        renderQuickCheckupSummary();
      }

      async function loadHardwareStatic(force = false) {
        try {
          // Stage 1: Instant Quick SysInfo (< 20ms, zero WMI wait)
          if (!force && typeof window.pulse.getSystemInfoQuick === 'function') {
            window.pulse.getSystemInfoQuick().then((qRes) => {
              if (alive && qRes && qRes.ok && qRes.data) {
                applyHardwareInfoToDom(qRes.data, null);
              }
            }).catch(() => {});
          }

          // Stage 2: Full hardware + display list in background (non-blocking)
          const [sysRes, dispRes] = await Promise.all([
            window.pulse.getSystemInfo(force ? { force: true } : undefined),
            typeof window.pulse.listDisplays === 'function'
              ? window.pulse.listDisplays(force ? { force: true } : undefined).catch(() => null)
              : Promise.resolve(null),
          ]);
          if (!alive) return;

          const info = sysRes && sysRes.ok && sysRes.data ? sysRes.data : {};
          const dispList = dispRes && dispRes.ok && Array.isArray(dispRes.data) ? dispRes.data : null;
          applyHardwareInfoToDom(info, dispList);
        } catch (err) {
          if (alive) A.toast((err && err.message) || 'Erro ao carregar informações de hardware.', 'error');
        }
      }

      async function loadCleanupPreviewLazy() {
        const bigEl = root.querySelector('#dashCleanupBig');
        const subEl = root.querySelector('#dashCleanupSub');
        if (!bigEl || typeof window.pulse.measureCleanup !== 'function') return;
        try {
          const res = await window.pulse.measureCleanup();
          if (!alive) return;
          if (res && res.ok && Array.isArray(res.data)) {
            const safeItems = res.data.filter((it) => !it.caution);
            const totalBytes = safeItems.reduce((acc, it) => acc + (Number(it.bytes) || 0), 0);
            const totalFiles = safeItems.reduce((acc, it) => acc + (Number(it.files) || 0), 0);
            bigEl.textContent = formatMbPtBr(totalBytes);
            if (subEl) {
              subEl.textContent = totalFiles > 0 ? `Arquivos do Windows · ${totalFiles.toLocaleString('pt-BR')} itens` : 'Arquivos do Windows';
            }
          }
        } catch {
          // keep clean placeholder on transient error
        }
      }

      async function sampleNow() {
        if (sampleInFlight) return;
        sampleInFlight = true;
        let res;
        try {
          res = await window.pulse.sampleTelemetry();
        } catch {
          return;
        } finally {
          sampleInFlight = false;
        }
        if (!alive || !res || !res.ok || !res.data) return;
        const t = res.data;
        lastTelemetry = t;

        // Uptime
        const upEl = root.querySelector('#dashUptimeChip');
        if (upEl) upEl.textContent = `Ligado há ${A.formatUptime(t.uptimeSeconds || 0)}`;

        // 1. CPU Mini-Gauges (Uso %, Temp °C, Máx MHz)
        const cpuPct = Math.max(0, Math.min(100, Math.round(Number(t.cpuPercent) || 0)));
        const hasCpuTemp = typeof t.cpuTempC === 'number' && Number.isFinite(t.cpuTempC);
        const cpuTempRounded = hasCpuTemp ? Math.round(t.cpuTempC) : null;
        const cpuTempLvl = getTempLevel(t.cpuTempC);
        const cpuTempTooltip = hasCpuTemp
          ? t.cpuTempSource
            ? `Sensor da CPU: ${t.cpuTempSource}`
            : 'Temperatura da CPU (PawnIO / HWiNFO / ACPI)'
          : 'Instale o driver PawnIO ou abra o HWiNFO para temperatura da CPU';
        const cpuMhz =
          typeof t.cpuClockMhz === 'number' && Number.isFinite(t.cpuClockMhz) && t.cpuClockMhz > 0
            ? Math.round(t.cpuClockMhz)
            : hwCache.cpuMaxClockMhz;

        const cpuArchBadge = root.querySelector('#hwCpuArchBadge');
        if (cpuArchBadge) {
          if (hasCpuTemp) {
            cpuArchBadge.textContent = `${cpuTempRounded} °C`;
            cpuArchBadge.className = `badge ${cpuTempLvl === 'hot' ? 'badge-err' : cpuTempLvl === 'warm' ? 'badge-warn' : 'badge-muted'} tabular`;
          } else {
            cpuArchBadge.textContent = typeof t.cpuPercent === 'number' ? `${cpuPct}%` : (hwCache.cpuArch || 'x64');
            cpuArchBadge.className = `badge ${cpuPct >= 85 ? 'badge-err' : 'badge-muted'} tabular`;
          }
          cpuArchBadge.title = cpuTempTooltip;
        }

        const cpuGaugesEl = root.querySelector('#hwCpuGauges');
        if (cpuGaugesEl) {
          const cpuMaxClock = Math.max(5000, hwCache.cpuMaxClockMhz || 5000);
          const cpuGaugeSig = `${cpuPct}|${cpuTempRounded ?? 'n'}|${cpuTempLvl}|${cpuMhz ?? 'n'}|${cpuMaxClock}|${cpuTempTooltip}`;
          if (cpuGaugeSig !== lastCpuGaugeSig) {
            lastCpuGaugeSig = cpuGaugeSig;
            cpuGaugesEl.innerHTML = [
              renderMiniGauge({
                value: cpuPct,
                max: 100,
                label: 'Uso',
                unit: '%',
                display: `${cpuPct}%`,
                color: cpuPct >= 85 ? 'var(--status-err, #ef4444)' : 'var(--accent, #1a9dff)',
              }),
              renderMiniGauge({
                value: cpuTempRounded,
                max: 100,
                label: 'Temp',
                unit: '°C',
                display: hasCpuTemp ? `${cpuTempRounded}°` : '—',
                color: getTempColor(cpuTempLvl),
                title: cpuTempTooltip,
              }),
              renderMiniGauge({
                value: cpuMhz,
                max: cpuMaxClock,
                label: 'Máx MHz',
                unit: 'MHz',
                display: cpuMhz ? `${cpuMhz}` : '—',
                color: 'var(--badge-indigo-fg, #a5b4fc)',
              }),
            ].join('');
          }
        }

        // 2. RAM
        const ramPct = Math.max(0, Math.min(100, Math.round(Number(t.ramUsedPercent) || 0)));
        const usedBytes = Number(t.ramUsedBytes) || 0;
        const totalBytes = Number(t.ramTotalBytes) || hwCache.ramTotalBytes || 0;

        const ramBadge = root.querySelector('#hwRamBadge');
        const ramPctLine = root.querySelector('#hwRamPctLine');
        const ramUsedLine = root.querySelector('#hwRamUsedLine');
        const ramBar = root.querySelector('#hwRamBar');

        if (ramBadge) {
          ramBadge.textContent = `${ramPct}%`;
          ramBadge.className = `badge ${ramPct >= 85 ? 'badge-err' : ramPct >= 70 ? 'badge-warn' : 'badge-muted'} tabular`;
        }
        if (ramPctLine) ramPctLine.textContent = `${ramPct}% em uso`;
        if (ramUsedLine && totalBytes > 0) {
          ramUsedLine.textContent = `${formatGbNum(usedBytes)} de ${formatGb(totalBytes)}`;
        }
        if (ramBar) ramBar.style.width = `${ramPct}%`;

        // 3. GPU Mini-Gauges (Uso %, Temp °C, Potência W) + VRAM
        const hasGpuUse = typeof t.gpuPercent === 'number' && Number.isFinite(t.gpuPercent);
        const gpuPct = hasGpuUse ? Math.max(0, Math.min(100, Math.round(t.gpuPercent))) : null;
        const hasGpuTemp = typeof t.gpuTempC === 'number' && Number.isFinite(t.gpuTempC);
        const gpuTempRounded = hasGpuTemp ? Math.round(t.gpuTempC) : null;
        const gpuTempLvl = getTempLevel(t.gpuTempC);
        const hasGpuPower = typeof t.gpuPowerW === 'number' && Number.isFinite(t.gpuPowerW);
        const gpuPower = hasGpuPower ? Math.round(t.gpuPowerW) : null;

        const gpuUseBadge = root.querySelector('#hwGpuUseBadge');
        const gpuVramEl = root.querySelector('#hwGpuVram');
        const gpuGaugesEl = root.querySelector('#hwGpuGauges');

        if (gpuUseBadge) {
          gpuUseBadge.textContent = hasGpuTemp ? `${gpuTempRounded} °C` : gpuPct !== null ? `${gpuPct}%` : 'GPU';
          gpuUseBadge.className = `badge ${hasGpuTemp && gpuTempLvl === 'hot' ? 'badge-err' : hasGpuTemp && gpuTempLvl === 'warm' ? 'badge-warn' : 'badge-muted'} tabular`;
        }
        if (gpuVramEl) {
          if (typeof t.gpuVramUsedBytes === 'number' && typeof t.gpuVramTotalBytes === 'number' && t.gpuVramTotalBytes > 0) {
            gpuVramEl.textContent = `VRAM: ${formatGbNum(t.gpuVramUsedBytes)} de ${formatGb(t.gpuVramTotalBytes)}`;
          } else if (hwCache.gpuVramStaticBytes) {
            gpuVramEl.textContent = `VRAM: ${formatGb(hwCache.gpuVramStaticBytes)}`;
          }
        }
        if (gpuGaugesEl) {
          const gpuGaugeSig = `${gpuPct ?? 'n'}|${gpuTempRounded ?? 'n'}|${gpuTempLvl}|${gpuPower ?? 'n'}`;
          if (gpuGaugeSig !== lastGpuGaugeSig) {
            lastGpuGaugeSig = gpuGaugeSig;
            gpuGaugesEl.innerHTML = [
              renderMiniGauge({
                value: gpuPct,
                max: 100,
                label: 'Uso',
                unit: '%',
                display: gpuPct !== null ? `${gpuPct}%` : '—',
                color: gpuPct !== null && gpuPct >= 85 ? 'var(--status-warn, #f59e0b)' : 'var(--accent, #1a9dff)',
              }),
              renderMiniGauge({
                value: gpuTempRounded,
                max: 100,
                label: 'Temp',
                unit: '°C',
                display: hasGpuTemp ? `${gpuTempRounded}°` : '—',
                color: getTempColor(gpuTempLvl),
              }),
              renderMiniGauge({
                value: gpuPower,
                max: 250,
                label: 'Potência',
                unit: 'W',
                display: gpuPower !== null ? `${gpuPower}W` : '—',
                color: 'var(--status-warn, #f59e0b)',
              }),
            ].join('');
          }
        }
      }

      root.querySelector('#dashRefreshBtn').addEventListener('click', () => {
        loadOptimizationSummary(true);
        loadHardwareStatic(true);
        sampleNow();
        loadCleanupPreviewLazy();
      });

      // Zero-Stutter focus-gated polling (3000ms)
      function isPageActive() {
        return alive && !document.hidden && document.hasFocus();
      }

      const onVisibilityOrFocus = () => {
        if (isPageActive()) {
          sampleNow();
        }
      };

      document.addEventListener('visibilitychange', onVisibilityOrFocus);
      window.addEventListener('focus', onVisibilityOrFocus);

      loadOptimizationSummary();
      loadHardwareStatic(false);
      if (isPageActive()) {
        sampleNow();
      }

      // Lazy non-blocking cleanup measurement so startup stays instant
      lazyCleanupTimer = setTimeout(() => {
        if (alive) loadCleanupPreviewLazy();
      }, 450);

      timerId = setInterval(() => {
        if (isPageActive()) {
          sampleNow();
        }
      }, 3000);

      return () => {
        alive = false;
        if (timerId) clearInterval(timerId);
        if (lazyCleanupTimer) clearTimeout(lazyCleanupTimer);
        document.removeEventListener('visibilitychange', onVisibilityOrFocus);
        window.removeEventListener('focus', onVisibilityOrFocus);
      };
    },
  };
})();
