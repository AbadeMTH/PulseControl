(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  function pickFirstDeviceName(data, kind) {
    if (!data || typeof data !== 'object') return null;
    if (kind === 'mouse') {
      if (typeof data.primaryMouse === 'string' && data.primaryMouse.trim()) return data.primaryMouse.trim();
      const list = Array.isArray(data.mice)
        ? data.mice
        : Array.isArray(data.mouses)
          ? data.mouses
          : Array.isArray(data.mouse)
            ? data.mouse
            : [];
      const first = list.find((x) => (typeof x === 'string' ? x.trim() : x && (x.name || x.Name)));
      if (first) return typeof first === 'string' ? first.trim() : String(first.name || first.Name).trim();
      if (typeof data.mouse === 'string' && data.mouse.trim()) return data.mouse.trim();
    }
    if (kind === 'keyboard') {
      if (typeof data.primaryKeyboard === 'string' && data.primaryKeyboard.trim()) return data.primaryKeyboard.trim();
      const list = Array.isArray(data.keyboards)
        ? data.keyboards
        : Array.isArray(data.keyboard)
          ? data.keyboard
          : [];
      const first = list.find((x) => (typeof x === 'string' ? x.trim() : x && (x.name || x.Name)));
      if (first) return typeof first === 'string' ? first.trim() : String(first.name || first.Name).trim();
      if (typeof data.keyboard === 'string' && data.keyboard.trim()) return data.keyboard.trim();
    }
    return null;
  }

  function pickGpuName(sysinfo) {
    if (!sysinfo || typeof sysinfo !== 'object') return null;
    const gpuList = Array.isArray(sysinfo.gpus)
      ? sysinfo.gpus
      : Array.isArray(sysinfo.gpu)
        ? sysinfo.gpu
        : null;
    if (gpuList && gpuList.length) {
      const preferred =
        gpuList.find((g) => g && /nvidia|rtx|gtx|radeon|rx\s|arc\s/i.test(String(g.name || g.model || g.Name || g))) ||
        gpuList[0];
      if (preferred) {
        const label = typeof preferred === 'string' ? preferred : preferred.name || preferred.model || preferred.Name || '';
        if (String(label).trim()) return String(label).trim();
      }
    }
    if (sysinfo.gpu && typeof sysinfo.gpu === 'object' && !Array.isArray(sysinfo.gpu)) {
      const label = sysinfo.gpu.name || sysinfo.gpu.model || sysinfo.gpu.Name;
      if (label && String(label).trim()) return String(label).trim();
    }
    if (typeof sysinfo.gpu === 'string' && sysinfo.gpu.trim()) {
      return sysinfo.gpu.trim();
    }
    return null;
  }

  function formatGpuLiveBadge(tel) {
    if (!tel || typeof tel !== 'object') return null;
    const gpu = tel.gpu || {};
    const parts = [];
    const temp =
      typeof tel.gpuTempC === 'number'
        ? tel.gpuTempC
        : typeof gpu.tempC === 'number'
          ? gpu.tempC
          : null;
    if (temp !== null && Number.isFinite(temp) && temp > 0) {
      parts.push(`${Math.round(temp)}°C`);
    }

    const usedBytes = typeof tel.gpuVramUsedBytes === 'number' ? tel.gpuVramUsedBytes : null;
    const totalBytes = typeof tel.gpuVramTotalBytes === 'number' ? tel.gpuVramTotalBytes : null;
    const usedMb =
      typeof gpu.vramUsedMB === 'number'
        ? gpu.vramUsedMB
        : typeof gpu.vramUsedMb === 'number'
          ? gpu.vramUsedMb
          : null;
    const totalMb =
      typeof gpu.vramTotalMB === 'number'
        ? gpu.vramTotalMB
        : typeof gpu.vramTotalMb === 'number'
          ? gpu.vramTotalMb
          : null;
    const usagePct =
      typeof tel.gpuPercent === 'number'
        ? tel.gpuPercent
        : typeof gpu.usagePercent === 'number'
          ? gpu.usagePercent
          : null;

    if (usagePct !== null && Number.isFinite(usagePct)) {
      parts.push(`${Math.round(usagePct)}% uso`);
    }
    if (usedBytes !== null && totalBytes !== null && totalBytes > 0) {
      parts.push(`${(usedBytes / 1073741824).toFixed(1)}/${(totalBytes / 1073741824).toFixed(0)} GB VRAM`);
    } else if (usedMb !== null && totalMb !== null && totalMb > 0) {
      parts.push(`${(usedMb / 1024).toFixed(1)}/${(totalMb / 1024).toFixed(0)} GB VRAM`);
    }
    return parts.length ? parts.join(' · ') : null;
  }

  const DEVICE_CONFIGS = {
    mouse: {
      pageId: 'tweaks_mouse',
      title: 'Otimizar Mouse',
      subtitle: 'Deixe a mira e o ponteiro 100% precisos, sem aceleração artificial do Windows.',
      icon: 'mouse',
      tileClass: 'tile-emerald',
      fallbackName: 'Mouse conectado',
      beginnerDesc:
        'Remove a aceleração do ponteiro e ajusta filas de entrada do Windows para movimentos mais fiéis em jogos e no uso diário.',
      quickNav: { page: 'mouse_test', label: 'Abrir Teste do Mouse (Hz) ›' },
    },
    keyboard: {
      pageId: 'tweaks_keyboard',
      title: 'Otimizar Teclado',
      subtitle: 'Elimine atrasos na repetição de teclas e bloqueie atalhos chatos durante partidas.',
      icon: 'keyboard',
      tileClass: 'tile-amber',
      fallbackName: 'Teclado conectado',
      beginnerDesc:
        'Desativa janelas de Teclas de Aderência/Filtro quando você aperta Shift várias vezes e melhora o tempo de resposta das teclas.',
      quickNav: null,
    },
    gpu: {
      pageId: 'tweaks_gpu',
      title: 'Otimizar GPU & Vídeo',
      subtitle: 'Ajustes de placa de vídeo, taxa de atualização e gravação em segundo plano para mais FPS.',
      icon: 'gpu',
      tileClass: 'tile-indigo',
      fallbackName: 'Placa de Vídeo',
      beginnerDesc:
        'Reduz atrasos de exibição (input lag), libera recursos presos por overlays do Windows e ajuda a manter o frame time estável.',
      quickNav: { page: 'monitor_test', label: 'Abrir Teste de Monitor ›' },
    },
  };

  function createDevicePage(deviceKey) {
    const cfg = DEVICE_CONFIGS[deviceKey];

    return {
      async render(root) {
        const A = window.PulseUI || window.PulseApp;
        const TC = window.PulseTweakCard;
        const esc = A.escapeHtml;
        const isDryRun = () =>
          typeof A.isDryRun === 'function' ? A.isDryRun() : !!(A.state && A.state.settings && A.state.settings.dryRun);
        const confirmAction = (cOpts) =>
          typeof A.confirm === 'function' ? A.confirm(cOpts) : A.confirmModal(cOpts);

        let alive = true;
        let gpuTimerId = null;
        let gpuPollInFlight = false;
        let deviceTweaks = [];
        let states = {};
        let statesLoading = true;
        let appliedByPulse = new Set();
        let hardwareName = cfg.fallbackName;
        let liveBadge = null;
        const busyIds = new Set();
        const expandedIds = new Set();

        root.innerHTML = `
          <div class="page-header">
            <div>
              <h1 class="page-title">${esc(cfg.title)}</h1>
              <p class="page-subtitle">${esc(cfg.subtitle)}</p>
            </div>
            <div class="page-actions">
              <button id="devRefreshBtn" class="btn btn-ghost btn-sm" type="button">
                ${typeof A.icon === 'function' ? A.icon('refresh', 14) : ''} Reanalisar
              </button>
            </div>
          </div>

          <div class="stack-md">
            <div id="devHeroMount">
              <div class="device-hero-banner">
                <div class="device-hero-main">
                  <span class="device-hero-tile ${cfg.tileClass}">${typeof A.icon === 'function' ? A.icon(cfg.icon, 22) : ''}</span>
                  <div class="device-hero-body">
                    <div class="device-hero-title-row">
                      <h2 class="device-hero-name">${esc(cfg.fallbackName)}</h2>
                      <span class="badge badge-muted">Detectando...</span>
                    </div>
                    <p class="device-hero-desc">${esc(cfg.beginnerDesc)}</p>
                  </div>
                </div>
              </div>
            </div>

            <div id="devListContainer">
              <div class="loading-box"><span class="spinner"></span><span>Lendo ajustes de ${esc(cfg.title.replace('Otimizar ', ''))}...</span></div>
            </div>
          </div>
        `;

        function getMissingRecommendedIds() {
          return deviceTweaks
            .filter((t) => t.recommended && !t.caution && states[t.id] !== true)
            .map((t) => t.id);
        }

        function renderHero() {
          const mount = root.querySelector('#devHeroMount');
          if (!mount) return;
          const missing = getMissingRecommendedIds();
          const activeCount = deviceTweaks.filter((t) => states[t.id] === true).length;
          const iconSvg = typeof A.icon === 'function' ? A.icon(cfg.icon, 22) : '';

          const mouseArtHtml =
            deviceKey === 'mouse' && window.PulseArt && typeof window.PulseArt.gamingMouse === 'function'
              ? `<div style="padding:6px 10px;border-radius:14px;background:var(--bg-card-2);border:1px solid var(--border-subtle);display:flex;align-items:center;justify-content:center;flex-shrink:0;" title="Mouse Gamer">${window.PulseArt.gamingMouse({ optimized: !statesLoading && missing.length === 0 && deviceTweaks.length > 0 })}</div>`
              : `<span class="device-hero-tile ${cfg.tileClass}">${iconSvg}</span>`;

          mount.innerHTML = `
            <div class="device-hero-banner">
              <div class="device-hero-main" style="align-items:center;">
                ${mouseArtHtml}
                <div class="device-hero-body">
                  <div class="device-hero-title-row">
                    <h2 class="device-hero-name">${esc(hardwareName)}</h2>
                    ${
                      statesLoading
                        ? '<span class="badge badge-muted">Verificando estados...</span>'
                        : deviceKey === 'gpu'
                          ? `<span id="devGpuLiveBadge" class="badge badge-ok tabular${liveBadge ? '' : ' hidden'}">${esc(liveBadge || '')}</span><span class="badge ${liveBadge ? 'badge-muted' : 'badge-cyan'} tabular">${activeCount}/${deviceTweaks.length} ativos</span>`
                          : `<span class="badge badge-cyan tabular">${activeCount}/${deviceTweaks.length} ativos</span>`
                    }
                  </div>
                  <p class="device-hero-desc">${esc(cfg.beginnerDesc)}</p>
                </div>
              </div>

              <div class="device-hero-actions">
                <button id="devApplyRecBtn" class="btn btn-primary btn-sm" type="button" ${statesLoading || missing.length === 0 ? 'disabled' : ''}>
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
                ${
                  cfg.quickNav
                    ? `<button id="devQuickNavBtn" class="btn btn-ghost btn-sm" type="button">${esc(cfg.quickNav.label)}</button>`
                    : ''
                }
              </div>
            </div>
          `;

          const applyBtn = mount.querySelector('#devApplyRecBtn');
          if (applyBtn) {
            applyBtn.addEventListener('click', handleApplyRecommended);
          }
          const navBtn = mount.querySelector('#devQuickNavBtn');
          if (navBtn && cfg.quickNav) {
            navBtn.addEventListener('click', () => A.navigate(cfg.quickNav.page));
          }
        }

        function renderList() {
          const container = root.querySelector('#devListContainer');
          if (!container) return;

          if (!deviceTweaks.length) {
            container.innerHTML = `
              <div class="card empty-state">
                <div class="empty-state-title">Nenhum ajuste disponível nesta categoria</div>
                <p class="page-subtitle">Os ajustes serão exibidos aqui assim que carregados do catálogo.</p>
              </div>
            `;
            return;
          }

          container.innerHTML = `
            <div class="tweaks-grid-2">
              ${deviceTweaks
                .map((t) =>
                  TC.renderCard(t, {
                    isApplied: states[t.id] === true,
                    byPulse: appliedByPulse.has(t.id),
                    isBusy: busyIds.has(t.id),
                    isPending: statesLoading,
                    isExpanded: expandedIds.has(t.id),
                  })
                )
                .join('')}
            </div>
          `;

          TC.wireContainer(container, {
            onToggle: (id, wantEnable) => {
              const tweak = deviceTweaks.find((x) => x.id === id);
              if (!tweak) return;
              TC.applySingleToggle({
                tweak,
                wantEnable,
                busyIds,
                states,
                appliedByPulse,
                onUpdate: () => {
                  renderHero();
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

        async function handleApplyRecommended() {
          const missing = getMissingRecommendedIds();
          if (!missing.length) {
            A.toast('Todos os ajustes recomendados já estão ativos.', 'info');
            return;
          }
          const dryRun = isDryRun();
          const ok = await confirmAction({
            title: dryRun
              ? `Simular ${missing.length} ajuste(s) recomendado(s)?`
              : `Aplicar ${missing.length} ajuste(s) recomendado(s)?`,
            body: dryRun
              ? 'Modo simulação ativo: nenhuma alteração real será feita no Windows.'
              : 'Serão ativados apenas os ajustes recomendados e seguros desta categoria. Tudo pode ser desfeito no Histórico.',
            confirmText: dryRun ? 'Simular' : 'Aplicar Recomendados',
          });
          if (!ok) return;

          await A.runTask({
            title: `${cfg.title} — recomendados (${missing.length})`,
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

        async function loadHardwareInfo(force = false) {
          try {
            if (deviceKey === 'mouse' || deviceKey === 'keyboard') {
              if (typeof window.pulse.getInputDevices === 'function') {
                const devRes = await window.pulse.getInputDevices(force ? { force: true } : undefined);
                if (alive && devRes && devRes.ok && devRes.data) {
                  const found = pickFirstDeviceName(devRes.data, deviceKey);
                  if (found) hardwareName = found;
                }
              }
            } else if (deviceKey === 'gpu') {
              const [sysRes, telRes] = await Promise.all([
                window.pulse.getSystemInfo(force ? { force: true } : undefined),
                window.pulse.sampleTelemetry().catch(() => null),
              ]);
              if (!alive) return;
              if (sysRes && sysRes.ok && sysRes.data) {
                const found = pickGpuName(sysRes.data);
                if (found) hardwareName = found;
              }
              if (telRes && telRes.ok && telRes.data) {
                liveBadge = formatGpuLiveBadge(telRes.data);
              }
            }
          } catch {
            // keep graceful fallback name
          }
        }

        async function loadData(force = false) {
          const refreshBtn = root.querySelector('#devRefreshBtn');
          if (refreshBtn) refreshBtn.disabled = true;
          statesLoading = true;
          try {
            // Stage 1: Instant catalog paint (< 20ms)
            if (!deviceTweaks.length) {
              const catRes = await window.pulse.getTweaksCatalog();
              if (!alive) return;
              if (catRes && catRes.ok && catRes.data) {
                const all = Array.isArray(catRes.data.tweaks) ? catRes.data.tweaks : [];
                deviceTweaks = all.filter((t) => TC.classifyDeviceGroup(t) === deviceKey);
              }
              renderHero();
              renderList();
            } else {
              renderHero();
            }

            // Stage 2: Hydrate states, history & hardware info asynchronously
            const [stRes, histRes] = await Promise.all([
              window.pulse.getTweaksStates(force ? { force: true } : undefined),
              window.pulse.listHistory(),
              loadHardwareInfo(force),
            ]);
            if (!alive) return;
            statesLoading = false;

            if (stRes && stRes.ok && stRes.data && stRes.data.states) {
              states = { ...stRes.data.states };
            }
            if (histRes && histRes.ok && Array.isArray(histRes.data)) {
              appliedByPulse = TC.buildAppliedByPulseSet(histRes.data);
            }

            renderHero();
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

        function isPageActive() {
          return alive && !document.hidden && document.hasFocus();
        }

        async function pollGpuLiveBadge() {
          if (deviceKey !== 'gpu' || !isPageActive() || gpuPollInFlight) return;
          gpuPollInFlight = true;
          try {
            const telRes = await window.pulse.sampleTelemetry();
            if (!alive || !telRes || !telRes.ok || !telRes.data) return;
            const nextBadge = formatGpuLiveBadge(telRes.data);
            if (nextBadge !== liveBadge) {
              liveBadge = nextBadge;
              const badgeEl = root.querySelector('#devGpuLiveBadge');
              if (badgeEl) {
                if (liveBadge) {
                  badgeEl.textContent = liveBadge;
                  badgeEl.classList.remove('hidden');
                } else {
                  badgeEl.textContent = '';
                  badgeEl.classList.add('hidden');
                }
              }
            }
          } catch {
            // ignore transient telemetry errors
          } finally {
            gpuPollInFlight = false;
          }
        }

        const onVisibilityOrFocus = () => {
          if (deviceKey === 'gpu' && isPageActive()) {
            pollGpuLiveBadge();
          }
        };

        root.querySelector('#devRefreshBtn').addEventListener('click', () => loadData(true));

        loadData(false);

        if (deviceKey === 'gpu') {
          document.addEventListener('visibilitychange', onVisibilityOrFocus);
          window.addEventListener('focus', onVisibilityOrFocus);
          gpuTimerId = setInterval(() => {
            if (isPageActive()) {
              pollGpuLiveBadge();
            }
          }, 3000);
        }

        return () => {
          alive = false;
          if (gpuTimerId) {
            clearInterval(gpuTimerId);
            gpuTimerId = null;
          }
          if (deviceKey === 'gpu') {
            document.removeEventListener('visibilitychange', onVisibilityOrFocus);
            window.removeEventListener('focus', onVisibilityOrFocus);
          }
        };
      },
    };
  }

  window.PulsePages.tweaks_mouse = createDevicePage('mouse');
  window.PulsePages.tweaks_keyboard = createDevicePage('keyboard');
  window.PulsePages.tweaks_gpu = createDevicePage('gpu');
})();
