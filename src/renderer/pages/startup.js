(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  const TILE_CLASSES = ['tile-blue', 'tile-emerald', 'tile-indigo', 'tile-amber', 'tile-slate'];

  function hashStr(str) {
    let h = 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h = (h * 31 + s.charCodeAt(i)) | 0;
    }
    return Math.abs(h);
  }

  function getAppMonogram(name) {
    const clean = String(name || 'AP')
      .replace(/[^a-zA-Z0-9\s]/g, ' ')
      .trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    if (!parts.length) return 'AP';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }

  window.PulsePages.startup = {
    async render(root) {
      const A = window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let items = [];
      let search = '';
      let filterMode = 'all'; // 'all' | 'enabled' | 'disabled'

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Inicialização do Windows</h1>
            <p class="page-subtitle">Ative ou desative programas que abrem ao ligar o PC usando o mesmo mecanismo seguro do Gerenciador de Tarefas do Windows.</p>
          </div>
          <div class="page-actions">
            <button id="stRefreshBtn" class="btn btn-ghost btn-sm" type="button">
              ${A.icon('refresh', 14)} Atualizar
            </button>
          </div>
        </div>

        <div class="stack-md">
          <div class="card" style="padding:13px 16px;">
            <div class="row-wrap" style="justify-content:space-between;gap:10px;align-items:center;">
              <div class="row-wrap" style="gap:8px;align-items:center;">
                <div id="stFilterTabs" class="tabs">
                  <button class="tab-btn active" data-st-filter="all" type="button">Todos <span id="stCountAll" class="tabular" style="opacity:.65;font-size:11px;">(0)</span></button>
                  <button class="tab-btn" data-st-filter="enabled" type="button">Ativos <span id="stCountOn" class="tabular" style="opacity:.65;font-size:11px;">(0)</span></button>
                  <button class="tab-btn" data-st-filter="disabled" type="button">Desligados <span id="stCountOff" class="tabular" style="opacity:.65;font-size:11px;">(0)</span></button>
                </div>
              </div>
              <div class="search-box" style="min-width:220px;">
                <span class="search-box-icon">${A.icons.search}</span>
                <input id="stSearchInput" class="input" type="text" placeholder="Filtrar programas..." />
              </div>
            </div>
          </div>

          <div id="stGridMount">
            <div class="loading-box"><span class="spinner"></span><span>Lendo entradas de inicialização...</span></div>
          </div>
        </div>
      `;

      function updateCounts() {
        const activeCount = items.filter((it) => it.enabled !== false).length;
        const offCount = items.length - activeCount;
        const elAll = root.querySelector('#stCountAll');
        const elOn = root.querySelector('#stCountOn');
        const elOff = root.querySelector('#stCountOff');
        if (elAll) elAll.textContent = `(${items.length})`;
        if (elOn) elOn.textContent = `(${activeCount})`;
        if (elOff) elOff.textContent = `(${offCount})`;
      }

      function renderGrid() {
        const mount = root.querySelector('#stGridMount');
        if (!mount) return;
        updateCounts();

        const q = search.trim().toLowerCase();
        const filtered = items.filter((it) => {
          const enabled = it.enabled !== false;
          if (filterMode === 'enabled' && !enabled) return false;
          if (filterMode === 'disabled' && enabled) return false;
          if (q && !`${it.name || ''} ${it.command || ''} ${it.source || ''}`.toLowerCase().includes(q)) return false;
          return true;
        });

        if (!filtered.length) {
          const isTrulyEmpty = items.length === 0;
          mount.innerHTML = `
            <div class="card empty-state">
              <div class="empty-state-title">${isTrulyEmpty ? 'Nenhum programa de inicialização encontrado' : 'Nenhum item corresponde ao filtro'}</div>
              <p class="page-subtitle">${isTrulyEmpty ? 'Não há entradas de inicialização registradas para listar no Windows.' : 'Limpe a busca ou altere o filtro acima.'}</p>
            </div>
          `;
          return;
        }

        mount.innerHTML = `<div class="startup-grid-3">${filtered
          .map((it, idx) => {
            const enabled = it.enabled !== false;
            const appName = it.name || it.id || 'Aplicativo';
            const tileClass = TILE_CLASSES[hashStr(appName) % TILE_CLASSES.length];
            const mono = getAppMonogram(appName);
            const sourceLabel = String(it.source || it.hive || 'Registro');
            const requiresAdmin = it.approvedHive === 'HKLM';
            const fullTooltip = [it.command || '', `Origem: ${sourceLabel}`].filter(Boolean).join('\n');

            return `
              <article class="card card-hover" title="${esc(fullTooltip)}" style="padding:14px 15px;display:flex;align-items:center;justify-content:space-between;gap:12px;">
                <div style="display:flex;align-items:center;gap:11px;min-width:0;flex:1;">
                  <span class="nav-tile ${tileClass}" style="width:36px;height:36px;border-radius:9px;font-family:var(--font-display);font-size:12.5px;font-weight:800;letter-spacing:0.3px;">
                    ${esc(mono)}
                  </span>
                  <div style="min-width:0;flex:1;">
                    <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                      <div class="truncate" style="font-size:13.4px;font-weight:650;color:var(--text-primary);line-height:1.3;" title="${esc(appName)}">
                        ${esc(appName)}
                      </div>
                      ${requiresAdmin ? '<span class="badge badge-indigo" style="font-size:10px;padding:1px 5px;flex-shrink:0;">Admin</span>' : ''}
                    </div>
                    <div class="tweak-status-row" style="margin-top:3px;">
                      <span class="tweak-status-dot ${enabled ? 'dot-ok' : 'dot-off'}"></span>
                      <span class="truncate" style="font-size:11.6px;color:${enabled ? 'var(--text-secondary)' : 'var(--text-muted)'};">
                        ${enabled ? 'Abre com o Windows' : 'Desligado'}
                      </span>
                    </div>
                  </div>
                </div>
                <label class="switch" style="flex-shrink:0;" title="${enabled ? 'Desligar na inicialização' : 'Ativar na inicialização'}">
                  <input type="checkbox" data-st-idx="${idx}" ${enabled ? 'checked' : ''} />
                  <span class="switch-slider"></span>
                </label>
              </article>
            `;
          })
          .join('')}</div>`;

        mount.querySelectorAll('input[data-st-idx]').forEach((input) => {
          input.addEventListener('change', async () => {
            const idx = Number(input.dataset.stIdx);
            const item = filtered[idx];
            if (!item) return;
            const nextState = !!input.checked;
            input.disabled = true;
            try {
              const res = await window.pulse.setStartupEnabled(item, nextState);
              if (!alive) return;
              if (res && res.ok && (!res.data || res.data.ok !== false)) {
                if ((res.data && res.data.dryRun) || A.isDryRun()) {
                  input.checked = !nextState;
                  A.toast(
                    `[Simulação] "${item.name}" seria ${nextState ? 'ativado' : 'desativado'} na inicialização.`,
                    'info'
                  );
                } else {
                  item.enabled = nextState;
                  A.toast(
                    `"${item.name}" ${nextState ? 'ativado' : 'desativado'} na inicialização.`,
                    'success'
                  );
                  renderGrid();
                }
              } else {
                input.checked = !nextState;
                A.toast(res?.error || res?.data?.message || 'Não foi possível alterar este item (tente como Admin).', 'error');
              }
            } catch (err) {
              input.checked = !nextState;
              if (alive) A.toast((err && err.message) || 'Erro inesperado ao alterar inicialização.', 'error');
            } finally {
              if (alive) input.disabled = false;
            }
          });
        });
      }

      function renderSkeleton() {
        const mount = root.querySelector('#stGridMount');
        if (!mount) return;
        mount.innerHTML = `<div class="startup-grid-3">${Array.from({ length: 6 })
          .map(
            () => `
            <div class="skeleton-card">
              <div style="display:flex;align-items:center;gap:11px;">
                <div class="skeleton-bar" style="width:36px;height:36px;border-radius:9px;flex-shrink:0;"></div>
                <div style="flex:1;display:flex;flex-direction:column;gap:6px;">
                  <div class="skeleton-bar" style="width:65%;"></div>
                  <div class="skeleton-bar" style="width:40%;height:9px;"></div>
                </div>
              </div>
            </div>
          `
          )
          .join('')}</div>`;
      }

      function renderError(msg) {
        const mount = root.querySelector('#stGridMount');
        if (!mount) return;
        mount.innerHTML = `
          <div class="card empty-state">
            <div class="empty-state-title">Não foi possível ler os programas de inicialização</div>
            <p class="page-subtitle">${esc(msg || 'Erro inesperado.')}</p>
            <button id="stRetryBtn" class="btn btn-primary btn-sm" type="button" style="margin-top:10px;">Tentar novamente</button>
          </div>
        `;
        const retryBtn = mount.querySelector('#stRetryBtn');
        if (retryBtn) retryBtn.addEventListener('click', () => loadStartup(true));
      }

      async function loadStartup(force = false) {
        const refreshBtn = root.querySelector('#stRefreshBtn');
        if (refreshBtn) refreshBtn.disabled = true;
        renderSkeleton();
        try {
          const res = await window.pulse.listStartup(force ? { force: true } : undefined);
          if (!alive) return;
          if (!res || !res.ok) {
            const errMsg = (res && res.error) || 'Falha ao consultar registros de inicialização.';
            renderError(errMsg);
            A.toast(errMsg, 'error');
            return;
          }
          items = Array.isArray(res.data) ? res.data : [];
          renderGrid();
        } catch (err) {
          if (!alive) return;
          const errMsg = (err && err.message) || 'Erro inesperado ao carregar inicialização.';
          renderError(errMsg);
          A.toast(errMsg, 'error');
        } finally {
          if (alive && refreshBtn) refreshBtn.disabled = false;
        }
      }

      root.querySelectorAll('#stFilterTabs [data-st-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          filterMode = btn.dataset.stFilter;
          root.querySelectorAll('#stFilterTabs [data-st-filter]').forEach((b) => b.classList.toggle('active', b === btn));
          renderGrid();
        });
      });

      root.querySelector('#stSearchInput').addEventListener('input', (e) => {
        search = e.target.value || '';
        renderGrid();
      });
      root.querySelector('#stRefreshBtn').addEventListener('click', () => loadStartup(true));

      loadStartup(false);

      return () => {
        alive = false;
      };
    },
  };
})();
