(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  const HOTKEY_OPTIONS = ['Alt+O', 'Alt+Z', 'F8', 'Ctrl+Shift+O'];

  const SCALE_OPTIONS = [
    { id: 'compact', label: 'Compacto', factor: 0.88 },
    { id: 'normal', label: 'Normal', factor: 1.0 },
    { id: 'large', label: 'Grande', factor: 1.15 },
  ];

  const METRIC_ITEMS = [
    { key: 'cpu', label: 'Uso da CPU (%)', desc: 'Carga atual do processador' },
    { key: 'cpuTemp', label: 'Temperatura da CPU (°C)', desc: 'Temperatura do processador quando disponível' },
    { key: 'gpu', label: 'Uso da GPU (%)', desc: 'Carga atual da placa de vídeo' },
    { key: 'gpuTemp', label: 'Temperatura da GPU (°C)', desc: 'Temperatura da placa de vídeo' },
    { key: 'vram', label: 'VRAM usada (GB)', desc: 'Memória de vídeo em uso pela GPU' },
    { key: 'ram', label: 'Memória RAM (GB)', desc: 'Memória RAM utilizada pelo sistema' },
    { key: 'net', label: 'Rede (tráfego total)', desc: 'Tráfego de rede em tempo real (KB/s ou MB/s)' },
  ];

  function unwrap(res) {
    if (res && typeof res === 'object' && 'data' in res && res.data !== undefined) {
      return res.data;
    }
    return res;
  }

  function scaleToId(val) {
    if (typeof val === 'string') {
      const s = val.toLowerCase();
      if (s === 'compact' || s === 'small' || s === 'sm') return 'compact';
      if (s === 'large' || s === 'big' || s === 'lg') return 'large';
      return 'normal';
    }
    const n = Number(val);
    if (Number.isFinite(n)) {
      if (n <= 0.92) return 'compact';
      if (n >= 1.1) return 'large';
      return 'normal';
    }
    return 'normal';
  }

  function scaleFactorFor(id) {
    const found = SCALE_OPTIONS.find((s) => s.id === id);
    return found ? found.factor : 1.0;
  }

  function formatSpeedMbps(bytesPerSec) {
    const n = Number(bytesPerSec);
    if (!Number.isFinite(n) || n <= 0) return '0.0 MB/s';
    const mb = n / (1024 * 1024);
    if (mb >= 0.1) return `${mb.toFixed(1)} MB/s`;
    const kb = n / 1024;
    return `${Math.round(kb)} KB/s`;
  }

  window.PulsePages.overlay = {
    async render(root) {
      const A = window.PulseUI || window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let opacityUsesPercent = false;
      let shortcutConflictAccel = '';
      let unsubState = null;

      let config = {
        visible: false,
        dragMode: false,
        layout: 'horizontal',
        opacityPct: 86,
        scale: 'normal',
        hotkey: 'Alt+O',
        metrics: {
          cpu: true,
          cpuTemp: true,
          gpu: true,
          gpuTemp: true,
          vram: true,
          ram: true,
          net: false,
        },
      };

      // Single snapshot sample for realistic preview (no polling timers!)
      let previewSample = {
        cpuUsage: 34,
        cpuTemp: 62,
        gpuUsage: 78,
        gpuTemp: 67,
        vramUsedGb: 5.4,
        ramUsedGb: 8.6,
        ramPct: 54,
        netTotal: '1.4MB/s',
      };

      function applyIncomingConfig(raw) {
        if (!raw || typeof raw !== 'object') return;

        if (raw.visible !== undefined) config.visible = !!raw.visible;
        if (raw.shown !== undefined) config.visible = !!raw.shown;
        if (raw.enabled !== undefined && raw.visible === undefined) config.visible = !!raw.enabled;
        if (raw.dragMode !== undefined) config.dragMode = !!raw.dragMode;
        if (raw.draggable !== undefined) config.dragMode = !!raw.draggable;

        if (raw.layout === 'vertical' || raw.layout === 'horizontal') {
          config.layout = raw.layout;
        }

        if (raw.opacity !== undefined) {
          const op = Number(raw.opacity);
          if (Number.isFinite(op)) {
            if (op > 1) {
              opacityUsesPercent = true;
              config.opacityPct = Math.max(50, Math.min(100, Math.round(op)));
            } else {
              opacityUsesPercent = false;
              config.opacityPct = Math.max(50, Math.min(100, Math.round(op * 100)));
            }
          }
        }

        if (raw.scale !== undefined) {
          config.scale = scaleToId(raw.scale);
        }

        if (raw.hotkey || raw.shortcut) {
          config.hotkey = String(raw.hotkey || raw.shortcut);
        }

        if (raw.shortcutConflicts && typeof raw.shortcutConflicts === 'object') {
          if (raw.shortcutConflicts.overlayOk === false) {
            const list = Array.isArray(raw.shortcutConflicts.conflicts) ? raw.shortcutConflicts.conflicts : [];
            const ovConflict = list.find((c) => c && c.action === 'overlay');
            shortcutConflictAccel = (ovConflict && ovConflict.accelerator) || config.hotkey || 'Alt+O';
          } else if (raw.shortcutConflicts.overlayOk === true) {
            shortcutConflictAccel = '';
          }
        }

        const m = raw.metrics && typeof raw.metrics === 'object' ? raw.metrics : raw;
        METRIC_ITEMS.forEach((item) => {
          if (m[item.key] !== undefined) {
            config.metrics[item.key] = !!m[item.key];
          }
        });
      }

      function buildOutboundPayload(partial) {
        const out = { ...partial };
        if ('opacityPct' in out) {
          out.opacity = opacityUsesPercent ? out.opacityPct : Number((out.opacityPct / 100).toFixed(2));
          delete out.opacityPct;
        }
        if ('scale' in out) {
          out.scale = scaleFactorFor(out.scale);
        }
        if ('hotkey' in out) {
          out.shortcut = out.hotkey;
          delete out.hotkey;
        }
        return out;
      }

      async function persistConfig(partial, showToast = false) {
        if (!window.pulse || typeof window.pulse.setOverlayConfig !== 'function') return;
        try {
          const payload = buildOutboundPayload(partial);
          const res = await window.pulse.setOverlayConfig(payload);
          if (!alive) return;
          if (res && res.ok === false) {
            A.toast(res.error || 'Não foi possível salvar a configuração do Overlay.', 'error');
          } else {
            const data = unwrap(res);
            if (data && typeof data === 'object') applyIncomingConfig(data);
            if (showToast) A.toast('Configuração do Overlay salva.', 'success', 1800);
          }
        } catch (err) {
          if (alive) A.toast(err?.message || 'Erro ao salvar configuração do Overlay.', 'error');
        }
      }

      function buildPreviewItems() {
        const items = [];
        const m = config.metrics;

        if (m.cpu || m.cpuTemp) {
          const parts = [];
          if (m.cpu) parts.push(`${previewSample.cpuUsage}%`);
          if (m.cpuTemp) parts.push(`${previewSample.cpuTemp}°C`);
          items.push({ label: 'CPU', value: parts.join(' · '), color: '#38bdf8' });
        }
        if (m.gpu || m.gpuTemp) {
          const parts = [];
          if (m.gpu) parts.push(`${previewSample.gpuUsage}%`);
          if (m.gpuTemp) parts.push(`${previewSample.gpuTemp}°C`);
          items.push({ label: 'GPU', value: parts.join(' · '), color: '#4ade80' });
        }
        if (m.vram) {
          items.push({
            label: 'VRAM',
            value: `${previewSample.vramUsedGb.toFixed(1)}G`,
            color: '#a78bfa',
          });
        }
        if (m.ram) {
          items.push({
            label: 'RAM',
            value: previewSample.ramUsedGb > 0 ? `${previewSample.ramUsedGb.toFixed(1)}G` : `${previewSample.ramPct}%`,
            color: '#fbbf24',
          });
        }
        if (m.net) {
          items.push({ label: 'NET', value: previewSample.netTotal, color: '#60a5fa' });
        }
        return items;
      }

      function renderPreview() {
        const host = root.querySelector('#ovPreviewPill');
        if (!host) return;

        const items = buildPreviewItems();
        const alpha = (config.opacityPct / 100).toFixed(2);
        const factor = scaleFactorFor(config.scale);
        const isVertical = config.layout === 'vertical';

        host.style.background = `rgba(12, 14, 18, ${alpha})`;
        host.style.border = config.dragMode
          ? '1px dashed #1a9dff'
          : '1px solid rgba(255, 255, 255, 0.14)';
        host.style.borderRadius = isVertical ? '10px' : '999px';
        host.style.padding = isVertical ? '10px 14px' : '7px 14px';
        host.style.display = 'inline-flex';
        host.style.flexDirection = isVertical ? 'column' : 'row';
        host.style.alignItems = isVertical ? 'stretch' : 'center';
        host.style.gap = isVertical ? '6px' : '14px';
        host.style.transform = `scale(${factor})`;
        host.style.transformOrigin = 'center center';
        host.style.fontFamily = 'var(--font-mono)';
        host.style.color = '#f1f5f9';
        host.style.fontSize = '12px';
        host.style.minWidth = isVertical ? '190px' : 'auto';

        if (!items.length) {
          host.innerHTML = `<span style="color:#94a3b8;font-family:var(--font-sans);font-size:12px;">Selecione ao menos uma métrica abaixo</span>`;
          return;
        }

        host.innerHTML = items
          .map(
            (it) => `
            <div style="display:flex;align-items:center;justify-content:${isVertical ? 'space-between' : 'flex-start'};gap:6px;white-space:nowrap;">
              <span style="display:inline-flex;align-items:center;gap:5px;color:#94a3b8;font-weight:600;font-size:11px;">
                <span style="width:6px;height:6px;border-radius:50%;background:${it.color};display:inline-block;"></span>
                ${esc(it.label)}
              </span>
              <span class="tabular" style="font-weight:700;color:#f8fafc;">${esc(it.value)}</span>
            </div>
          `
          )
          .join('');
      }

      function syncControlsState() {
        const statusBadge = root.querySelector('#ovStatusBadge');
        const toggleBtn = root.querySelector('#ovToggleBtn');
        const dragBtn = root.querySelector('#ovDragBtn');
        const dragBadge = root.querySelector('#ovDragBadge');
        const opacityVal = root.querySelector('#ovOpacityVal');

        if (statusBadge) {
          statusBadge.className = `badge ${config.visible ? 'badge-ok' : 'badge-muted'}`;
          statusBadge.textContent = config.visible ? 'Overlay visível' : 'Desligado (0% CPU)';
        }
        if (toggleBtn) {
          toggleBtn.className = config.visible ? 'btn btn-danger' : 'btn btn-primary';
          toggleBtn.textContent = config.visible ? 'Ocultar Overlay' : 'Mostrar Overlay agora';
        }
        if (dragBtn) {
          dragBtn.className = config.dragMode ? 'btn btn-primary' : 'btn btn-secondary';
          dragBtn.textContent = config.dragMode ? 'Travar posição na tela' : 'Arrastar posição na tela';
        }
        if (dragBadge) {
          dragBadge.style.display = config.dragMode ? 'inline-flex' : 'none';
        }
        if (opacityVal) {
          opacityVal.textContent = `${config.opacityPct}%`;
        }

        root.querySelectorAll('[data-ov-layout]').forEach((btn) => {
          const active = btn.dataset.ovLayout === config.layout;
          btn.classList.toggle('btn-secondary', active);
          btn.classList.toggle('btn-ghost', !active);
          btn.style.borderColor = active ? 'var(--accent)' : '';
        });

        root.querySelectorAll('[data-ov-scale]').forEach((btn) => {
          const active = btn.dataset.ovScale === config.scale;
          btn.classList.toggle('btn-secondary', active);
          btn.classList.toggle('btn-ghost', !active);
          btn.style.borderColor = active ? 'var(--accent)' : '';
        });

        const hotkeySel = root.querySelector('#ovHotkeySel');
        if (hotkeySel && hotkeySel.value !== config.hotkey) {
          hotkeySel.value = config.hotkey;
        }

        const opSlider = root.querySelector('#ovOpacitySlider');
        if (opSlider && Number(opSlider.value) !== config.opacityPct) {
          opSlider.value = String(config.opacityPct);
        }

        METRIC_ITEMS.forEach((item) => {
          const cb = root.querySelector(`#ovMetric_${item.key}`);
          if (cb) cb.checked = !!config.metrics[item.key];
        });

        const conflictWarn = root.querySelector('#ovConflictWarn');
        if (conflictWarn) {
          if (shortcutConflictAccel) {
            conflictWarn.textContent = `Atenção: o atalho global do Overlay (${shortcutConflictAccel}) está em conflito com outro aplicativo. Escolha outro atalho abaixo para alternar o Overlay durante os jogos.`;
            conflictWarn.classList.remove('hidden');
          } else {
            conflictWarn.classList.add('hidden');
          }
        }

        renderPreview();
      }

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Overlay de jogo</h1>
            <p class="page-subtitle">Mostre temperatura da GPU, CPU, VRAM e RAM por cima do jogo com um atalho. Quando desligado, consome 0% de CPU e 0 MB de VRAM.</p>
          </div>
          <div class="page-actions">
            <span id="ovStatusBadge" class="badge badge-muted">Desligado (0% CPU)</span>
          </div>
        </div>

        <div class="stack-md">
          <div id="ovConflictWarn" class="callout callout-amber hidden"></div>

          <!-- Top Control Card -->
          <div class="card">
            <div class="row-between row-wrap" style="gap:14px;">
              <div>
                <h2 class="card-title" style="margin:0;font-size:15px;">Controle Rápido</h2>
                <p class="card-subtitle" style="margin-top:3px;">
                  Ative quando quiser acompanhar temperaturas e uso de hardware, ou use o atalho <strong id="ovHotkeyHint" class="mono">${esc(config.hotkey)}</strong> durante o jogo.
                </p>
              </div>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                <button id="ovToggleBtn" class="btn btn-primary" type="button">Mostrar Overlay agora</button>
                <button id="ovDragBtn" class="btn btn-secondary" type="button">Arrastar posição na tela</button>
                <span id="ovDragBadge" class="badge badge-accent" style="display:none;">Modo arrastar ativo — mova o overlay com o mouse</span>
              </div>
            </div>

            <div style="margin-top:14px;padding:11px 14px;border-radius:var(--radius-md);background:var(--bg-card-2);border:1px solid var(--border-subtle);font-size:12.5px;color:var(--text-secondary);line-height:1.5;">
              <strong style="color:var(--text-primary);">Dica de compatibilidade:</strong> Funciona em jogos em <strong>Janela sem Bordas (Borderless)</strong> e <strong>Janela</strong>. Para jogos em Tela Cheia Exclusiva, alterne o jogo para Janela sem Bordas.
            </div>
          </div>

          <!-- Live Visual Preview Card -->
          <div class="card">
            <div class="card-header" style="margin-bottom:12px;">
              <div>
                <h2 class="card-title" style="margin:0;font-size:15px;">Prévia ao Vivo</h2>
                <p class="card-subtitle" style="margin-top:3px;">Veja exatamente como a barra vai aparecer por cima do seu jogo.</p>
              </div>
              <span class="badge badge-muted">Click-through em jogos</span>
            </div>

            <div
              style="
                min-height:132px;
                border-radius:var(--radius-md);
                border:1px solid var(--border-subtle);
                background:linear-gradient(135deg, #101622 0%, #1b2434 50%, #121a26 100%);
                display:flex;
                align-items:center;
                justify-content:center;
                padding:24px 16px;
                overflow:hidden;
                position:relative;
              "
            >
              <div style="position:absolute;top:10px;left:12px;font-size:11px;color:rgba(255,255,255,0.38);letter-spacing:0.4px;text-transform:uppercase;pointer-events:none;">
                Tela do jogo (simulação)
              </div>
              <div id="ovPreviewPill"></div>
            </div>
          </div>

          <!-- Overlay Settings (2-column grid) -->
          <div class="grid-2" style="align-items:start;">
            <!-- Appearance -->
            <div class="card">
              <div class="card-header" style="margin-bottom:14px;">
                <div>
                  <h2 class="card-title" style="margin:0;font-size:15px;">Aparência</h2>
                  <p class="card-subtitle" style="margin-top:3px;">Personalize formato, transparência, tamanho e tecla de atalho.</p>
                </div>
              </div>

              <div class="stack-md">
                <div>
                  <div style="font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:8px;">Layout</div>
                  <div class="grid-2" style="gap:8px;">
                    <button class="btn btn-secondary btn-sm" type="button" data-ov-layout="horizontal" style="justify-content:center;">Horizontal (barra)</button>
                    <button class="btn btn-ghost btn-sm" type="button" data-ov-layout="vertical" style="justify-content:center;">Vertical (lista)</button>
                  </div>
                </div>

                <div>
                  <div class="row-between" style="margin-bottom:6px;">
                    <label for="ovOpacitySlider" style="font-size:12.5px;font-weight:600;color:var(--text-secondary);">Opacidade do fundo</label>
                    <span id="ovOpacityVal" class="badge badge-muted mono tabular">86%</span>
                  </div>
                  <input id="ovOpacitySlider" type="range" min="50" max="100" step="2" value="86" style="width:100%;accent-color:var(--accent);cursor:pointer;" />
                  <div class="row-between" style="font-size:11px;color:var(--text-muted);margin-top:2px;">
                    <span>Mais transparente (50%)</span>
                    <span>Sólido (100%)</span>
                  </div>
                </div>

                <div>
                  <div style="font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:8px;">Tamanho</div>
                  <div class="grid-3" style="gap:8px;">
                    ${SCALE_OPTIONS.map(
                      (sc) => `
                      <button class="btn ${sc.id === 'normal' ? 'btn-secondary' : 'btn-ghost'} btn-sm" type="button" data-ov-scale="${esc(sc.id)}" style="justify-content:center;">
                        ${esc(sc.label)}
                      </button>
                    `
                    ).join('')}
                  </div>
                </div>

                <div>
                  <label for="ovHotkeySel" style="display:block;font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">Tecla de atalho (Mostrar / Ocultar)</label>
                  <select id="ovHotkeySel" class="select mono" style="width:100%;">
                    ${HOTKEY_OPTIONS.map((k) => `<option value="${esc(k)}">${esc(k)}</option>`).join('')}
                  </select>
                </div>
              </div>
            </div>

            <!-- What to show -->
            <div class="card">
              <div class="card-header" style="margin-bottom:14px;">
                <div>
                  <h2 class="card-title" style="margin:0;font-size:15px;">O que mostrar</h2>
                  <p class="card-subtitle" style="margin-top:3px;">Escolha exatamente quais informações aparecem na tela.</p>
                </div>
              </div>

              <div class="stack-sm">
                ${METRIC_ITEMS.map(
                  (item) => `
                  <label class="tweak-row-card" style="cursor:pointer;padding:10px 14px;display:flex;align-items:center;justify-content:space-between;gap:12px;">
                    <div>
                      <div style="font-weight:600;font-size:13px;color:var(--text-primary);">${esc(item.label)}</div>
                      <div style="font-size:11.8px;color:var(--text-secondary);margin-top:1px;">${esc(item.desc)}</div>
                    </div>
                    <span class="switch">
                      <input id="ovMetric_${esc(item.key)}" type="checkbox" ${config.metrics[item.key] ? 'checked' : ''} />
                      <span class="switch-slider"></span>
                    </span>
                  </label>
                `
                ).join('')}
              </div>
            </div>
          </div>
        </div>
      `;

      // Bind Top Controls
      root.querySelector('#ovToggleBtn').addEventListener('click', async () => {
        if (!window.pulse || typeof window.pulse.toggleOverlay !== 'function') {
          config.visible = !config.visible;
          syncControlsState();
          return;
        }
        try {
          const res = await window.pulse.toggleOverlay();
          if (!alive) return;
          if (res && res.ok === false) {
            A.toast(res.error || 'Não foi possível alternar o Overlay.', 'error');
          } else {
            const data = unwrap(res);
            if (data && typeof data === 'object') {
              applyIncomingConfig(data);
            } else {
              config.visible = !config.visible;
            }
            if (!config.visible) config.dragMode = false;
            syncControlsState();
            A.toast(config.visible ? 'Overlay ativado na tela.' : 'Overlay ocultado (0% de CPU).', 'info', 2200);
          }
        } catch (err) {
          if (alive) A.toast(err?.message || 'Erro ao alternar o Overlay.', 'error');
        }
      });

      root.querySelector('#ovDragBtn').addEventListener('click', async () => {
        const nextDrag = !config.dragMode;
        if (!window.pulse || typeof window.pulse.setOverlayDragMode !== 'function') {
          config.dragMode = nextDrag;
          syncControlsState();
          return;
        }
        try {
          const res = await window.pulse.setOverlayDragMode(nextDrag);
          if (!alive) return;
          if (res && res.ok === false) {
            A.toast(res.error || 'Não foi possível alterar o modo de posicionamento.', 'error');
          } else {
            const data = unwrap(res);
            if (data && typeof data === 'object') {
              applyIncomingConfig(data);
            } else {
              config.dragMode = nextDrag;
              if (nextDrag) config.visible = true;
            }
            syncControlsState();
            A.toast(
              config.dragMode
                ? 'Arraste o Overlay para onde preferir na tela e clique em "Travar posição" ao terminar.'
                : 'Posição travada! O Overlay voltou ao modo click-through para jogos.',
              config.dragMode ? 'info' : 'success',
              3200
            );
          }
        } catch (err) {
          if (alive) A.toast(err?.message || 'Erro ao alternar modo arrastar.', 'error');
        }
      });

      // Bind Appearance Controls
      root.querySelectorAll('[data-ov-layout]').forEach((btn) => {
        btn.addEventListener('click', () => {
          config.layout = btn.dataset.ovLayout;
          syncControlsState();
          persistConfig({ layout: config.layout });
        });
      });

      root.querySelectorAll('[data-ov-scale]').forEach((btn) => {
        btn.addEventListener('click', () => {
          config.scale = btn.dataset.ovScale;
          syncControlsState();
          persistConfig({ scale: config.scale });
        });
      });

      const opacitySlider = root.querySelector('#ovOpacitySlider');
      opacitySlider.addEventListener('input', () => {
        config.opacityPct = Number(opacitySlider.value) || 86;
        syncControlsState();
      });
      opacitySlider.addEventListener('change', () => {
        config.opacityPct = Number(opacitySlider.value) || 86;
        persistConfig({ opacityPct: config.opacityPct });
      });

      const hotkeySel = root.querySelector('#ovHotkeySel');
      hotkeySel.addEventListener('change', () => {
        config.hotkey = String(hotkeySel.value || 'Alt+O');
        const hint = root.querySelector('#ovHotkeyHint');
        if (hint) hint.textContent = config.hotkey;
        persistConfig({ hotkey: config.hotkey }, true);
      });

      // Bind Metric Toggles
      METRIC_ITEMS.forEach((item) => {
        const cb = root.querySelector(`#ovMetric_${item.key}`);
        if (!cb) return;
        cb.addEventListener('change', () => {
          config.metrics[item.key] = !!cb.checked;
          const conflictWarn = root.querySelector('#ovConflictWarn');
        if (conflictWarn) {
          if (shortcutConflictAccel) {
            conflictWarn.textContent = `Atenção: o atalho global do Overlay (${shortcutConflictAccel}) está em conflito com outro aplicativo. Escolha outro atalho abaixo para alternar o Overlay durante os jogos.`;
            conflictWarn.classList.remove('hidden');
          } else {
            conflictWarn.classList.add('hidden');
          }
        }

        renderPreview();
          persistConfig({ metrics: { ...config.metrics } });
        });
      });

      // Subscribe to Overlay state updates from main process (e.g., global hotkey pressed)
      if (window.pulse && typeof window.pulse.onOverlayState === 'function') {
        unsubState = window.pulse.onOverlayState((payload) => {
          if (!alive || !payload) return;
          applyIncomingConfig(payload);
          const hint = root.querySelector('#ovHotkeyHint');
          if (hint) hint.textContent = config.hotkey;
          syncControlsState();
        });
      }

      // Initial render + load saved config + 1-shot telemetry sample for preview
      syncControlsState();

      try {
        if (window.pulse && typeof window.pulse.getOverlayConfig === 'function') {
          const cfgRes = await window.pulse.getOverlayConfig();
          if (alive && cfgRes && cfgRes.ok !== false) {
            applyIncomingConfig(unwrap(cfgRes));
            const hint = root.querySelector('#ovHotkeyHint');
            if (hint) hint.textContent = config.hotkey;
            syncControlsState();
          }
        }
      } catch {
        // keep defaults
      }

      // One-shot telemetry sample (no interval/polling!)
      try {
        if (window.pulse && typeof window.pulse.sampleTelemetry === 'function') {
          const telRes = await window.pulse.sampleTelemetry();
          const d = unwrap(telRes);
          if (alive && d && typeof d === 'object') {
            const toNum = (v) => (v != null && v !== '' ? Number(v) : NaN);
            const cpuLoad = toNum(d.cpuLoad ?? d.cpu?.load ?? d.cpuPercent);
            const cpuTemp = toNum(d.cpuTempC ?? d.cpuTemp ?? d.cpu?.temp);
            const gpuLoad = toNum(d.gpuLoad ?? d.gpu?.load ?? d.gpuPercent);
            const gpuTemp = toNum(d.gpuTempC ?? d.gpuTemp ?? d.gpu?.temp);
            const ramPct = toNum(d.ramUsedPercent ?? d.ramPercent ?? d.ram?.percent ?? d.memoryPercent);
            const ramUsedGb = toNum(
              d.ramUsedGb ??
                (d.ramUsedBytes != null && Number.isFinite(Number(d.ramUsedBytes))
                  ? Number(d.ramUsedBytes) / 1073741824
                  : null)
            );
            const vramUsed = toNum(
              d.vramUsedGb ??
                d.gpu?.vramUsedGb ??
                (d.gpuVramUsedBytes != null && Number.isFinite(Number(d.gpuVramUsedBytes))
                  ? Number(d.gpuVramUsedBytes) / 1073741824
                  : null)
            );
            const netDown = toNum(d.netRxBps ?? d.netDownBps ?? d.network?.rxSec);
            const netUp = toNum(d.netTxBps ?? d.netUpBps ?? d.network?.txSec);

            if (Number.isFinite(cpuLoad)) previewSample.cpuUsage = Math.round(cpuLoad);
            if (Number.isFinite(cpuTemp) && cpuTemp > 0) previewSample.cpuTemp = Math.round(cpuTemp);
            if (Number.isFinite(gpuLoad)) previewSample.gpuUsage = Math.round(gpuLoad);
            if (Number.isFinite(gpuTemp) && gpuTemp > 0) previewSample.gpuTemp = Math.round(gpuTemp);
            if (Number.isFinite(ramPct)) previewSample.ramPct = Math.round(ramPct);
            if (Number.isFinite(ramUsedGb) && ramUsedGb > 0) previewSample.ramUsedGb = ramUsedGb;
            if (Number.isFinite(vramUsed) && vramUsed >= 0) previewSample.vramUsedGb = vramUsed;
            if (Number.isFinite(netDown) || Number.isFinite(netUp)) {
              const totalKb = ((Number.isFinite(netDown) ? netDown : 0) + (Number.isFinite(netUp) ? netUp : 0)) / 1024;
              previewSample.netTotal = totalKb >= 1024 ? `${(totalKb / 1024).toFixed(1)}MB/s` : `${Math.round(totalKb)}KB/s`;
            }

            const conflictWarn = root.querySelector('#ovConflictWarn');
        if (conflictWarn) {
          if (shortcutConflictAccel) {
            conflictWarn.textContent = `Atenção: o atalho global do Overlay (${shortcutConflictAccel}) está em conflito com outro aplicativo. Escolha outro atalho abaixo para alternar o Overlay durante os jogos.`;
            conflictWarn.classList.remove('hidden');
          } else {
            conflictWarn.classList.add('hidden');
          }
        }

        renderPreview();
          }
        }
      } catch {
        // preview keeps clean default sample
      }

      return () => {
        alive = false;
        if (typeof unsubState === 'function') {
          try {
            unsubState();
          } catch {
            // ignore
          }
          unsubState = null;
        }
      };
    },
  };
})();
