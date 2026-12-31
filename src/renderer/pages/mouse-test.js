(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  window.PulsePages.mouse_test = {
    async render(root) {
      const A = window.PulseUI || window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let rawMode = false;
      let rawActive = false;
      let rawStarting = false;
      let unsubRawTick = null;

      // Fallback (pointermove) state
      let timestamps = [];
      let sessionStart = 0;
      let lastMoveAt = 0;

      // Shared metrics state
      let hzSamples = [];
      let currentHz = 0;
      let maxHz = 0;
      let avgHz = 0;
      let lastUiUpdate = 0;
      let idleResetTimer = null;
      let rafPending = false;
      let rafId = 0;
      let arenaRect = null;
      let pointerX = 0;
      let pointerY = 0;
      let pointerInside = false;

      const hasRawApi =
        window.pulse &&
        typeof window.pulse.startRawMouse === 'function' &&
        typeof window.pulse.onRawMouseTick === 'function';

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Teste do mouse</h1>
            <p class="page-subtitle">Descubra quantas vezes por segundo seu mouse responde ao PC (Polling Rate). Quanto maior o Hz, mais suave e rápido é o movimento em jogos.</p>
          </div>
          <div class="page-actions">
            <button id="mtStartRawBtn" class="btn btn-primary btn-sm" type="button">Iniciar Teste 1000 Hz+ (Raw Input)</button>
            <button id="mtResetBtn" class="btn btn-secondary btn-sm" type="button">Resetar medição</button>
            <button id="mtTweaksBtn" class="btn btn-ghost btn-sm" type="button">Ajustes de Mouse ›</button>
          </div>
        </div>

        <div class="stack-md">
          <!-- Mode Status Pill -->
          <div class="row-between row-wrap" style="gap:10px;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span id="mtModePill" class="badge badge-accent">Pronto · Clique na arena ou no botão para medir 1000–8000 Hz</span>
              <span id="mtModeHint" style="font-size:12px;color:var(--text-muted);"></span>
            </div>
          </div>

          <!-- Top live metrics -->
          <div class="grid-4">
            <div class="card" style="padding:14px 16px;">
              <div style="font-size:12px;color:var(--text-secondary);">Hz Atual</div>
              <div id="mtCurrentHz" class="tabular" style="font-size:28px;font-weight:750;color:var(--accent);margin-top:4px;line-height:1.1;">0 <span style="font-size:14px;font-weight:600;color:var(--text-muted);">Hz</span></div>
            </div>
            <div class="card" style="padding:14px 16px;">
              <div style="font-size:12px;color:var(--text-secondary);">Máximo (Hz)</div>
              <div id="mtMaxHz" class="tabular" style="font-size:28px;font-weight:750;color:var(--text-primary);margin-top:4px;line-height:1.1;">0 <span style="font-size:14px;font-weight:600;color:var(--text-muted);">Hz</span></div>
            </div>
            <div class="card" style="padding:14px 16px;">
              <div style="font-size:12px;color:var(--text-secondary);">Média (Hz)</div>
              <div id="mtAvgHz" class="tabular" style="font-size:28px;font-weight:750;color:var(--text-primary);margin-top:4px;line-height:1.1;">0 <span style="font-size:14px;font-weight:600;color:var(--text-muted);">Hz</span></div>
            </div>
            <div class="card" style="padding:14px 16px;">
              <div style="font-size:12px;color:var(--text-secondary);">Tempo de resposta</div>
              <div id="mtRespMs" class="tabular" style="font-size:28px;font-weight:750;color:var(--text-primary);margin-top:4px;line-height:1.1;">— <span style="font-size:14px;font-weight:600;color:var(--text-muted);">ms</span></div>
            </div>
          </div>

          <!-- Interactive Circular Test Arena + Verdict -->
          <div class="grid-2" style="align-items:stretch;">
            <div class="card" style="display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;">
              <div
                id="mtArena"
                style="
                  position:relative;
                  width:290px;
                  height:290px;
                  max-width:100%;
                  border-radius:50%;
                  border:2px dashed var(--border-strong);
                  background:var(--bg-card-2);
                  display:flex;
                  flex-direction:column;
                  align-items:center;
                  justify-content:center;
                  text-align:center;
                  padding:26px;
                  user-select:none;
                  cursor:crosshair;
                  overflow:hidden;
                  transition:border-color 140ms ease-out;
                "
              >
                <div
                  id="mtCursorDot"
                  style="
                    position:absolute;
                    top:0;
                    left:0;
                    width:14px;
                    height:14px;
                    margin:-7px 0 0 -7px;
                    border-radius:50%;
                    background:var(--accent);
                    opacity:0;
                    pointer-events:none;
                    will-change:transform;
                  "
                ></div>
                <div style="pointer-events:none;position:relative;z-index:1;">
                  <div id="mtArenaHz" class="tabular" style="font-size:36px;font-weight:800;color:var(--text-primary);line-height:1;">—</div>
                  <div style="font-size:11.5px;font-weight:600;color:var(--accent);text-transform:uppercase;letter-spacing:0.6px;margin-top:4px;">Polling Rate</div>
                  <div id="mtArenaHint" style="margin-top:12px;font-size:13px;color:var(--text-secondary);line-height:1.45;max-width:210px;">
                    Clique aqui para iniciar e mova o mouse em círculos contínuos
                  </div>
                </div>
              </div>
              <div id="mtArenaFooter" style="margin-top:12px;font-size:11.8px;color:var(--text-muted);text-align:center;">
                Leitura direta de hardware (Raw Input Foreground) compatível com mouses de 125 Hz até 8000 Hz.
              </div>
            </div>

            <!-- Verdict & Tips -->
            <div class="stack-md">
              <div id="mtVerdictCard" class="card" style="flex:1;display:flex;flex-direction:column;justify-content:space-between;">
                <div>
                  <div class="card-header" style="margin-bottom:10px;">
                    <h2 class="card-title" style="margin:0;font-size:15px;">Resultado da Análise</h2>
                    <span id="mtVerdictBadge" class="badge badge-muted">Aguardando teste</span>
                  </div>
                  <div id="mtVerdictTitle" style="font-size:17px;font-weight:700;color:var(--text-primary);margin-top:6px;">
                    Mova o mouse na arena ao lado
                  </div>
                  <p id="mtVerdictDesc" style="margin:8px 0 0;font-size:13px;color:var(--text-secondary);line-height:1.55;">
                    Faça movimentos circulares contínuos dentro do círculo por cerca de 5 segundos para medir a taxa real de resposta do seu mouse.
                  </p>
                </div>

                <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border-subtle);">
                  <div style="font-size:12px;font-weight:650;color:var(--text-primary);margin-bottom:8px;">Referência rápida</div>
                  <div class="stack-sm" style="font-size:12px;color:var(--text-secondary);">
                    <div class="row-between">
                      <span><strong style="color:var(--status-ok);">1000 Hz+</strong> (Excelente)</span>
                      <span class="mono tabular">~1.0 ms ou menos</span>
                    </div>
                    <div class="row-between">
                      <span><strong style="color:var(--accent);">500 Hz</strong> (Bom)</span>
                      <span class="mono tabular">~2.0 ms</span>
                    </div>
                    <div class="row-between">
                      <span><strong style="color:var(--status-warn);">125–250 Hz</strong> (Básico)</span>
                      <span class="mono tabular">4.0 a 8.0 ms</span>
                    </div>
                  </div>
                </div>
              </div>

              <div class="card" style="padding:14px 16px;">
                <div class="row-between" style="gap:12px;">
                  <div>
                    <div style="font-weight:650;font-size:13.5px;color:var(--text-primary);">Quer melhorar a precisão da mira?</div>
                    <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">Desative a aceleração do Windows e ajuste o mouse em 1 clique.</div>
                  </div>
                  <button id="mtGoMouseTweaksBtn" class="btn btn-primary btn-sm" type="button" style="flex-shrink:0;">Ajustes de Mouse ›</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;

      const startRawBtn = root.querySelector('#mtStartRawBtn');
      const modePill = root.querySelector('#mtModePill');
      const modeHint = root.querySelector('#mtModeHint');
      const arena = root.querySelector('#mtArena');
      const cursorDot = root.querySelector('#mtCursorDot');
      const arenaHzEl = root.querySelector('#mtArenaHz');
      const arenaHintEl = root.querySelector('#mtArenaHint');
      const currentHzEl = root.querySelector('#mtCurrentHz');
      const maxHzEl = root.querySelector('#mtMaxHz');
      const avgHzEl = root.querySelector('#mtAvgHz');
      const respMsEl = root.querySelector('#mtRespMs');
      const verdictBadge = root.querySelector('#mtVerdictBadge');
      const verdictTitle = root.querySelector('#mtVerdictTitle');
      const verdictDesc = root.querySelector('#mtVerdictDesc');

      function setModeBadge(stateKind, detail = '') {
        if (!alive) return;
        if (stateKind === 'active') {
          modePill.className = 'badge badge-ok';
          modePill.textContent = 'Medindo em Raw Input Foreground (1000–8000 Hz) · Clique fora ou aperte ESC para parar';
          modeHint.textContent = '';
          if (startRawBtn) {
            startRawBtn.textContent = 'Parar Teste Raw Input';
            startRawBtn.className = 'btn btn-danger btn-sm';
            startRawBtn.disabled = false;
          }
        } else if (stateKind === 'ready') {
          modePill.className = 'badge badge-accent';
          modePill.textContent = 'Pronto · Clique na arena ou no botão para medir 1000–8000 Hz';
          modeHint.textContent = detail || 'Leitura direta de hardware sem limite do navegador.';
          if (startRawBtn) {
            startRawBtn.textContent = 'Iniciar Teste 1000 Hz+ (Raw Input)';
            startRawBtn.className = 'btn btn-primary btn-sm';
            startRawBtn.disabled = false;
          }
        } else if (stateKind === 'starting') {
          modePill.className = 'badge badge-muted';
          modePill.textContent = 'Iniciando Raw Input Foreground...';
          modeHint.textContent = '';
          if (startRawBtn) {
            startRawBtn.textContent = 'Iniciando...';
            startRawBtn.disabled = true;
          }
        } else {
          modePill.className = 'badge badge-warn';
          modePill.textContent = 'Modo: Navegador (Fallback — precisão limitada)';
          modeHint.textContent = detail
            ? `Raw Input indisponível (${detail}). Mova o mouse na arena para medir.`
            : 'Usando leitura padrão da janela (mouses 1000 Hz podem marcar ~600–700 Hz).';
          if (startRawBtn) {
            startRawBtn.textContent = 'Tentar Raw Input novamente';
            startRawBtn.className = 'btn btn-secondary btn-sm';
            startRawBtn.disabled = false;
          }
        }
      }

      function updateVerdict() {
        const refHz = avgHz >= 80 ? Math.max(avgHz, Math.round(maxHz * 0.9)) : maxHz;
        if (refHz <= 0) {
          verdictBadge.className = 'badge badge-muted';
          verdictBadge.textContent = 'Aguardando teste';
          verdictTitle.textContent = 'Mova o mouse na arena ao lado';
          verdictDesc.textContent =
            'Faça movimentos circulares contínuos dentro do círculo por cerca de 5 segundos para medir a taxa real de resposta do seu mouse.';
          return;
        }

        if (refHz >= 900) {
          verdictBadge.className = 'badge badge-ok';
          verdictBadge.textContent = 'Excelente';
          verdictTitle.textContent = refHz >= 1800 ? 'Excelente (2000 Hz+)' : 'Excelente (1000 Hz+)';
          verdictDesc.textContent =
            'Resposta de ~1 ms ou menos — ideal para jogos competitivos. Seu mouse está enviando atualizações rápidas e suaves para o PC.';
        } else if (refHz >= 450) {
          verdictBadge.className = 'badge badge-accent';
          verdictBadge.textContent = 'Bom';
          verdictTitle.textContent = 'Bom (500 Hz)';
          verdictDesc.textContent =
            'Resposta de ~2 ms. Já oferece ótima fluidez no dia a dia e em jogos; confira no software do seu mouse se ele suporta subir para 1000 Hz.';
        } else {
          verdictBadge.className = 'badge badge-warn';
          verdictBadge.textContent = 'Básico';
          verdictTitle.textContent = 'Básico (125–250 Hz)';
          verdictDesc.textContent =
            'Comum em mouses de escritório. Se o seu mouse for gamer, abra o software do fabricante (Logitech G HUB, Razer Synapse, etc.) e suba para 1000 Hz.';
        }
      }

      function renderNumbers() {
        if (!alive) return;
        currentHzEl.innerHTML = `${esc(currentHz)} <span style="font-size:14px;font-weight:600;color:var(--text-muted);">Hz</span>`;
        maxHzEl.innerHTML = `${esc(maxHz)} <span style="font-size:14px;font-weight:600;color:var(--text-muted);">Hz</span>`;
        avgHzEl.innerHTML = `${esc(avgHz)} <span style="font-size:14px;font-weight:600;color:var(--text-muted);">Hz</span>`;

        const hzForMs = currentHz > 0 ? currentHz : avgHz > 0 ? avgHz : maxHz;
        const msStr = hzForMs > 0 ? (1000 / hzForMs).toFixed(2) : '—';
        respMsEl.innerHTML = `${esc(msStr)} <span style="font-size:14px;font-weight:600;color:var(--text-muted);">ms</span>`;

        arenaHzEl.textContent = currentHz > 0 ? `${currentHz} Hz` : maxHz > 0 ? `${maxHz} Hz` : '—';
        if (rawActive) {
          arena.style.borderColor = 'var(--status-ok)';
          arenaHintEl.textContent =
            currentHz > 0
              ? 'Medindo em tempo real! Continue girando em círculos...'
              : 'Raw Input ativo! Mova o mouse em círculos rápidos aqui dentro.';
        } else if (currentHz > 0) {
          arena.style.borderColor = 'var(--accent)';
          arenaHintEl.textContent = 'Continue girando em círculos para estabilizar a média...';
        } else {
          arena.style.borderColor = pointerInside ? 'var(--accent)' : 'var(--border-strong)';
          if (maxHz > 0) {
            arenaHintEl.textContent = 'Medição registrada! Clique na arena para testar novamente.';
          } else {
            arenaHintEl.textContent = 'Clique aqui para iniciar e mova o mouse em círculos contínuos';
          }
        }

        updateVerdict();
      }

      function updateArenaRect() {
        if (!arena) return;
        arenaRect = arena.getBoundingClientRect();
      }

      function scheduleDotUpdate() {
        if (rafPending || !alive) return;
        rafPending = true;
        rafId = requestAnimationFrame(() => {
          rafPending = false;
          rafId = 0;
          if (!alive) return;
          cursorDot.style.transform = `translate3d(${pointerX}px, ${pointerY}px, 0)`;
        });
      }

      function scheduleIdleReset() {
        if (idleResetTimer) clearTimeout(idleResetTimer);
        idleResetTimer = setTimeout(() => {
          idleResetTimer = null;
          if (!alive) return;
          currentHz = 0;
          renderNumbers();
        }, 700);
      }

      // ---- Win32 Raw Input Tick Handler ----
      function handleRawTick(tick) {
        if (!alive || !tick) return;

        if (tick.deactivated === true) {
          rawActive = false;
          currentHz = 0;
          if (idleResetTimer) {
            clearTimeout(idleResetTimer);
            idleResetTimer = null;
          }
          setModeBadge('ready', maxHz > 0 ? 'Teste pausado — resultado mantido. Clique na arena para medir novamente.' : '');
          renderNumbers();
          return;
        }

        if (!rawActive) return;

        const rawVal = Number(tick.hz ?? tick.currentHz ?? tick.rate ?? 0);
        if (!Number.isFinite(rawVal)) return;

        const hz = Math.min(10000, Math.max(0, Math.round(rawVal)));
        if (hz > 0) {
          currentHz = hz;
          if (hz > maxHz) maxHz = hz;
          hzSamples.push(hz);
          if (hzSamples.length > 200) hzSamples.shift();
          let sum = 0;
          for (let i = 0; i < hzSamples.length; i++) sum += hzSamples[i];
          avgHz = Math.round(sum / hzSamples.length);
          scheduleIdleReset();
        } else {
          currentHz = 0;
        }

        const now = performance.now();
        if (now - lastUiUpdate >= 70 || hz === 0) {
          lastUiUpdate = now;
          renderNumbers();
        }
      }

      async function stopRawSession() {
        rawActive = false;
        currentHz = 0;
        if (idleResetTimer) {
          clearTimeout(idleResetTimer);
          idleResetTimer = null;
        }
        if (window.pulse && typeof window.pulse.stopRawMouse === 'function') {
          try {
            await window.pulse.stopRawMouse();
          } catch {
            // ignore
          }
        }
        if (alive) {
          setModeBadge(rawMode ? 'ready' : 'fallback');
          renderNumbers();
        }
      }

      async function startRawSession() {
        if (!alive || rawStarting) return;
        if (!hasRawApi) {
          rawMode = false;
          rawActive = false;
          setModeBadge('fallback');
          return;
        }

        rawStarting = true;
        setModeBadge('starting');

        try {
          if (!unsubRawTick) {
            unsubRawTick = window.pulse.onRawMouseTick(handleRawTick);
          }

          const rect = arena.getBoundingClientRect();
          const bounds = {
            x: Math.round(window.screenX + rect.left),
            y: Math.round(window.screenY + rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          };

          const res = await window.pulse.startRawMouse({ bounds, boundsIsDip: true });
          if (!alive) {
            if (typeof window.pulse.stopRawMouse === 'function') {
              window.pulse.stopRawMouse().catch(() => {});
            }
            return;
          }

          const startedOk = !!(res && res.ok !== false && (!res.data || res.data.ok !== false));
          if (startedOk) {
            rawMode = true;
            rawActive = true;
            setModeBadge('active');
            renderNumbers();
          } else {
            rawMode = false;
            rawActive = false;
            setModeBadge('fallback', res?.error || res?.data?.error || '');
            renderNumbers();
          }
        } catch (err) {
          if (!alive) return;
          rawMode = false;
          rawActive = false;
          setModeBadge('fallback', err?.message || '');
          renderNumbers();
        } finally {
          rawStarting = false;
        }
      }

      // ---- Pointer Move Handler (Visual dot in Raw mode; full measurement in Fallback mode) ----
      function handlePointerMove(e) {
        if (!alive) return;
        if (!arenaRect) updateArenaRect();
        pointerX = e.clientX - arenaRect.left;
        pointerY = e.clientY - arenaRect.top;
        cursorDot.style.opacity = '0.9';
        scheduleDotUpdate();

        // When Win32 Raw Input is active, do NOT overwrite hardware Hz with Chromium pointermove
        if (rawActive) return;
        // If Raw Input is supported & ready (idle), wait for user click to start foreground capture
        if (rawMode && hasRawApi) return;

        const now = performance.now();
        if (now - lastMoveAt > 450) {
          timestamps = [];
          sessionStart = now;
        }
        lastMoveAt = now;

        const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
        const list = coalesced && coalesced.length ? coalesced : [e];

        for (let i = 0; i < list.length; i++) {
          const ts = typeof list[i].timeStamp === 'number' && list[i].timeStamp > 0 ? list[i].timeStamp : now;
          timestamps.push(ts);
        }

        const latestTs = timestamps[timestamps.length - 1];
        const cutoff = latestTs - 1000;
        let pruneIdx = 0;
        while (pruneIdx < timestamps.length && timestamps[pruneIdx] < cutoff) {
          pruneIdx++;
        }
        if (pruneIdx > 0) {
          timestamps.splice(0, pruneIdx);
        }

        const spanMs = timestamps.length >= 2 ? latestTs - timestamps[0] : 0;
        if (timestamps.length >= 6 && spanMs >= 220) {
          const computedHz = Math.round(((timestamps.length - 1) / spanMs) * 1000);
          currentHz = Math.min(8500, Math.max(1, computedHz));

          if (now - sessionStart >= 350) {
            if (currentHz > maxHz) maxHz = currentHz;
            hzSamples.push(currentHz);
            if (hzSamples.length > 200) hzSamples.shift();
            let sum = 0;
            for (let i = 0; i < hzSamples.length; i++) sum += hzSamples[i];
            avgHz = Math.round(sum / hzSamples.length);
          }
        }

        if (now - lastUiUpdate >= 90) {
          lastUiUpdate = now;
          renderNumbers();
        }

        scheduleIdleReset();
      }

      function handlePointerEnter() {
        pointerInside = true;
        updateArenaRect();
        arena.style.borderColor = 'var(--accent)';
      }

      function handlePointerLeave() {
        pointerInside = false;
        cursorDot.style.opacity = '0';
        if (!rawMode) {
          arena.style.borderColor = 'var(--border-strong)';
          currentHz = 0;
          renderNumbers();
        } else if (currentHz === 0) {
          arena.style.borderColor = 'var(--border-strong)';
        }
      }

      function resetAll() {
        timestamps = [];
        hzSamples = [];
        currentHz = 0;
        maxHz = 0;
        avgHz = 0;
        sessionStart = 0;
        lastMoveAt = 0;
        if (idleResetTimer) {
          clearTimeout(idleResetTimer);
          idleResetTimer = null;
        }
        renderNumbers();
      }

      function handleArenaClick() {
        if (!alive) return;
        if (!rawActive && hasRawApi) {
          startRawSession();
        }
      }

      function handleWindowKeyDown(e) {
        if (e.key === 'Escape' && rawActive) {
          e.preventDefault();
          stopRawSession();
        }
      }

      arena.addEventListener('click', handleArenaClick);
      arena.addEventListener('pointermove', handlePointerMove);
      arena.addEventListener('pointerenter', handlePointerEnter);
      arena.addEventListener('pointerleave', handlePointerLeave);
      window.addEventListener('keydown', handleWindowKeyDown);
      window.addEventListener('resize', updateArenaRect);

      if (startRawBtn) {
        startRawBtn.addEventListener('click', () => {
          if (rawActive) {
            stopRawSession();
          } else {
            startRawSession();
          }
        });
      }

      root.querySelector('#mtResetBtn').addEventListener('click', () => {
        resetAll();
        A.toast('Medição zerada. Clique na arena e mova o mouse para testar novamente.', 'info', 2200);
      });
      root.querySelector('#mtTweaksBtn').addEventListener('click', () => A.navigate('tweaks_mouse'));
      root.querySelector('#mtGoMouseTweaksBtn').addEventListener('click', () => A.navigate('tweaks_mouse'));

      if (hasRawApi) {
        rawMode = true;
        unsubRawTick = window.pulse.onRawMouseTick(handleRawTick);
        setModeBadge('ready');
      } else {
        rawMode = false;
        setModeBadge('fallback');
      }

      return () => {
        alive = false;
        rawActive = false;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        if (idleResetTimer) {
          clearTimeout(idleResetTimer);
          idleResetTimer = null;
        }
        arena.removeEventListener('click', handleArenaClick);
        arena.removeEventListener('pointermove', handlePointerMove);
        arena.removeEventListener('pointerenter', handlePointerEnter);
        arena.removeEventListener('pointerleave', handlePointerLeave);
        window.removeEventListener('keydown', handleWindowKeyDown);
        window.removeEventListener('resize', updateArenaRect);
        if (typeof unsubRawTick === 'function') {
          try {
            unsubRawTick();
          } catch {
            // ignore
          }
          unsubRawTick = null;
        }
        if (window.pulse && typeof window.pulse.stopRawMouse === 'function') {
          try {
            Promise.resolve(window.pulse.stopRawMouse()).catch(() => {});
          } catch {
            // ignore
          }
        }
      };
    },
  };
})();
