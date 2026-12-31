(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  // =========================================================================
  // Shared Tweak Card v2 Component & Device Classifier (reused across pages)
  // =========================================================================

  const MOUSE_REGEX = /mouse|pointer|accel|markc|cursor/i;
  const KEYBOARD_REGEX = /keyboard|sticky_keys|filter_keys|toggle_keys|alt_shift|accessibility_hotkeys|narrator|key_repeat|typematic/i;
  const GPU_REGEX = /hags|gpu|mpo|nvidia|amd|refresh_rate|fullscreen_opt|fso|shader|vram|game_dvr|game_bar|hardware_accel|directx|dxgi/i;
  const AI_REGEX = /copilot|recall|click_to_do|paint_ai|notepad_ai|edge_ai|windows_ai|_ai$/i;

  function classifyDeviceGroup(tweak) {
    if (!tweak) return 'windows';
    if (tweak.deviceGroup) {
      const g = String(tweak.deviceGroup).toLowerCase().trim();
      if (['windows', 'mouse', 'keyboard', 'gpu', 'ai', 'privacy'].includes(g)) return g;
    }
    const id = String(tweak.id || '');
    const cat = String(tweak.category || 'geral').toLowerCase();
    if (cat === 'ia' || AI_REGEX.test(id)) return 'ai';
    if (cat === 'privacidade') return 'privacy';
    if (MOUSE_REGEX.test(id)) return 'mouse';
    if (KEYBOARD_REGEX.test(id)) return 'keyboard';
    if (GPU_REGEX.test(id)) return 'gpu';
    return 'windows';
  }

  function formatOpSummary(op) {
    if (!op || typeof op !== 'object') return String(op || '');
    if (op.type === 'reg') {
      return `Registro: ${op.hive || ''}\\${op.subkey || ''} → ${op.name || '(Padrão)'} = ${op.value === null ? '(remover)' : op.value}`;
    }
    if (op.type === 'regKey') {
      return `Chave de Registro (${op.mode === 'delete' ? 'remover' : 'criar'}): ${op.hive || ''}\\${op.subkey || ''}`;
    }
    if (op.type === 'service') {
      return `Serviço: ${op.name} → ${op.startType || 'alterar'}${op.stop ? ' (parar)' : ''}`;
    }
    if (op.type === 'powerPlan') {
      return `Plano de Energia: criar/ativar "${op.name || 'PulseControl'}"`;
    }
    if (op.type === 'power') {
      return `Energia (powercfg): ${op.setting} → AC=${op.acValue}${op.dcValue !== undefined ? `, DC=${op.dcValue}` : ''}`;
    }
    if (op.type === 'schedTasks') {
      const count = Array.isArray(op.tasks) ? op.tasks.length : 0;
      return `Tarefas agendadas (${op.state === 'disabled' ? 'desativar' : 'ativar'}): ${count} tarefa(s)`;
    }
    if (op.type === 'cmd') {
      return `PowerShell: ${op.summary || op.applyPs || 'comando nativo'}`;
    }
    if (op.type === 'feature') {
      return `Recurso opcional do Windows: ${op.name} → ${op.state}`;
    }
    if (op.type === 'capability') {
      return `Capability do Windows: ${op.name} → ${op.state}`;
    }
    if (op.type === 'jsonKey') {
      return `JSON ${op.filePath} [${(op.keyPath || []).join('.')}] = ${JSON.stringify(op.value)}`;
    }
    if (op.type === 'bootName') {
      return `BCD Boot: descrição → "${op.description}"`;
    }
    if (op.type === 'refreshRate') {
      return 'Monitores: aplicar maior taxa de atualização (Hz) suportada';
    }
    return op.description || op.summary || op.type || JSON.stringify(op);
  }

  function getIconAndTile(tweak) {
    const group = classifyDeviceGroup(tweak);
    const cat = String(tweak.category || 'geral').toLowerCase();
    const id = String(tweak.id || '');

    if (tweak.icon) {
      const tileMap = {
        mouse: 'tile-emerald',
        keyboard: 'tile-amber',
        gpu: 'tile-indigo',
        ai: 'tile-indigo',
        privacy: 'tile-amber',
        windows: 'tile-blue',
      };
      return { iconName: tweak.icon, tileClass: tileMap[group] || 'tile-blue' };
    }

    if (group === 'mouse') return { iconName: 'mouse', tileClass: 'tile-emerald' };
    if (group === 'keyboard') return { iconName: 'keyboard', tileClass: 'tile-amber' };
    if (group === 'gpu') return { iconName: 'gpu', tileClass: 'tile-indigo' };
    if (group === 'ai') return { iconName: 'sparkle', tileClass: 'tile-indigo' };
    if (group === 'privacy') return { iconName: 'lock', tileClass: 'tile-amber' };

    if (cat === 'rede' || /network|tcp|dns|wifi|nagle|ipv4|delivery/i.test(id)) {
      return { iconName: 'network', tileClass: 'tile-indigo' };
    }
    if (cat === 'jogos' || /game|mmcss|fps|latency/i.test(id)) {
      return { iconName: 'gamepad', tileClass: 'tile-emerald' };
    }
    if (cat === 'aparencia' || /explorer|taskbar|menu|widget|visual|anim|dark|file_ext|context/i.test(id)) {
      return { iconName: 'eye', tileClass: 'tile-amber' };
    }
    if (/power|core_parking|pcie|cpu|priority|boost/i.test(id)) {
      return { iconName: 'bolt', tileClass: 'tile-blue' };
    }
    if (/ram|memory|pagefile|sysmain|prefetch/i.test(id)) {
      return { iconName: 'ram', tileClass: 'tile-blue' };
    }
    if (/storage|disk|hiber|ntfs|trim|search|temp/i.test(id)) {
      return { iconName: 'disk', tileClass: 'tile-slate' };
    }
    if (/notif|tip|toast|banner/i.test(id)) {
      return { iconName: 'bell', tileClass: 'tile-amber' };
    }
    if (/sound|audio|volume/i.test(id)) {
      return { iconName: 'volume', tileClass: 'tile-slate' };
    }
    return { iconName: 'tweaks', tileClass: 'tile-blue' };
  }

  function buildAppliedByPulseSet(historyEntries) {
    const set = new Set();
    if (!Array.isArray(historyEntries)) return set;
    for (const entry of historyEntries) {
      if (entry && !entry.undone && entry.tweakId) {
        set.add(entry.tweakId);
      }
    }
    return set;
  }

  function renderDetailsHtml(tweak, esc) {
    const improves =
      tweak.benefit ||
      tweak.benefits ||
      tweak.whatImproves ||
      tweak.description ||
      'Melhora a resposta e eficiência do Windows.';
    const loses =
      tweak.tradeoff ||
      tweak.tradeoffs ||
      tweak.whatYouLose ||
      (tweak.caution
        ? tweak.cautionText || 'Altera um comportamento padrão do Windows; revise antes de ativar.'
        : 'Nenhum impacto negativo relevante para a maioria dos usuários.');
    const cautionNote =
      tweak.caution && (tweak.cautionText || typeof tweak.caution === 'string')
        ? typeof tweak.caution === 'string'
          ? tweak.caution
          : tweak.cautionText
        : null;

    const actionsList = Array.isArray(tweak.actions) ? tweak.actions : Array.isArray(tweak.ops) ? tweak.ops : [];
    const actionsHtml = actionsList.length
      ? actionsList.map((op) => `<li class="mono" style="font-size:11.2px;">${esc(formatOpSummary(op))}</li>`).join('')
      : '<li style="font-size:11.8px;color:var(--text-secondary);">Ajuste nativo gerenciado pelo motor local do PulseControl.</li>';

    return `
      <div class="tweak-card-v2-details">
        <div class="tweak-detail-grid">
          <div>
            <div class="tweak-detail-label" style="color:var(--status-ok);">O que melhora</div>
            <div style="color:var(--text-primary);line-height:1.45;">${esc(improves)}</div>
          </div>
          <div>
            <div class="tweak-detail-label" style="color:var(--text-muted);">O que você perde</div>
            <div style="color:var(--text-secondary);line-height:1.45;">${esc(loses)}</div>
          </div>
        </div>
        ${
          cautionNote
            ? `<div class="callout callout-amber" style="padding:8px 10px;font-size:12px;">
                <strong>Atenção:</strong> ${esc(cautionNote)}
              </div>`
            : ''
        }
        <div>
          <div class="tweak-detail-label" style="color:var(--text-muted);">Alterações técnicas no Windows</div>
          <ul class="bullet-list" style="margin:0;padding-left:16px;">${actionsHtml}</ul>
        </div>
      </div>
    `;
  }

  function renderCard(tweak, ctx = {}) {
    const A = window.PulseUI || window.PulseApp;
    const esc = A.escapeHtml;
    const isApplied = !!ctx.isApplied;
    const byPulse = !!ctx.byPulse;
    const isBusy = !!ctx.isBusy;
    const isPending = !!ctx.isPending;
    const isExpanded = !!ctx.isExpanded;

    const { iconName, tileClass } = getIconAndTile(tweak);
    const iconSvg = typeof A.icon === 'function' ? A.icon(iconName, 17) : '';
    const desc = tweak.benefit || tweak.description || tweak.summary || '';

    let dotClass = 'dot-off';
    let statusLabel = 'Desligado';
    if (isBusy) {
      dotClass = 'dot-busy';
      statusLabel = 'Aplicando...';
    } else if (isPending) {
      dotClass = 'dot-busy';
      statusLabel = 'Verificando estado...';
    } else if (isApplied) {
      dotClass = 'dot-ok';
      statusLabel = byPulse ? 'Ativo · pelo PulseControl' : 'Ativo · já estava ativo';
    }

    const badges = [];
    if (tweak.recommended && !tweak.caution) {
      badges.push('<span class="badge badge-rec">★ Recomendado</span>');
    }
    if (tweak.caution) {
      badges.push('<span class="badge badge-warn">Atenção</span>');
    }
    if (tweak.reboot || tweak.requiresReboot) {
      badges.push('<span class="badge badge-muted">Requer reinício</span>');
    }
    if (tweak.antiCheat || tweak.anticheat) {
      badges.push('<span class="badge badge-err">Anti-cheat</span>');
    }

    return `
      <article class="tweak-card-v2 ${isApplied ? 'is-active' : ''}" data-card="${esc(tweak.id)}">
        <div class="tweak-card-v2-main">
          <div class="tweak-card-v2-top">
            <div class="tweak-card-v2-ident">
              <span class="tweak-icon-tile ${tileClass}">${iconSvg}</span>
              <div class="tweak-card-v2-title-wrap">
                <div class="tweak-card-v2-title-row">
                  <span class="tweak-card-v2-title">${esc(tweak.title || tweak.name || tweak.id)}</span>
                  ${badges.join('')}
                </div>
                <div class="tweak-card-v2-desc">${esc(desc)}</div>
              </div>
            </div>
            <div class="tweak-card-v2-control">
              <label class="switch" title="${isApplied ? 'Desligar ajuste' : 'Ativar ajuste'}">
                <input type="checkbox" data-toggle="${esc(tweak.id)}" ${isApplied ? 'checked' : ''} ${isBusy || isPending ? 'disabled' : ''} />
                <span class="switch-slider"></span>
              </label>
            </div>
          </div>

          ${isBusy ? '<div class="tweak-card-v2-progress"><div class="tweak-card-v2-progress-bar"></div></div>' : ''}

          <div class="tweak-card-v2-foot">
            <span class="tweak-status-row">
              <span class="tweak-status-dot ${dotClass}"></span>
              <span class="truncate">${esc(statusLabel)}</span>
            </span>
            <button class="tweak-more-btn" data-expand="${esc(tweak.id)}" type="button">
              ${isExpanded ? 'Ocultar ▴' : 'Saiba mais ▾'}
            </button>
          </div>
        </div>
        ${isExpanded ? renderDetailsHtml(tweak, esc) : ''}
      </article>
    `;
  }

  function wireContainer(container, { onToggle, onExpand }) {
    if (!container) return;
    container.querySelectorAll('input[data-toggle]').forEach((input) => {
      input.addEventListener('change', () => {
        if (typeof onToggle === 'function') {
          onToggle(input.dataset.toggle, !!input.checked);
        }
      });
    });
    container.querySelectorAll('button[data-expand]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (typeof onExpand === 'function') {
          onExpand(btn.dataset.expand);
        }
      });
    });
  }

  async function applySingleToggle({ tweak, wantEnable, busyIds, states, appliedByPulse, onUpdate, isAlive }) {
    const A = window.PulseUI || window.PulseApp;
    const id = tweak.id;
    if (busyIds.has(id)) return;
    const title = tweak.title || tweak.name || id;
    const dryRun =
      typeof A.isDryRun === 'function' ? A.isDryRun() : !!(A.state && A.state.settings && A.state.settings.dryRun);

    busyIds.add(id);
    if (typeof onUpdate === 'function') onUpdate();

    try {
      const res = wantEnable
        ? await window.pulse.applyTweaks({ ids: [id], dryRun, createRestorePoint: false })
        : await window.pulse.revertTweaks({ ids: [id], dryRun });

      if (typeof isAlive === 'function' && !isAlive()) return;

      const ok = !!(res && res.ok !== false && (!res.data || res.data.ok !== false));
      if (ok) {
        if (!dryRun) {
          states[id] = wantEnable;
          if (wantEnable) appliedByPulse.add(id);
          else appliedByPulse.delete(id);

          // Quiet background sync with real Windows state & history
          Promise.all([window.pulse.getTweaksStates(), window.pulse.listHistory()]).then(([stRes, histRes]) => {
            if (typeof isAlive === 'function' && !isAlive()) return;
            if (stRes && stRes.ok && stRes.data && stRes.data.states) {
              Object.assign(states, stRes.data.states);
            }
            if (histRes && histRes.ok && Array.isArray(histRes.data)) {
              appliedByPulse.clear();
              buildAppliedByPulseSet(histRes.data).forEach((x) => appliedByPulse.add(x));
            }
            if (typeof onUpdate === 'function') onUpdate();
          });
        }
        A.toast(
          dryRun
            ? `[Simulação] ${wantEnable ? 'Ativação' : 'Reversão'} de "${title}" simulada.`
            : wantEnable
              ? `"${title}" ativado.`
              : `"${title}" restaurado para o padrão.`,
          'success'
        );
      } else {
        const errMsg = (res && (res.error || (res.data && res.data.error))) || 'Não foi possível alterar este ajuste.';
        A.toast(errMsg, 'error');
      }
    } catch (err) {
      if (!isAlive || isAlive()) {
        A.toast((err && err.message) || 'Erro ao aplicar ajuste.', 'error');
      }
    } finally {
      busyIds.delete(id);
      if (!isAlive || isAlive()) {
        if (typeof onUpdate === 'function') onUpdate();
      }
    }
  }

  window.PulseTweakCard = {
    classifyDeviceGroup,
    formatOpSummary,
    getIconAndTile,
    buildAppliedByPulseSet,
    renderCard,
    wireContainer,
    applySingleToggle,
  };

  // =========================================================================
  // Windows Tweaks Page (PickTiles 2×5 + 3-Col TweakCard Grid)
  // =========================================================================

  const PICK_TILES = [
    { id: 'all', label: 'Todos', icon: 'tweaks', tileClass: 'tile-blue' },
    { id: 'recommended', label: 'Recomendados', icon: 'sparkle', tileClass: 'tile-emerald' },
    { id: 'active', label: 'Ativos', icon: 'check', tileClass: 'tile-emerald' },
    { id: 'desempenho', label: 'Desempenho', icon: 'bolt', tileClass: 'tile-blue' },
    { id: 'jogos', label: 'Jogos', icon: 'gamepad', tileClass: 'tile-emerald' },
    { id: 'rede', label: 'Rede', icon: 'network', tileClass: 'tile-indigo' },
    { id: 'privacidade', label: 'Privacidade', icon: 'lock', tileClass: 'tile-amber' },
    { id: 'aparencia', label: 'Aparência', icon: 'eye', tileClass: 'tile-amber' },
    { id: 'ia', label: 'IA', icon: 'sparkle', tileClass: 'tile-indigo' },
    { id: 'geral', label: 'Geral', icon: 'settings', tileClass: 'tile-slate' },
  ];

  const VISUAL_REGEX = /explorer|taskbar|widgets|teams_chat|notifications_tips|visual|anim|context|file_ext|hidden|dark|lockscreen|bing|spotlight/i;
  const NETWORK_REGEX = /network|tcp|nagle|wifi|ipv4|dns|delivery_optimization|throttling|qos|smb/i;

  function getTweaksForTile(tileId, windowsTweaks, allTweaks, states) {
    if (tileId === 'all') return windowsTweaks;
    if (tileId === 'recommended') return windowsTweaks.filter((t) => t.recommended && !t.caution);
    if (tileId === 'active') return allTweaks.filter((t) => states[t.id] === true);
    if (tileId === 'privacidade') return allTweaks.filter((t) => classifyDeviceGroup(t) === 'privacy');
    if (tileId === 'ia') return allTweaks.filter((t) => classifyDeviceGroup(t) === 'ai');
    if (tileId === 'desempenho') return windowsTweaks.filter((t) => String(t.category || '').toLowerCase() === 'desempenho');
    if (tileId === 'jogos') return windowsTweaks.filter((t) => String(t.category || '').toLowerCase() === 'jogos');
    if (tileId === 'rede') {
      return windowsTweaks.filter(
        (t) => String(t.category || '').toLowerCase() === 'rede' || NETWORK_REGEX.test(String(t.id || ''))
      );
    }
    if (tileId === 'aparencia') {
      return windowsTweaks.filter(
        (t) => String(t.category || '').toLowerCase() === 'aparencia' || VISUAL_REGEX.test(String(t.id || ''))
      );
    }
    if (tileId === 'geral') {
      return windowsTweaks.filter((t) => {
        const cat = String(t.category || 'geral').toLowerCase();
        return !['desempenho', 'jogos', 'rede', 'aparencia'].includes(cat);
      });
    }
    return windowsTweaks;
  }

  const SUBGROUPS = [
    { id: 'energia_cpu', title: 'Desempenho, CPU & Energia', icon: 'bolt' },
    { id: 'jogos_sistema', title: 'Jogos & Resposta do Sistema', icon: 'gamepad' },
    { id: 'rede', title: 'Rede & Internet', icon: 'network' },
    { id: 'visual', title: 'Visual & Explorer', icon: 'eye' },
    { id: 'privacidade', title: 'Privacidade & Telemetria', icon: 'lock' },
    { id: 'ia', title: 'Recursos de IA do Windows', icon: 'sparkle' },
    { id: 'sistema', title: 'Sistema, Espaço & Geral', icon: 'tweaks' },
  ];

  function getWindowsSubgroup(tweak) {
    const group = classifyDeviceGroup(tweak);
    if (group === 'privacy') return 'privacidade';
    if (group === 'ai') return 'ia';
    const cat = String(tweak.category || 'geral').toLowerCase();
    const id = String(tweak.id || '');
    if (cat === 'rede' || NETWORK_REGEX.test(id)) return 'rede';
    if (cat === 'aparencia' || VISUAL_REGEX.test(id)) return 'visual';
    if (cat === 'jogos') return 'jogos_sistema';
    if (cat === 'desempenho') return 'energia_cpu';
    return 'sistema';
  }

  const CATEGORY_TO_TILE = {
    todos: 'all',
    all: 'all',
    recomendados: 'recommended',
    recommended: 'recommended',
    ativos: 'active',
    active: 'active',
    desempenho: 'desempenho',
    stutter: 'desempenho',
    jogos: 'jogos',
    fps: 'jogos',
    rede: 'rede',
    network: 'rede',
    privacidade: 'privacidade',
    privacy: 'privacidade',
    aparencia: 'aparencia',
    visual: 'aparencia',
    ia: 'ia',
    ai: 'ia',
    geral: 'geral',
    espaco: 'geral',
    space: 'geral',
  };

  window.PulsePages.tweaks = {
    async render(root, opts = {}) {
      const A = window.PulseUI || window.PulseApp;
      const esc = A.escapeHtml;
      const isDryRun = () =>
        typeof A.isDryRun === 'function' ? A.isDryRun() : !!(A.state && A.state.settings && A.state.settings.dryRun);
      const confirmAction = (cOpts) =>
        typeof A.confirm === 'function' ? A.confirm(cOpts) : A.confirmModal(cOpts);
      const searchIcon = typeof A.icon === 'function' ? A.icon('search', 15) : '';

      const initialCatRaw =
        (opts && opts.category) ||
        (A.state && A.state.tweaksInitialCategory) ||
        '';
      if (A.state && A.state.tweaksInitialCategory) {
        A.state.tweaksInitialCategory = null;
      }
      const mappedTile = CATEGORY_TO_TILE[String(initialCatRaw).toLowerCase()] || 'all';

      let alive = true;
      let allTweaks = [];
      let windowsTweaks = [];
      let states = {};
      let statesLoading = true;
      let appliedByPulse = new Set();
      let activeTile = mappedTile;
      let searchQuery = '';
      const busyIds = new Set();
      const expandedIds = new Set();

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Otimizar Windows</h1>
            <p class="page-subtitle">Ligue apenas o que faz sentido para o seu PC. Cada alteração é 100% local e reversível.</p>
          </div>
          <div class="page-actions">
            <div class="search-box" style="min-width:220px;">
              <span class="search-box-icon">${searchIcon}</span>
              <input id="twSearchInput" class="input" type="text" placeholder="Buscar ajuste do Windows..." />
            </div>
            <button id="twRefreshBtn" class="btn btn-ghost btn-sm" type="button">
              ${typeof A.icon === 'function' ? A.icon('refresh', 14) : ''} Reanalisar
            </button>
          </div>
        </div>

        <div class="stack-md">
          <div id="twHeroMount"></div>

          <!-- 2x5 Category PickTiles Grid -->
          <div id="twPickTilesMount" class="pick-tiles-grid"></div>

          <div id="twListContainer">
            <div class="loading-box"><span class="spinner"></span><span>Carregando ajustes do Windows...</span></div>
          </div>
        </div>
      `;

      async function loadData(force = false) {
        const refreshBtn = root.querySelector('#twRefreshBtn');
        if (refreshBtn) refreshBtn.disabled = true;
        statesLoading = true;
        try {
          // Stage 1: Instant catalog paint (< 20ms)
          if (!allTweaks.length) {
            const catRes = await window.pulse.getTweaksCatalog();
            if (!alive) return;
            if (catRes && catRes.ok && catRes.data) {
              allTweaks = Array.isArray(catRes.data.tweaks) ? catRes.data.tweaks : [];
              windowsTweaks = allTweaks.filter((t) => classifyDeviceGroup(t) === 'windows');
            }
            renderHero();
            renderPickTiles();
            renderList();
          } else {
            renderHero();
          }

          // Stage 2: Hydrate Windows states & history asynchronously
          const [stRes, histRes] = await Promise.all([
            window.pulse.getTweaksStates(force ? { force: true } : undefined),
            window.pulse.listHistory(),
          ]);
          if (!alive) return;
          statesLoading = false;

          if (stRes && stRes.ok && stRes.data && stRes.data.states) {
            states = { ...stRes.data.states };
          }
          if (histRes && histRes.ok && Array.isArray(histRes.data)) {
            appliedByPulse = buildAppliedByPulseSet(histRes.data);
          }

          renderHero();
          renderPickTiles();
          renderList();
        } catch (err) {
          statesLoading = false;
          if (alive) {
            A.toast((err && err.message) || 'Erro inesperado ao carregar ajustes.', 'error');
            renderHero();
            renderList();
          }
        } finally {
          if (alive && refreshBtn) refreshBtn.disabled = false;
        }
      }

      function getMissingRecommendedIds() {
        return windowsTweaks
          .filter((t) => t.recommended && !t.caution && states[t.id] !== true)
          .map((t) => t.id);
      }

      function renderHero() {
        const mount = root.querySelector('#twHeroMount');
        if (!mount) return;

        const recList = windowsTweaks.filter((t) => t.recommended && !t.caution);
        const recActive = recList.filter((t) => states[t.id] === true).length;
        const totalActive = windowsTweaks.filter((t) => states[t.id] === true).length;
        const pct = recList.length > 0 ? Math.round((recActive / recList.length) * 100) : 0;
        const missing = getMissingRecommendedIds();

        const heroHeadline =
          missing.length === 0 && recList.length > 0
            ? 'Seu Windows está otimizado!'
            : `${recActive} de ${recList.length} ajustes recomendados ativos`;

        const heroSub =
          missing.length === 0 && recList.length > 0
            ? 'Todos os ajustes seguros e recomendados do Windows já estão ligados.'
            : 'Clique em "Aplicar recomendados" para ativar de uma vez as melhorias mais seguras para o dia a dia e jogos.';

        mount.innerHTML = `
          <div class="tweaks-hero-card">
            <div class="tweaks-hero-left">
              ${A.renderScoreRing(pct, 'Windows', 104)}
              <div class="tweaks-hero-info">
                <h2 class="tweaks-hero-title">${esc(heroHeadline)}</h2>
                <p class="tweaks-hero-sub">${esc(heroSub)}</p>
                <div class="tweaks-hero-stats">
                  ${
                    statesLoading
                      ? '<span class="badge badge-muted">Verificando estados...</span>'
                      : `<span class="badge badge-ok tabular">${totalActive} ativo${totalActive === 1 ? '' : 's'} no Windows</span>`
                  }
                  <span class="badge badge-muted tabular">${windowsTweaks.length} disponíveis</span>
                </div>
              </div>
            </div>

            <div class="tweaks-hero-right">
              <div class="tweaks-hero-actions">
                <button id="twApplyRecBtn" class="btn btn-primary btn-sm" type="button" ${missing.length === 0 || statesLoading ? 'disabled' : ''}>
                  ${
                    statesLoading
                      ? 'Verificando...'
                      : missing.length === 0
                        ? 'Recomendados ativos ✓'
                        : isDryRun()
                          ? `Simular recomendados (${missing.length})`
                          : `Aplicar recomendados (${missing.length})`
                  }
                </button>
              </div>
              <div class="tweaks-save-profile-row">
                <input id="twProfileNameInput" class="input" type="text" maxlength="40" placeholder="Nome do perfil..." />
                <button id="twSaveProfileBtn" class="btn btn-ghost btn-sm" type="button" title="Salvar todos os ajustes atualmente ativos como um perfil reutilizável">
                  Salvar ativos como perfil
                </button>
              </div>
            </div>
          </div>
        `;

        const applyRecBtn = mount.querySelector('#twApplyRecBtn');
        if (applyRecBtn) {
          applyRecBtn.addEventListener('click', handleApplyRecommended);
        }

        const saveBtn = mount.querySelector('#twSaveProfileBtn');
        const nameInput = mount.querySelector('#twProfileNameInput');
        if (saveBtn && nameInput) {
          saveBtn.addEventListener('click', async () => {
            const name = (nameInput.value || '').trim();
            if (!name) {
              A.toast('Digite um nome para o seu perfil antes de salvar.', 'warn');
              nameInput.focus();
              return;
            }
            const activeIds = allTweaks.filter((t) => states[t.id] === true).map((t) => t.id);
            if (!activeIds.length) {
              A.toast('Ative pelo menos um ajuste antes de salvar um perfil.', 'warn');
              return;
            }
            saveBtn.disabled = true;
            try {
              const res = await window.pulse.saveProfile({
                name,
                description: `Perfil criado a partir de ${activeIds.length} ajuste(s) ativo(s).`,
                tweakIds: activeIds,
              });
              if (res && res.ok) {
                nameInput.value = '';
                A.toast(`Perfil "${name}" salvo com ${activeIds.length} ajuste(s)!`, 'success');
              } else {
                A.toast((res && res.error) || 'Não foi possível salvar o perfil.', 'error');
              }
            } catch (err) {
              if (alive) A.toast((err && err.message) || 'Erro inesperado ao salvar perfil.', 'error');
            } finally {
              saveBtn.disabled = false;
            }
          });
        }
      }

      function renderPickTiles() {
        const mount = root.querySelector('#twPickTilesMount');
        if (!mount) return;

        mount.innerHTML = PICK_TILES.map((tile) => {
          const list = getTweaksForTile(tile.id, windowsTweaks, allTweaks, states);
          const activeCount = list.filter((t) => states[t.id] === true).length;
          const totalCount = tile.id === 'active' ? allTweaks.length : list.length;
          const isSelected = activeTile === tile.id;
          const iconSvg = typeof A.icon === 'function' ? A.icon(tile.icon, 16) : '';
          const subText = `${activeCount} de ${totalCount} ativos`;

          return `
            <button class="pick-tile ${isSelected ? 'active' : ''}" data-pick-tile="${esc(tile.id)}" type="button">
              <span class="nav-tile ${tile.tileClass}" style="width:30px;height:30px;flex-shrink:0;">${iconSvg}</span>
              <span style="display:flex;flex-direction:column;min-width:0;line-height:1.25;">
                <span class="truncate" style="font-size:12.8px;font-weight:700;color:var(--text-primary);">${esc(tile.label)}</span>
                <span class="tabular truncate" style="font-size:11px;font-weight:500;color:var(--text-muted);">${esc(subText)}</span>
              </span>
            </button>
          `;
        }).join('');

        mount.querySelectorAll('[data-pick-tile]').forEach((btn) => {
          btn.addEventListener('click', () => {
            activeTile = btn.dataset.pickTile;
            renderPickTiles();
            renderList();
          });
        });
      }

      async function handleApplyRecommended() {
        const missing = getMissingRecommendedIds();
        if (!missing.length) {
          A.toast('Todos os ajustes recomendados do Windows já estão ativos.', 'info');
          return;
        }
        const dryRun = isDryRun();
        const ok = await confirmAction({
          title: dryRun
            ? `Simular ${missing.length} ajustes recomendados?`
            : `Aplicar ${missing.length} ajustes recomendados?`,
          body: dryRun
            ? 'Modo simulação ativo: nenhuma alteração real será feita no Windows.'
            : 'Serão ativados apenas os ajustes recomendados e seguros do Windows que ainda não estão ligados. Você pode desfazer tudo no Histórico.',
          confirmText: dryRun ? 'Simular' : 'Aplicar Recomendados',
        });
        if (!ok) return;

        await A.runTask({
          title: `Aplicando ${missing.length} ajustes recomendados do Windows`,
          dryRun,
          executor: (taskId) =>
            window.pulse.applyTweaks({
              ids: missing,
              dryRun,
              createRestorePoint: !!(A.state && A.state.settings && A.state.settings.autoRestorePoint),
              taskId,
            }),
        });
        if (alive) await loadData(true);
      }

      function getFilteredTweaks() {
        const q = searchQuery.trim().toLowerCase();
        const base = q && activeTile === 'all'
          ? allTweaks
          : getTweaksForTile(activeTile, windowsTweaks, allTweaks, states);
        return base.filter((t) => {
          if (q) {
            const hay = `${t.title || t.name || ''} ${t.benefit || ''} ${t.description || ''} ${t.category || ''} ${t.id || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
      }

      function renderList() {
        const container = root.querySelector('#twListContainer');
        if (!container) return;

        const filtered = getFilteredTweaks();
        if (!filtered.length) {
          container.innerHTML = `
            <div class="card empty-state">
              <div class="empty-state-title">Nenhum ajuste encontrado</div>
              <p class="page-subtitle">Limpe a busca ou escolha outra categoria acima.</p>
            </div>
          `;
          return;
        }

        // Group into clean subgroups
        const grouped = new Map();
        for (const sg of SUBGROUPS) grouped.set(sg.id, []);
        for (const t of filtered) {
          const sgId = getWindowsSubgroup(t);
          if (!grouped.has(sgId)) grouped.set(sgId, []);
          grouped.get(sgId).push(t);
        }

        const sectionsHtml = [];
        for (const sg of SUBGROUPS) {
          const list = grouped.get(sg.id) || [];
          if (!list.length) continue;
          const activeInGroup = list.filter((t) => states[t.id] === true).length;
          const iconSvg = typeof A.icon === 'function' ? A.icon(sg.icon, 14) : '';
          sectionsHtml.push(`
            <section class="stack-sm">
              <div class="tweak-subgroup-head">
                <div class="tweak-subgroup-left">
                  <span class="tweak-subgroup-icon">${iconSvg}</span>
                  <span class="tweak-subgroup-title">${esc(sg.title)}</span>
                </div>
                <span class="tweak-subgroup-count tabular">${activeInGroup}/${list.length} ativos</span>
              </div>
              <div class="tweaks-grid-3">
                ${list
                  .map((t) =>
                    renderCard(t, {
                      isApplied: states[t.id] === true,
                      byPulse: appliedByPulse.has(t.id),
                      isBusy: busyIds.has(t.id),
                      isPending: statesLoading,
                      isExpanded: expandedIds.has(t.id),
                    })
                  )
                  .join('')}
              </div>
            </section>
          `);
        }

        container.innerHTML = `<div class="stack-lg">${sectionsHtml.join('')}</div>`;

        wireContainer(container, {
          onToggle: (id, wantEnable) => {
            const tweak = allTweaks.find((x) => x.id === id);
            if (!tweak) return;
            applySingleToggle({
              tweak,
              wantEnable,
              busyIds,
              states,
              appliedByPulse,
              onUpdate: () => {
                renderHero();
                renderPickTiles();
                renderList();
              },
              isAlive: () => alive,
            });
          },
          onExpand: (id) => {
            if (expandedIds.has(id)) expandedIds.delete(id);
            else expandedIds.add(id);
            renderList();
          },
        });
      }

      // Wire Search
      root.querySelector('#twSearchInput').addEventListener('input', (e) => {
        searchQuery = e.target.value || '';
        renderList();
      });

      // Wire Refresh (force bypass cache)
      root.querySelector('#twRefreshBtn').addEventListener('click', () => loadData(true));

      loadData(false);

      return () => {
        alive = false;
      };
    },
  };
})();
