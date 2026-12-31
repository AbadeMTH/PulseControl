(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  function isDefenderExcluded(status) {
    if (!status || typeof status !== 'object') return false;
    return !!(status.excluded || status.isExcluded || status.appExcluded || status.allowed);
  }

  window.PulsePages.defender_ai = {
    async render(root, opts = {}) {
      const A = window.PulseUI || window.PulseApp;
      const TC = window.PulseTweakCard;
      const esc = A.escapeHtml;
      const isDryRun = () =>
        typeof A.isDryRun === 'function' ? A.isDryRun() : !!(A.state && A.state.settings && A.state.settings.dryRun);
      const confirmAction = (cOpts) =>
        typeof A.confirm === 'function' ? A.confirm(cOpts) : A.confirmModal(cOpts);

      let alive = true;
      let aiTweaks = [];
      let privacyTweaks = [];
      let states = {};
      let statesLoading = true;
      let appliedByPulse = new Set();
      let defenderStatus = null;
      let defenderBusy = false;
      let privacyCollapsed = false;
      const busyIds = new Set();
      const expandedIds = new Set();

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Defender, IA &amp; Privacidade</h1>
            <p class="page-subtitle">Evite falsos alertas no antivírus, desligue recursos de IA do Windows e reduza telemetria em poucos cliques.</p>
          </div>
          <div class="page-actions">
            <button id="daRefreshBtn" class="btn btn-ghost btn-sm" type="button">
              ${typeof A.icon === 'function' ? A.icon('refresh', 14) : ''} Reanalisar
            </button>
          </div>
        </div>

        <div class="stack-lg">
          <!-- Section 1: Windows Defender Exclusion -->
          <section class="stack-sm">
            <div class="tweak-subgroup-head">
              <div class="tweak-subgroup-left">
                <span class="tweak-subgroup-icon">${typeof A.icon === 'function' ? A.icon('shield', 14) : ''}</span>
                <span class="tweak-subgroup-title">Windows Defender</span>
              </div>
              <span class="tweak-subgroup-count">Exclusão local segura</span>
            </div>
            <div id="daDefenderMount">
              <div class="card"><div class="loading-box" style="padding:20px;"><span class="spinner"></span><span>Verificando status do Windows Defender...</span></div></div>
            </div>
          </section>

          <!-- Section 2: Remove Windows AI -->
          <section class="stack-sm">
            <div class="tweak-subgroup-head">
              <div class="tweak-subgroup-left">
                <span class="tweak-subgroup-icon">${typeof A.icon === 'function' ? A.icon('sparkle', 14) : ''}</span>
                <span class="tweak-subgroup-title">Remover toda a IA do Windows</span>
              </div>
              <span id="daAiCount" class="tweak-subgroup-count">—</span>
            </div>
            <div id="daAiSummaryMount"></div>
            <div id="daAiListMount">
              <div class="loading-box"><span class="spinner"></span><span>Carregando controles de IA...</span></div>
            </div>
          </section>

          <!-- Section 3: Privacy & Telemetry -->
          <section class="stack-sm">
            <div class="tweak-subgroup-head" style="cursor:pointer;" id="daPrivacyHeader">
              <div class="tweak-subgroup-left">
                <span class="tweak-subgroup-icon">${typeof A.icon === 'function' ? A.icon('lock', 14) : ''}</span>
                <span class="tweak-subgroup-title">Privacidade &amp; Telemetria</span>
              </div>
              <div style="display:flex;align-items:center;gap:10px;">
                <span id="daPrivacyCount" class="tweak-subgroup-count">—</span>
                <button id="daPrivacyToggleBtn" class="tweak-more-btn" type="button">Recolher ▴</button>
              </div>
            </div>
            <div id="daPrivacySummaryMount"></div>
            <div id="daPrivacyListMount"></div>
          </section>
        </div>
      `;

      function renderDefenderSection() {
        const mount = root.querySelector('#daDefenderMount');
        if (!mount) return;

        const excluded = isDefenderExcluded(defenderStatus);
        const unavailable = defenderStatus && defenderStatus.available === false;
        const pathsList =
          defenderStatus && Array.isArray(defenderStatus.paths)
            ? defenderStatus.paths
            : defenderStatus && Array.isArray(defenderStatus.exclusions)
              ? defenderStatus.exclusions
              : [];

        const statusBadge = unavailable
          ? '<span class="badge badge-muted">Defender indisponível</span>'
          : excluded
            ? '<span class="badge badge-ok">Liberado no Defender</span>'
            : '<span class="badge badge-warn">Não adicionado</span>';

        const helperText = unavailable
          ? defenderStatus.message || 'O Windows Defender não está ativo ou é gerenciado por outro antivírus neste PC.'
          : 'Otimizadores legítimos mexem no Registro e em serviços do Windows, o que às vezes gera falsos alertas ou lentidão no antivírus. Adicionar apenas a pasta do PulseControl como exclusão evita bloqueios mantendo o resto do PC 100% protegido.';

        mount.innerHTML = `
          <div class="device-hero-banner">
            <div class="device-hero-main">
              <span class="device-hero-tile ${excluded ? 'tile-emerald' : 'tile-indigo'}">
                ${typeof A.icon === 'function' ? A.icon('shield', 22) : ''}
              </span>
              <div class="device-hero-body">
                <div class="device-hero-title-row">
                  <h2 class="device-hero-name">Liberar PulseControl no Windows Defender</h2>
                  ${statusBadge}
                </div>
                <p class="device-hero-desc">${esc(helperText)}</p>
                ${
                  excluded && pathsList.length
                    ? `<div class="mono" style="font-size:11px;color:var(--text-muted);margin-top:2px;">Exclusões: ${esc(pathsList.join(' · '))}</div>`
                    : ''
                }
              </div>
            </div>

            <div class="device-hero-actions">
              ${
                excluded
                  ? `<button id="daRemoveDefBtn" class="btn btn-danger-soft btn-sm" type="button" ${defenderBusy ? 'disabled' : ''}>
                      ${defenderBusy ? 'Removendo...' : 'Remover exclusão'}
                    </button>`
                  : `<button id="daAllowDefBtn" class="btn btn-primary btn-sm" type="button" ${defenderBusy || unavailable ? 'disabled' : ''}>
                      ${defenderBusy ? 'Liberando...' : isDryRun() ? 'Simular liberação' : 'Liberar no Defender'}
                    </button>`
              }
            </div>
          </div>
        `;

        const allowBtn = mount.querySelector('#daAllowDefBtn');
        if (allowBtn) {
          allowBtn.addEventListener('click', async () => {
            if (defenderBusy) return;
            const dryRun = isDryRun();
            defenderBusy = true;
            renderDefenderSection();
            try {
              const res = await window.pulse.allowAppInDefender({ dryRun });
              if (!alive) return;
              const ok = !!(res && res.ok !== false && (!res.data || res.data.ok !== false));
              if (ok) {
                A.toast(
                  dryRun
                    ? '[Simulação] Exclusão do PulseControl no Defender simulada.'
                    : 'PulseControl liberado no Windows Defender com sucesso!',
                  'success'
                );
                await refreshDefenderStatus();
              } else {
                A.toast((res && (res.error || (res.data && res.data.error))) || 'Não foi possível adicionar exclusão (verifique se está como Administrador).', 'error');
              }
            } catch (err) {
              if (alive) A.toast((err && err.message) || 'Erro ao configurar exclusão no Defender.', 'error');
            } finally {
              defenderBusy = false;
              if (alive) renderDefenderSection();
            }
          });
        }

        const removeBtn = mount.querySelector('#daRemoveDefBtn');
        if (removeBtn) {
          removeBtn.addEventListener('click', async () => {
            if (defenderBusy) return;
            const dryRun = isDryRun();
            const okConfirm = await confirmAction({
              title: 'Remover exclusão do Windows Defender?',
              body: 'A pasta do PulseControl voltará a ser verificada normalmente pelo Windows Defender.',
              confirmText: 'Remover exclusão',
              danger: true,
            });
            if (!okConfirm) return;
            defenderBusy = true;
            renderDefenderSection();
            try {
              const res = await window.pulse.removeDefenderExclusion({ dryRun });
              if (!alive) return;
              const ok = !!(res && res.ok !== false && (!res.data || res.data.ok !== false));
              if (ok) {
                A.toast(
                  dryRun ? '[Simulação] Remoção da exclusão simulada.' : 'Exclusão removida do Windows Defender.',
                  'info'
                );
                await refreshDefenderStatus();
              } else {
                A.toast((res && (res.error || (res.data && res.data.error))) || 'Falha ao remover exclusão do Defender.', 'error');
              }
            } catch (err) {
              if (alive) A.toast((err && err.message) || 'Erro ao remover exclusão.', 'error');
            } finally {
              defenderBusy = false;
              if (alive) renderDefenderSection();
            }
          });
        }
      }

      function renderAiSection() {
        const countEl = root.querySelector('#daAiCount');
        const summaryMount = root.querySelector('#daAiSummaryMount');
        const listMount = root.querySelector('#daAiListMount');
        if (!summaryMount || !listMount) return;

        const activeCount = aiTweaks.filter((t) => states[t.id] === true).length;
        const missingAiIds = aiTweaks.filter((t) => states[t.id] !== true).map((t) => t.id);

        if (countEl) {
          countEl.textContent = statesLoading ? 'Verificando...' : `${activeCount} de ${aiTweaks.length} ativos`;
        }

        summaryMount.innerHTML = `
          <div class="device-hero-banner">
            <div class="device-hero-main">
              <span class="device-hero-tile tile-indigo">${typeof A.icon === 'function' ? A.icon('sparkle', 22) : ''}</span>
              <div class="device-hero-body">
                <div class="device-hero-title-row">
                  <h2 class="device-hero-name">${activeCount} de ${aiTweaks.length} bloqueios de IA ativos</h2>
                  ${
                    missingAiIds.length === 0 && aiTweaks.length > 0
                      ? '<span class="badge badge-ok">IA desativada ✓</span>'
                      : `<span class="badge badge-cyan tabular">${missingAiIds.length} pendente${missingAiIds.length === 1 ? '' : 's'}</span>`
                  }
                </div>
                <p class="device-hero-desc">Desliga Copilot, Recall, Click to Do e recursos de IA embutidos no Windows, Edge, Paint e Bloco de Notas para economizar RAM e preservar sua privacidade.</p>
              </div>
            </div>
            <div class="device-hero-actions">
              <button id="daDisableAllAiBtn" class="btn btn-primary btn-sm" type="button" ${missingAiIds.length === 0 || statesLoading ? 'disabled' : ''}>
                ${
                  statesLoading
                    ? 'Verificando...'
                    : missingAiIds.length === 0
                      ? 'Toda a IA desativada ✓'
                      : isDryRun()
                        ? `Simular desativar IA (${missingAiIds.length})`
                        : `Desativar toda a IA (${missingAiIds.length})`
                }
              </button>
            </div>
          </div>
        `;

        const disableAllBtn = summaryMount.querySelector('#daDisableAllAiBtn');
        if (disableAllBtn) {
          disableAllBtn.addEventListener('click', async () => {
            if (!missingAiIds.length) return;
            const dryRun = isDryRun();
            const ok = await confirmAction({
              title: dryRun
                ? `Simular desativação de ${missingAiIds.length} recursos de IA?`
                : `Desativar toda a IA do Windows (${missingAiIds.length} ajustes)?`,
              body: dryRun
                ? 'Modo simulação ativo: nenhuma alteração real será feita no Windows.'
                : 'Desativa Copilot, Recall e demais recursos de IA do Windows. Você pode reativar qualquer item depois.',
              confirmText: dryRun ? 'Simular' : 'Desativar toda a IA',
            });
            if (!ok) return;

            await A.runTask({
              title: `Desativando recursos de IA do Windows (${missingAiIds.length})`,
              dryRun,
              executor: (taskId) =>
                window.pulse.applyTweaks({
                  ids: missingAiIds,
                  dryRun,
                  createRestorePoint: !!(A.state && A.state.settings && A.state.settings.autoRestorePoint),
                  taskId,
                }),
            });
            if (alive) await loadData(true);
          });
        }

        if (!aiTweaks.length) {
          listMount.innerHTML = `
            <div class="card empty-state">
              <div class="empty-state-title">Nenhum ajuste de IA encontrado</div>
              <p class="page-subtitle">Os controles de IA serão exibidos aqui assim que carregados.</p>
            </div>
          `;
          return;
        }

        listMount.innerHTML = `
          <div class="tweaks-grid-2">
            ${aiTweaks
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

        TC.wireContainer(listMount, {
          onToggle: (id, wantEnable) => {
            const tweak = aiTweaks.find((x) => x.id === id);
            if (!tweak) return;
            TC.applySingleToggle({
              tweak,
              wantEnable,
              busyIds,
              states,
              appliedByPulse,
              onUpdate: () => {
                renderAiSection();
                renderPrivacySection();
              },
              isAlive: () => alive,
            });
          },
          onExpand: (id) => {
            if (expandedIds.has(id)) expandedIds.delete(id);
            else expandedIds.add(id);
            renderAiSection();
          },
        });
      }

      function renderPrivacySection() {
        const countEl = root.querySelector('#daPrivacyCount');
        const toggleBtn = root.querySelector('#daPrivacyToggleBtn');
        const summaryMount = root.querySelector('#daPrivacySummaryMount');
        const listMount = root.querySelector('#daPrivacyListMount');
        if (!summaryMount || !listMount) return;

        const activeCount = privacyTweaks.filter((t) => states[t.id] === true).length;
        const missingRecIds = privacyTweaks
          .filter((t) => t.recommended && !t.caution && states[t.id] !== true)
          .map((t) => t.id);

        if (countEl) {
          countEl.textContent = statesLoading ? 'Verificando...' : `${activeCount}/${privacyTweaks.length} ativos`;
        }
        if (toggleBtn) {
          toggleBtn.textContent = privacyCollapsed ? 'Mostrar ajustes ▾' : 'Recolher ▴';
        }

        summaryMount.innerHTML = `
          <div class="device-hero-banner">
            <div class="device-hero-main">
              <span class="device-hero-tile tile-amber">${typeof A.icon === 'function' ? A.icon('lock', 22) : ''}</span>
              <div class="device-hero-body">
                <div class="device-hero-title-row">
                  <h2 class="device-hero-name">Privacidade &amp; Telemetria</h2>
                  <span class="badge badge-ok tabular">${activeCount}/${privacyTweaks.length} ativos</span>
                </div>
                <p class="device-hero-desc">Reduz a coleta de dados diagnósticos, tarefas agendadas de telemetria e anúncios personalizados do Windows sem quebrar o Windows Update.</p>
              </div>
            </div>
            <div class="device-hero-actions">
              <button id="daApplyPrivRecBtn" class="btn btn-primary btn-sm" type="button" ${missingRecIds.length === 0 || statesLoading ? 'disabled' : ''}>
                ${
                  statesLoading
                    ? 'Verificando...'
                    : missingRecIds.length === 0
                      ? 'Privacidade recomendada ativa ✓'
                      : isDryRun()
                        ? `Simular privacidade (${missingRecIds.length})`
                        : `Aplicar privacidade recomendada (${missingRecIds.length})`
                }
              </button>
            </div>
          </div>
        `;

        const privBtn = summaryMount.querySelector('#daApplyPrivRecBtn');
        if (privBtn) {
          privBtn.addEventListener('click', async () => {
            if (!missingRecIds.length) return;
            const dryRun = isDryRun();
            const ok = await confirmAction({
              title: dryRun
                ? `Simular ${missingRecIds.length} ajustes de privacidade?`
                : `Aplicar ${missingRecIds.length} ajustes recomendados de privacidade?`,
              body: dryRun
                ? 'Modo simulação ativo: nenhuma alteração real será feita no Windows.'
                : 'Aplica apenas os ajustes seguros e recomendados de privacidade e telemetria.',
              confirmText: dryRun ? 'Simular' : 'Aplicar Privacidade',
            });
            if (!ok) return;

            await A.runTask({
              title: `Aplicando privacidade recomendada (${missingRecIds.length})`,
              dryRun,
              executor: (taskId) =>
                window.pulse.applyTweaks({
                  ids: missingRecIds,
                  dryRun,
                  createRestorePoint: !!(A.state && A.state.settings && A.state.settings.autoRestorePoint),
                  taskId,
                }),
            });
            if (alive) await loadData(true);
          });
        }

        if (privacyCollapsed) {
          listMount.innerHTML = '';
          return;
        }

        if (!privacyTweaks.length) {
          listMount.innerHTML = `
            <div class="card empty-state">
              <div class="empty-state-title">Nenhum ajuste de privacidade encontrado</div>
            </div>
          `;
          return;
        }

        listMount.innerHTML = `
          <div class="tweaks-grid-2">
            ${privacyTweaks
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

        TC.wireContainer(listMount, {
          onToggle: (id, wantEnable) => {
            const tweak = privacyTweaks.find((x) => x.id === id);
            if (!tweak) return;
            TC.applySingleToggle({
              tweak,
              wantEnable,
              busyIds,
              states,
              appliedByPulse,
              onUpdate: () => {
                renderPrivacySection();
              },
              isAlive: () => alive,
            });
          },
          onExpand: (id) => {
            if (expandedIds.has(id)) expandedIds.delete(id);
            else expandedIds.add(id);
            renderPrivacySection();
          },
        });
      }

      async function refreshDefenderStatus(force = false) {
        try {
          if (typeof window.pulse.getDefenderStatus === 'function') {
            const res = await window.pulse.getDefenderStatus(force ? { force: true } : undefined);
            if (alive && res && res.ok) {
              defenderStatus = res.data;
            } else if (alive) {
              defenderStatus = { available: false, message: (res && res.error) || 'Não foi possível consultar o Defender.' };
            }
          }
        } catch (err) {
          if (alive) {
            defenderStatus = { available: false, message: (err && err.message) || 'Erro ao consultar o Defender.' };
          }
        }
      }

      async function loadData(force = false) {
        const refreshBtn = root.querySelector('#daRefreshBtn');
        if (refreshBtn) refreshBtn.disabled = true;
        statesLoading = true;
        try {
          // Stage 1: Instant catalog render (< 20ms)
          if (!aiTweaks.length && !privacyTweaks.length) {
            const catRes = await window.pulse.getTweaksCatalog();
            if (!alive) return;
            if (catRes && catRes.ok && catRes.data) {
              const all = Array.isArray(catRes.data.tweaks) ? catRes.data.tweaks : [];
              aiTweaks = all.filter((t) => TC.classifyDeviceGroup(t) === 'ai');
              privacyTweaks = all.filter((t) => TC.classifyDeviceGroup(t) === 'privacy');
            }
            renderAiSection();
            renderPrivacySection();
          }

          // Stage 2: Hydrate states, history & Defender status asynchronously
          const [stRes, histRes] = await Promise.all([
            window.pulse.getTweaksStates(force ? { force: true } : undefined),
            window.pulse.listHistory(),
            refreshDefenderStatus(force),
          ]);
          if (!alive) return;
          statesLoading = false;

          if (stRes && stRes.ok && stRes.data && stRes.data.states) {
            states = { ...stRes.data.states };
          }
          if (histRes && histRes.ok && Array.isArray(histRes.data)) {
            appliedByPulse = TC.buildAppliedByPulseSet(histRes.data);
          }

          renderDefenderSection();
          renderAiSection();
          renderPrivacySection();
        } catch (err) {
          statesLoading = false;
          if (alive) {
            A.toast((err && err.message) || 'Erro inesperado ao carregar Defender, IA e Privacidade.', 'error');
            renderDefenderSection();
            renderAiSection();
            renderPrivacySection();
          }
        } finally {
          if (alive && refreshBtn) refreshBtn.disabled = false;
        }
      }

      root.querySelector('#daRefreshBtn').addEventListener('click', () => loadData(true));
      root.querySelector('#daPrivacyHeader').addEventListener('click', () => {
        privacyCollapsed = !privacyCollapsed;
        renderPrivacySection();
      });

      loadData(false).then(() => {
        if (alive && opts && opts.section === 'privacidade') {
          if (privacyCollapsed) {
            privacyCollapsed = false;
            renderPrivacySection();
          }
          const privHeader = root.querySelector('#daPrivacyHeader');
          if (privHeader && typeof privHeader.scrollIntoView === 'function') {
            requestAnimationFrame(() => {
              if (alive) privHeader.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
          }
        }
      });

      return () => {
        alive = false;
      };
    },
  };
})();
