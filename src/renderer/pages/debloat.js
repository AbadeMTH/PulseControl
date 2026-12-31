(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  // Patterns considered 100% promotional/bloat for the "Essencial" beginner preset
  const ESSENTIAL_PATTERNS = [
    'candycrush',
    'bingnews',
    'bingweather',
    'bingfinance',
    'bingsports',
    'bingsearch',
    'solitaire',
    'officehub',
    'getstarted',
    'feedbackhub',
    'disney',
    'facebook',
    'instagram',
    'tiktok',
    'primevideo',
    'copilot',
    'cortana',
    '549981c3f5f10',
    'clipchamp',
    'mixedreality',
    '3dviewer',
  ];

  function isEssentialItem(item) {
    if (!item || item.caution || item.removable === false) return false;
    const hay = `${item.name || ''} ${item.pattern || ''} ${item.title || ''}`.toLowerCase();
    return ESSENTIAL_PATTERNS.some((p) => hay.includes(p));
  }

  window.PulsePages.debloat = {
    async render(root) {
      const A = window.PulseUI || window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let loading = true;
      let items = [];
      let activeLevel = null; // 'essential' | 'recommended' | 'advanced' | null
      const selected = new Set();

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Debloat de Apps (Appx)</h1>
            <p class="page-subtitle">Remova aplicativos pré-instalados indesejados do Windows mantendo a Microsoft Store e componentes vitais intactos.</p>
          </div>
          <div class="page-actions">
            <button id="dbRefreshBtn" class="btn btn-ghost btn-sm" type="button">Atualizar Lista</button>
            <button id="dbRemoveBtn" class="btn btn-danger btn-sm" type="button" disabled>Remover Selecionados</button>
          </div>
        </div>

        <div class="stack-md">
          <!-- Top 3 Summary Metric Cards -->
          <div class="grid-3">
            <div class="card" style="padding:14px 16px;">
              <div style="font-size:12px;color:var(--text-secondary);">Apps encontrados para remover</div>
              <div id="dbStatTotal" class="tabular" style="font-size:24px;font-weight:750;color:var(--text-primary);margin-top:4px;line-height:1.15;">—</div>
              <div id="dbStatSelected" style="font-size:11.8px;color:var(--text-muted);margin-top:4px;">0 selecionado(s)</div>
            </div>

            <div class="card" style="padding:14px 16px;">
              <div style="font-size:12px;color:var(--text-secondary);">Nível Recomendado</div>
              <div id="dbStatRecommended" class="tabular" style="font-size:24px;font-weight:750;color:var(--status-ok);margin-top:4px;line-height:1.15;">—</div>
              <div style="font-size:11.8px;color:var(--text-muted);margin-top:4px;">Seguros para remover sem perder recursos</div>
            </div>

            <div class="card" style="padding:14px 16px;">
              <div style="font-size:12px;color:var(--text-secondary);">Tudo reversível</div>
              <div style="font-size:16px;font-weight:700;color:var(--accent);margin-top:6px;line-height:1.25;">Microsoft Store protegida</div>
              <div style="font-size:11.8px;color:var(--text-muted);margin-top:4px;">Qualquer app pode ser baixado novamente pela Store.</div>
            </div>
          </div>

          <!-- Beginner-Friendly Level Selector Bar -->
          <div class="card" style="padding:12px 16px;">
            <div class="row-between" style="flex-wrap:wrap;gap:10px;">
              <div>
                <div style="font-size:13px;font-weight:650;color:var(--text-primary);">Escolha rápida por nível</div>
                <div id="dbLevelHint" style="font-size:12px;color:var(--text-secondary);margin-top:2px;">
                  Clique em um nível para selecionar automaticamente ou marque manualmente abaixo.
                </div>
              </div>
              <div class="row-wrap" style="gap:6px;">
                <button id="dbLvlEssentialBtn" class="btn btn-secondary btn-sm" type="button">Essencial</button>
                <button id="dbLvlRecommendedBtn" class="btn btn-secondary btn-sm" type="button">Recomendado</button>
                <button id="dbLvlAdvancedBtn" class="btn btn-secondary btn-sm" type="button">Avançado</button>
                <button id="dbClearSelBtn" class="btn btn-ghost btn-sm" type="button">Limpar</button>
              </div>
            </div>
          </div>

          <div id="dbContent">
            <div class="loading-box"><span class="spinner"></span><span>Consultando aplicativos Appx instalados...</span></div>
          </div>
        </div>
      `;

      const statTotalEl = root.querySelector('#dbStatTotal');
      const statSelectedEl = root.querySelector('#dbStatSelected');
      const statRecEl = root.querySelector('#dbStatRecommended');
      const levelHintEl = root.querySelector('#dbLevelHint');
      const lvlEssBtn = root.querySelector('#dbLvlEssentialBtn');
      const lvlRecBtn = root.querySelector('#dbLvlRecommendedBtn');
      const lvlAdvBtn = root.querySelector('#dbLvlAdvancedBtn');
      const clearSelBtn = root.querySelector('#dbClearSelBtn');

      function syncMetricsAndButtons() {
        const removableCount = items.filter((it) => it.removable !== false).length;
        const safeCount = items.filter((it) => !it.caution && it.removable !== false).length;

        if (statTotalEl) statTotalEl.textContent = String(removableCount);
        if (statSelectedEl) statSelectedEl.textContent = `${selected.size} selecionado(s)`;
        if (statRecEl) statRecEl.textContent = `${safeCount} app(s)`;

        const disableLevels = loading || items.length === 0;
        lvlEssBtn.disabled = disableLevels;
        lvlRecBtn.disabled = disableLevels;
        lvlAdvBtn.disabled = disableLevels;
        clearSelBtn.disabled = loading || selected.size === 0;

        lvlEssBtn.className = `btn btn-sm ${activeLevel === 'essential' ? 'btn-primary' : 'btn-secondary'}`;
        lvlRecBtn.className = `btn btn-sm ${activeLevel === 'recommended' ? 'btn-primary' : 'btn-secondary'}`;
        lvlAdvBtn.className = `btn btn-sm ${activeLevel === 'advanced' ? 'btn-primary' : 'btn-secondary'}`;

        const btn = root.querySelector('#dbRemoveBtn');
        if (btn) {
          btn.disabled = selected.size === 0;
          btn.textContent = A.isDryRun()
            ? `Simular Remoção (${selected.size})`
            : `Remover Selecionados (${selected.size})`;
        }
      }

      function applyLevelSelection(level) {
        activeLevel = level;
        selected.clear();

        if (level === 'essential') {
          items.forEach((it) => {
            if (isEssentialItem(it)) {
              selected.add(it.name || it.pattern || it.packageFullName);
            }
          });
          levelHintEl.textContent =
            'Nível Essencial: seleciona apenas apps promocionais, jogos pré-instalados e notícias dispensáveis.';
        } else if (level === 'recommended') {
          items.forEach((it) => {
            if (!it.caution && it.removable !== false) {
              selected.add(it.name || it.pattern || it.packageFullName);
            }
          });
          levelHintEl.textContent =
            'Nível Recomendado: seleciona todos os apps seguros sem tocar em Xbox, Captura de Tela ou Relógio.';
        } else if (level === 'advanced') {
          items.forEach((it) => {
            if (it.removable !== false) {
              selected.add(it.name || it.pattern || it.packageFullName);
            }
          });
          levelHintEl.textContent =
            'Nível Avançado: inclui apps marcados com "Atenção" (como Xbox e Ferramenta de Captura). Revise antes de remover.';
        } else {
          levelHintEl.textContent =
            'Clique em um nível para selecionar automaticamente ou marque manualmente abaixo.';
        }

        renderList();
        if (level) {
          A.toast(`${selected.size} app(s) selecionado(s) no nível ${level === 'essential' ? 'Essencial' : level === 'recommended' ? 'Recomendado' : 'Avançado'}.`, 'info', 2400);
        }
      }

      function renderList() {
        const box = root.querySelector('#dbContent');
        if (!box) return;
        if (!items.length) {
          box.innerHTML = `
            <div class="card empty-state">
              <div class="empty-state-title">Nenhum aplicativo de bloat detectado!</div>
              <p class="page-subtitle">Seu Windows já está limpo dos pacotes pré-instalados mapeados pelo PulseControl.</p>
            </div>
          `;
          syncMetricsAndButtons();
          return;
        }

        box.innerHTML = `<div class="grid-2">${items
          .map((item) => {
            const key = item.name || item.pattern || item.packageFullName;
            const isChecked = selected.has(key);
            const removable = item.removable !== false;
            return `
              <label class="tweak-card ${isChecked ? 'selected' : ''}" data-db-card="${esc(key)}" style="cursor:${removable ? 'pointer' : 'not-allowed'};opacity:${removable ? '1' : '0.6'};">
                <input type="checkbox" class="checkbox" data-db-name="${esc(key)}" ${isChecked ? 'checked' : ''} ${removable ? '' : 'disabled'} style="margin-top:3px;" />
                <div class="tweak-body">
                  <div class="row-between" style="gap:8px;">
                    <div class="tweak-title">${esc(item.title || item.name)}</div>
                    ${item.caution ? '<span class="badge badge-warn">Atenção</span>' : '<span class="badge badge-ok">Seguro remover</span>'}
                  </div>
                  <div class="tweak-desc">${esc(item.description || '')}</div>
                  ${item.note ? `<div class="metric-sub" style="margin-top:6px;color:var(--badge-warn-fg);">Nota: ${esc(item.note)}</div>` : ''}
                  <div class="tweak-meta">
                    <span class="badge badge-muted mono" style="font-size:10.5px;">${esc(item.name || item.pattern)}</span>
                  </div>
                </div>
              </label>
            `;
          })
          .join('')}</div>`;

        box.querySelectorAll('input[data-db-name]').forEach((cb) => {
          cb.addEventListener('change', () => {
            const key = cb.dataset.dbName;
            activeLevel = null;
            if (cb.checked) selected.add(key);
            else selected.delete(key);
            const card = box.querySelector(`[data-db-card="${CSS.escape(key)}"]`);
            if (card) card.classList.toggle('selected', cb.checked);
            syncMetricsAndButtons();
          });
        });
        syncMetricsAndButtons();
      }

      function renderSkeleton() {
        const box = root.querySelector('#dbContent');
        if (!box) return;
        box.innerHTML = `<div class="grid-2">${Array.from({ length: 6 })
          .map(
            () => `
            <div class="skeleton-card">
              <div class="skeleton-bar" style="width:55%;"></div>
              <div class="skeleton-bar" style="width:85%;height:10px;"></div>
              <div class="skeleton-bar" style="width:35%;height:10px;"></div>
            </div>
          `
          )
          .join('')}</div>`;
      }

      function renderError(msg) {
        const box = root.querySelector('#dbContent');
        if (!box) return;
        box.innerHTML = `
          <div class="card empty-state">
            <div class="empty-state-title">Não foi possível consultar aplicativos Appx</div>
            <p class="page-subtitle">${esc(msg || 'Erro inesperado.')}</p>
            <button id="dbRetryBtn" class="btn btn-primary btn-sm" type="button" style="margin-top:10px;">Tentar novamente</button>
          </div>
        `;
        const retryBtn = box.querySelector('#dbRetryBtn');
        if (retryBtn) retryBtn.addEventListener('click', () => loadItems(true));
      }

      async function loadItems(force = false) {
        const refreshBtn = root.querySelector('#dbRefreshBtn');
        loading = true;
        if (refreshBtn) refreshBtn.disabled = true;
        syncMetricsAndButtons();
        renderSkeleton();
        try {
          const res = await window.pulse.listDebloat(force ? { force: true } : undefined);
          if (!alive) return;
          if (!res || !res.ok) {
            const errMsg = (res && res.error) || 'Falha ao listar aplicativos Appx instalados.';
            renderError(errMsg);
            A.toast(errMsg, 'error');
            return;
          }
          items = Array.isArray(res.data) ? res.data : [];
          selected.clear();
          activeLevel = null;
          loading = false;
          renderList();
        } catch (err) {
          if (!alive) return;
          const errMsg = (err && err.message) || 'Erro inesperado ao carregar debloat.';
          renderError(errMsg);
          A.toast(errMsg, 'error');
        } finally {
          loading = false;
          if (alive) {
            if (refreshBtn) refreshBtn.disabled = false;
            syncMetricsAndButtons();
          }
        }
      }

      root.querySelector('#dbRefreshBtn').addEventListener('click', () => loadItems(true));
      lvlEssBtn.addEventListener('click', () => applyLevelSelection('essential'));
      lvlRecBtn.addEventListener('click', () => applyLevelSelection('recommended'));
      lvlAdvBtn.addEventListener('click', () => applyLevelSelection('advanced'));
      clearSelBtn.addEventListener('click', () => applyLevelSelection(null));

      root.querySelector('#dbRemoveBtn').addEventListener('click', async () => {
        const names = Array.from(selected);
        if (!names.length) return;
        const dryRun = A.isDryRun();
        const ok = await A.confirmModal({
          title: dryRun ? `Simular remoção de ${names.length} app(s)?` : `Remover ${names.length} aplicativo(s)?`,
          body: dryRun
            ? 'Modo simulação: nenhum aplicativo será desinstalado.'
            : 'Os aplicativos selecionados serão removidos para o usuário atual. A maioria pode ser reinstalada pela Microsoft Store se desejar.',
          confirmText: dryRun ? 'Simular' : 'Remover Agora',
          danger: !dryRun,
        });
        if (!ok || !alive) return;

        await A.runTask({
          title: 'Debloat de Aplicativos Appx',
          dryRun,
          executor: (taskId) => window.pulse.removeDebloat({ names, dryRun, taskId }),
        });

        if (!dryRun && alive) await loadItems(true);
      });

      const onThemeChanged = () => {
        if (alive) syncMetricsAndButtons();
      };
      window.addEventListener('pulse:theme-changed', onThemeChanged);

      loadItems(false);

      return () => {
        alive = false;
        window.removeEventListener('pulse:theme-changed', onThemeChanged);
      };
    },
  };
})();
