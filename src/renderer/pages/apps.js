(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  window.PulsePages.apps = {
    async render(root) {
      const A = window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let catalog = [];
      let installedSet = new Set();
      let checkingInstalled = true;
      let activeCat = 'todos';
      let search = '';
      const selected = new Set();

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Instalar & Atualizar Apps (winget)</h1>
            <p class="page-subtitle">Instale, atualize ou desinstale seus programas essenciais direto pelo gerenciador oficial winget do Windows.</p>
          </div>
          <div class="page-actions">
            <button id="appsUpgradeAllBtn" class="btn btn-secondary btn-sm" type="button">↑ Atualizar Todos (winget)</button>
            <button id="appsRefreshBtn" class="btn btn-ghost btn-sm" type="button">Reverificar Instalados</button>
          </div>
        </div>

        <div class="stack-md">
          <div class="card" style="padding:14px;">
            <div class="stack-sm">
              <div id="appsCatTabs" class="tabs"></div>
              <div class="row-between" style="flex-wrap:wrap;gap:10px;margin-top:4px;">
                <div class="search-box">
                  <span class="search-box-icon">${A.icons.search}</span>
                  <input id="appsSearchInput" class="input" type="text" placeholder="Buscar aplicativo ou winget ID..." />
                </div>
                <span id="appsInstalledSummary" class="badge badge-emerald">Verificando instalados...</span>
              </div>
            </div>
          </div>

          <div id="appsGridWrap">
            <div class="loading-box"><span class="spinner"></span><span>Carregando catálogo winget...</span></div>
          </div>

          <div id="appsStickyBar" class="sticky-bar hidden">
            <div class="row" style="gap:10px;">
              <span id="appsSelectedCount" class="badge badge-cyan">0 selecionados</span>
              <span class="metric-sub">Operações executadas silenciosamente via winget oficial</span>
            </div>
            <div class="row" style="gap:8px;">
              <button id="appsClearSelBtn" class="btn btn-ghost btn-sm" type="button">Limpar</button>
              <button id="appsUninstallSelBtn" class="btn btn-danger-soft btn-sm" type="button">Desinstalar Selecionados</button>
              <button id="appsInstallSelBtn" class="btn btn-primary btn-sm" type="button">Instalar / Atualizar Selecionados</button>
            </div>
          </div>
        </div>
      `;

      function isInstalled(app) {
        const wid = String(app.wingetId || app.id || '').toLowerCase();
        return installedSet.has(wid);
      }

      function syncSticky() {
        const bar = root.querySelector('#appsStickyBar');
        const cnt = root.querySelector('#appsSelectedCount');
        if (!bar || !cnt) return;
        bar.classList.toggle('hidden', selected.size === 0);
        cnt.textContent = `${selected.size} selecionado(s)`;
      }

      function renderTabs() {
        const el = root.querySelector('#appsCatTabs');
        if (!el) return;
        const map = new Map([['todos', 'Todos']]);
        catalog.forEach((a) => {
          const id = a.category || 'outros';
          if (!map.has(id)) map.set(id, a.categoryLabel || id);
        });
        el.innerHTML = Array.from(map.entries())
          .map(
            ([id, label]) =>
              `<button class="tab-btn ${activeCat === id ? 'active' : ''}" data-cat="${esc(id)}" type="button">${esc(label)}</button>`
          )
          .join('');
        el.querySelectorAll('.tab-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            activeCat = btn.dataset.cat;
            renderTabs();
            renderGrid();
          });
        });
      }

      function renderGrid() {
        const wrap = root.querySelector('#appsGridWrap');
        if (!wrap) return;
        const q = search.trim().toLowerCase();
        const filtered = catalog.filter((a) => {
          if (activeCat !== 'todos' && (a.category || 'outros') !== activeCat) return false;
          if (q && !`${a.name || ''} ${a.description || ''} ${a.wingetId || ''} ${a.categoryLabel || ''}`.toLowerCase().includes(q)) {
            return false;
          }
          return true;
        });

        if (!filtered.length) {
          wrap.innerHTML = '<div class="card empty-state"><div class="empty-state-title">Nenhum aplicativo encontrado</div></div>';
          syncSticky();
          return;
        }

        wrap.innerHTML = `<div class="grid-3">${filtered
          .map((a) => {
            const key = a.id || a.wingetId;
            const inst = isInstalled(a);
            const checked = selected.has(key);
            return `
              <div class="tweak-card ${checked ? 'selected' : ''}" data-app-card="${esc(key)}" style="flex-direction:column;gap:10px;">
                <div class="row-between" style="width:100%;align-items:flex-start;">
                  <label class="row" style="cursor:pointer;flex:1;min-width:0;">
                    <input type="checkbox" class="checkbox" data-app-sel="${esc(key)}" ${checked ? 'checked' : ''} />
                    <div style="min-width:0;">
                      <div class="tweak-title truncate">${esc(a.name)}</div>
                      <div class="metric-sub mono truncate" style="font-size:11px;">${esc(a.wingetId || a.id)}</div>
                    </div>
                  </label>
                  ${
                    checkingInstalled
                      ? '<span class="badge badge-muted">Verificando...</span>'
                      : inst
                        ? '<span class="badge badge-emerald">Instalado</span>'
                        : '<span class="badge badge-slate">Disponível</span>'
                  }
                </div>

                <div class="tweak-desc" style="flex:1;">${esc(a.description || '')}</div>

                <div class="row-between" style="width:100%;">
                  <span class="badge badge-slate">${esc(a.categoryLabel || a.category || 'App')}</span>
                  <div class="row" style="gap:6px;">
                    ${
                      inst
                        ? `<button class="btn btn-danger-soft btn-xs" data-uninst-one="${esc(key)}" type="button" ${checkingInstalled ? 'disabled' : ''}>Desinstalar</button>
                           <button class="btn btn-secondary btn-xs" data-inst-one="${esc(key)}" type="button" ${checkingInstalled ? 'disabled' : ''}>Atualizar</button>`
                        : `<button class="btn btn-primary btn-xs" data-inst-one="${esc(key)}" type="button" ${checkingInstalled ? 'disabled' : ''}>Instalar</button>`
                    }
                  </div>
                </div>
              </div>
            `;
          })
          .join('')}</div>`;

        wrap.querySelectorAll('input[data-app-sel]').forEach((cb) => {
          cb.addEventListener('change', () => {
            const key = cb.dataset.appSel;
            if (cb.checked) selected.add(key);
            else selected.delete(key);
            const card = wrap.querySelector(`[data-app-card="${CSS.escape(key)}"]`);
            if (card) card.classList.toggle('selected', cb.checked);
            syncSticky();
          });
        });

        wrap.querySelectorAll('[data-inst-one]').forEach((btn) => {
          btn.addEventListener('click', () => runInstall([btn.dataset.instOne]));
        });
        wrap.querySelectorAll('[data-uninst-one]').forEach((btn) => {
          btn.addEventListener('click', () => runUninstall([btn.dataset.uninstOne]));
        });
        syncSticky();
      }

      function renderCatalogError(msg) {
        const wrap = root.querySelector('#appsGridWrap');
        if (!wrap) return;
        wrap.innerHTML = `
          <div class="card empty-state">
            <div class="empty-state-title">Não foi possível carregar o catálogo de aplicativos</div>
            <p class="page-subtitle">${esc(msg || 'Erro inesperado.')}</p>
            <button id="appsRetryBtn" class="btn btn-primary btn-sm" type="button" style="margin-top:10px;">Tentar novamente</button>
          </div>
        `;
        const retryBtn = wrap.querySelector('#appsRetryBtn');
        if (retryBtn) retryBtn.addEventListener('click', () => loadData(true));
      }

      async function loadData(force = false) {
        const refreshBtn = root.querySelector('#appsRefreshBtn');
        const badge = root.querySelector('#appsInstalledSummary');
        if (refreshBtn) {
          refreshBtn.disabled = true;
          refreshBtn.textContent = 'Verificando...';
        }
        checkingInstalled = true;
        if (badge) {
          badge.className = 'badge badge-muted';
          badge.textContent = 'Verificando instalados...';
        }

        try {
          // Stage 1: Instant catalog render (< 20ms)
          if (!catalog.length) {
            const catRes = await window.pulse.getAppsCatalog();
            if (!alive) return;
            if (!catRes || !catRes.ok || !Array.isArray(catRes.data)) {
              checkingInstalled = false;
              const errMsg = (catRes && catRes.error) || 'Falha ao carregar o catálogo winget.';
              renderCatalogError(errMsg);
              if (badge) {
                badge.className = 'badge badge-warn';
                badge.textContent = 'Erro ao carregar catálogo';
              }
              A.toast(errMsg, 'error');
              return;
            }
            catalog = catRes.data;
            renderTabs();
            renderGrid();
          } else {
            renderGrid();
          }

          // Stage 2: Hydrate installed apps asynchronously in background
          const instRes = await window.pulse.getInstalledApps(force ? { force: true } : undefined);
          if (!alive) return;
          checkingInstalled = false;

          if (instRes && instRes.ok && Array.isArray(instRes.data)) {
            installedSet = new Set(instRes.data.map((x) => String(x).toLowerCase()));
            const matched = catalog.filter((a) => isInstalled(a)).length;
            if (badge) {
              badge.className = 'badge badge-emerald';
              badge.textContent = `${matched} do catálogo instalado(s)`;
            }
          } else {
            if (badge) {
              badge.className = 'badge badge-warn';
              badge.textContent = 'Falha ao consultar winget';
            }
            if (instRes && instRes.error) {
              A.toast(instRes.error, 'error');
            }
          }
          renderGrid();
        } catch (err) {
          checkingInstalled = false;
          if (alive) {
            const errMsg = (err && err.message) || 'Erro inesperado ao carregar aplicativos.';
            A.toast(errMsg, 'error');
            if (badge) {
              badge.className = 'badge badge-warn';
              badge.textContent = 'Erro ao verificar instalados';
            }
            if (!catalog.length) {
              renderCatalogError(errMsg);
            } else {
              renderGrid();
            }
          }
        } finally {
          if (alive && refreshBtn) {
            refreshBtn.disabled = false;
            refreshBtn.textContent = 'Reverificar Instalados';
          }
        }
      }

      async function runInstall(ids) {
        if (!ids.length) return;
        const dryRun = A.isDryRun();
        const res = await A.runTask({
          title: `Instalar / Atualizar ${ids.length} app(s)`,
          dryRun,
          executor: (taskId) => window.pulse.installApps({ ids, dryRun, taskId }),
        });
        if (!alive) return;
        if (res && res.ok !== false && (!res.data || res.data.ok !== false)) {
          selected.clear();
        }
        await loadData();
      }

      async function runUninstall(ids) {
        if (!ids.length) return;
        const dryRun = A.isDryRun();
        const ok = await A.confirmModal({
          title: dryRun ? `Simular desinstalação de ${ids.length} app(s)?` : `Desinstalar ${ids.length} aplicativo(s)?`,
          body: 'Os aplicativos selecionados serão desinstalados via winget.',
          confirmText: dryRun ? 'Simular' : 'Desinstalar',
          danger: !dryRun,
        });
        if (!ok || !alive) return;
        const res = await A.runTask({
          title: `Desinstalar ${ids.length} app(s)`,
          dryRun,
          executor: (taskId) => window.pulse.uninstallApps({ ids, dryRun, taskId }),
        });
        if (!alive) return;
        if (res && res.ok !== false && (!res.data || res.data.ok !== false)) {
          selected.clear();
        }
        await loadData();
      }

      root.querySelector('#appsSearchInput').addEventListener('input', (e) => {
        search = e.target.value || '';
        renderGrid();
      });
      root.querySelector('#appsRefreshBtn').addEventListener('click', () => loadData(true));
      root.querySelector('#appsClearSelBtn').addEventListener('click', () => {
        selected.clear();
        renderGrid();
      });
      root.querySelector('#appsInstallSelBtn').addEventListener('click', () => runInstall(Array.from(selected)));
      root.querySelector('#appsUninstallSelBtn').addEventListener('click', () => runUninstall(Array.from(selected)));
      root.querySelector('#appsUpgradeAllBtn').addEventListener('click', async () => {
        const dryRun = A.isDryRun();
        const ok = await A.confirmModal({
          title: dryRun ? 'Simular atualização de todos os apps?' : 'Atualizar todos os aplicativos?',
          body: dryRun
            ? 'Modo simulação: serão listadas as atualizações disponíveis via winget sem modificar nada.'
            : 'O gerenciador winget tentará atualizar todos os programas instalados que possuam nova versão.',
          confirmText: dryRun ? 'Simular' : 'Atualizar Todos',
        });
        if (!ok || !alive) return;
        await A.runTask({
          title: 'Atualizar Todos os Aplicativos (winget)',
          subtitle: 'Executando winget upgrade --all',
          dryRun,
          executor: (taskId) => window.pulse.upgradeAllApps({ dryRun, taskId }),
        });
        if (!alive) return;
        await loadData();
      });

      loadData(false);

      return () => {
        alive = false;
      };
    },
  };
})();
