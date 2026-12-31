(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  const SOLID_COLORS = [
    { name: 'Preto (0%)', hex: '#000000', darkText: false, tip: 'Procure pixels presos acesos (brancos, verdes ou vermelhos).' },
    { name: 'Branco (100%)', hex: '#ffffff', darkText: true, tip: 'Procure pixels mortos (pontinhos pretos) ou manchas amareladas.' },
    { name: 'Vermelho Puro', hex: '#ff0000', darkText: false, tip: 'Verifica os subpixels vermelhos do painel.' },
    { name: 'Verde Puro', hex: '#00ff00', darkText: true, tip: 'Verifica os subpixels verdes do painel.' },
    { name: 'Azul Puro', hex: '#0000ff', darkText: false, tip: 'Verifica os subpixels azuis do painel.' },
    { name: 'Cinza 5% (Uniformidade OLED)', hex: '#0d0d0d', darkText: false, tip: 'Ideal para checar faixas verticais (banding) em telas OLED.' },
    { name: 'Cinza 15%', hex: '#262626', darkText: false, tip: 'Verifica uniformidade em tons bem escuros.' },
    { name: 'Cinza 50%', hex: '#808080', darkText: false, tip: 'Verifica uniformidade geral e efeito de tela suja (DSE).' },
  ];

  const UFO_BG_MAP = {
    dark: { label: 'Escuro', bg: '#0b0e14', track: '#141923', border: 'rgba(255,255,255,0.08)', text: '#eef0f4' },
    gray: { label: 'Cinza', bg: '#4b5563', track: '#374151', border: 'rgba(255,255,255,0.14)', text: '#f9fafb' },
    light: { label: 'Claro', bg: '#e5e7eb', track: '#d1d5db', border: 'rgba(15,23,42,0.12)', text: '#0f172a' },
  };

  const SPEEDS = [240, 480, 960];

  window.PulsePages.monitor_test = {
    async render(root) {
      const A = window.PulseUI || window.PulseApp;
      const esc = A.escapeHtml;
      const isDryRun = () =>
        typeof A.isDryRun === 'function' ? A.isDryRun() : !!(A.state && A.state.settings && A.state.settings.dryRun);

      let alive = true;
      let displays = [];
      let ufoSpeed = 480;
      let ufoBg = 'dark';
      let activeOverlayCleanup = null;

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Teste de monitor</h1>
            <p class="page-subtitle">Verifique fluidez (Hz), ghosting, pixels mortos e vazamento de luz em tela cheia — sem instalar nada.</p>
          </div>
          <div class="page-actions">
            <button id="monRefreshBtn" class="btn btn-ghost btn-sm" type="button">Atualizar Monitores</button>
          </div>
        </div>

        <div class="stack-md">
          <!-- Detected Monitors Card -->
          <div id="monDisplaysCard" class="card">
            <div class="loading-box"><span class="spinner"></span><span>Detectando monitores conectados...</span></div>
          </div>

          <!-- 3-in-1 Visual Test Suite -->
          <div class="grid-3">
            <!-- Card 1: Motion & Ghosting (UFO style) -->
            <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:14px;">
              <div>
                <div class="row-between" style="margin-bottom:8px;">
                  <span class="badge badge-accent">Movimento & Hz</span>
                </div>
                <h2 class="card-title" style="font-size:15.5px;margin:0;">Teste de Movimento & Ghosting</h2>
                <p class="card-subtitle" style="margin-top:6px;line-height:1.5;">
                  Acompanhe objetos em movimento com os olhos (estilo UFO) para ver nitidez, rastro (ghosting) e taxa real de FPS/Hz.
                </p>

                <div style="margin-top:14px;">
                  <div style="font-size:11.8px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">Velocidade</div>
                  <div id="monSpeedPills" class="row-wrap" style="gap:6px;"></div>
                </div>

                <div style="margin-top:12px;">
                  <div style="font-size:11.8px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">Fundo</div>
                  <div id="monBgPills" class="row-wrap" style="gap:6px;"></div>
                </div>
              </div>

              <button id="monStartUfoBtn" class="btn btn-primary" type="button" style="width:100%;justify-content:center;">
                Iniciar em tela cheia
              </button>
            </div>

            <!-- Card 2: Dead Pixels & OLED Uniformity -->
            <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:14px;">
              <div>
                <div class="row-between" style="margin-bottom:8px;">
                  <span class="badge badge-ok">Painel & OLED</span>
                </div>
                <h2 class="card-title" style="font-size:15.5px;margin:0;">Pixels Mortos & Uniformidade</h2>
                <p class="card-subtitle" style="margin-top:6px;line-height:1.5;">
                  Exibe 8 cores sólidas puras em tela cheia (Preto, Branco, RGB e Cinzas 5%, 15%, 50%) para localizar pixels mortos ou manchas.
                </p>

                <div style="display:flex;gap:4px;margin-top:14px;height:14px;border-radius:99px;overflow:hidden;border:1px solid var(--border-subtle);">
                  ${SOLID_COLORS.map((c) => `<div style="flex:1;background:${c.hex};" title="${esc(c.name)}"></div>`).join('')}
                </div>
                <div style="margin-top:10px;font-size:12px;color:var(--text-secondary);line-height:1.45;">
                  Use <strong>Clique</strong>, <strong>Espaço</strong> ou <strong>Setas</strong> para alternar entre as cores. Pressione <strong>ESC</strong> para sair.
                </div>
              </div>

              <button id="monStartPixelBtn" class="btn btn-primary" type="button" style="width:100%;justify-content:center;">
                Iniciar em tela cheia
              </button>
            </div>

            <!-- Card 3: Backlight Bleed -->
            <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:14px;">
              <div>
                <div class="row-between" style="margin-bottom:8px;">
                  <span class="badge badge-muted">Contraste & Cantos</span>
                </div>
                <h2 class="card-title" style="font-size:15.5px;margin:0;">Vazamento de Luz (Backlight Bleed)</h2>
                <p class="card-subtitle" style="margin-top:6px;line-height:1.5;">
                  Abre uma tela 100% preta pura para inspecionar o brilho uniforme do painel.
                </p>

                <div style="margin-top:14px;padding:11px 12px;border-radius:var(--radius-md);background:var(--bg-card-2);border:1px solid var(--border-subtle);font-size:12px;color:var(--text-secondary);line-height:1.5;">
                  <strong style="color:var(--text-primary);">Dica:</strong> apague a luz do ambiente e veja se há clarões nos cantos no escuro. Clique ou pressione <strong>ESC</strong> para sair.
                </div>
              </div>

              <button id="monStartBleedBtn" class="btn btn-secondary" type="button" style="width:100%;justify-content:center;">
                Abrir tela preta
              </button>
            </div>
          </div>
        </div>
      `;

      function closeActiveOverlay() {
        if (typeof activeOverlayCleanup === 'function') {
          try {
            activeOverlayCleanup();
          } catch {
            // ignore
          }
          activeOverlayCleanup = null;
        }
      }

      function renderControls() {
        const speedBox = root.querySelector('#monSpeedPills');
        speedBox.innerHTML = SPEEDS.map(
          (spd) => `
            <button type="button" class="btn btn-xs ${ufoSpeed === spd ? 'btn-primary' : 'btn-secondary'}" data-speed="${spd}">
              ${spd} px/s
            </button>
          `
        ).join('');
        speedBox.querySelectorAll('[data-speed]').forEach((btn) => {
          btn.addEventListener('click', () => {
            ufoSpeed = Number(btn.dataset.speed) || 480;
            renderControls();
          });
        });

        const bgBox = root.querySelector('#monBgPills');
        bgBox.innerHTML = Object.entries(UFO_BG_MAP)
          .map(
            ([key, info]) => `
              <button type="button" class="btn btn-xs ${ufoBg === key ? 'btn-primary' : 'btn-secondary'}" data-bg="${esc(key)}">
                ${esc(info.label)}
              </button>
            `
          )
          .join('');
        bgBox.querySelectorAll('[data-bg]').forEach((btn) => {
          btn.addEventListener('click', () => {
            ufoBg = btn.dataset.bg || 'dark';
            renderControls();
          });
        });
      }

      async function loadDisplays(force = false) {
        const card = root.querySelector('#monDisplaysCard');
        if (!card) return;
        card.innerHTML = '<div class="loading-box"><span class="spinner"></span><span>Detectando monitores conectados...</span></div>';
        try {
          const res = await window.pulse.listDisplays(force ? { force: true } : undefined);
          if (!alive) return;
          displays = res && res.ok && Array.isArray(res.data) ? res.data : [];
        } catch (err) {
          displays = [];
          if (alive) A.toast((err && err.message) || 'Erro ao detectar monitores.', 'error');
        }
        renderDisplays();
      }

      function renderDisplays() {
        const card = root.querySelector('#monDisplaysCard');
        if (!card) return;

        const needsUpgrade = displays.some((d) => d.needsUpgrade || (d.maxHz && d.currentHz && d.maxHz > d.currentHz));

        card.innerHTML = `
          <div class="card-header" style="margin-bottom:10px;">
            <div>
              <h2 class="card-title" style="margin:0;font-size:15px;">Monitores Detectados</h2>
              <p class="card-subtitle" style="margin-top:3px;">
                ${
                  needsUpgrade
                    ? 'Atenção: pelo menos um monitor está abaixo da taxa máxima de Hz suportada!'
                    : 'Confira a resolução e a taxa de atualização (Hz) atual do seu monitor.'
                }
              </p>
            </div>
            ${
              needsUpgrade
                ? '<button id="monApplyMaxHzBtn" class="btn btn-primary btn-sm" type="button">Aplicar Hz Máximo</button>'
                : '<span class="badge badge-ok">Taxa Máxima Ativa</span>'
            }
          </div>
          ${
            displays.length
              ? `<div class="grid-2">${displays
                  .map((d) => {
                    const canBoost = d.needsUpgrade || (d.maxHz && d.currentHz && d.maxHz > d.currentHz);
                    return `
                      <div class="tweak-row-card" style="padding:12px 14px;">
                        <div class="row-between" style="gap:10px;">
                          <span style="font-weight:650;font-size:13.5px;color:var(--text-primary);">${esc(d.adapter || d.device || 'Monitor')}</span>
                          <span class="badge ${canBoost ? 'badge-warn' : 'badge-ok'} tabular">${esc(d.currentHz || '--')} Hz / Máx ${esc(d.maxHz || '--')} Hz</span>
                        </div>
                        <div style="margin-top:4px;font-size:12.5px;color:var(--text-secondary);" class="tabular">
                          Resolução: ${esc(d.width || '--')} × ${esc(d.height || '--')}${d.device ? ` · ${esc(d.device)}` : ''}
                        </div>
                      </div>
                    `;
                  })
                  .join('')}</div>`
              : '<div class="card-subtitle">Nenhum monitor detalhado retornado pelo Windows.</div>'
          }
        `;

        const maxBtn = card.querySelector('#monApplyMaxHzBtn');
        if (maxBtn) {
          maxBtn.addEventListener('click', async () => {
            maxBtn.disabled = true;
            try {
              const dryRun = isDryRun();
              const res = await window.pulse.setMaxRefreshRates({ dryRun });
              if (!alive) return;
              if (res && res.ok && res.data) {
                const changed = Array.isArray(res.data.changed) ? res.data.changed : [];
                if (changed.length) {
                  A.toast(
                    dryRun
                      ? `[Simulação] ${changed.length} monitor(es) subiriam para Hz máximo.`
                      : `${changed.length} monitor(es) atualizado(s) para o Hz máximo!`,
                    'success'
                  );
                } else {
                  A.toast('Todos os monitores já estão no Hz máximo.', 'info');
                }
                await loadDisplays(true);
              } else {
                A.toast((res && res.error) || 'Não foi possível aplicar Hz máximo.', 'error');
              }
            } catch (err) {
              if (alive) A.toast((err && err.message) || 'Erro inesperado ao aplicar Hz máximo.', 'error');
            } finally {
              if (alive && maxBtn) maxBtn.disabled = false;
            }
          });
        }
      }

      // ---- Fullscreen Test 1: UFO Motion & Ghosting ----
      function launchUfoOverlay() {
        closeActiveOverlay();

        let running = true;
        let rafId = 0;
        let enteredFullscreen = false;
        let curSpeed = ufoSpeed;
        let curBgKey = ufoBg;
        let lastTime = performance.now();
        let fpsFrames = 0;
        let fpsStart = lastTime;
        let measuredFps = 0;
        const offsets = [0, 0, 0];

        const overlay = document.createElement('div');
        overlay.style.cssText =
          'position:fixed;inset:0;z-index:9999;display:flex;flex-direction:column;justify-content:center;gap:28px;padding:48px 0;user-select:none;overflow:hidden;';

        const topBar = document.createElement('div');
        topBar.style.cssText =
          'position:fixed;top:16px;left:20px;right:20px;display:flex;align-items:center;justify-content:space-between;pointer-events:none;z-index:10000;';

        const infoBadge = document.createElement('div');
        infoBadge.style.cssText =
          'padding:8px 14px;border-radius:10px;background:rgba(15,23,42,0.88);color:#eef0f4;border:1px solid rgba(255,255,255,0.14);font-size:12.5px;font-weight:600;pointer-events:auto;display:flex;align-items:center;gap:12px;';

        const fpsBadge = document.createElement('div');
        fpsBadge.className = 'mono tabular';
        fpsBadge.style.cssText =
          'padding:8px 14px;border-radius:10px;background:rgba(15,23,42,0.88);color:#4ade80;border:1px solid rgba(74,222,128,0.35);font-size:14px;font-weight:700;pointer-events:auto;';
        fpsBadge.textContent = '-- FPS / Hz';

        const exitBtn = document.createElement('button');
        exitBtn.type = 'button';
        exitBtn.textContent = 'Sair (ESC)';
        exitBtn.style.cssText =
          'padding:7px 13px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:#ef4444;color:#fff;font-size:12.5px;font-weight:650;cursor:pointer;font-family:inherit;pointer-events:auto;';

        const rightControls = document.createElement('div');
        rightControls.style.cssText = 'display:flex;align-items:center;gap:10px;pointer-events:auto;';
        rightControls.appendChild(fpsBadge);
        rightControls.appendChild(exitBtn);

        topBar.appendChild(infoBadge);
        topBar.appendChild(rightControls);

        const trackDefs = [
          { label: 'Velocidade 1× (Alto contraste)', mult: 1.0, accent: '#38bdf8' },
          { label: 'Velocidade 1× (Médio contraste)', mult: 1.0, accent: '#22c55e' },
          { label: 'Velocidade 0.5× (Referência)', mult: 0.5, accent: '#f59e0b' },
        ];

        const trackEls = [];
        const runnerEls = [];

        const loopStep = 236; // 76px UFO + 160px gap
        const ufoCount = Math.ceil((window.screen.width || 1920) / loopStep) + 2;

        trackDefs.forEach((td) => {
          const track = document.createElement('div');
          track.style.cssText =
            'position:relative;width:100%;height:96px;overflow:hidden;border-top:1px solid transparent;border-bottom:1px solid transparent;';

          const label = document.createElement('div');
          label.textContent = td.label;
          label.style.cssText =
            'position:absolute;left:16px;top:8px;font-size:11px;font-weight:600;opacity:0.65;z-index:2;';
          track.appendChild(label);

          const runner = document.createElement('div');
          runner.style.cssText =
            'position:absolute;top:24px;left:0;display:flex;align-items:center;gap:160px;will-change:transform;';

          // Dynamic UFO count for 1080p, 1440p, 4K, and ultrawide monitors
          for (let i = 0; i < ufoCount; i++) {
            const ufo = document.createElement('div');
            ufo.style.cssText =
              'width:76px;height:50px;position:relative;flex-shrink:0;display:flex;flex-direction:column;align-items:center;justify-content:center;';
            ufo.innerHTML = `
              <div style="width:36px;height:16px;border-radius:18px 18px 4px 4px;background:${td.accent};border:2px solid #ffffff;"></div>
              <div style="width:72px;height:18px;border-radius:99px;background:#111827;border:2px solid #ffffff;margin-top:-3px;display:flex;align-items:center;justify-content:space-around;padding:0 8px;">
                <span style="width:6px;height:6px;border-radius:50%;background:#facc15;"></span>
                <span style="width:6px;height:6px;border-radius:50%;background:#38bdf8;"></span>
                <span style="width:6px;height:6px;border-radius:50%;background:#facc15;"></span>
              </div>
              <div style="width:2px;height:10px;background:#ffffff;margin-top:2px;"></div>
            `;
            runner.appendChild(ufo);
          }

          track.appendChild(runner);
          overlay.appendChild(track);
          trackEls.push(track);
          runnerEls.push(runner);
        });

        overlay.appendChild(topBar);
        document.body.appendChild(overlay);

        function applyTheme() {
          const theme = UFO_BG_MAP[curBgKey] || UFO_BG_MAP.dark;
          overlay.style.background = theme.bg;
          overlay.style.color = theme.text;
          trackEls.forEach((tr) => {
            tr.style.background = theme.track;
            tr.style.borderColor = theme.border;
          });
          infoBadge.textContent = `Velocidade: ${curSpeed} px/s · Fundo: ${theme.label} · ↑/↓ velocidade · B fundo · ESC sair`;
        }

        applyTheme();

        function frame(now) {
          if (!running) return;
          const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
          lastTime = now;

          fpsFrames++;
          if (now - fpsStart >= 500) {
            measuredFps = Math.round((fpsFrames * 1000) / (now - fpsStart));
            fpsBadge.textContent = `${measuredFps} FPS / Hz`;
            fpsFrames = 0;
            fpsStart = now;
          }

          for (let i = 0; i < trackDefs.length; i++) {
            offsets[i] = (offsets[i] + curSpeed * trackDefs[i].mult * dt) % loopStep;
            runnerEls[i].style.transform = `translate3d(${offsets[i] - loopStep}px, 0, 0)`;
          }

          rafId = requestAnimationFrame(frame);
        }

        function onKeyDown(e) {
          if (e.key === 'Escape') {
            e.preventDefault();
            cleanup();
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            const idx = SPEEDS.indexOf(curSpeed);
            curSpeed = SPEEDS[Math.min(SPEEDS.length - 1, idx >= 0 ? idx + 1 : 2)];
            applyTheme();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            const idx = SPEEDS.indexOf(curSpeed);
            curSpeed = SPEEDS[Math.max(0, idx >= 0 ? idx - 1 : 0)];
            applyTheme();
          } else if (e.key === 'b' || e.key === 'B') {
            e.preventDefault();
            const keys = Object.keys(UFO_BG_MAP);
            curBgKey = keys[(keys.indexOf(curBgKey) + 1) % keys.length];
            applyTheme();
          }
        }

        function onFullscreenChange() {
          if (document.fullscreenElement === overlay) {
            enteredFullscreen = true;
          } else if (enteredFullscreen) {
            cleanup();
          }
        }

        function cleanup() {
          if (!running) return;
          running = false;
          if (rafId) cancelAnimationFrame(rafId);
          window.removeEventListener('keydown', onKeyDown);
          document.removeEventListener('fullscreenchange', onFullscreenChange);
          if (document.fullscreenElement === overlay) {
            document.exitFullscreen?.().catch(() => {});
          }
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
          if (activeOverlayCleanup === cleanup) activeOverlayCleanup = null;
        }

        exitBtn.addEventListener('click', cleanup);
        window.addEventListener('keydown', onKeyDown);
        document.addEventListener('fullscreenchange', onFullscreenChange);
        activeOverlayCleanup = cleanup;
        overlay.requestFullscreen?.().catch(() => {});
        rafId = requestAnimationFrame(frame);
      }

      // ---- Fullscreen Test 2: Dead Pixels & OLED Uniformity ----
      function launchSolidColorsOverlay() {
        closeActiveOverlay();

        let idx = 0;
        let hideTimer = null;
        let closed = false;
        let enteredFullscreen = false;

        const overlay = document.createElement('div');
        overlay.style.cssText =
          'position:fixed;inset:0;z-index:9999;cursor:pointer;user-select:none;display:flex;align-items:flex-end;justify-content:center;padding:28px;';

        const hint = document.createElement('div');
        hint.style.cssText =
          'padding:10px 18px;border-radius:10px;background:rgba(15,23,42,0.84);color:#f8fafc;border:1px solid rgba(255,255,255,0.16);font-size:13px;text-align:center;transition:opacity 300ms ease-out;pointer-events:none;';
        overlay.appendChild(hint);
        document.body.appendChild(overlay);

        function showHintBriefly() {
          hint.style.opacity = '1';
          if (hideTimer) clearTimeout(hideTimer);
          hideTimer = setTimeout(() => {
            hint.style.opacity = '0';
          }, 2600);
        }

        function applyColor() {
          const item = SOLID_COLORS[idx];
          overlay.style.background = item.hex;
          hint.innerHTML = `
            <div style="font-weight:700;">${idx + 1}/${SOLID_COLORS.length} · ${esc(item.name)}</div>
            <div style="font-size:11.8px;opacity:0.85;margin-top:3px;">${esc(item.tip)}</div>
            <div style="font-size:11px;opacity:0.65;margin-top:4px;">Clique ou Espaço para trocar cor · ESC para sair</div>
          `;
          showHintBriefly();
        }

        function nextColor() {
          idx = (idx + 1) % SOLID_COLORS.length;
          applyColor();
        }

        function prevColor() {
          idx = (idx - 1 + SOLID_COLORS.length) % SOLID_COLORS.length;
          applyColor();
        }

        function onKeyDown(e) {
          if (e.key === 'Escape') {
            e.preventDefault();
            cleanup();
          } else if (e.key === ' ' || e.key === 'ArrowRight' || e.key === 'Enter') {
            e.preventDefault();
            nextColor();
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            prevColor();
          }
        }

        function onFullscreenChange() {
          if (document.fullscreenElement === overlay) {
            enteredFullscreen = true;
          } else if (enteredFullscreen) {
            cleanup();
          }
        }

        function cleanup() {
          if (closed) return;
          closed = true;
          if (hideTimer) {
            clearTimeout(hideTimer);
            hideTimer = null;
          }
          window.removeEventListener('keydown', onKeyDown);
          document.removeEventListener('fullscreenchange', onFullscreenChange);
          if (document.fullscreenElement === overlay) {
            document.exitFullscreen?.().catch(() => {});
          }
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
          if (activeOverlayCleanup === cleanup) activeOverlayCleanup = null;
        }

        overlay.addEventListener('click', nextColor);
        window.addEventListener('keydown', onKeyDown);
        document.addEventListener('fullscreenchange', onFullscreenChange);
        activeOverlayCleanup = cleanup;
        overlay.requestFullscreen?.().catch(() => {});
        applyColor();
      }

      // ---- Fullscreen Test 3: Backlight Bleed ----
      function launchBlackOverlay() {
        closeActiveOverlay();

        let hideTimer = null;
        let closed = false;
        let enteredFullscreen = false;
        const overlay = document.createElement('div');
        overlay.style.cssText =
          'position:fixed;inset:0;z-index:9999;background:#000000;cursor:pointer;user-select:none;display:flex;align-items:flex-end;justify-content:center;padding:28px;';

        const hint = document.createElement('div');
        hint.style.cssText =
          'padding:10px 18px;border-radius:10px;background:rgba(255,255,255,0.08);color:#d1d5db;border:1px solid rgba(255,255,255,0.14);font-size:12.5px;transition:opacity 350ms ease-out;pointer-events:none;';
        hint.textContent = 'Veja se há clarões nos cantos no escuro · Clique ou pressione ESC para sair';
        overlay.appendChild(hint);
        document.body.appendChild(overlay);

        hideTimer = setTimeout(() => {
          hint.style.opacity = '0';
        }, 2800);

        function onKeyDown(e) {
          if (e.key === 'Escape' || e.key === ' ') {
            e.preventDefault();
            cleanup();
          }
        }

        function onFullscreenChange() {
          if (document.fullscreenElement === overlay) {
            enteredFullscreen = true;
          } else if (enteredFullscreen) {
            cleanup();
          }
        }

        function cleanup() {
          if (closed) return;
          closed = true;
          if (hideTimer) {
            clearTimeout(hideTimer);
            hideTimer = null;
          }
          window.removeEventListener('keydown', onKeyDown);
          document.removeEventListener('fullscreenchange', onFullscreenChange);
          if (document.fullscreenElement === overlay) {
            document.exitFullscreen?.().catch(() => {});
          }
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
          if (activeOverlayCleanup === cleanup) activeOverlayCleanup = null;
        }

        overlay.addEventListener('click', cleanup);
        window.addEventListener('keydown', onKeyDown);
        document.addEventListener('fullscreenchange', onFullscreenChange);
        activeOverlayCleanup = cleanup;
        overlay.requestFullscreen?.().catch(() => {});
      }

      root.querySelector('#monRefreshBtn').addEventListener('click', () => loadDisplays(true));
      root.querySelector('#monStartUfoBtn').addEventListener('click', launchUfoOverlay);
      root.querySelector('#monStartPixelBtn').addEventListener('click', launchSolidColorsOverlay);
      root.querySelector('#monStartBleedBtn').addEventListener('click', launchBlackOverlay);

      renderControls();
      loadDisplays(false);

      return () => {
        alive = false;
        closeActiveOverlay();
      };
    },
  };
})();
