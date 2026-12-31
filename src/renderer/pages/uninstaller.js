(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  function getKindBadge(item) {
    switch (item.kind) {
      case 'install':
        return '<span class="badge badge-cyan">Pasta de instalação</span>';
      case 'saves':
        return '<span class="badge badge-warn">Saves / Documentos</span>';
      case 'registry':
        return '<span class="badge badge-slate">Registro do Windows</span>';
      case 'appdata':
        return '<span class="badge badge-muted">AppData (Roaming)</span>';
      case 'localappdata':
        return '<span class="badge badge-muted">AppData (Local)</span>';
      case 'locallow':
        return '<span class="badge badge-muted">AppData (LocalLow)</span>';
      case 'programdata':
        return '<span class="badge badge-muted">ProgramData</span>';
      default:
        return `<span class="badge badge-muted">${window.PulseApp.escapeHtml(item.label || 'Resquício')}</span>`;
    }
  }

  window.PulsePages.uninstaller = {
    async render(root) {
      const A = window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let loading = true;
      let apps = [];
      let search = '';
      let activeFilter = 'all'; // 'all' | 'largest' | 'games' | 'user' | 'system'
      let sortMode = 'name'; // 'name' | 'size' | 'date'
      let busyAppId = null;
      const iconCache = new Map(); // appId -> dataUrl
      let iconFetchSeq = 0;

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Desinstalador Completo</h1>
            <p class="page-subtitle">
              Desinstalação em 2 fases: executa o desinstalador oficial do programa e faz uma varredura profunda por pastas restantes, AppData, Registro e saves de jogos.
            </p>
          </div>
          <div class="page-actions">
            <button id="unRefreshBtn" class="btn btn-secondary btn-sm" type="button">
              ${A.icon('refresh', 14)} Atualizar lista
            </button>
          </div>
        </div>

        <div class="stack-md">
          <!-- KPI Strip -->
          <div class="grid-3">
            <div class="card" style="padding:14px 16px;">
              <div style="font-size:12px;color:var(--text-secondary);">Programas instalados</div>
              <div id="unKpiTotal" class="tabular" style="font-size:24px;font-weight:750;color:var(--text-primary);margin-top:4px;line-height:1.15;">—</div>
              <div id="unKpiTotalSub" style="font-size:11.8px;color:var(--text-muted);margin-top:4px;">Consultando Registro do Windows...</div>
            </div>

            <div class="card" style="padding:14px 16px;">
              <div style="font-size:12px;color:var(--text-secondary);">Jogos detectados</div>
              <div id="unKpiGames" class="tabular" style="font-size:24px;font-weight:750;color:var(--accent);margin-top:4px;line-height:1.15;">—</div>
              <div style="font-size:11.8px;color:var(--text-muted);margin-top:4px;">Steam, Epic, Riot e pastas de jogos</div>
            </div>

            <div class="card" style="padding:14px 16px;">
              <div style="font-size:12px;color:var(--text-secondary);">Espaço estimado total</div>
              <div id="unKpiSize" class="tabular" style="font-size:24px;font-weight:750;color:var(--status-ok);margin-top:4px;line-height:1.15;">—</div>
              <div style="font-size:11.8px;color:var(--text-muted);margin-top:4px;">Baseado no tamanho reportado pelo Windows</div>
            </div>
          </div>

          <!-- Search, Filters & Sort Toolbar -->
          <div class="card" style="padding:14px;">
            <div class="stack-sm">
              <div class="row-between" style="flex-wrap:wrap;gap:10px;">
                <div class="search-box" style="flex:1;min-width:240px;">
                  <span class="search-box-icon">${A.icon('search', 15)}</span>
                  <input id="unSearchInput" class="input" type="text" placeholder="Buscar programa, publicador ou pasta..." />
                </div>
                <div class="row" style="gap:8px;flex-wrap:wrap;">
                  <button id="unSortBtn" class="btn btn-secondary btn-sm" type="button" title="Alternar ordenação">
                    Ordenar: Nome (A–Z)
                  </button>
                </div>
              </div>
              <div class="row-between" style="flex-wrap:wrap;gap:8px;margin-top:4px;">
                <div id="unFilterTabs" class="tabs">
                  <button class="tab-btn active" data-filter="all" type="button">Todos</button>
                  <button class="tab-btn" data-filter="largest" type="button">Maiores</button>
                  <button class="tab-btn" data-filter="games" type="button">Jogos</button>
                  <button class="tab-btn" data-filter="user" type="button">Usuário</button>
                  <button class="tab-btn" data-filter="system" type="button">Sistema</button>
                </div>
                <span id="unCountBadge" class="badge badge-muted">Carregando...</span>
              </div>
            </div>
          </div>

          <!-- App List Container -->
          <div id="unListWrap"></div>
        </div>
      `;

      const kpiTotalEl = root.querySelector('#unKpiTotal');
      const kpiTotalSubEl = root.querySelector('#unKpiTotalSub');
      const kpiGamesEl = root.querySelector('#unKpiGames');
      const kpiSizeEl = root.querySelector('#unKpiSize');
      const searchInput = root.querySelector('#unSearchInput');
      const sortBtn = root.querySelector('#unSortBtn');
      const filterTabs = root.querySelector('#unFilterTabs');
      const countBadge = root.querySelector('#unCountBadge');
      const listWrap = root.querySelector('#unListWrap');
      const refreshBtn = root.querySelector('#unRefreshBtn');

      function updateSortButtonLabel() {
        if (!sortBtn) return;
        const labels = {
          name: 'Ordenar: Nome (A–Z)',
          size: 'Ordenar: Maior tamanho',
          date: 'Ordenar: Mais recentes',
        };
        sortBtn.textContent = labels[sortMode] || labels.name;
      }

      function renderSkeleton() {
        if (!listWrap) return;
        listWrap.innerHTML = `<div class="stack-sm">${Array.from({ length: 7 })
          .map(
            () => `
            <div class="skeleton-card" style="padding:14px 16px;">
              <div class="skeleton-bar" style="width:42%;"></div>
              <div class="skeleton-bar" style="width:68%;height:10px;"></div>
            </div>
          `
          )
          .join('')}</div>`;
      }

      function renderError(msg) {
        if (!listWrap) return;
        listWrap.innerHTML = `
          <div class="card empty-state">
            <div class="empty-state-title">Não foi possível listar os programas instalados</div>
            <p class="page-subtitle">${esc(msg || 'Erro inesperado ao consultar o Registro do Windows.')}</p>
            <button id="unRetryBtn" class="btn btn-primary btn-sm" type="button" style="margin-top:10px;">Tentar novamente</button>
          </div>
        `;
        const retryBtn = listWrap.querySelector('#unRetryBtn');
        if (retryBtn) retryBtn.addEventListener('click', () => loadApps(true));
      }

      function updateKpis() {
        const total = apps.length;
        const gamesCount = apps.filter((a) => a.isGame).length;
        const totalBytes = apps.reduce((sum, a) => sum + (Number(a.estimatedSizeBytes) || 0), 0);
        const userCount = apps.filter((a) => a.scope === 'Usuário').length;
        const sysCount = total - userCount;

        if (kpiTotalEl) kpiTotalEl.textContent = String(total);
        if (kpiTotalSubEl) kpiTotalSubEl.textContent = `${sysCount} do sistema · ${userCount} do usuário`;
        if (kpiGamesEl) kpiGamesEl.textContent = String(gamesCount);
        if (kpiSizeEl) kpiSizeEl.textContent = totalBytes > 0 ? A.formatBytes(totalBytes) : '—';
      }

      function getFilteredApps() {
        const q = search.trim().toLowerCase();
        let list = apps.filter((a) => {
          if (activeFilter === 'games' && !a.isGame) return false;
          if (activeFilter === 'user' && a.scope !== 'Usuário') return false;
          if (activeFilter === 'system' && a.scope !== 'Sistema') return false;
          if (activeFilter === 'largest' && !(Number(a.estimatedSizeBytes) > 0)) return false;
          if (q) {
            const hay = `${a.name || ''} ${a.publisher || ''} ${a.version || ''} ${a.installLocation || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        const effectiveSort = activeFilter === 'largest' ? 'size' : sortMode;
        list = list.slice().sort((a, b) => {
          if (effectiveSort === 'size') {
            return (Number(b.estimatedSizeBytes) || 0) - (Number(a.estimatedSizeBytes) || 0) ||
              a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
          }
          if (effectiveSort === 'date') {
            return String(b.installDate || '').localeCompare(String(a.installDate || '')) ||
              a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
          }
          return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
        });

        return list;
      }

      function renderList() {
        if (!listWrap) return;
        const filtered = getFilteredApps();

        if (countBadge) {
          countBadge.className = 'badge badge-slate';
          countBadge.textContent = `${filtered.length} de ${apps.length} programa(s)`;
        }

        if (!filtered.length) {
          listWrap.innerHTML = `
            <div class="card empty-state">
              <div class="empty-state-title">Nenhum programa encontrado</div>
              <p class="page-subtitle">Tente ajustar o filtro ou o termo de busca.</p>
            </div>
          `;
          return;
        }

        const isDry = A.isDryRun();
        listWrap.innerHTML = `<div class="stack-sm">${filtered
          .map((app) => {
            const sizeStr = app.estimatedSizeBytes > 0 ? A.formatBytes(app.estimatedSizeBytes) : '—';
            const scopeBadge = app.scope === 'Usuário'
              ? '<span class="badge badge-cyan">Usuário</span>'
              : '<span class="badge badge-slate">Sistema</span>';
            const gameBadge = app.isGame ? '<span class="badge badge-emerald">Jogo</span>' : '';
            const steamBadge = app.isSteam ? '<span class="badge badge-muted">Steam</span>' : '';
            const msiBadge = app.isMsi ? '<span class="badge badge-muted">MSI</span>' : '';
            const isBusy = busyAppId === app.id;
            const cachedIcon = iconCache.get(app.id);
            const initial = (String(app.name || '?').trim().charAt(0) || '?').toUpperCase();
            const iconInner = cachedIcon
              ? `<img src="${cachedIcon}" width="26" height="26" style="width:26px;height:26px;object-fit:contain;border-radius:6px;display:block;" alt="" />`
              : app.isGame
                ? `<span style="color:var(--status-ok);display:inline-flex;">${A.icon('gamepad', 18)}</span>`
                : `<span style="font-size:14px;font-weight:700;color:var(--accent);">${esc(initial)}</span>`;

            return `
              <div class="card" style="padding:13px 16px;" data-app-row="${esc(app.id)}">
                <div class="row-between" style="gap:12px;flex-wrap:wrap;align-items:center;">
                  <div style="display:flex;align-items:center;gap:12px;min-width:0;flex:1;">
                    <div data-icon-slot="${esc(app.id)}" style="width:38px;height:38px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:center;flex-shrink:0;overflow:hidden;">
                      ${iconInner}
                    </div>
                    <div style="min-width:0;flex:1;">
                      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;">
                        <span style="font-size:14px;font-weight:700;color:var(--text-primary);word-break:break-word;">${esc(app.name)}</span>
                        ${scopeBadge}
                        ${gameBadge}
                        ${steamBadge}
                        ${msiBadge}
                      </div>
                      <div style="display:flex;flex-wrap:wrap;gap:12px;margin-top:5px;font-size:12px;color:var(--text-secondary);">
                        <span>${esc(app.publisher || 'Publicador desconhecido')}</span>
                        ${app.version ? `<span class="mono" style="color:var(--text-muted);">v${esc(app.version)}</span>` : ''}
                        ${app.installDate ? `<span class="tabular" style="color:var(--text-muted);">Instalado: ${esc(app.installDate)}</span>` : ''}
                        <span class="tabular" style="font-weight:600;color:var(--text-primary);">Tamanho: ${esc(sizeStr)}</span>
                      </div>
                      ${app.installLocation ? `<div class="mono truncate" style="font-size:11px;color:var(--text-muted);margin-top:4px;max-width:680px;" title="${esc(app.installLocation)}">${esc(app.installLocation)}</div>` : ''}
                    </div>
                  </div>

                  <div class="row" style="gap:8px;flex-shrink:0;">
                    <button class="btn btn-secondary btn-sm" data-scan-id="${esc(app.id)}" type="button" ${isBusy ? 'disabled' : ''}>
                      ${A.icon('search', 14)} Ver resquícios
                    </button>
                    <button class="btn btn-danger-soft btn-sm" data-uninstall-id="${esc(app.id)}" type="button" ${isBusy ? 'disabled' : ''}>
                      ${isDry ? 'Simular desinstalação' : 'Desinstalar completo'}
                    </button>
                  </div>
                </div>
              </div>
            `;
          })
          .join('')}</div>`;

        const byId = new Map(filtered.map((a) => [a.id, a]));

        listWrap.querySelectorAll('[data-scan-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const app = byId.get(btn.dataset.scanId);
            if (app) handleInspectLeftovers(app, false);
          });
        });

        listWrap.querySelectorAll('[data-uninstall-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const app = byId.get(btn.dataset.uninstallId);
            if (app) handleCompleteUninstall(app);
          });
        });
      }

      // ---- Leftovers Checklist Modal ----
      function openLeftoversModal(app, scanData, afterUninstall) {
        const items = Array.isArray(scanData && scanData.items) ? scanData.items : [];
        const dryRun = A.isDryRun();

        if (!items.length) {
          A.openInfoModal({
            title: `Resquícios — ${app.name}`,
            subtitle: afterUninstall
              ? 'Desinstalação concluída e nenhum arquivo ou chave restante foi encontrado.'
              : 'Nenhuma pasta residual ou chave do Registro encontrada para este programa.',
            bodyHtml: `
              <div style="padding:18px 8px;text-align:center;">
                <div style="font-size:15px;font-weight:700;color:var(--status-ok);margin-bottom:6px;">Tudo limpo!</div>
                <p style="margin:0;font-size:13px;color:var(--text-secondary);">
                  Não foram detectados arquivos em AppData, ProgramData, Documentos/My Games ou chaves extras no Registro.
                </p>
              </div>
            `,
          });
          return;
        }

        const selectedIds = new Set(
          items.filter((it) => it.defaultChecked).map((it) => it.id)
        );
        const hasSaves = items.some((it) => it.kind === 'saves');

        const bodyHtml = `
          <div class="stack-sm">
            ${
              hasSaves
                ? `<div class="callout callout-warn" style="font-size:12.2px;padding:10px 12px;">
                     <strong>Saves / Documentos protegidos por padrão:</strong> pastas em <code>Documentos</code> / <code>My Games</code> / <code>Saved Games</code> vêm desmarcadas para evitar perda acidental de progresso. Marque apenas se quiser apagar os saves também.
                   </div>`
                : ''
            }
            <div class="row-between" style="gap:8px;flex-wrap:wrap;">
              <div class="row" style="gap:6px;">
                <button id="lfSelRecBtn" class="btn btn-secondary btn-xs" type="button">Selecionar recomendados</button>
                <button id="lfSelAllBtn" class="btn btn-ghost btn-xs" type="button">Selecionar tudo</button>
                <button id="lfSelNoneBtn" class="btn btn-ghost btn-xs" type="button">Desmarcar tudo</button>
              </div>
              <span id="lfSelectedSummary" class="badge badge-cyan tabular">0 selecionado(s)</span>
            </div>

            <div style="max-height:360px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;padding-right:4px;">
              ${items
                .map((it) => {
                  const checked = selectedIds.has(it.id);
                  const meta = it.isRegistry
                    ? 'Chave do Registro'
                    : `${A.formatBytes(it.sizeBytes)} · ${it.fileCount} arquivo(s)`;
                  return `
                    <label class="card" style="padding:10px 12px;cursor:pointer;display:flex;align-items:flex-start;gap:10px;">
                      <input type="checkbox" class="checkbox" data-lf-id="${esc(it.id)}" ${checked ? 'checked' : ''} style="margin-top:3px;" />
                      <div style="min-width:0;flex:1;">
                        <div class="row-between" style="gap:8px;flex-wrap:wrap;">
                          ${getKindBadge(it)}
                          <span class="tabular" style="font-size:12px;font-weight:600;color:var(--text-secondary);">${esc(meta)}</span>
                        </div>
                        <div class="mono" style="font-size:11.5px;color:var(--text-primary);margin-top:5px;word-break:break-all;">${esc(it.path)}</div>
                      </div>
                    </label>
                  `;
                })
                .join('')}
            </div>
          </div>
        `;

        const footerHtml = `
          <button class="btn btn-ghost" data-close-modal="1" type="button">Fechar</button>
          <button id="lfCleanBtn" class="btn btn-danger" type="button">
            ${dryRun ? 'Simular remoção selecionada' : 'Remover selecionados'}
          </button>
        `;

        A.openInfoModal({
          title: afterUninstall ? `Fase 2: Limpar resquícios — ${app.name}` : `Resquícios encontrados — ${app.name}`,
          subtitle: `${items.length} item(ns) encontrado(s) · Total: ${A.formatBytes(scanData.totalBytes || 0)}`,
          bodyHtml,
          footerHtml,
          onMount({ bodyEl, footerEl, close }) {
            const summaryEl = bodyEl.querySelector('#lfSelectedSummary');
            const cleanBtn = footerEl.querySelector('#lfCleanBtn');
            const checkboxes = Array.from(bodyEl.querySelectorAll('input[data-lf-id]'));
            const byId = new Map(items.map((it) => [it.id, it]));

            const syncModalState = () => {
              let bytes = 0;
              let count = 0;
              for (const id of selectedIds) {
                const it = byId.get(id);
                if (!it) continue;
                count += 1;
                bytes += Number(it.sizeBytes) || 0;
              }
              if (summaryEl) {
                summaryEl.textContent = `${count} selecionado(s) · ${A.formatBytes(bytes)}`;
              }
              if (cleanBtn) {
                cleanBtn.disabled = count === 0;
                cleanBtn.textContent = dryRun
                  ? `Simular remoção (${count})`
                  : `Remover selecionados (${count})`;
              }
            };

            checkboxes.forEach((cb) => {
              cb.addEventListener('change', () => {
                if (cb.checked) selectedIds.add(cb.dataset.lfId);
                else selectedIds.delete(cb.dataset.lfId);
                syncModalState();
              });
            });

            const setSelection = (predicate) => {
              selectedIds.clear();
              checkboxes.forEach((cb) => {
                const it = byId.get(cb.dataset.lfId);
                const pick = Boolean(it && predicate(it));
                cb.checked = pick;
                if (pick) selectedIds.add(cb.dataset.lfId);
              });
              syncModalState();
            };

            const recBtn = bodyEl.querySelector('#lfSelRecBtn');
            const allBtn = bodyEl.querySelector('#lfSelAllBtn');
            const noneBtn = bodyEl.querySelector('#lfSelNoneBtn');
            if (recBtn) recBtn.addEventListener('click', () => setSelection((it) => it.defaultChecked));
            if (allBtn) allBtn.addEventListener('click', () => setSelection(() => true));
            if (noneBtn) noneBtn.addEventListener('click', () => setSelection(() => false));

            if (cleanBtn) {
              cleanBtn.addEventListener('click', async () => {
                const chosen = items.filter((it) => selectedIds.has(it.id));
                if (!chosen.length) return;
                close();

                const res = await A.runTask({
                  title: `Limpando resquícios — ${app.name}`,
                  subtitle: `${chosen.length} item(ns) selecionado(s)`,
                  dryRun,
                  executor: (taskId) =>
                    window.pulse.cleanSoftwareLeftovers({
                      items: chosen,
                      appName: app.name,
                      dryRun,
                      taskId,
                    }),
                });

                if (!alive) return;
                const data = res && res.data ? res.data : res;
                if (data && data.ok !== false) {
                  const freed = A.formatBytes(data.freedBytes || 0);
                  A.toast(
                    dryRun
                      ? `Simulação concluída: ${data.removedCount || 0} item(ns) (${freed}).`
                      : `Limpeza concluída: ${data.removedCount || 0} item(ns) removido(s), ${freed} liberados.`,
                    'success',
                    4500
                  );
                  if (!dryRun) {
                    loadApps(true);
                  }
                } else {
                  A.toast((res && res.error) || 'Alguns resquícios não puderam ser removidos.', 'warn', 4500);
                }
              });
            }

            syncModalState();
          },
        });
      }

      async function handleInspectLeftovers(app, afterUninstall) {
        if (!app || busyAppId) return;
        busyAppId = app.id;
        renderList();
        try {
          const res = await window.pulse.scanSoftwareLeftovers({ app });
          if (!alive) return;
          if (!res || !res.ok) {
            A.toast((res && res.error) || 'Falha ao escanear resquícios.', 'error');
            return;
          }
          const payload = res.data || res;
          openLeftoversModal(app, payload, afterUninstall);
        } catch (err) {
          if (alive) A.toast(err && err.message ? err.message : 'Erro ao escanear resquícios.', 'error');
        } finally {
          if (alive) {
            busyAppId = null;
            renderList();
          }
        }
      }

      async function handleCompleteUninstall(app) {
        if (!app || busyAppId) return;
        const dryRun = A.isDryRun();
        const confirmed = await A.confirm({
          title: dryRun ? `Simular desinstalação de ${app.name}` : `Desinstalar ${app.name}`,
          body: dryRun
            ? `No modo simulação, o PulseControl mostrará o comando oficial que seria executado e depois escaneará os resquícios de "${app.name}" sem apagar nada.`
            : `Fase 1: executaremos o desinstalador oficial de "${app.name}".\nFase 2: assim que terminar, faremos uma varredura profunda para você revisar e apagar pastas restantes, AppData, Registro e (opcionalmente) saves.`,
          confirmText: dryRun ? 'Simular agora' : 'Iniciar desinstalação',
          danger: !dryRun,
        });
        if (!confirmed || !alive) return;

        busyAppId = app.id;
        renderList();

        try {
          // Phase 1: Official uninstaller (runs inside A.runTask with background mode support)
          const uninstRes = await A.runTask({
            title: `Desinstalando ${app.name}`,
            subtitle: 'Fase 1: executando o desinstalador oficial do programa',
            dryRun,
            executor: (taskId) =>
              window.pulse.uninstallSoftware({
                app,
                silent: false,
                dryRun,
                taskId,
              }),
          });

          if (!alive) return;
          if (uninstRes && uninstRes.busy) return;

          // Phase 2: Automatic deep leftover scan
          A.toast(`Fase 2: escaneando resquícios de ${app.name}...`, 'info', 2600);
          const scanRes = await window.pulse.scanSoftwareLeftovers({ app });
          if (!alive) return;

          if (scanRes && scanRes.ok) {
            openLeftoversModal(app, scanRes.data || scanRes, true);
          } else {
            A.toast((scanRes && scanRes.error) || 'Não foi possível escanear os resquícios.', 'warn');
          }

          if (!dryRun) {
            await loadApps(true);
          }
        } catch (err) {
          if (alive) A.toast(err && err.message ? err.message : 'Erro durante a desinstalação.', 'error');
        } finally {
          if (alive) {
            busyAppId = null;
            renderList();
          }
        }
      }

      async function loadApps(force = false) {
        loading = true;
        if (refreshBtn) refreshBtn.disabled = true;
        if (!apps.length) {
          renderSkeleton();
        }
        try {
          const res = await window.pulse.listInstalledSoftware(force ? { force: true } : undefined);
          if (!alive) return;
          if (!res || !res.ok || !Array.isArray(res.data)) {
            const errMsg = (res && res.error) || 'Falha ao ler a lista de programas instalados.';
            renderError(errMsg);
            if (countBadge) {
              countBadge.className = 'badge badge-err';
              countBadge.textContent = 'Erro ao carregar';
            }
            A.toast(errMsg, 'error');
            return;
          }
          apps = res.data;
          updateKpis();
          renderList();
          hydrateAppIcons(apps);
        } catch (err) {
          if (!alive) return;
          renderError(err && err.message ? err.message : 'Erro inesperado.');
        } finally {
          if (alive) {
            loading = false;
            if (refreshBtn) refreshBtn.disabled = false;
          }
        }
      }

      async function hydrateAppIcons(appList) {
        if (!window.pulse || typeof window.pulse.getSoftwareIcons !== 'function') return;
        const pending = (appList || [])
          .filter((a) => a && a.id && a.iconPath && !iconCache.has(a.id))
          .map((a) => ({ id: a.id, iconPath: a.iconPath }));
        if (!pending.length) return;

        const seq = ++iconFetchSeq;
        try {
          const res = await window.pulse.getSoftwareIcons(pending);
          if (!alive || seq !== iconFetchSeq) return;
          const map = res && res.ok && res.data && typeof res.data === 'object' ? res.data : {};
          for (const item of pending) {
            const url = map[item.id] || '';
            iconCache.set(item.id, url);
            if (url && listWrap) {
              const slot = listWrap.querySelector(`[data-icon-slot="${CSS.escape(item.id)}"]`);
              if (slot) {
                slot.innerHTML = `<img src="${url}" width="26" height="26" style="width:26px;height:26px;object-fit:contain;border-radius:6px;display:block;" alt="" />`;
              }
            }
          }
        } catch {
          // Fallback badges already rendered
        }
      }

      // Wire controls
      if (refreshBtn) {
        refreshBtn.addEventListener('click', () => loadApps(true));
      }

      if (searchInput) {
        searchInput.addEventListener('input', () => {
          search = searchInput.value || '';
          renderList();
        });
      }

      if (sortBtn) {
        sortBtn.addEventListener('click', () => {
          const order = ['name', 'size', 'date'];
          sortMode = order[(order.indexOf(sortMode) + 1) % order.length];
          updateSortButtonLabel();
          renderList();
        });
      }

      if (filterTabs) {
        filterTabs.querySelectorAll('.tab-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            activeFilter = btn.dataset.filter || 'all';
            filterTabs.querySelectorAll('.tab-btn').forEach((b) =>
              b.classList.toggle('active', b === btn)
            );
            renderList();
          });
        });
      }

      const onSettingsChanged = () => {
        if (alive && !loading) renderList();
      };
      window.addEventListener('pulse:settings-changed', onSettingsChanged);

      // Paint skeleton immediately and hydrate asynchronously
      renderSkeleton();
      loadApps(false);

      return () => {
        alive = false;
        window.removeEventListener('pulse:settings-changed', onSettingsChanged);
      };
    },
  };
})();
