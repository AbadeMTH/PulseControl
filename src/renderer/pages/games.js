(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  const STORES = [
    { id: 'todos', label: 'Todos' },
    { id: 'steam', label: 'Steam' },
    { id: 'epic', label: 'Epic' },
    { id: 'battlenet', label: 'Battle.net' },
    { id: 'xbox', label: 'Xbox' },
    { id: 'custom', label: 'Adicionados' },
  ];

  const POSTER_GRADIENTS = [
    'linear-gradient(155deg, #102542 0%, #1a4b84 52%, #0c1829 100%)',
    'linear-gradient(155deg, #1a1b3a 0%, #3b3582 52%, #111226 100%)',
    'linear-gradient(155deg, #0d2b2a 0%, #136156 52%, #091a1c 100%)',
    'linear-gradient(155deg, #2b172d 0%, #6b265c 52%, #170d1b 100%)',
    'linear-gradient(155deg, #2e1d10 0%, #7d4518 52%, #19100a 100%)',
    'linear-gradient(155deg, #122333 0%, #1f5c7a 52%, #0b151f 100%)',
  ];

  function hashString(str) {
    let h = 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h = (h * 31 + s.charCodeAt(i)) | 0;
    }
    return Math.abs(h);
  }

  function getGameInitials(name) {
    const clean = String(name || 'JG')
      .replace(/[^a-zA-Z0-9\s]/g, ' ')
      .trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    if (!parts.length) return 'JG';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }

  function getStoreShortLabel(store) {
    const s = String(store || '').toLowerCase();
    if (s.includes('steam')) return 'STEAM';
    if (s.includes('epic')) return 'EPIC';
    if (s.includes('battle')) return 'BATTLE.NET';
    if (s.includes('xbox') || s.includes('microsoft')) return 'XBOX';
    return 'LOCAL';
  }

  window.PulsePages.games = {
    async render(root) {
      const A = window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let games = [];
      let activeStore = 'todos';
      let search = '';

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Jogos — Preparar e Jogar</h1>
            <p class="page-subtitle">Detecta seus jogos instalados e prepara RAM, GPU e prioridade com proteção automática para anti-cheats.</p>
          </div>
          <div class="page-actions">
            <button id="gamesRescanBtn" class="btn btn-ghost btn-sm" type="button">
              ${A.icon('refresh', 14)} Reescanear Bibliotecas
            </button>
            <button id="gamesAddExeBtn" class="btn btn-primary btn-sm" type="button">+ Adicionar jogo (.exe)</button>
          </div>
        </div>

        <div class="stack-md">
          <div class="card" style="padding:13px 16px;">
            <div class="row-wrap" style="justify-content:space-between;gap:10px;">
              <div id="gamesStoreTabs" class="tabs"></div>
              <div class="search-box" style="min-width:220px;">
                <span class="search-box-icon">${A.icons.search}</span>
                <input id="gamesSearchInput" class="input" type="text" placeholder="Buscar jogo..." />
              </div>
            </div>
          </div>

          <div id="gamesGridContainer">
            <div class="loading-box"><span class="spinner"></span><span>Procurando jogos instalados no PC...</span></div>
          </div>
        </div>
      `;

      function normStore(store) {
        const s = String(store || '').toLowerCase();
        if (s.includes('steam')) return 'steam';
        if (s.includes('epic')) return 'epic';
        if (s.includes('battle')) return 'battlenet';
        if (s.includes('xbox') || s.includes('microsoft')) return 'xbox';
        return 'custom';
      }

      function renderSkeleton() {
        const box = root.querySelector('#gamesGridContainer');
        if (!box) return;
        box.innerHTML = `<div class="game-poster-grid">${Array.from({ length: 6 })
          .map(
            () => `
            <div class="skeleton-card" style="padding:0;overflow:hidden;">
              <div class="skeleton-bar" style="width:100%;aspect-ratio:2/3;height:auto;border-radius:0;"></div>
              <div style="padding:10px 12px;display:flex;flex-direction:column;gap:8px;">
                <div class="skeleton-bar" style="width:75%;"></div>
                <div class="skeleton-bar" style="width:45%;height:10px;"></div>
              </div>
            </div>
          `
          )
          .join('')}</div>`;
      }

      function renderError(msg) {
        const box = root.querySelector('#gamesGridContainer');
        if (!box) return;
        box.innerHTML = `
          <div class="card empty-state">
            <div class="empty-state-title">Não foi possível listar jogos instalados</div>
            <p class="page-subtitle">${esc(msg || 'Erro inesperado.')}</p>
            <button id="gamesRetryBtn" class="btn btn-primary btn-sm" type="button" style="margin-top:10px;">Tentar novamente</button>
          </div>
        `;
        const retryBtn = box.querySelector('#gamesRetryBtn');
        if (retryBtn) retryBtn.addEventListener('click', () => loadGames(true));
      }

      async function loadGames(force = false) {
        const rescanBtn = root.querySelector('#gamesRescanBtn');
        if (rescanBtn) rescanBtn.disabled = true;
        renderTabs();
        renderSkeleton();
        try {
          const res = await window.pulse.listGames(force ? { force: true } : undefined);
          if (!alive) return;
          if (!res || !res.ok) {
            const errMsg = (res && res.error) || 'Falha ao escanear bibliotecas de jogos.';
            renderError(errMsg);
            A.toast(errMsg, 'error');
            return;
          }
          games = Array.isArray(res.data) ? res.data : [];
          renderTabs();
          renderGrid();
        } catch (err) {
          if (!alive) return;
          const errMsg = (err && err.message) || 'Erro inesperado ao carregar jogos.';
          renderError(errMsg);
          A.toast(errMsg, 'error');
        } finally {
          if (alive && rescanBtn) rescanBtn.disabled = false;
        }
      }

      function renderTabs() {
        const el = root.querySelector('#gamesStoreTabs');
        if (!el) return;
        el.innerHTML = STORES.map((st) => {
          const count =
            st.id === 'todos' ? games.length : games.filter((g) => normStore(g.store) === st.id).length;
          return `<button class="tab-btn ${activeStore === st.id ? 'active' : ''}" data-store="${esc(st.id)}" type="button">${esc(st.label)} <span style="opacity:.65;font-size:11px;">(${count})</span></button>`;
        }).join('');
        el.querySelectorAll('.tab-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            activeStore = btn.dataset.store;
            renderTabs();
            renderGrid();
          });
        });
      }

      function renderGrid() {
        const container = root.querySelector('#gamesGridContainer');
        if (!container) return;
        const q = search.trim().toLowerCase();
        const filtered = games.filter((g) => {
          if (activeStore !== 'todos' && normStore(g.store) !== activeStore) return false;
          if (q && !`${g.name || ''} ${g.store || ''} ${g.exePath || ''}`.toLowerCase().includes(q)) return false;
          return true;
        });

        if (!filtered.length) {
          container.innerHTML = `
            <div class="card empty-state">
              <div class="empty-state-title">Nenhum jogo encontrado nesta categoria</div>
              <p class="page-subtitle">Clique em <strong>+ Adicionar jogo (.exe)</strong> para cadastrar qualquer executável manualmente.</p>
            </div>
          `;
          return;
        }

        container.innerHTML = `<div class="game-poster-grid">${filtered
          .map((g) => {
            const stKey = normStore(g.store);
            const isCustom = stKey === 'custom' || g.custom;
            const storeLabel = getStoreShortLabel(g.store);
            const initials = getGameInitials(g.name);
            const grad = POSTER_GRADIENTS[hashString(g.key || g.name) % POSTER_GRADIENTS.length];
            const hasCover = typeof g.coverUrl === 'string' && g.coverUrl.length > 0;
            const cfg = g.settings || {};
            const activeCount = [
              cfg.highPerfGpu,
              cfg.classicFullscreen,
              cfg.freeRam,
              cfg.colorPreset,
              cfg.highPriority && !g.antiCheat,
              cfg.pCoresOnly && !g.antiCheat,
            ].filter(Boolean).length;

            const readyLabel =
              activeCount > 0
                ? `✓ ${activeCount} ajuste${activeCount === 1 ? '' : 's'}`
                : isCustom
                  ? '✓ Adicionado'
                  : '✓ Pronto';

            const statusHtml = g.antiCheat
              ? `<span style="font-size:11.5px;color:var(--badge-warn-fg);font-weight:600;" title="Anti-cheat detectado (${esc(g.antiCheat)}): o PulseControl nunca injeta nem altera prioridade/afinidade deste processo">🛡️ Anti-cheat</span>`
              : `<span style="font-size:11.5px;color:var(--badge-ok-fg);font-weight:600;" title="${activeCount} ajuste(s) configurado(s) para o lançamento">${readyLabel}</span>`;

            return `
              <article class="game-poster-card" data-game-key="${esc(g.key)}">
                <div class="game-poster-art" style="background:${grad};">
                  ${
                    hasCover
                      ? `<img class="game-poster-img" src="${esc(g.coverUrl)}" alt="${esc(g.name || 'Jogo')}" loading="lazy" />`
                      : ''
                  }
                  <div class="game-poster-fallback ${hasCover ? 'hidden' : ''}" style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;color:rgba(255,255,255,0.9);padding:12px;text-align:center;">
                    <span style="font-family:var(--font-display);font-size:34px;font-weight:800;letter-spacing:1px;line-height:1;opacity:0.92;">${esc(initials)}</span>
                    <span style="opacity:0.55;">${A.icon('gamepad', 22)}</span>
                  </div>
                  <div style="position:absolute;inset:0;background:linear-gradient(180deg, rgba(6,13,24,0.42) 0%, rgba(6,13,24,0) 36%, rgba(6,13,24,0.82) 100%);pointer-events:none;"></div>
                  <span style="position:absolute;top:9px;left:9px;padding:2px 7px;border-radius:5px;background:rgba(6,13,24,0.78);border:1px solid rgba(255,255,255,0.16);color:#eef4ff;font-family:var(--font-mono);font-size:10px;font-weight:700;letter-spacing:0.5px;">${esc(storeLabel)}</span>
                  ${
                    isCustom
                      ? `<button data-remove="${esc(g.key)}" type="button" title="Remover jogo da lista" aria-label="Remover jogo" style="position:absolute;top:8px;right:8px;width:24px;height:24px;border-radius:6px;border:1px solid rgba(255,255,255,0.18);background:rgba(6,13,24,0.78);color:#eef4ff;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font-size:11px;">✕</button>`
                      : ''
                  }
                </div>
                <div class="game-poster-body">
                  <h3 class="truncate" style="margin:0;font-size:13.5px;font-weight:700;color:var(--text-primary);line-height:1.3;" title="${esc(g.name || 'Jogo')}">${esc(g.name || 'Jogo')}</h3>
                  <div class="row-between" style="gap:6px;">
                    ${statusHtml}
                  </div>
                  <div class="row" style="gap:6px;margin-top:auto;padding-top:4px;">
                    <button class="btn btn-primary btn-sm" style="flex:1;padding:0 10px;justify-content:center;gap:5px;" data-launch="${esc(g.key)}" type="button">
                      ${A.icon('play', 12)} Preparar e jogar
                    </button>
                    <button class="btn btn-ghost btn-sm" style="width:32px;padding:0;justify-content:center;flex-shrink:0;" data-cfg="${esc(g.key)}" type="button" title="Configurar ajustes do jogo" aria-label="Configurar ${esc(g.name || 'jogo')}">
                      ${A.icon('settings', 15)}
                    </button>
                  </div>
                </div>
              </article>
            `;
          })
          .join('')}</div>`;

        // CSP-safe fallback when local cover image fails to load
        container.querySelectorAll('.game-poster-img').forEach((img) => {
          img.addEventListener('error', () => {
            img.classList.add('hidden');
            const fallback = img.parentElement && img.parentElement.querySelector('.game-poster-fallback');
            if (fallback) fallback.classList.remove('hidden');
          });
        });

        container.querySelectorAll('[data-launch]').forEach((btn) => {
          btn.addEventListener('click', () => handleLaunch(btn.dataset.launch));
        });
        container.querySelectorAll('[data-cfg]').forEach((btn) => {
          btn.addEventListener('click', () => openSettingsModal(btn.dataset.cfg));
        });
        container.querySelectorAll('[data-remove]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            handleRemoveCustom(btn.dataset.remove);
          });
        });
      }

      async function handleAddCustom() {
        const pick = await window.pulse.pickExeDialog();
        if (!alive || !pick || !pick.ok || !pick.data || pick.data.canceled || !pick.data.filePath) return;
        const exePath = pick.data.filePath;
        const defaultName = exePath.split(/[/\\]/).pop().replace(/\.exe$/i, '');

        A.openInfoModal({
          title: 'Adicionar Jogo Personalizado',
          subtitle: exePath,
          bodyHtml: `
            <div class="stack-sm">
              <label class="metric-sub">Nome de exibição</label>
              <input id="customGameNameInput" class="input" type="text" value="${esc(defaultName)}" maxlength="80" />
            </div>
          `,
          footerHtml: `
            <button class="btn btn-ghost" data-close-modal="1" type="button">Cancelar</button>
            <button id="confirmAddGameBtn" class="btn btn-primary" type="button">Adicionar Jogo</button>
          `,
          onMount({ bodyEl, footerEl, close }) {
            const addBtn = footerEl.querySelector('#confirmAddGameBtn');
            addBtn.addEventListener('click', async () => {
              const name = bodyEl.querySelector('#customGameNameInput').value.trim() || defaultName;
              addBtn.disabled = true;
              try {
                const res = await window.pulse.addCustomGame(exePath, name);
                if (!alive) return;
                if (res && res.ok) {
                  A.toast(`"${name}" adicionado à biblioteca!`, 'success');
                  close();
                  await loadGames();
                } else {
                  A.toast(res?.error || 'Erro ao adicionar jogo.', 'error');
                }
              } catch (err) {
                if (alive) A.toast((err && err.message) || 'Erro inesperado ao adicionar jogo.', 'error');
              } finally {
                if (alive && addBtn) addBtn.disabled = false;
              }
            });
          },
        });
      }

      async function handleRemoveCustom(key) {
        const g = games.find((x) => x.key === key);
        const ok = await A.confirmModal({
          title: `Remover "${g ? g.name : 'jogo'}"?`,
          body: 'Remove apenas da lista do PulseControl; nenhum arquivo do jogo será apagado.',
          confirmText: 'Remover',
          danger: true,
        });
        if (!ok || !alive) return;
        const res = await window.pulse.removeCustomGame(key);
        if (!alive) return;
        if (res && res.ok) {
          A.toast('Jogo removido da lista.', 'info');
          await loadGames();
        } else {
          A.toast(res?.error || 'Erro ao remover jogo.', 'error');
        }
      }

      function openSettingsModal(key) {
        const g = games.find((x) => x.key === key);
        if (!g) return;
        const cfg = g.settings || {};
        const protectedAc = !!g.antiCheat;

        A.openInfoModal({
          title: `Configurar: ${g.name}`,
          subtitle: protectedAc
            ? `Anti-cheat detectado (${g.antiCheat}): opções que tocam no processo ficam bloqueadas por segurança.`
            : 'Personalize o que o PulseControl prepara antes de iniciar este jogo.',
          bodyHtml: `
            <div class="stack-md">
              ${
                protectedAc
                  ? `<div class="callout callout-amber">
                      <strong>Modo Seguro Anti-cheat (${esc(g.antiCheat)}):</strong> Prioridade de CPU e afinidade de núcleos (P-Cores) permanecem desativadas para garantir 100% de compatibilidade.
                    </div>`
                  : ''
              }
              <label class="row-between card" style="padding:12px;">
                <div>
                  <div style="font-weight:600;">GPU Alto Desempenho</div>
                  <div class="metric-sub">Registra o executável para usar a GPU dedicada no Windows</div>
                </div>
                <span class="switch"><input id="gOptGpu" type="checkbox" ${cfg.highPerfGpu !== false ? 'checked' : ''} /><span class="switch-slider"></span></span>
              </label>

              <label class="row-between card" style="padding:12px;">
                <div>
                  <div style="font-weight:600;">Tela Cheia Clássica</div>
                  <div class="metric-sub">Evita camadas extras do Windows em tela cheia para reduzir atraso visual em jogos</div>
                </div>
                <span class="switch"><input id="gOptFs" type="checkbox" ${cfg.classicFullscreen ? 'checked' : ''} /><span class="switch-slider"></span></span>
              </label>

              <label class="row-between card" style="padding:12px;">
                <div>
                  <div style="font-weight:600;">Liberar Memória RAM antes de abrir</div>
                  <div class="metric-sub">Reduz Working Set e cache ocioso antes do lançamento</div>
                </div>
                <span class="switch"><input id="gOptRam" type="checkbox" ${cfg.freeRam !== false ? 'checked' : ''} /><span class="switch-slider"></span></span>
              </label>

              <label class="row-between card" style="padding:12px;">
                <div>
                  <div style="font-weight:600;">Cores da tela ao abrir o jogo</div>
                  <div class="metric-sub">Aplica um perfil de cor automaticamente no monitor (seguro com anti-cheat)</div>
                </div>
                <select id="gOptColor" class="select-input" style="max-width:170px;">
                  <option value="" ${!cfg.colorPreset ? 'selected' : ''}>Padrão do PC</option>
                  <option value="gamer" ${cfg.colorPreset === 'gamer' ? 'selected' : ''}>Gamer Vivo</option>
                  <option value="sharp" ${cfg.colorPreset === 'sharp' ? 'selected' : ''}>Foco &amp; Nitidez</option>
                  <option value="cinema" ${cfg.colorPreset === 'cinema' ? 'selected' : ''}>Cinema</option>
                  <option value="night" ${cfg.colorPreset === 'night' ? 'selected' : ''}>Conforto Noturno</option>
                </select>
              </label>

              <label class="row-between card" style="padding:12px;opacity:${protectedAc ? '0.55' : '1'};">
                <div>
                  <div style="font-weight:600;">Prioridade Alta do Processo</div>
                  <div class="metric-sub">${protectedAc ? 'Bloqueado automaticamente por anti-cheat' : 'Define prioridade Alta ao processo do jogo após iniciar'}</div>
                </div>
                <span class="switch"><input id="gOptPrio" type="checkbox" ${cfg.highPriority && !protectedAc ? 'checked' : ''} ${protectedAc ? 'disabled' : ''} /><span class="switch-slider"></span></span>
              </label>

              <label class="row-between card" style="padding:12px;opacity:${protectedAc ? '0.55' : '1'};">
                <div>
                  <div style="font-weight:600;">Restringir a P-Cores (CPUs híbridas)</div>
                  <div class="metric-sub">${protectedAc ? 'Bloqueado automaticamente por anti-cheat' : 'Prioriza núcleos de desempenho (P-Cores) quando aplicável'}</div>
                </div>
                <span class="switch"><input id="gOptPcores" type="checkbox" ${cfg.pCoresOnly && !protectedAc ? 'checked' : ''} ${protectedAc ? 'disabled' : ''} /><span class="switch-slider"></span></span>
              </label>
            </div>
          `,
          footerHtml: `
            <button class="btn btn-ghost" data-close-modal="1" type="button">Cancelar</button>
            <button id="saveGameCfgBtn" class="btn btn-primary" type="button">Salvar Configurações</button>
          `,
          onMount({ bodyEl, footerEl, close }) {
            const saveBtn = footerEl.querySelector('#saveGameCfgBtn');
            saveBtn.addEventListener('click', async () => {
              const nextCfg = {
                highPerfGpu: bodyEl.querySelector('#gOptGpu').checked,
                classicFullscreen: bodyEl.querySelector('#gOptFs').checked,
                freeRam: bodyEl.querySelector('#gOptRam').checked,
                colorPreset: bodyEl.querySelector('#gOptColor').value || null,
                highPriority: protectedAc ? false : bodyEl.querySelector('#gOptPrio').checked,
                pCoresOnly: protectedAc ? false : bodyEl.querySelector('#gOptPcores').checked,
              };
              saveBtn.disabled = true;
              try {
                const res = await window.pulse.setGameSettings(key, nextCfg);
                if (!alive) return;
                if (res && res.ok) {
                  A.toast('Configurações do jogo salvas!', 'success');
                  close();
                  await loadGames();
                } else {
                  A.toast(res?.error || 'Erro ao salvar configurações.', 'error');
                }
              } catch (err) {
                if (alive) A.toast((err && err.message) || 'Erro inesperado ao salvar configurações.', 'error');
              } finally {
                if (alive && saveBtn) saveBtn.disabled = false;
              }
            });
          },
        });
      }

      async function handleLaunch(key) {
        const g = games.find((x) => x.key === key);
        if (!g) return;
        await A.runTask({
          title: `Preparar e Jogar: ${g.name}`,
          subtitle: g.antiCheat
            ? `Protegido por ${g.antiCheat} — apenas preparos seguros externos serão aplicados`
            : 'Preparando ambiente otimizado e iniciando jogo...',
          dryRun: false,
          executor: (taskId) => window.pulse.launchGame(key, g.settings || {}, taskId),
        });
      }

      root.querySelector('#gamesAddExeBtn').addEventListener('click', handleAddCustom);
      root.querySelector('#gamesRescanBtn').addEventListener('click', () => loadGames(true));
      root.querySelector('#gamesSearchInput').addEventListener('input', (e) => {
        search = e.target.value || '';
        renderGrid();
      });

      loadGames(false);

      return () => {
        alive = false;
      };
    },
  };
})();
