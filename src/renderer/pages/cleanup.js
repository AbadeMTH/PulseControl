(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  const SEG_COLORS = ['#2294ff', '#8b5cf6', '#f59e0b', '#22c55e', '#64748b'];

  window.PulsePages.cleanup = {
    async render(root) {
      const A = window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let targets = [];
      let measuring = true;
      let measureError = false;
      let diskFreeText = '--';
      const selected = new Set();

      function refreshDiskFree() {
        try {
          const fetchDiskInfo =
            window.pulse && typeof window.pulse.getSystemInfoQuick === 'function'
              ? () => window.pulse.getSystemInfoQuick()
              : window.pulse && typeof window.pulse.getSystemInfo === 'function'
                ? () => window.pulse.getSystemInfo()
                : null;
          if (fetchDiskInfo) {
            fetchDiskInfo().then((res) => {
              if (!alive || !res || !res.ok || !res.data) return;
              const volumes = Array.isArray(res.data.disks && res.data.disks.volumes) ? res.data.disks.volumes : [];
              const cVol = volumes.find((v) => String(v.drive || '').toUpperCase().startsWith('C')) || volumes[0];
              if (cVol && Number(cVol.freeGb) > 0) {
                diskFreeText = `${Number(cVol.freeGb).toFixed(1).replace('.', ',')} GB`;
                const el = root.querySelector('#clDiskFreeVal');
                if (el) el.textContent = diskFreeText;
                return;
              }
              const disks = Array.isArray(res.data.disks) ? res.data.disks : [];
              const cDisk =
                disks.find((d) => String(d.mount || d.letter || d.name || '').toUpperCase().startsWith('C')) ||
                disks[0];
              if (cDisk) {
                const freeBytes = Number(cDisk.freeBytes ?? cDisk.availableBytes ?? 0);
                if (freeBytes > 0) {
                  diskFreeText = A.formatBytes(freeBytes);
                  const el = root.querySelector('#clDiskFreeVal');
                  if (el) el.textContent = diskFreeText;
                }
              }
            }).catch(() => {});
          }
        } catch {
          // ignora
        }
      }

      refreshDiskFree();

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Limpeza de Disco</h1>
            <p class="page-subtitle">Meça exatamente quanto espaço cada cache ocupa e limpe com segurança ou em modo simulação.</p>
          </div>
          <div class="page-actions">
            <button id="clSelectSafeBtn" class="btn btn-ghost btn-sm" type="button">Selecionar Seguros</button>
          </div>
        </div>

        <div class="stack-md">
          <!-- Top Cleanup Visual Card: SSD Art + Big KPIs + 36-Pill Junk Bar -->
          <div class="card" style="padding:20px;">
            <div style="display:flex;gap:24px;align-items:center;flex-wrap:wrap;">
              <!-- Left: SSD Drive Art -->
              <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-width:176px;padding:18px 16px;border-radius:12px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
                <div id="clSsdArtWrap">
                  ${window.PulseArt && typeof window.PulseArt.ssdDrive === 'function' ? window.PulseArt.ssdDrive(true, 'Disco C:') : ''}
                </div>
                <span class="badge badge-muted tabular" id="clSelectedCount">0 alvos selecionados</span>
              </div>

              <!-- Right: Big KPIs + 36-Pill Segmented Bar + Actions -->
              <div style="flex:1;min-width:280px;" class="stack-md">
                <div class="grid-3" style="gap:10px;">
                  <div style="padding:10px 12px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
                    <div style="font-size:10.5px;font-weight:700;letter-spacing:0.55px;color:var(--text-muted);">ENCONTRADO</div>
                    <div id="clFoundSize" class="tabular" style="font-size:18px;font-weight:800;color:var(--text-primary);margin-top:2px;">Medindo...</div>
                  </div>
                  <div style="padding:10px 12px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
                    <div style="font-size:10.5px;font-weight:700;letter-spacing:0.55px;color:var(--text-muted);">SELECIONADO</div>
                    <div id="clSelectedSize" class="tabular" style="font-size:18px;font-weight:800;color:var(--accent);margin-top:2px;">--</div>
                  </div>
                  <div style="padding:10px 12px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
                    <div style="font-size:10.5px;font-weight:700;letter-spacing:0.55px;color:var(--text-muted);">LIVRE NO DISCO</div>
                    <div id="clDiskFreeVal" class="tabular" style="font-size:18px;font-weight:800;color:var(--status-ok);margin-top:2px;">${esc(diskFreeText)}</div>
                  </div>
                </div>

                <div>
                  <div class="row-between" style="margin-bottom:8px;">
                    <span style="font-size:12.8px;font-weight:700;color:var(--text-primary);">Maiores categorias de arquivos temporários</span>
                    <span id="clSelectedFiles" class="badge badge-cyan tabular">0 arquivos</span>
                  </div>
                  <div id="clSegBarMount"></div>
                  <div id="clSegLegend" class="seg-pill-legend"></div>
                </div>

                <div class="row-wrap" style="gap:10px;padding-top:4px;">
                  <button id="clRunBtn" class="btn btn-primary btn-sm" type="button" disabled>
                    ${A.icon('clean', 14)} Limpar selecionados
                  </button>
                  <button id="clMeasureBtn" class="btn btn-ghost btn-sm" type="button">
                    ${A.icon('refresh', 14)} Analisar arquivos
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div id="clListWrap">
            <div class="loading-box"><span class="spinner"></span><span>Calculando tamanhos dos diretórios temporários e caches...</span></div>
          </div>
        </div>
      `;

      function updateSummary() {
        let foundBytes = 0;
        let selectedBytes = 0;
        let selectedFiles = 0;

        targets.forEach((t) => {
          const b = Number(t.bytes) || 0;
          foundBytes += b;
          if (selected.has(t.id)) {
            selectedBytes += b;
            selectedFiles += Number(t.files) || 0;
          }
        });

        const foundEl = root.querySelector('#clFoundSize');
        const sizeEl = root.querySelector('#clSelectedSize');
        const filesEl = root.querySelector('#clSelectedFiles');
        const countEl = root.querySelector('#clSelectedCount');
        const runBtn = root.querySelector('#clRunBtn');

        if (foundEl) foundEl.textContent = measureError ? 'Erro ao medir' : measuring && foundBytes === 0 ? 'Medindo...' : A.formatBytes(foundBytes);
        if (sizeEl) sizeEl.textContent = measureError ? '--' : measuring && selectedBytes === 0 ? 'Medindo...' : A.formatBytes(selectedBytes);
        if (filesEl) filesEl.textContent = `${selectedFiles.toLocaleString('pt-BR')} arquivo(s)`;
        if (countEl) countEl.textContent = `${selected.size} de ${targets.length} selecionados`;
        if (runBtn) {
          runBtn.disabled = selected.size === 0;
          runBtn.innerHTML = `${A.icon('clean', 14)} ${A.isDryRun() ? 'Simular selecionados' : 'Limpar selecionados'}`;
        }

        // Render 36-pill segmented bar of largest junk categories
        const barMount = root.querySelector('#clSegBarMount');
        const legendEl = root.querySelector('#clSegLegend');
        if (barMount) {
          const sorted = [...targets]
            .filter((t) => (Number(t.bytes) || 0) > 0)
            .sort((a, b) => (Number(b.bytes) || 0) - (Number(a.bytes) || 0));

          const denom = foundBytes > 0 ? foundBytes : 1;
          const top = sorted.slice(0, 4);
          const restBytes = sorted.slice(4).reduce((acc, t) => acc + (Number(t.bytes) || 0), 0);

          const segments = top.map((t, idx) => ({
            label: t.title || t.name || t.id,
            bytes: Number(t.bytes) || 0,
            percent: ((Number(t.bytes) || 0) / denom) * 100,
            color: SEG_COLORS[idx % SEG_COLORS.length],
          }));
          if (restBytes > 0) {
            segments.push({
              label: 'Outros caches',
              bytes: restBytes,
              percent: (restBytes / denom) * 100,
              color: SEG_COLORS[4],
            });
          }

          if (window.PulseArt && typeof window.PulseArt.segmentedBar === 'function') {
            barMount.innerHTML = window.PulseArt.segmentedBar(segments, 36);
          } else {
            barMount.innerHTML = '<div class="seg-pill-bar"></div>';
          }

          if (legendEl) {
            if (!segments.length) {
              legendEl.innerHTML = '<span class="seg-pill-legend-item" style="color:var(--status-ok);">Nenhum lixo acumulado encontrado.</span>';
            } else {
              legendEl.innerHTML = segments
                .map(
                  (s) => `
                  <span class="seg-pill-legend-item">
                    <span class="seg-pill-dot" style="background:${s.color};"></span>
                    <span>${esc(s.label)} (${esc(A.formatBytes(s.bytes))})</span>
                  </span>
                `
                )
                .join('');
            }
          }
        }
      }

      function renderTargets() {
        const wrap = root.querySelector('#clListWrap');
        if (!wrap) return;
        if (!targets.length) {
          wrap.innerHTML = '<div class="card empty-state"><div class="empty-state-title">Nenhum alvo de limpeza encontrado</div></div>';
          updateSummary();
          return;
        }

        wrap.innerHTML = `<div class="tweaks-grid-2">${targets
          .map((t) => {
            const isChecked = selected.has(t.id);
            const hasMeasureErr = measureError && t.bytes == null;
            const sizeText = hasMeasureErr ? 'Erro ao medir' : measuring && t.bytes == null ? 'Medindo...' : t.humanSize || A.formatBytes(t.bytes || 0);
            const sizeBadgeClass = hasMeasureErr
              ? 'badge-rose'
              : (t.bytes || 0) > 100 * 1024 * 1024
                ? 'badge-amber'
                : 'badge-cyan';
            const filesCount = Number(t.files) || 0;
            const tileClass = t.caution ? 'tile-amber' : 'tile-blue';

            return `
              <article class="tweak-card-v2 ${isChecked ? 'is-active' : ''}" data-cl-card="${esc(t.id)}">
                <div class="tweak-card-v2-main">
                  <div class="tweak-card-v2-top">
                    <div class="tweak-card-v2-ident">
                      <span class="tweak-icon-tile ${tileClass}">${A.icon('clean', 16)}</span>
                      <div class="tweak-card-v2-title-wrap">
                        <div class="tweak-card-v2-title-row">
                          <span class="tweak-card-v2-title">${esc(t.title || t.name || t.id)}</span>
                          <span class="badge ${sizeBadgeClass} mono tabular">${esc(sizeText)}</span>
                        </div>
                        <div class="tweak-card-v2-desc">${esc(t.description || '')}</div>
                      </div>
                    </div>
                    <div class="tweak-card-v2-control">
                      <label class="switch" title="${isChecked ? 'Remover da limpeza' : 'Incluir na limpeza'}">
                        <input type="checkbox" data-cl-id="${esc(t.id)}" ${isChecked ? 'checked' : ''} />
                        <span class="switch-slider"></span>
                      </label>
                    </div>
                  </div>
                  <div class="tweak-card-v2-foot">
                    <span class="tweak-status-row">
                      <span class="tweak-status-dot ${isChecked ? 'dot-ok' : 'dot-off'}"></span>
                      <span class="tabular">${filesCount.toLocaleString('pt-BR')} arquivo(s)</span>
                    </span>
                    <div class="row-wrap" style="gap:6px;">
                      ${t.requiresAdmin === true ? '<span class="badge badge-indigo">Admin</span>' : ''}
                      ${t.caution ? '<span class="badge badge-amber">Atenção</span>' : '<span class="badge badge-emerald">Seguro</span>'}
                    </div>
                  </div>
                </div>
              </article>
            `;
          })
          .join('')}</div>`;

        wrap.querySelectorAll('input[data-cl-id]').forEach((cb) => {
          cb.addEventListener('change', () => {
            const id = cb.dataset.clId;
            if (cb.checked) selected.add(id);
            else selected.delete(id);
            const card = wrap.querySelector(`[data-cl-card="${CSS.escape(id)}"]`);
            if (card) {
              card.classList.toggle('is-active', cb.checked);
              const dot = card.querySelector('.tweak-status-dot');
              if (dot) {
                dot.classList.toggle('dot-ok', cb.checked);
                dot.classList.toggle('dot-off', !cb.checked);
              }
            }
            updateSummary();
          });
        });

        updateSummary();
      }

      async function measureAll(initial = false) {
        const measureBtn = root.querySelector('#clMeasureBtn');
        measuring = true;
        measureError = false;
        if (measureBtn) {
          measureBtn.disabled = true;
          measureBtn.textContent = 'Analisando...';
        }
        try {
          // Stage 1: Instant targets list paint (< 20ms)
          if (!targets.length) {
            const catRes = await window.pulse.getCleanupTargets();
            if (!alive) return;
            targets = catRes && catRes.ok && Array.isArray(catRes.data) ? catRes.data : [];
            if (initial) {
              selected.clear();
              targets.forEach((t) => {
                if (t.defaultChecked !== false && !t.caution) selected.add(t.id);
              });
            }
            renderTargets();
          } else {
            renderTargets();
          }

          // Stage 2: Hydrate measured sizes asynchronously in background
          const res = await window.pulse.measureCleanup();
          if (!alive) return;
          measuring = false;
          if (res && res.ok && Array.isArray(res.data)) {
            measureError = false;
            targets = res.data;
            if (initial && selected.size === 0) {
              targets.forEach((t) => {
                if (t.defaultChecked !== false && !t.caution) selected.add(t.id);
              });
            }
          } else {
            measureError = true;
            if (res && res.error) A.toast(res.error, 'error');
          }
          renderTargets();
        } catch (err) {
          measuring = false;
          measureError = true;
          if (alive) {
            A.toast((err && err.message) || 'Erro inesperado ao medir arquivos temporários.', 'error');
            renderTargets();
          }
        } finally {
          if (alive && measureBtn) {
            measureBtn.disabled = false;
            measureBtn.innerHTML = `${A.icon('refresh', 14)} Analisar arquivos`;
          }
        }
      }

      async function executeCleanup(dryRun) {
        const ids = Array.from(selected);
        if (!ids.length) {
          A.toast('Selecione pelo menos um item para limpar.', 'warn');
          return;
        }
        const ok = await A.confirmModal({
          title: dryRun ? 'Simular limpeza selecionada?' : 'Confirmar limpeza de disco?',
          body: dryRun
            ? `Serão simulados ${ids.length} alvo(s) sem apagar nenhum arquivo.`
            : `Serão removidos arquivos temporários e caches dos ${ids.length} alvo(s) selecionado(s).`,
          confirmText: dryRun ? 'Simular' : 'Limpar Agora',
        });
        if (!ok || !alive) return;

        await A.runTask({
          title: dryRun ? 'Simulação de Limpeza de Disco' : 'Limpeza de Disco',
          dryRun,
          executor: (taskId) => window.pulse.runCleanup({ ids, dryRun, taskId }),
        });
        if (!alive) return;

        if (!dryRun) {
          refreshDiskFree();
          await measureAll(false);
        }
      }

      const onThemeChanged = () => {
        if (alive) updateSummary();
      };
      window.addEventListener('pulse:theme-changed', onThemeChanged);

      root.querySelector('#clMeasureBtn').addEventListener('click', () => measureAll(false));
      root.querySelector('#clSelectSafeBtn').addEventListener('click', () => {
        selected.clear();
        targets.forEach((t) => {
          if (t.defaultChecked !== false && !t.caution) selected.add(t.id);
        });
        renderTargets();
      });
      root.querySelector('#clRunBtn').addEventListener('click', () => executeCleanup(A.isDryRun()));

      measureAll(true);

      return () => {
        alive = false;
        window.removeEventListener('pulse:theme-changed', onThemeChanged);
      };
    },
  };
})();
