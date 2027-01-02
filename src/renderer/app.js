(function () {
  'use strict';

  // Crisp Fluent-style inline SVG path definitions (24x24 viewBox)
  const ICON_PATHS = {
    home: '<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4.5v-5.5h3V21H18a1 1 0 0 0 1-1V9.5"/>',
    bolt: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
    profiles: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
    tweaks: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="2" y1="14" x2="6" y2="14"/><line x1="10" y1="8" x2="14" y2="8"/><line x1="18" y1="16" x2="22" y2="16"/>',
    gamepad: '<line x1="6" y1="12" x2="10" y2="12"/><line x1="8" y1="10" x2="8" y2="14"/><line x1="15" y1="13" x2="15.01" y2="13"/><line x1="18" y1="11" x2="18.01" y2="11"/><rect x="2" y="6" width="20" height="12" rx="4"/>',
    cpu: '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="2" x2="9" y2="5"/><line x1="15" y1="2" x2="15" y2="5"/><line x1="9" y1="19" x2="9" y2="22"/><line x1="15" y1="19" x2="15" y2="22"/><line x1="19" y1="9" x2="22" y2="9"/><line x1="19" y1="15" x2="22" y2="15"/><line x1="2" y1="9" x2="5" y2="9"/><line x1="2" y1="15" x2="5" y2="15"/>',
    gpu: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="9" cy="12" r="2.6"/><circle cx="16.5" cy="12" r="2.1"/><line x1="6" y1="18" x2="6" y2="21"/><line x1="10" y1="18" x2="10" y2="21"/>',
    ram: '<rect x="2" y="7" width="20" height="10" rx="2"/><path d="M6 17v3M10 17v3M14 17v3M18 17v3"/><rect x="6" y="10" width="3" height="4" rx="0.5"/><rect x="11" y="10" width="3" height="4" rx="0.5"/><rect x="16" y="10" width="2" height="4" rx="0.5"/>',
    disk: '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="14" x2="21" y2="14"/><circle cx="17" cy="17" r="1"/><line x1="7" y1="17" x2="11" y2="17"/>',
    clean: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
    debloat: '<path d="M21 10V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l2-1.14"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/><path d="M17 15l5 5"/><path d="M22 15l-5 5"/>',
    startup: '<path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/>',
    apps: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/>',
    network: '<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/>',
    wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    clock: '<circle cx="12" cy="12" r="9.5"/><polyline points="12 6.5 12 12 16 14"/>',
    driver: '<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M9 9h6v6H9z"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 15h3M1 9h3M1 15h3"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    warn: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    sparkle: '<path d="M12 3l1.9 5.3L19 10.2l-5.1 1.9L12 17.5l-1.9-5.4L5 10.2l5.1-1.9L12 3z"/><path d="M19 3l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><line x1="12" y1="2" x2="12" y2="4.5"/><line x1="12" y1="19.5" x2="12" y2="22"/><line x1="4.93" y1="4.93" x2="6.7" y2="6.7"/><line x1="17.3" y1="17.3" x2="19.07" y2="19.07"/><line x1="2" y1="12" x2="4.5" y2="12"/><line x1="19.5" y1="12" x2="22" y2="12"/><line x1="4.93" y1="19.07" x2="6.7" y2="17.3"/><line x1="17.3" y1="6.7" x2="19.07" y2="4.93"/>',
    moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
    chevron: '<polyline points="6 9 12 15 18 9"/>',
    info: '<circle cx="12" cy="12" r="9"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
    refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
    play: '<polygon points="6 4 20 12 6 20 6 4"/>',
    thermometer: '<path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z"/>',
    search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
    sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/>',
    close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
    mouse: '<rect x="6" y="2.5" width="12" height="19" rx="6"/><line x1="12" y1="6.5" x2="12" y2="10.5"/>',
    keyboard: '<rect x="2" y="5" width="20" height="14" rx="2.5"/><line x1="6" y1="9.5" x2="6.01" y2="9.5"/><line x1="10" y1="9.5" x2="10.01" y2="9.5"/><line x1="14" y1="9.5" x2="14.01" y2="9.5"/><line x1="18" y1="9.5" x2="18.01" y2="9.5"/><line x1="6" y1="13" x2="6.01" y2="13"/><line x1="18" y1="13" x2="18.01" y2="13"/><line x1="8.5" y1="15.5" x2="15.5" y2="15.5"/>',
    palette: '<circle cx="13.5" cy="6.5" r=".7" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".7" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".7" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".7" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.5-.75 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16c3.31 0 6-2.69 6-6 0-4.96-4.49-9-10-9z"/>',
    monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    globe: '<circle cx="12" cy="12" r="9.5"/><line x1="2.5" y1="12" x2="21.5" y2="12"/><path d="M12 2.5a14.5 14.5 0 0 1 4 9.5 14.5 14.5 0 0 1-4 9.5 14.5 14.5 0 0 1-4-9.5 14.5 14.5 0 0 1 4-9.5z"/>',
    folder: '<path d="M3 6.5A2.5 2.5 0 0 1 5.5 4H9l2 2.5h7.5A2.5 2.5 0 0 1 21 9v8.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5V6.5z"/>',
    bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
    volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
    overlay: '<rect x="2.5" y="4" width="19" height="16" rx="2.5"/><rect x="5.5" y="7" width="8" height="4.5" rx="1"/><line x1="5.5" y1="15.5" x2="11" y2="15.5"/><line x1="14.5" y1="15.5" x2="18.5" y2="15.5"/>',
    video: '<rect x="2" y="5.5" width="14" height="13" rx="2.5"/><polygon points="22 7.5 16 12 22 16.5 22 7.5"/>',
    uninstall: '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9.5" y1="12.5" x2="14.5" y2="17.5"/><line x1="14.5" y1="12.5" x2="9.5" y2="17.5"/>',
  };

  // Legacy icon name aliases (v1.1.0 compatibility)
  const ICON_ALIASES = {
    zap: 'bolt',
    sliders: 'tweaks',
    trash: 'clean',
    packageX: 'debloat',
    power: 'startup',
    download: 'apps',
    shieldCheck: 'shield',
    wifi: 'network',
  };

  function icon(name, size = 18) {
    const resolved = ICON_ALIASES[name] || name;
    const inner = ICON_PATHS[resolved] || ICON_PATHS.info;
    const s = Number(size) || 18;
    return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  }

  // Legacy static ICONS map for pages that reference PulseApp.icons[name]
  const ICONS = {};
  Object.keys(ICON_PATHS).forEach((k) => {
    ICONS[k] = icon(k, k === 'search' ? 15 : 17);
  });
  Object.keys(ICON_ALIASES).forEach((alias) => {
    ICONS[alias] = icon(alias, 17);
  });

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    const num = Number(bytes);
    if (!Number.isFinite(num) || num <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const idx = Math.min(Math.floor(Math.log(num) / Math.log(1024)), units.length - 1);
    const val = num / Math.pow(1024, idx);
    return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(val >= 10 ? 1 : 2)} ${units[idx]}`;
  }

  function formatUptime(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const days = Math.floor(s / 86400);
    const hours = Math.floor((s % 86400) / 3600);
    const mins = Math.floor((s % 3600) / 60);
    if (days > 0) return `${days}d ${hours}h ${mins}m`;
    if (hours > 0) return `${hours}h ${mins}m`;
    return `${mins}m`;
  }

  function formatDate(iso) {
    if (!iso) return '—';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso);
      return d.toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return String(iso);
    }
  }

  function renderScoreRing(percent, label = 'Otimização', size = 136, opts = {}) {
    const clamped = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    const isCompact = size <= 112;
    const stroke = isCompact ? 7 : 9;
    const radius = (size - stroke) / 2;
    const circumference = 2 * Math.PI * radius;
    const offset = circumference - (clamped / 100) * circumference;
    const valueFontSize = isCompact ? Math.round(size * 0.2) : 28;
    const labelFontSize = isCompact ? 10 : 11;
    const color = opts && opts.invertColor
      ? clamped >= 85
        ? 'var(--status-err)'
        : clamped >= 70
          ? 'var(--status-warn)'
          : 'var(--status-ok)'
      : clamped >= 75
        ? 'var(--status-ok)'
        : clamped >= 45
          ? 'var(--accent)'
          : 'var(--status-warn)';

    return `
      <div class="score-ring-wrap" style="width:${size}px;height:${size}px">
        <svg class="score-ring-svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
          <circle class="score-ring-bg" cx="${size / 2}" cy="${size / 2}" r="${radius}" stroke-width="${stroke}" />
          <circle class="score-ring-fg" cx="${size / 2}" cy="${size / 2}" r="${radius}" stroke-width="${stroke}"
            stroke="${color}"
            stroke-dasharray="${circumference.toFixed(2)}"
            stroke-dashoffset="${offset.toFixed(2)}" />
        </svg>
        <div class="score-ring-center" style="padding:0 ${Math.round(stroke + 5)}px;">
          <div class="score-ring-value tabular" style="font-size:${valueFontSize}px;">${clamped}%</div>
          <div class="score-ring-label" style="font-size:${labelFontSize}px;">${escapeHtml(label)}</div>
        </div>
      </div>
    `;
  }

  function drawSparkline(canvas, values, opts = {}) {
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(200, Math.floor(rect.width || canvas.clientWidth || 320));
    const h = Math.max(70, Math.floor(rect.height || canvas.clientHeight || 110));
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const stroke = opts.color || (isLight ? '#0a7cff' : '#1a9dff');
    const fillTop = opts.fillTop || (isLight ? 'rgba(10, 124, 255, 0.16)' : 'rgba(26, 157, 255, 0.18)');
    const fillBottom = opts.fillBottom || 'rgba(26, 157, 255, 0.0)';
    const maxVal = opts.max || 100;

    // Subtle horizontal guide lines adapted to current theme
    ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.07)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      const y = Math.round((h / 4) * i) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    if (!values || values.length < 2) return;

    const padY = 8;
    const usableH = h - padY * 2;
    const stepX = w / Math.max(1, values.length - 1);

    const points = values.map((v, idx) => {
      const clamped = Math.max(0, Math.min(maxVal, Number(v) || 0));
      return {
        x: idx * stepX,
        y: h - padY - (clamped / maxVal) * usableH,
      };
    });

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, fillTop);
    grad.addColorStop(1, fillBottom);

    ctx.beginPath();
    ctx.moveTo(points[0].x, h);
    points.forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.lineTo(points[points.length - 1].x, h);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  // Global App State
  const state = {
    appInfo: { name: 'PulseControl', version: '2.7.12', isAdmin: false, dataDir: '' },
    settings: {
      dryRun: false,
      autoRestorePoint: true,
      autoCleanRam85: false,
      minimizeToTray: true,
      autostart: true,
      accentTheme: 'blue',
      theme: 'dark',
      sidebarCollapsed: false,
      defenderPromptDismissed: false,
      defenderPromptVersion: '',
    },
    currentPage: 'dashboard',
    pageCleanup: null,
    navToken: 0,
  };

  window.PulsePages = window.PulsePages || {};

  // ---- Toast Notifications ----
  function toast(message, type = 'info', durationMs = 3800) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    const dotColor =
      type === 'success'
        ? 'var(--status-ok)'
        : type === 'warn'
          ? 'var(--status-warn)'
          : type === 'error'
            ? 'var(--status-err)'
            : 'var(--accent)';
    el.innerHTML = `<span style="width:7px;height:7px;border-radius:50%;background:${dotColor};flex-shrink:0"></span><span>${escapeHtml(message)}</span>`;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 160ms ease-out';
      setTimeout(() => el.remove(), 180);
    }, durationMs);
  }

  // ---- Confirm Modal ----
  function confirmModal(optsOrMessage) {
    const opts =
      typeof optsOrMessage === 'string'
        ? { body: optsOrMessage }
        : optsOrMessage || {};
    const {
      title = 'Confirmar ação',
      body = '',
      confirmText = 'Confirmar',
      cancelText = 'Cancelar',
      danger = false,
    } = opts;

    return new Promise((resolve) => {
      const overlay = document.getElementById('confirmModalOverlay');
      const titleEl = document.getElementById('confirmModalTitle');
      const bodyEl = document.getElementById('confirmModalBody');
      const okBtn = document.getElementById('confirmOkBtn');
      const cancelBtn = document.getElementById('confirmCancelBtn');

      titleEl.textContent = title;
      bodyEl.innerHTML = `<p style="margin:0;color:var(--text-secondary)">${escapeHtml(body)}</p>`;
      okBtn.textContent = confirmText;
      cancelBtn.textContent = cancelText;
      okBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';

      overlay.classList.remove('hidden');

      const onKeyDown = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          cleanup(false);
        }
      };

      const cleanup = (val) => {
        overlay.classList.add('hidden');
        okBtn.onclick = null;
        cancelBtn.onclick = null;
        overlay.onclick = null;
        window.removeEventListener('keydown', onKeyDown);
        resolve(val);
      };

      okBtn.onclick = () => cleanup(true);
      cancelBtn.onclick = () => cleanup(false);
      overlay.onclick = (e) => {
        if (e.target === overlay) cleanup(false);
      };
      window.addEventListener('keydown', onKeyDown);
    });
  }

  // ---- Info / Custom Modal ----
  let infoModalEscHandler = null;
  function closeInfoModal() {
    if (infoModalEscHandler) {
      window.removeEventListener('keydown', infoModalEscHandler);
      infoModalEscHandler = null;
    }
    const overlay = document.getElementById('infoModalOverlay');
    if (overlay) {
      overlay.classList.add('hidden');
      overlay.onclick = null;
    }
    const closeX = document.getElementById('infoModalCloseX');
    if (closeX) closeX.onclick = null;
  }

  function openInfoModal({ title = '', subtitle = '', bodyHtml = '', footerHtml = '', onMount = null }) {
    closeInfoModal();
    const overlay = document.getElementById('infoModalOverlay');
    const titleEl = document.getElementById('infoModalTitle');
    const subEl = document.getElementById('infoModalSubtitle');
    const bodyEl = document.getElementById('infoModalBody');
    const footerEl = document.getElementById('infoModalFooter');
    const closeX = document.getElementById('infoModalCloseX');

    titleEl.textContent = title;
    subEl.textContent = subtitle;
    subEl.classList.toggle('hidden', !subtitle);
    bodyEl.innerHTML = bodyHtml;
    footerEl.innerHTML = footerHtml || '<button class="btn btn-primary" data-close-modal="1" type="button">Fechar</button>';

    const close = () => closeInfoModal();

    infoModalEscHandler = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', infoModalEscHandler);

    closeX.onclick = close;
    overlay.onclick = (e) => {
      if (e.target === overlay) close();
    };
    footerEl.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', close);
    });

    overlay.classList.remove('hidden');
    if (typeof onMount === 'function') {
      onMount({ overlay, bodyEl, footerEl, close });
    }
    return { close, bodyEl, footerEl };
  }

  // ---- Global Live Task Execution Modal (with Background Mode) ----
  let taskRunSeq = 1;
  let activeBgTask = null;

  function updateBgTaskPill() {
    const pill = document.getElementById('bgTaskPill');
    const lbl = document.getElementById('bgTaskPillLabel');
    if (!pill || !lbl) return;

    if (!activeBgTask || !activeBgTask.minimized) {
      pill.classList.add('hidden');
      pill.classList.remove('is-done-ok', 'is-done-err');
      return;
    }

    const shortTitle =
      activeBgTask.title.length > 26
        ? `${activeBgTask.title.slice(0, 25)}…`
        : activeBgTask.title;

    pill.classList.remove('hidden', 'is-done-ok', 'is-done-err');
    if (activeBgTask.running) {
      lbl.textContent = `${shortTitle} · ${activeBgTask.progress}%`;
      pill.title = `${activeBgTask.title} (${activeBgTask.progress}%) — Clique para reabrir`;
    } else if (activeBgTask.ok) {
      pill.classList.add('is-done-ok');
      lbl.textContent = `✓ ${shortTitle} — Ver log`;
      pill.title = `${activeBgTask.title} concluída — Clique para ver o log`;
    } else {
      pill.classList.add('is-done-err');
      lbl.textContent = `⚠ ${shortTitle} — Ver log`;
      pill.title = `${activeBgTask.title} terminou com aviso/erro — Clique para ver o log`;
    }
  }

  function reopenActiveTaskModal() {
    if (!activeBgTask) return;
    activeBgTask.minimized = false;
    updateBgTaskPill();
    const overlay = document.getElementById('taskModalOverlay');
    const logBox = document.getElementById('taskLogBox');
    if (overlay) overlay.classList.remove('hidden');
    if (logBox) logBox.scrollTop = logBox.scrollHeight;
  }

  async function runTask({ title, subtitle = '', dryRun = state.settings.dryRun, executor }) {
    // If another task is still actively running in background, reopen it instead of colliding
    if (activeBgTask && activeBgTask.running) {
      toast(`Já existe uma tarefa em andamento (${activeBgTask.title}). Reabrindo...`, 'warn', 4000);
      reopenActiveTaskModal();
      return { ok: false, busy: true, error: 'Já existe uma tarefa em andamento em segundo plano.' };
    }

    // If a finished task was left minimized in the topbar pill, dismiss it cleanly before starting a new one
    if (activeBgTask && !activeBgTask.running && typeof activeBgTask.dismissFinished === 'function') {
      activeBgTask.dismissFinished();
    }

    const taskId = `ui-task-${Date.now()}-${taskRunSeq++}`;
    const overlay = document.getElementById('taskModalOverlay');
    const titleEl = document.getElementById('taskModalTitle');
    const subEl = document.getElementById('taskModalSubtitle');
    const statusPill = document.getElementById('taskStatusPill');
    const barEl = document.getElementById('taskProgressBar');
    const pctEl = document.getElementById('taskProgressPct');
    const logBox = document.getElementById('taskLogBox');
    const summaryBox = document.getElementById('taskSummaryBox');
    const bgBtn = document.getElementById('taskBgBtn');
    const cancelBtn = document.getElementById('taskCancelBtn');
    const closeBtn = document.getElementById('taskCloseBtn');
    const bgPill = document.getElementById('bgTaskPill');

    const displayTitle = dryRun ? `[Simulação] ${title}` : title;
    titleEl.textContent = displayTitle;
    subEl.textContent = subtitle || (dryRun ? 'Nenhuma alteração real será aplicada ao Windows' : 'Acompanhe o log em tempo real');
    statusPill.className = dryRun ? 'badge badge-warn' : 'badge badge-cyan';
    statusPill.textContent = dryRun ? 'Simulando...' : 'Em andamento';

    const taskState = {
      taskId,
      title: displayTitle,
      progress: 6,
      running: true,
      minimized: false,
      ok: false,
      dismissFinished: null,
    };
    activeBgTask = taskState;

    const setProgress = (p) => {
      taskState.progress = Math.max(taskState.progress, Math.min(100, Math.round(p)));
      barEl.style.width = `${taskState.progress}%`;
      pctEl.textContent = `${taskState.progress}%`;
      if (taskState.minimized) updateBgTaskPill();
    };
    barEl.style.width = '6%';
    pctEl.textContent = '6%';

    logBox.innerHTML = '';
    summaryBox.className = 'task-summary hidden';
    summaryBox.textContent = '';
    if (bgBtn) {
      bgBtn.classList.remove('hidden');
      bgBtn.disabled = false;
    }
    cancelBtn.disabled = false;
    closeBtn.disabled = true;
    overlay.classList.remove('hidden');
    updateBgTaskPill();

    if (bgBtn) {
      bgBtn.onclick = () => {
        if (!taskState.running) return;
        taskState.minimized = true;
        overlay.classList.add('hidden');
        updateBgTaskPill();
        toast('Tarefa continuando em segundo plano. Clique na barra superior para reabrir.', 'info', 4000);
      };
    }

    if (bgPill) {
      bgPill.onclick = () => reopenActiveTaskModal();
    }

    let scrollRafPending = false;
    const scheduleLogScroll = () => {
      if (scrollRafPending) return;
      scrollRafPending = true;
      requestAnimationFrame(() => {
        scrollRafPending = false;
        logBox.scrollTop = logBox.scrollHeight;
      });
    };

    const appendLine = (line, level = 'info') => {
      const now = new Date().toLocaleTimeString('pt-BR', { hour12: false });
      const row = document.createElement('div');
      row.className = `log-line log-${level}`;
      row.innerHTML = `<span class="log-time">[${escapeHtml(now)}]</span><span>${escapeHtml(line)}</span>`;
      logBox.appendChild(row);
      while (logBox.childElementCount > 500) {
        logBox.firstElementChild.remove();
      }
      scheduleLogScroll();
    };

    appendLine(dryRun ? 'Iniciando tarefa em modo de simulação...' : 'Iniciando tarefa...', 'info');

    let doneSeen = false;
    const unsubLog = window.pulse.onTaskLog((payload) => {
      if (!payload) return;
      if (payload.taskId && payload.taskId !== taskId) return;
      if (payload.line) appendLine(payload.line, payload.level || 'info');
      if (typeof payload.progress === 'number') {
        setProgress(payload.progress);
      } else if (taskState.progress < 92) {
        setProgress(taskState.progress + 4);
      }
    });

    const unsubDone = window.pulse.onTaskDone((payload) => {
      if (!payload) return;
      if (payload.taskId && payload.taskId !== taskId) return;
      doneSeen = true;
      setProgress(100);
      if (payload.summary) {
        summaryBox.textContent = payload.summary;
        summaryBox.className = `task-summary ${payload.ok ? 'ok' : 'fail'}`;
      }
    });

    cancelBtn.onclick = async () => {
      cancelBtn.disabled = true;
      appendLine('Solicitando cancelamento da tarefa...', 'warn');
      try {
        await window.pulse.cancelTask(taskId);
      } catch {
        // ignore
      }
    };

    let result = null;
    try {
      result = await executor(taskId);
      const ok = !!(result && result.ok !== false && (!result.data || result.data.ok !== false));
      const errMsg = result?.error || result?.data?.error || result?.data?.message;
      taskState.ok = ok;
      setProgress(100);
      statusPill.className = ok ? 'badge badge-ok' : 'badge badge-err';
      statusPill.textContent = ok ? 'Concluído' : 'Com erro';
      if (!ok && errMsg) {
        appendLine(`Falha: ${errMsg}`, 'error');
      }
      if (!doneSeen) {
        summaryBox.textContent = ok
          ? 'Operação finalizada com sucesso.'
          : errMsg || 'A operação retornou erro.';
        summaryBox.className = `task-summary ${ok ? 'ok' : 'fail'}`;
      }
    } catch (err) {
      taskState.ok = false;
      setProgress(100);
      statusPill.className = 'badge badge-err';
      statusPill.textContent = 'Erro';
      appendLine(`Erro inesperado: ${err.message}`, 'error');
      summaryBox.textContent = err.message || 'Erro inesperado.';
      summaryBox.className = 'task-summary fail';
      result = { ok: false, error: err.message };
    } finally {
      unsubLog();
      unsubDone();
      taskState.running = false;
      if (bgBtn) {
        bgBtn.classList.add('hidden');
        bgBtn.onclick = null;
      }
      cancelBtn.disabled = true;
      closeBtn.disabled = false;
      if (taskState.minimized) {
        updateBgTaskPill();
        toast(
          taskState.ok
            ? `${displayTitle} concluída! Clique na barra superior para ver o log.`
            : `${displayTitle} terminou com aviso/erro. Clique na barra superior para ver o log.`,
          taskState.ok ? 'success' : 'warn',
          6000
        );
      }
    }

    await new Promise((resolve) => {
      const finish = () => {
        overlay.classList.add('hidden');
        closeBtn.onclick = null;
        window.removeEventListener('keydown', onEscClose);
        if (activeBgTask === taskState) {
          activeBgTask = null;
          updateBgTaskPill();
        }
        resolve();
      };
      taskState.dismissFinished = finish;
      const onEscClose = (e) => {
        if (e.key === 'Escape' && !taskState.minimized) {
          e.preventDefault();
          finish();
        }
      };
      closeBtn.onclick = finish;
      window.addEventListener('keydown', onEscClose);
    });

    return result;
  }

  // ---- Theme, Accent, Sidebar & Dry-Run Chrome Sync ----
  function applySettingsToChrome() {
    const dryRun = !!state.settings.dryRun;
    const theme = state.settings.theme === 'light' ? 'light' : 'dark';
    const accent = state.settings.accentTheme || 'blue';
    const collapsed = !!state.settings.sidebarCollapsed;

    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-accent', accent);

    // Dry-run toggle & banner
    const dryBtn = document.getElementById('dryRunToggleBtn');
    const dryLbl = document.getElementById('dryRunLabel');
    const banner = document.getElementById('dryRunBanner');
    if (dryBtn && dryLbl) {
      dryBtn.classList.toggle('active', dryRun);
      dryLbl.textContent = dryRun ? 'Simulação ativa' : 'Simulação';
    }
    if (banner) {
      banner.classList.toggle('hidden', !dryRun);
    }

    // Collapsible sidebar
    const sidebar = document.getElementById('appSidebar');
    const toggleBtn = document.getElementById('sidebarToggleBtn');
    if (sidebar) {
      sidebar.classList.toggle('collapsed', collapsed);
    }
    if (toggleBtn) {
      toggleBtn.classList.toggle('is-collapsed', collapsed);
      toggleBtn.title = collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral';
    }

    // Theme toggle button in sidebar footer
    const themeIconEl = document.getElementById('themeToggleIcon');
    const themeLabelEl = document.getElementById('themeToggleLabel');
    const themeBtn = document.getElementById('themeToggleBtn');
    if (themeIconEl) {
      themeIconEl.innerHTML = icon(theme === 'dark' ? 'sun' : 'moon', 15);
    }
    if (themeLabelEl) {
      themeLabelEl.textContent = theme === 'dark' ? 'Tema Claro' : 'Tema Escuro';
    }
    if (themeBtn) {
      themeBtn.title = theme === 'dark' ? 'Mudar para Tema Claro' : 'Mudar para Tema Escuro';
    }

    window.dispatchEvent(new CustomEvent('pulse:theme-changed', { detail: { theme, accent } }));
  }

  async function updateSettings(partial) {
    // Apply optimistically for crisp immediate feedback
    if (partial && typeof partial === 'object') {
      state.settings = { ...state.settings, ...partial };
      applySettingsToChrome();
    }
    try {
      const res = await window.pulse.setSettings(partial);
      if (res && res.ok && res.data) {
        state.settings = { ...state.settings, ...res.data };
        applySettingsToChrome();
      }
      return res;
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  function getSettings() {
    return { ...state.settings };
  }

  async function setTheme(theme) {
    const valid = theme === 'light' ? 'light' : 'dark';
    return await updateSettings({ theme: valid });
  }

  async function toggleTheme() {
    const next = state.settings.theme === 'light' ? 'dark' : 'light';
    return await setTheme(next);
  }

  async function setAccent(accent) {
    const allowed = ['blue', 'cyan', 'emerald', 'indigo', 'amber'];
    const valid = allowed.includes(accent) ? accent : 'blue';
    return await updateSettings({ accentTheme: valid });
  }

  async function toggleSidebar() {
    const next = !state.settings.sidebarCollapsed;
    return await updateSettings({ sidebarCollapsed: next });
  }

  async function setDryRun(enabled) {
    const res = await updateSettings({ dryRun: !!enabled });
    if (res && res.ok) {
      toast(
        enabled
          ? 'Modo Simulação (Dry-Run) ativado — nada será alterado no Windows.'
          : 'Modo Real ativado — alterações serão aplicadas ao Windows.',
        enabled ? 'warn' : 'info'
      );
    }
  }

  function renderAdminBadge() {
    const btn = document.getElementById('adminBadgeBtn');
    const lbl = document.getElementById('adminBadgeLabel');
    if (!btn || !lbl) return;
    if (state.appInfo.isAdmin) {
      btn.className = 'title-pill admin-pill is-admin';
      lbl.textContent = 'Admin';
      btn.title = 'PulseControl está executando com privilégios de Administrador.';
      btn.onclick = null;
    } else {
      btn.className = 'title-pill admin-pill not-admin';
      lbl.textContent = 'Elevar Admin';
      btn.title = 'Clique para reiniciar o PulseControl como Administrador e liberar todos os ajustes.';
      btn.onclick = async () => {
        const res = await window.pulse.relaunchAsAdmin();
        if (!res || !res.ok || (res.data && res.data.ok === false)) {
          toast(res?.error || res?.data?.error || 'Elevação cancelada pelo usuário.', 'warn');
        }
      };
    }
  }

  async function refreshAppInfo() {
    try {
      const infoRes = await window.pulse.getAppInfo();
      if (infoRes && infoRes.ok && infoRes.data) {
        state.appInfo = infoRes.data;
        if (infoRes.data.settings) {
          state.settings = { ...state.settings, ...infoRes.data.settings };
        }
      }
    } catch {
      // keep defaults
    }

    const verEl = document.getElementById('sidebarVersion');
    if (verEl) verEl.textContent = `v${state.appInfo.version || '2.7.12'}`;

    applySettingsToChrome();
    renderAdminBadge();
    return state.appInfo;
  }

  function registerPage(id, mod) {
    if (!id || !mod) return;
    window.PulsePages[id] = mod;
  }

  // ---- Navigation Router ----
  async function navigate(pageId, opts = {}) {
    const pageRoot = document.getElementById('pageRoot');
    if (!pageRoot) return;

    // Clean up previous page timers/subscriptions
    if (typeof state.pageCleanup === 'function') {
      try {
        state.pageCleanup();
      } catch {
        // ignore cleanup errors
      }
      state.pageCleanup = null;
    }

    state.currentPage = pageId;
    const token = ++state.navToken;

    document.querySelectorAll('.nav-item[data-page]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.page === pageId);
    });

    const pageMod = window.PulsePages[pageId];
    if (!pageMod || typeof pageMod.render !== 'function') {
      pageRoot.innerHTML = `<div class="empty-state"><div class="empty-state-title">Página não encontrada</div><p>${escapeHtml(pageId)}</p></div>`;
      return;
    }

    pageRoot.innerHTML = '';
    const wrapper = document.createElement('div');
    wrapper.className = 'page-enter';
    pageRoot.appendChild(wrapper);

    try {
      const cleanup = await pageMod.render(wrapper, opts);
      if (token === state.navToken && typeof cleanup === 'function') {
        state.pageCleanup = cleanup;
      } else if (typeof cleanup === 'function') {
        cleanup();
      }
    } catch (err) {
      wrapper.innerHTML = `
        <div class="card">
          <h3 class="card-title">Erro ao carregar página</h3>
          <p class="page-subtitle">${escapeHtml(err.message || String(err))}</p>
        </div>
      `;
    }
  }

  // ---- Expose unified API on BOTH window.PulseUI and window.PulseApp ----
  const sharedApi = {
    state,
    icons: ICONS,
    icon,
    escapeHtml,
    formatBytes,
    formatUptime,
    formatDate,
    renderScoreRing,
    drawSparkline,
    toast,
    confirm: confirmModal,
    confirmModal,
    showInfoModal: openInfoModal,
    openInfoModal,
    closeInfoModal,
    runTask,
    navigate,
    registerPage,
    setTheme,
    toggleTheme,
    setAccent,
    toggleSidebar,
    getSettings,
    updateSettings,
    refreshAppInfo,
    setDryRun,
    isDryRun: () => !!state.settings.dryRun,
    openUpdateModal,
    checkAppUpdatesSilent: maybeCheckAppUpdates,
  };

  window.PulseUI = sharedApi;
  window.PulseApp = sharedApi;

  // ---- Bootstrap ----
  function mountIcons() {
    document.querySelectorAll('[data-icon]').forEach((el) => {
      const name = el.getAttribute('data-icon');
      const size = Number(el.getAttribute('data-icon-size')) || 17;
      el.innerHTML = icon(name, size);
    });
  }

  // ---- Global Quick Search (Ctrl+K) — zero background CPU, beginner-friendly ----
  const QUICK_NAV_ITEMS = [
    { page: 'dashboard', title: 'Painel', desc: 'Visão geral, pontuação e temperaturas ao vivo', icon: 'home', kw: 'inicio home resumo fps lento otimizar' },
    { page: 'mypc', title: 'Meu PC', desc: 'CPU, placa de vídeo, RAM, discos e placa-mãe', icon: 'cpu', kw: 'hardware especificacoes specs temperatura gpu rx' },
    { page: 'checkup', title: 'Check-up', desc: 'Diagnóstico de saúde: Secure Boot, TPM, XMP, SSD e Hz', icon: 'shield', kw: 'saude diagnostico bios xmp tpm' },
    { page: 'memory', title: 'Memória RAM', desc: 'Liberar memória RAM e ver processos pesados', icon: 'ram', kw: 'ram memoria lento travando fechar processo' },
    { page: 'overlay', title: 'Overlay de jogo', desc: 'Medidor flutuante de temperatura, GPU e RAM (Alt+O)', icon: 'overlay', kw: 'hud medidor jogo fps temperatura alt+o' },
    { page: 'repair', title: 'Manutenção', desc: 'Reparar arquivos corrompidos do Windows e rede', icon: 'wrench', kw: 'reparo consertar sfc dism internet erro' },
    { page: 'tweaks', title: 'Ajustes do Windows', desc: 'Otimizações de desempenho, energia, Explorer e jogos', icon: 'tweaks', kw: 'windows otimizar lento travar desempenho fps energia' },
    { page: 'tweaks_mouse', title: 'Ajustes de Mouse', desc: 'Precisão 1:1 sem aceleração e fila de entrada', icon: 'mouse', kw: 'mouse mira aceleracao input lag' },
    { page: 'tweaks_keyboard', title: 'Ajustes de Teclado', desc: 'Repetição rápida, NumLock e desativar atalhos chatos', icon: 'keyboard', kw: 'teclado delay repeticao numlock alt+shift' },
    { page: 'tweaks_gpu', title: 'Ajustes de GPU', desc: 'HAGS, Hz máximo do monitor e PCIe', icon: 'gpu', kw: 'placa de video gpu amd nvidia hz monitor' },
    { page: 'debloat', title: 'Debloat', desc: 'Remover apps pré-instalados desnecessários do Windows', icon: 'debloat', kw: 'remover apps lixo bloatware xbox cortana' },
    { page: 'cleanup', title: 'Limpeza de Disco', desc: 'Apagar temporários, caches e liberar espaço', icon: 'clean', kw: 'limpar disco espaco temporarios lixo cache' },
    { page: 'startup', title: 'Inicialização', desc: 'Escolher o que abre quando o PC liga', icon: 'startup', kw: 'ligar boot inicializacao lento iniciar' },
    { page: 'profiles', title: 'Perfis', desc: 'Pacotes prontos de otimização em 1 clique', icon: 'bolt', kw: 'perfil competitivo gamer equilibrado padrao' },
    { page: 'games', title: 'Jogos', desc: 'Preparar RAM, GPU e cores antes de abrir cada jogo', icon: 'gamepad', kw: 'jogos steam epic cs2 valorant anti-cheat' },
    { page: 'apps', title: 'Instalar apps', desc: 'Instalar e atualizar programas úteis via winget', icon: 'apps', kw: 'instalar programas navegador discord steam' },
    { page: 'uninstaller', title: 'Desinstalador Completo', desc: 'Desinstalar programas e remover pastas, saves e chaves de registro residuais', icon: 'uninstall', kw: 'desinstalar remover programas apps jogos resquicios sobras terraria revo' },
    { page: 'defender_ai', title: 'Defender & IA', desc: 'Liberar no antivírus e desligar Copilot, Recall e IA', icon: 'shield', kw: 'ia copilot recall defender antivirus privacidade telemetria' },
    { page: 'colors', title: 'Cores da tela', desc: 'Ajustar brilho, contraste, gama e perfil Gamer Vivo', icon: 'palette', kw: 'cor cores tela monitor brilho contraste noturno gama' },
    { page: 'clips', title: 'Clipes', desc: 'Salvar últimos segundos e gravar tela com FFmpeg', icon: 'video', kw: 'clipe gravar video replay alt+f10 alt+f9' },
    { page: 'mouse_test', title: 'Teste do mouse', desc: 'Medir Polling Rate real em Hz (1000–8000 Hz)', icon: 'mouse', kw: 'teste mouse hz polling rate 1000hz' },
    { page: 'monitor_test', title: 'Teste de monitor', desc: 'Ghosting (UFO), pixels mortos e vazamento de luz', icon: 'monitor', kw: 'teste monitor ufo ghosting dead pixel oled hz' },
    { page: 'network', title: 'Rede', desc: 'Teste de velocidade, perda de pacotes e rota', icon: 'network', kw: 'internet ping lag velocidade download upload pacote' },
    { page: 'clock', title: 'Relógio e Hora', desc: 'Verificar e corrigir horário oficial do Windows (NTP.br / HTTP)', icon: 'clock', kw: 'relogio hora data horario sincronizar ntp w32time fuso' },
    { page: 'drivers', title: 'Drivers do Sistema', desc: 'Ver todos os drivers instalados, atualizar via Windows Update WHQL e fazer backup', icon: 'driver', kw: 'drivers atualizar gpu video rede audio chipset usb pnputil backup whql' },
    { page: 'history', title: 'Histórico & Restaurar', desc: 'Desfazer qualquer alteração ou criar ponto de restauração', icon: 'history', kw: 'desfazer restaurar voltar backup historico' },
    { page: 'settings', title: 'Configurações', desc: 'Tema Escuro/Claro, cor de destaque e bandeja', icon: 'settings', kw: 'tema claro escuro configuracoes bandeja autostart' },
  ];

  let cachedQuickTweaks = null;

  async function openQuickSearch() {
    if (!cachedQuickTweaks) {
      window.pulse
        .getTweaksCatalog()
        .then((r) => {
          if (r && r.ok && r.data && Array.isArray(r.data.tweaks)) {
            cachedQuickTweaks = r.data.tweaks;
          }
        })
        .catch(() => {});
    }

    openInfoModal({
      title: 'Busca rápida',
      subtitle: 'Digite o que você quer fazer (ex.: "lento", "fps", "mouse", "cor", "desfazer")',
      bodyHtml: `
        <div class="stack-sm">
          <input id="qsInput" class="input" type="search" placeholder="Procurar aba, ferramenta ou ajuste do Windows..." autocomplete="off" style="width:100%;" />
          <div id="qsResults" class="stack-sm" style="max-height:360px;overflow-y:auto;margin-top:6px;"></div>
        </div>
      `,
      footerHtml: `<span style="font-size:12px;color:var(--text-muted);margin-right:auto;">ESC fecha · Enter abre o 1º resultado</span><button class="btn btn-ghost btn-sm" data-close-modal="1" type="button">Fechar</button>`,
      onMount({ bodyEl, close }) {
        const input = bodyEl.querySelector('#qsInput');
        const listEl = bodyEl.querySelector('#qsResults');

        const renderResults = (rawQ) => {
          const q = String(rawQ || '').trim().toLowerCase();
          const pageHits = QUICK_NAV_ITEMS.filter((it) => {
            if (!q) return true;
            return (
              it.title.toLowerCase().includes(q) ||
              it.desc.toLowerCase().includes(q) ||
              it.kw.includes(q)
            );
          }).slice(0, q ? 8 : 10);

          const tweakHits =
            q.length >= 2 && Array.isArray(cachedQuickTweaks)
              ? cachedQuickTweaks
                  .filter(
                    (t) =>
                      String(t.title || '').toLowerCase().includes(q) ||
                      String(t.description || '').toLowerCase().includes(q)
                  )
                  .slice(0, 6)
              : [];

          if (!pageHits.length && !tweakHits.length) {
            listEl.innerHTML = `<div style="padding:18px;text-align:center;color:var(--text-muted);font-size:13px;">Nenhum resultado encontrado para "${escapeHtml(rawQ)}".</div>`;
            return;
          }

          const htmlParts = [];
          for (const p of pageHits) {
            htmlParts.push(`
              <button class="ring-area-row" data-qs-page="${escapeHtml(p.page)}" type="button" style="text-align:left;">
                <span style="display:flex;align-items:center;gap:10px;min-width:0;">
                  <span style="color:var(--accent);display:inline-flex;flex-shrink:0;">${icon(p.icon, 16)}</span>
                  <span style="min-width:0;">
                    <span style="display:block;font-weight:600;color:var(--text-primary);font-size:13.5px;">${escapeHtml(p.title)}</span>
                    <span style="display:block;font-size:12px;color:var(--text-secondary);">${escapeHtml(p.desc)}</span>
                  </span>
                </span>
                <span class="badge badge-muted">Aba</span>
              </button>
            `);
          }
          for (const t of tweakHits) {
            const targetPage =
              t.deviceGroup === 'mouse'
                ? 'tweaks_mouse'
                : t.deviceGroup === 'keyboard'
                  ? 'tweaks_keyboard'
                  : t.deviceGroup === 'gpu'
                    ? 'tweaks_gpu'
                    : t.deviceGroup === 'ai' || t.deviceGroup === 'privacy'
                      ? 'defender_ai'
                      : 'tweaks';
            htmlParts.push(`
              <button class="ring-area-row" data-qs-page="${escapeHtml(targetPage)}" type="button" style="text-align:left;">
                <span style="display:flex;align-items:center;gap:10px;min-width:0;">
                  <span style="color:var(--text-secondary);display:inline-flex;flex-shrink:0;">${icon(t.icon || 'tweaks', 15)}</span>
                  <span style="min-width:0;">
                    <span style="display:block;font-weight:600;color:var(--text-primary);font-size:13px;">${escapeHtml(t.title)}</span>
                    <span style="display:block;font-size:11.5px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(t.description || '')}</span>
                  </span>
                </span>
                <span class="badge badge-accent">Ajuste</span>
              </button>
            `);
          }

          listEl.innerHTML = htmlParts.join('');
          listEl.querySelectorAll('[data-qs-page]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const pg = btn.getAttribute('data-qs-page');
              close();
              if (pg) navigate(pg);
            });
          });
        };

        renderResults('');
        input.focus();
        input.addEventListener('input', () => renderResults(input.value));
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            const first = listEl.querySelector('[data-qs-page]');
            if (first) first.click();
          }
        });
      },
    });
  }

  function wireChrome() {
    const minBtn = document.getElementById('winMinBtn');
    const maxBtn = document.getElementById('winMaxBtn');
    const closeBtn = document.getElementById('winCloseBtn');
    const dryBtn = document.getElementById('dryRunToggleBtn');
    const bannerDisable = document.getElementById('dryRunBannerDisable');
    const sidebarToggleBtn = document.getElementById('sidebarToggleBtn');
    const themeToggleBtn = document.getElementById('themeToggleBtn');
    const quickSearchBtn = document.getElementById('quickSearchBtn');

    if (minBtn) minBtn.addEventListener('click', () => window.pulse.minimizeWindow());
    if (maxBtn) maxBtn.addEventListener('click', () => window.pulse.maximizeWindow());
    if (closeBtn) closeBtn.addEventListener('click', () => window.pulse.closeWindow());
    if (dryBtn) dryBtn.addEventListener('click', () => setDryRun(!state.settings.dryRun));
    if (bannerDisable) bannerDisable.addEventListener('click', () => setDryRun(false));
    if (sidebarToggleBtn) sidebarToggleBtn.addEventListener('click', () => toggleSidebar());
    if (themeToggleBtn) themeToggleBtn.addEventListener('click', () => toggleTheme());
    if (quickSearchBtn) quickSearchBtn.addEventListener('click', () => openQuickSearch());

    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k') {
        e.preventDefault();
        openQuickSearch();
      }
    });

    document.querySelectorAll('.nav-item[data-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        navigate(btn.dataset.page);
      });
    });
  }

  async function maybeShowDefenderWelcomeModal() {
    try {
      const currentVer = String((state.appInfo && state.appInfo.version) || '2.7.12').trim();
      const s = state.settings || {};
      // Só avalia na primeira instalação ou quando a versão instalada mudar (após atualização)
      if (s.defenderPromptDismissed && s.defenderPromptVersion === currentVer) return;
      if (!window.pulse || typeof window.pulse.getDefenderStatus !== 'function') return;

      const rawStatus = await window.pulse.getDefenderStatus();
      const status = rawStatus && rawStatus.ok && rawStatus.data ? rawStatus.data : rawStatus;
      if (!status) return;

      // Já liberado no Windows Defender → marca esta versão como concluída silenciosamente
      if (status.excluded) {
        await updateSettings({ defenderPromptDismissed: true, defenderPromptVersion: currentVer });
        return;
      }

      // Marca como já exibido para esta versão (evita reaparecer ao reabrir, reiniciar PC ou clicar na bandeja)
      await updateSettings({ defenderPromptDismissed: true, defenderPromptVersion: currentVer });

      const targetPath =
        Array.isArray(status.paths) && status.paths.length
          ? status.paths[0]
          : 'Pasta de instalação do PulseControl';
      const thirdPartyAvs = Array.isArray(status.thirdPartyAvs) ? status.thirdPartyAvs : [];
      const hasThirdPartyAv = thirdPartyAvs.length > 0;
      const avWarningHtml = hasThirdPartyAv
        ? `<div style="margin-top:12px;padding:10px 12px;border-radius:10px;background:var(--accent-soft);border:1px solid var(--border-subtle);font-size:12.5px;color:var(--text-primary);">
             <strong>Antivírus detectado:</strong> ${escapeHtml(thirdPartyAvs.join(', '))}. Se ele bloquear ajustes, abra <strong>Defender &amp; IA</strong> para ver o passo a passo de liberação.
           </div>`
        : '';

      openInfoModal({
        title: 'Adicionar o PulseControl ao Windows Defender',
        subtitle: 'Passo recomendado antes de rodar qualquer otimização',
        bodyHtml: `
          <div style="display:flex;flex-direction:column;gap:12px;">
            <div style="display:flex;align-items:flex-start;gap:12px;">
              <div style="width:42px;height:42px;border-radius:12px;background:var(--accent-soft);color:var(--accent);display:flex;align-items:center;justify-content:center;flex-shrink:0;">
                ${icon('shield', 22)}
              </div>
              <div style="font-size:13.5px;line-height:1.55;color:var(--text-secondary);">
                <p style="margin:0 0 8px 0;color:var(--text-primary);font-weight:600;">
                  Por que isso é necessário?
                </p>
                <p style="margin:0 0 8px 0;">
                  O <strong>PulseControl</strong> é 100% local, transparente e seguro, mas realiza ajustes no Registro, serviços e sensores do Windows. Sem a exclusão no Windows Defender, o sistema pode barrar ou bloquear otimizações durante o Boost.
                </p>
                <p style="margin:0;">
                  Clique no botão abaixo para adicionar automaticamente a pasta do aplicativo às exclusões do Windows Defender:
                </p>
              </div>
            </div>
            <div style="padding:9px 12px;border-radius:9px;background:var(--bg-card-2);border:1px solid var(--border-subtle);font-family:var(--font-mono);font-size:12px;color:var(--text-secondary);word-break:break-all;">
              ${escapeHtml(targetPath)}
            </div>
            ${avWarningHtml}
            <div id="defWelcomeFeedback" class="hidden" style="font-size:12.5px;padding:9px 12px;border-radius:9px;"></div>
          </div>
        `,
        footerHtml: `
          <button class="btn btn-ghost" id="defWelcomeLaterBtn" type="button">Agora não</button>
          ${hasThirdPartyAv ? '<button class="btn btn-secondary" id="defWelcomeGuideBtn" type="button">Ver guia Defender &amp; IA</button>' : ''}
          <button class="btn btn-primary" id="defWelcomeAddBtn" type="button">
            ${icon('shield', 15)} Adicionar ao Windows Defender
          </button>
        `,
        onMount: ({ bodyEl, footerEl, close }) => {
          const addBtn = footerEl.querySelector('#defWelcomeAddBtn');
          const laterBtn = footerEl.querySelector('#defWelcomeLaterBtn');
          const guideBtn = footerEl.querySelector('#defWelcomeGuideBtn');
          const feedback = bodyEl.querySelector('#defWelcomeFeedback');

          if (laterBtn) {
            laterBtn.addEventListener('click', async () => {
              await updateSettings({ defenderPromptDismissed: true, defenderPromptVersion: currentVer });
              close();
              toast('Você pode adicionar ao Windows Defender quando quiser em Defender & IA.', 'info', 4200);
            });
          }

          if (guideBtn) {
            guideBtn.addEventListener('click', async () => {
              await updateSettings({ defenderPromptDismissed: true, defenderPromptVersion: currentVer });
              close();
              navigate('defender_ai');
            });
          }

          if (addBtn) {
            addBtn.addEventListener('click', async () => {
              addBtn.disabled = true;
              if (laterBtn) laterBtn.disabled = true;
              addBtn.textContent = 'Adicionando ao Windows Defender...';
              if (feedback) feedback.classList.add('hidden');
              try {
                const rawRes = await window.pulse.allowAppInDefender();
                const res = rawRes && rawRes.ok && rawRes.data ? rawRes.data : rawRes;
                if (res && res.ok !== false && (!rawRes || rawRes.ok !== false)) {
                  await updateSettings({ defenderPromptDismissed: true, defenderPromptVersion: currentVer });
                  toast('PulseControl adicionado ao Windows Defender com sucesso!', 'success', 4500);
                  close();
                } else {
                  const errMsg = (res && (res.error || res.message)) || 'Não foi possível adicionar automaticamente. Verifique a Proteção contra Adulteração em Segurança do Windows.';
                  if (feedback) {
                    feedback.classList.remove('hidden');
                    feedback.style.background = 'rgba(239, 68, 68, 0.12)';
                    feedback.style.border = '1px solid rgba(239, 68, 68, 0.35)';
                    feedback.style.color = 'var(--status-err)';
                    feedback.textContent = errMsg;
                  }
                  addBtn.disabled = false;
                  if (laterBtn) laterBtn.disabled = false;
                  addBtn.innerHTML = `${icon('shield', 15)} Tentar novamente`;
                }
              } catch (err) {
                if (feedback) {
                  feedback.classList.remove('hidden');
                  feedback.style.background = 'rgba(239, 68, 68, 0.12)';
                  feedback.style.border = '1px solid rgba(239, 68, 68, 0.35)';
                  feedback.style.color = 'var(--status-err)';
                  feedback.textContent = (err && err.message) || 'Erro ao adicionar exclusão no Windows Defender.';
                }
                addBtn.disabled = false;
                if (laterBtn) laterBtn.disabled = false;
                addBtn.innerHTML = `${icon('shield', 15)} Tentar novamente`;
              }
            });
          }
        },
      });
    } catch {
      // Never block app startup if Defender check fails
    }
  }

  function formatPatchNotesHtml(rawMarkdown) {
    const cleaned = String(rawMarkdown || '')
      .replace(/###\s*Verifica[çc][ãa]o de Integridade[\s\S]*$/i, '')
      .trim();
    if (!cleaned) {
      return '<p style="margin:0;color:var(--text-secondary);">Melhorias gerais de desempenho, estabilidade e correções.</p>';
    }

    const formatInline = (text) =>
      escapeHtml(text)
        .replace(/\*\*([^*]+)\*\*/g, '<strong style="color:var(--text-primary);">$1</strong>')
        .replace(/`([^`]+)`/g, '<code style="padding:1px 5px;border-radius:5px;background:var(--bg-card);border:1px solid var(--border-subtle);font-size:11.5px;">$1</code>');

    const lines = cleaned.split(/\r?\n/);
    const out = [];
    let inList = false;

    const closeList = () => {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        closeList();
        continue;
      }
      if (/^##\s+/.test(line)) {
        closeList();
        out.push(`<h4 style="margin:10px 0 6px 0;font-size:14.5px;font-weight:700;color:var(--text-primary);">${formatInline(line.replace(/^##\s+/, ''))}</h4>`);
      } else if (/^###\s+/.test(line)) {
        closeList();
        out.push(`<h5 style="margin:10px 0 5px 0;font-size:12.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--accent);">${formatInline(line.replace(/^###\s+/, ''))}</h5>`);
      } else if (/^[-*•]\s+/.test(line)) {
        if (!inList) {
          out.push('<ul style="margin:4px 0 8px 0;padding-left:18px;display:flex;flex-direction:column;gap:6px;">');
          inList = true;
        }
        out.push(`<li style="font-size:13px;line-height:1.5;color:var(--text-secondary);">${formatInline(line.replace(/^[-*•]\s+/, ''))}</li>`);
      } else {
        closeList();
        out.push(`<p style="margin:4px 0 8px 0;font-size:13px;line-height:1.5;color:var(--text-secondary);">${formatInline(line)}</p>`);
      }
    }
    closeList();
    return out.join('');
  }

  let bgUpdateDownloading = false;

  function openRestartToUpdateModal(dlData) {
    if (!dlData) return;
    const latest = dlData.latestVersion || '';
    openInfoModal({
      title: `Atualização v${latest} pronta`,
      subtitle: 'Download concluído e verificado com segurança (SHA-256)',
      bodyHtml: `
        <div class="stack-sm">
          <div style="font-size:14px;font-weight:600;color:var(--text-primary);line-height:1.5;">
            Você deseja atualizar o aplicativo agora? Será necessário reiniciar o aplicativo.
          </div>
          <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.5;">
            A atualização será instalada silenciosamente em segundo plano (sem abrir a janela do instalador) e o PulseControl abrirá novamente em instantes com o resumo das novidades.
          </div>
        </div>
      `,
      footerHtml: `
        <button class="btn btn-ghost" data-close-modal="1" type="button">Não</button>
        <button class="btn btn-primary" id="updateConfirmRestartBtn" type="button">${icon('refresh', 15)} Sim</button>
      `,
      onMount: ({ footerEl, close }) => {
        const yesBtn = footerEl.querySelector('#updateConfirmRestartBtn');
        if (!yesBtn) return;
        yesBtn.addEventListener('click', async () => {
          yesBtn.disabled = true;
          yesBtn.textContent = 'Reiniciando e atualizando...';
          try {
            const res = await window.pulse.applySilentAppUpdate({
              destPath: dlData.destPath,
              latestVersion: dlData.latestVersion,
              currentVersion: dlData.currentVersion,
              releaseName: dlData.releaseName,
              releaseNotes: dlData.releaseNotes,
              sha256: dlData.sha256,
              dryRun: state.settings.dryRun,
            });
            if (res && res.ok && res.data && res.data.dryRun) {
              close();
              toast('[Simulação] Atualização silenciosa e reinício simulados com sucesso.', 'info', 4500);
            } else if (!res || res.ok === false) {
              yesBtn.disabled = false;
              yesBtn.innerHTML = `${icon('refresh', 15)} Sim`;
              toast((res && res.error) || 'Não foi possível iniciar a atualização silenciosa.', 'error', 5000);
            }
          } catch (err) {
            yesBtn.disabled = false;
            yesBtn.innerHTML = `${icon('refresh', 15)} Sim`;
            toast((err && err.message) || 'Erro ao aplicar atualização.', 'error', 5000);
          }
        });
      },
    });
  }

  async function startBackgroundUpdateDownload(info) {
    if (bgUpdateDownloading) {
      toast('O download da atualização já está em andamento em segundo plano.', 'info', 3500);
      return;
    }
    bgUpdateDownloading = true;
    const latest = (info && info.latestVersion) || '';
    const taskId = `bg-update-${Date.now()}`;
    const pill = document.getElementById('bgTaskPill');
    const lbl = document.getElementById('bgTaskPillLabel');

    const showDownloadPill = (pct) => {
      if (!pill || !lbl || activeBgTask) return;
      pill.classList.remove('hidden', 'is-done-ok', 'is-done-err');
      lbl.textContent = `Baixando v${latest} · ${pct}%`;
      pill.title = `Baixando atualização PulseControl v${latest} em segundo plano (${pct}%)`;
      pill.onclick = null;
    };

    const hideDownloadPill = () => {
      if (!pill || activeBgTask) return;
      pill.classList.add('hidden');
      pill.classList.remove('is-done-ok', 'is-done-err');
    };

    showDownloadPill(5);
    toast(`Baixando PulseControl v${latest} em segundo plano... Você pode continuar usando o aplicativo normalmente.`, 'info', 4200);

    const unsubLog = window.pulse.onTaskLog((payload) => {
      if (!payload || payload.taskId !== taskId) return;
      if (typeof payload.progress === 'number') {
        showDownloadPill(Math.min(99, Math.max(5, Math.round(payload.progress))));
      }
    });

    try {
      const res = await window.pulse.downloadAppUpdate({
        taskId,
        dryRun: state.settings.dryRun,
      });
      hideDownloadPill();
      if (!res || res.ok === false || !res.data || !res.data.downloaded) {
        const msg = (res && res.error) || 'Não foi possível concluir o download da atualização.';
        toast(msg, 'error', 5500);
        return;
      }
      openRestartToUpdateModal(res.data);
    } catch (err) {
      hideDownloadPill();
      toast((err && err.message) || 'Erro ao baixar atualização em segundo plano.', 'error', 5500);
    } finally {
      unsubLog();
      bgUpdateDownloading = false;
    }
  }

  function openUpdateModal(info) {
    if (!info) return;
    const latest = info.latestVersion || '';
    const current = info.currentVersion || state.appInfo.version || '2.7.12';
    const notes = String(info.releaseNotes || '').trim();
    const sizeText = info.assetSizeBytes ? formatBytes(info.assetSizeBytes) : '';
    const shaBadge = info.expectedSha256
      ? `<span class="badge badge-ok" title="${escapeHtml(info.expectedSha256)}">SHA-256 verificado</span>`
      : `<span class="badge badge-muted">HTTPS oficial GitHub</span>`;

    openInfoModal({
      title: `Nova atualização disponível (v${latest})`,
      subtitle: `Você quer atualizar o PulseControl? · Instalada: v${current}${sizeText ? ` · ${sizeText}` : ''}`,
      bodyHtml: `
        <div class="stack-sm">
          <div style="font-size:13.5px;color:var(--text-primary);line-height:1.5;">
            Uma versão mais recente do <strong>PulseControl</strong> está disponível. O download será feito em segundo plano e, ao finalizar, perguntaremos antes de reiniciar.
          </div>
          <div class="row-between" style="flex-wrap:wrap;gap:8px;padding:10px 12px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
            <div style="font-size:12.5px;color:var(--text-secondary);">
              Canal oficial: <strong class="mono" style="color:var(--text-primary);">${escapeHtml(info.channel || 'GitHub Releases')}</strong>
            </div>
            ${shaBadge}
          </div>
          ${
            notes
              ? `<div style="max-height:240px;overflow-y:auto;padding:14px 16px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">${formatPatchNotesHtml(notes)}</div>`
              : ''
          }
        </div>
      `,
      footerHtml: `
        <button class="btn btn-ghost" data-close-modal="1" type="button">Agora não</button>
        <button class="btn btn-primary" id="updateInstallNowBtn" type="button">${icon('apps', 15)} Sim, atualizar agora</button>
      `,
      onMount: ({ footerEl, close }) => {
        const btn = footerEl.querySelector('#updateInstallNowBtn');
        if (!btn) return;
        btn.addEventListener('click', () => {
          close();
          startBackgroundUpdateDownload(info);
        });
      },
    });
  }

  async function maybeShowPostUpdatePatchNotes() {
    try {
      if (!window.pulse || typeof window.pulse.consumePendingPatchNotes !== 'function') return false;
      const res = await window.pulse.consumePendingPatchNotes();
      const data = res && res.ok ? res.data : null;
      if (!data || !data.hasNotes || !data.patchNotes) return false;

      const pn = data.patchNotes;
      const ver = pn.version || state.appInfo.version || '2.7.12';
      const fromVer = pn.fromVersion ? `v${pn.fromVersion} → ` : '';

      // Verifica se ainda precisa adicionar exclusão no Windows Defender
      let needsDefender = false;
      try {
        if (typeof window.pulse.getDefenderStatus === 'function') {
          const defRaw = await window.pulse.getDefenderStatus();
          const defStatus = defRaw && defRaw.ok && defRaw.data ? defRaw.data : defRaw;
          if (defStatus && defStatus.excluded) {
            await updateSettings({ defenderPromptDismissed: true, defenderPromptVersion: ver });
            needsDefender = false;
          } else if (defStatus && defStatus.excluded === false) {
            needsDefender = true;
            await updateSettings({ defenderPromptDismissed: true, defenderPromptVersion: ver });
          }
        }
      } catch {
        needsDefender = false;
      }

      const defenderNoticeHtml = needsDefender
        ? `<div id="pnDefenderBox" style="padding:11px 13px;border-radius:10px;background:rgba(245, 158, 11, 0.10);border:1px solid rgba(245, 158, 11, 0.35);font-size:12.5px;color:var(--text-primary);line-height:1.5;">
             <strong>Atenção (Windows Defender):</strong> o PulseControl não está na lista de exclusões do Defender. Recomendamos liberar abaixo para evitar bloqueios em otimizações.
           </div>`
        : '';

      openInfoModal({
        title: `PulseControl atualizado para v${ver}!`,
        subtitle: `${fromVer}v${ver} · Confira o que há de novo nesta atualização`,
        bodyHtml: `
          <div class="stack-sm">
            <div class="row-between" style="flex-wrap:wrap;gap:8px;padding:10px 12px;border-radius:10px;background:rgba(34, 197, 94, 0.10);border:1px solid rgba(34, 197, 94, 0.28);">
              <span style="font-size:12.5px;font-weight:600;color:var(--status-ok);display:inline-flex;align-items:center;gap:6px;">
                ${icon('check', 15)} Atualização concluída com sucesso
              </span>
              <span class="badge badge-ok">v${escapeHtml(ver)}</span>
            </div>
            <div style="max-height:300px;overflow-y:auto;padding:14px 16px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
              ${formatPatchNotesHtml(pn.releaseNotes)}
            </div>
            ${defenderNoticeHtml}
          </div>
        `,
        footerHtml: `
          ${needsDefender ? `<button class="btn btn-secondary" id="pnAllowDefBtn" type="button">${icon('shield', 15)} Liberar no Windows Defender</button>` : ''}
          <button class="btn btn-primary" data-close-modal="1" type="button">Entendi, começar a usar</button>
        `,
        onMount: ({ bodyEl, footerEl }) => {
          const defBtn = footerEl.querySelector('#pnAllowDefBtn');
          const defBox = bodyEl.querySelector('#pnDefenderBox');
          if (!defBtn) return;
          defBtn.addEventListener('click', async () => {
            defBtn.disabled = true;
            defBtn.textContent = 'Liberando no Defender...';
            try {
              const rawAllow = await window.pulse.allowAppInDefender();
              const r = rawAllow && rawAllow.ok && rawAllow.data ? rawAllow.data : rawAllow;
              if (r && r.ok !== false && (!rawAllow || rawAllow.ok !== false)) {
                await updateSettings({ defenderPromptDismissed: true, defenderPromptVersion: ver });
                toast('PulseControl liberado no Windows Defender!', 'success', 4000);
                defBtn.classList.add('hidden');
                if (defBox) {
                  defBox.style.background = 'rgba(34, 197, 94, 0.10)';
                  defBox.style.borderColor = 'rgba(34, 197, 94, 0.30)';
                  defBox.innerHTML = '<strong>Windows Defender:</strong> exclusão aplicada com sucesso!';
                }
              } else {
                defBtn.disabled = false;
                defBtn.innerHTML = `${icon('shield', 15)} Tentar novamente`;
                toast((r && (r.error || r.message)) || 'Não foi possível liberar automaticamente.', 'warn', 4500);
              }
            } catch (err) {
              defBtn.disabled = false;
              defBtn.innerHTML = `${icon('shield', 15)} Tentar novamente`;
              toast((err && err.message) || 'Erro ao liberar no Windows Defender.', 'error', 4500);
            }
          });
        },
      });
      return true;
    } catch {
      return false;
    }
  }

  let updatePromptShown = false;
  function hasOpenModal() {
    const ids = ['infoModalOverlay', 'taskModalOverlay', 'confirmModalOverlay'];
    return ids.some((id) => {
      const el = document.getElementById(id);
      return el && !el.classList.contains('hidden');
    });
  }

  function showUpdatePopupWhenIdle(info, retriesLeft = 10) {
    if (!info || updatePromptShown) return;
    if (hasOpenModal()) {
      if (retriesLeft > 0) {
        setTimeout(() => showUpdatePopupWhenIdle(info, retriesLeft - 1), 3000);
      }
      return;
    }
    updatePromptShown = true;
    openUpdateModal(info);
  }

  async function maybeCheckAppUpdates() {
    try {
      if (!window.pulse || typeof window.pulse.checkAppUpdates !== 'function') return null;
      const res = await window.pulse.checkAppUpdates();
      const data = res && res.ok ? res.data : null;
      if (!data || !data.configured || !data.updateAvailable) return data;

      showUpdatePopupWhenIdle(data);
      return data;
    } catch {
      return null;
    }
  }

  async function init() {
    mountIcons();
    wireChrome();
    await refreshAppInfo();
    await navigate('dashboard');
    // Post-update formatted Patch Notes modal (skips redundant Defender popup if already excluded)
    setTimeout(async () => {
      const showedPatchNotes = await maybeShowPostUpdatePatchNotes();
      if (!showedPatchNotes) {
        maybeShowDefenderWelcomeModal();
      }
    }, 350);
    // Silent non-blocking update check 5s after startup (zero stutter)
    setTimeout(() => {
      maybeCheckAppUpdates();
    }, 5000);
  }

  window.addEventListener('DOMContentLoaded', init);
})();
