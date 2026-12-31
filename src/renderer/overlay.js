(function () {
  'use strict';

  const wrap = document.getElementById('wrap');
  const hud = document.getElementById('hud');
  const items = new Map();
  document.querySelectorAll('.item[data-m]').forEach((el) => {
    items.set(el.getAttribute('data-m'), el);
  });

  const els = {
    cpu: document.getElementById('v-cpu'),
    cpuTemp: document.getElementById('v-cpuTemp'),
    gpu: document.getElementById('v-gpu'),
    gpuTemp: document.getElementById('v-gpuTemp'),
    vram: document.getElementById('v-vram'),
    ram: document.getElementById('v-ram'),
    net: document.getElementById('v-net'),
  };

  function fmtGb(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '--';
    return `${(n / 1073741824).toFixed(1)}G`;
  }

  function fmtNet(rxBps, txBps) {
    const totalKb = ((Number(rxBps) || 0) + (Number(txBps) || 0)) / 1024;
    if (totalKb >= 1024) return `${(totalKb / 1024).toFixed(1)}MB/s`;
    return `${Math.round(totalKb)}KB/s`;
  }

  let lastMetrics = null;

  function setMetricText(key, nextVal) {
    const item = items.get(key);
    if (item && item.classList.contains('hidden')) return;
    const el = els[key];
    if (!el || el.textContent === nextVal) return;
    el.textContent = nextVal;
  }

  function applyState(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    wrap.setAttribute('data-layout', cfg.layout === 'vertical' ? 'vertical' : 'horizontal');
    wrap.classList.toggle('drag-mode', !!cfg.dragMode);
    const opacity = typeof cfg.opacity === 'number' ? Math.max(0.3, Math.min(1, cfg.opacity)) : 0.88;
    const scale = typeof cfg.scale === 'number' ? Math.max(0.75, Math.min(1.4, cfg.scale)) : 1.0;
    hud.style.background = `rgba(9, 13, 22, ${opacity.toFixed(2)})`;
    wrap.style.transform = scale === 1 ? '' : `scale(${scale.toFixed(2)})`;

    const m = cfg.metrics || {};
    items.forEach((el, key) => {
      el.classList.toggle('hidden', !m[key]);
    });
    if (lastMetrics) applyMetrics(lastMetrics);
  }

  function applyMetrics(s) {
    if (!s || typeof s !== 'object') return;
    lastMetrics = s;
    setMetricText('cpu', Number.isFinite(s.cpuPercent) ? `${Math.round(s.cpuPercent)}%` : '--%');
    setMetricText('cpuTemp', Number.isFinite(s.cpuTempC) ? `${Math.round(s.cpuTempC)}°C` : '--°C');
    setMetricText('gpu', Number.isFinite(s.gpuPercent) ? `${Math.round(s.gpuPercent)}%` : '--%');
    setMetricText('gpuTemp', Number.isFinite(s.gpuTempC) ? `${Math.round(s.gpuTempC)}°C` : '--°C');
    setMetricText(
      'vram',
      Number.isFinite(s.gpuVramUsedBytes) && s.gpuVramUsedBytes > 0
        ? fmtGb(s.gpuVramUsedBytes)
        : '--'
    );
    setMetricText(
      'ram',
      Number.isFinite(s.ramUsedBytes) && s.ramUsedBytes > 0
        ? fmtGb(s.ramUsedBytes)
        : Number.isFinite(s.ramUsedPercent)
          ? `${Math.round(s.ramUsedPercent)}%`
          : '--'
    );
    setMetricText('net', fmtNet(s.netRxBps, s.netTxBps));
  }

  if (window.pulse) {
    if (typeof window.pulse.onOverlayState === 'function') {
      window.pulse.onOverlayState(applyState);
    }
    if (typeof window.pulse.onOverlayMetrics === 'function') {
      window.pulse.onOverlayMetrics(applyMetrics);
    }
    if (typeof window.pulse.getOverlayConfig === 'function') {
      window.pulse.getOverlayConfig().then((res) => {
        if (res && res.ok && res.data) applyState(res.data);
      }).catch(() => {});
    }
  }
})();
