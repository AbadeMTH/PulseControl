(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  const PRESETS = [
    {
      id: 'default',
      name: 'Padrão do Windows',
      desc: 'Cores neutras de fábrica, sem nenhuma alteração na tela.',
      values: { brightness: 0, contrast: 0, gamma: 1.0, warmth: 0 },
      swatch: 'linear-gradient(90deg, #1e293b 0%, #64748b 50%, #e2e8f0 100%)',
    },
    {
      id: 'gamer',
      name: 'Gamer Vivo',
      desc: 'Mais nitidez e contraste para enxergar inimigos e detalhes em jogos.',
      values: { brightness: 6, contrast: 18, gamma: 1.12, warmth: -4 },
      swatch: 'linear-gradient(90deg, #0ea5e9 0%, #22c55e 50%, #facc15 100%)',
    },
    {
      id: 'focus',
      name: 'Foco & Leitura',
      desc: 'Contraste equilibrado e tom suave para trabalhar ou estudar por horas.',
      values: { brightness: -4, contrast: 8, gamma: 1.0, warmth: 8 },
      swatch: 'linear-gradient(90deg, #334155 0%, #94a3b8 50%, #fef3c7 100%)',
    },
    {
      id: 'night',
      name: 'Conforto Noturno',
      desc: 'Luz mais quente e menos brilho para descansar os olhos à noite.',
      values: { brightness: -10, contrast: -4, gamma: 0.95, warmth: 24 },
      swatch: 'linear-gradient(90deg, #431407 0%, #c2410c 50%, #fed7aa 100%)',
    },
    {
      id: 'cinema',
      name: 'Cinema',
      desc: 'Tons mais profundos e levemente aquecidos para filmes e séries.',
      values: { brightness: -4, contrast: 14, gamma: 1.08, warmth: 10 },
      swatch: 'linear-gradient(90deg, #0f172a 0%, #7c3aed 50%, #fb923c 100%)',
    },
  ];

  function clamp(num, min, max, fallback) {
    const n = Number(num);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function detectPresetId(st) {
    for (const p of PRESETS) {
      if (
        Math.abs(st.brightness - p.values.brightness) < 0.5 &&
        Math.abs(st.contrast - p.values.contrast) < 0.5 &&
        Math.abs(st.gamma - p.values.gamma) < 0.015 &&
        Math.abs(st.warmth - p.values.warmth) < 0.5
      ) {
        return p.id;
      }
    }
    return 'custom';
  }

  function buildPreviewFilter(st) {
    const b = (1 + st.brightness / 100) * (0.85 + st.gamma * 0.15);
    const c = 1 + st.contrast / 100;
    const warmSepia = st.warmth > 0 ? Math.min(0.45, (st.warmth / 30) * 0.35) : 0;
    const coolHue = st.warmth < 0 ? Math.round((st.warmth / 30) * 14) : 0;
    return `brightness(${b.toFixed(2)}) contrast(${c.toFixed(2)}) sepia(${warmSepia.toFixed(2)}) hue-rotate(${coolHue}deg)`;
  }

  function formatSigned(val, suffix = '') {
    const n = Math.round(Number(val) || 0);
    return `${n > 0 ? '+' : ''}${n}${suffix}`;
  }

  window.PulsePages.colors = {
    async render(root) {
      const A = window.PulseUI || window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let debounceTimer = null;
      let state = { brightness: 0, contrast: 0, gamma: 1.0, warmth: 0 };
      let activePreset = 'default';
      let lastRenderedPreset = null;
      let applySeq = 0;
      let applying = false;

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Cores da tela</h1>
            <p class="page-subtitle">Ajuste as cores e o conforto visual do seu monitor na hora. Ao fechar o PulseControl, tudo volta ao padrão do Windows automaticamente.</p>
          </div>
          <div class="page-actions">
            <button id="colResetTopBtn" class="btn btn-secondary btn-sm" type="button">Restaurar padrão do Windows</button>
          </div>
        </div>

        <div class="stack-md">
          <!-- Presets -->
          <div class="card">
            <div class="card-header" style="margin-bottom:12px;">
              <div>
                <h2 class="card-title" style="margin:0;font-size:15px;">Perfis Prontos (1 clique)</h2>
                <p class="card-subtitle" style="margin-top:3px;">Escolha o visual ideal para o que você está fazendo agora.</p>
              </div>
              <span id="colPresetBadge" class="badge badge-accent">Padrão do Windows</span>
            </div>
            <div id="colPresetsGrid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;"></div>
          </div>

          <!-- Preview Strip + Fine-Tuning Sliders -->
          <div class="grid-2" style="align-items:start;">
            <div class="card">
              <div class="card-header" style="margin-bottom:12px;">
                <div>
                  <h2 class="card-title" style="margin:0;font-size:15px;">Ajuste Fino</h2>
                  <p class="card-subtitle" style="margin-top:3px;">Mova os controles deslizantes para calibrar do seu jeito.</p>
                </div>
                <span id="colStatusText" style="font-size:12px;color:var(--text-muted);">Pronto</span>
              </div>

              <div class="stack-md">
                <div>
                  <div class="row-between" style="margin-bottom:6px;">
                    <label for="colBrightness" style="font-size:13px;font-weight:600;color:var(--text-primary);">Brilho</label>
                    <span id="colBrightnessVal" class="badge badge-muted mono tabular">0%</span>
                  </div>
                  <input id="colBrightness" type="range" min="-40" max="40" step="1" value="0" style="width:100%;accent-color:var(--accent);cursor:pointer;" />
                  <div class="row-between" style="font-size:11px;color:var(--text-muted);margin-top:2px;">
                    <span>Mais escuro (-40)</span>
                    <span>Padrão (0)</span>
                    <span>Mais claro (+40)</span>
                  </div>
                </div>

                <div>
                  <div class="row-between" style="margin-bottom:6px;">
                    <label for="colContrast" style="font-size:13px;font-weight:600;color:var(--text-primary);">Contraste</label>
                    <span id="colContrastVal" class="badge badge-muted mono tabular">0%</span>
                  </div>
                  <input id="colContrast" type="range" min="-40" max="40" step="1" value="0" style="width:100%;accent-color:var(--accent);cursor:pointer;" />
                  <div class="row-between" style="font-size:11px;color:var(--text-muted);margin-top:2px;">
                    <span>Suave (-40)</span>
                    <span>Padrão (0)</span>
                    <span>Intenso (+40)</span>
                  </div>
                </div>

                <div>
                  <div class="row-between" style="margin-bottom:6px;">
                    <label for="colGamma" style="font-size:13px;font-weight:600;color:var(--text-primary);">Gama</label>
                    <span id="colGammaVal" class="badge badge-muted mono tabular">1.00</span>
                  </div>
                  <input id="colGamma" type="range" min="0.60" max="2.00" step="0.02" value="1.00" style="width:100%;accent-color:var(--accent);cursor:pointer;" />
                  <div class="row-between" style="font-size:11px;color:var(--text-muted);margin-top:2px;">
                    <span>0.60 (Escuro)</span>
                    <span>1.00 (Padrão)</span>
                    <span>2.00 (Claro)</span>
                  </div>
                </div>

                <div>
                  <div class="row-between" style="margin-bottom:6px;">
                    <label for="colWarmth" style="font-size:13px;font-weight:600;color:var(--text-primary);">Temperatura de cor</label>
                    <span id="colWarmthVal" class="badge badge-muted mono tabular">0 (Neutro)</span>
                  </div>
                  <input id="colWarmth" type="range" min="-30" max="30" step="1" value="0" style="width:100%;accent-color:var(--accent);cursor:pointer;" />
                  <div class="row-between" style="font-size:11px;color:var(--text-muted);margin-top:2px;">
                    <span>Frio / Azulado (-30)</span>
                    <span>Neutro (0)</span>
                    <span>Quente / Conforto (+30)</span>
                  </div>
                </div>
              </div>
            </div>

            <!-- Visual Preview Strip & Info -->
            <div class="stack-md">
              <div class="card">
                <div class="card-header" style="margin-bottom:10px;">
                  <div>
                    <h2 class="card-title" style="margin:0;font-size:15px;">Prévia Visual</h2>
                    <p class="card-subtitle" style="margin-top:3px;">Compare tons escuros, médios, claros e cores vivas.</p>
                  </div>
                </div>

                <div id="colPreviewBox" style="border-radius:var(--radius-md);overflow:hidden;border:1px solid var(--border-subtle);transition:filter 100ms ease-out;">
                  <!-- Color spectrum -->
                  <div style="height:36px;background:linear-gradient(90deg,#ef4444 0%,#f59e0b 20%,#eab308 38%,#22c55e 56%,#06b6d4 74%,#3b82f6 88%,#a855f7 100%);"></div>
                  <!-- Grayscale steps -->
                  <div style="display:grid;grid-template-columns:repeat(8,1fr);height:26px;">
                    <div style="background:#050505;"></div>
                    <div style="background:#1c1c1c;"></div>
                    <div style="background:#3a3a3a;"></div>
                    <div style="background:#5c5c5c;"></div>
                    <div style="background:#808080;"></div>
                    <div style="background:#a6a6a6;"></div>
                    <div style="background:#d0d0d0;"></div>
                    <div style="background:#ffffff;"></div>
                  </div>
                  <!-- Sample text contrast strip -->
                  <div style="display:grid;grid-template-columns:1fr 1fr;">
                    <div style="padding:12px 14px;background:#0f172a;color:#f8fafc;font-size:12.5px;">
                      <div style="font-weight:700;">Texto no escuro</div>
                      <div style="color:#94a3b8;font-size:11.5px;margin-top:2px;">Detalhes em sombras e jogos</div>
                    </div>
                    <div style="padding:12px 14px;background:#f8fafc;color:#0f172a;font-size:12.5px;">
                      <div style="font-weight:700;">Texto no claro</div>
                      <div style="color:#475569;font-size:11.5px;margin-top:2px;">Leitura de sites e documentos</div>
                    </div>
                  </div>
                </div>

                <div style="margin-top:14px;padding:12px 14px;border-radius:var(--radius-md);background:var(--bg-card-2);border:1px solid var(--border-subtle);font-size:12.5px;color:var(--text-secondary);line-height:1.5;">
                  <strong style="color:var(--text-primary);">100% seguro e temporário:</strong> o ajuste atua diretamente na curva de cores do monitor sem instalar drivers extras. Se não gostar, clique no botão abaixo a qualquer momento.
                </div>

                <div style="margin-top:14px;display:flex;justify-content:flex-end;">
                  <button id="colResetBottomBtn" class="btn btn-primary" type="button" style="width:100%;justify-content:center;">
                    Restaurar padrão do Windows
                  </button>
                </div>
              </div>

              <div class="card">
                <div class="row-between" style="gap:10px;">
                  <div>
                    <div style="font-weight:650;font-size:14px;color:var(--text-primary);">Cores por jogo</div>
                    <div id="colPerGameSub" style="font-size:12px;color:var(--text-secondary);margin-top:3px;">
                      Escolha um perfil de cor (ex.: Gamer Vivo) para cada jogo na aba Jogos — aplicado automaticamente ao iniciar.
                    </div>
                  </div>
                  <button id="colGoGamesBtn" class="btn btn-secondary btn-sm" type="button" style="flex-shrink:0;">Configurar por jogo ›</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;

      const brightnessInput = root.querySelector('#colBrightness');
      const contrastInput = root.querySelector('#colContrast');
      const gammaInput = root.querySelector('#colGamma');
      const warmthInput = root.querySelector('#colWarmth');

      const brightnessVal = root.querySelector('#colBrightnessVal');
      const contrastVal = root.querySelector('#colContrastVal');
      const gammaVal = root.querySelector('#colGammaVal');
      const warmthVal = root.querySelector('#colWarmthVal');

      const previewBox = root.querySelector('#colPreviewBox');
      const colGoGamesBtn = root.querySelector('#colGoGamesBtn');
      const colPerGameSub = root.querySelector('#colPerGameSub');
      if (colGoGamesBtn) {
        colGoGamesBtn.addEventListener('click', () => A.navigate('games'));
      }
      if (window.pulse && typeof window.pulse.listGames === 'function' && colPerGameSub) {
        window.pulse
          .listGames()
          .then((res) => {
            if (!alive || !res || !res.ok || !Array.isArray(res.data)) return;
            const withColors = res.data.filter((g) => g && g.settings && g.settings.colorPreset);
            if (withColors.length > 0) {
              const names = withColors.slice(0, 3).map((g) => g.name).join(', ');
              colPerGameSub.textContent = `${withColors.length} jogo(s) com cor própria: ${names}${withColors.length > 3 ? '...' : ''}.`;
            }
          })
          .catch(() => {});
      }
      const presetBadge = root.querySelector('#colPresetBadge');
      const statusText = root.querySelector('#colStatusText');
      const presetsGrid = root.querySelector('#colPresetsGrid');

      function renderPresets() {
        lastRenderedPreset = activePreset;
        presetsGrid.innerHTML = PRESETS.map((p) => {
          const isActive = activePreset === p.id;
          return `
            <button
              type="button"
              data-preset-id="${esc(p.id)}"
              style="
                text-align:left;
                padding:12px;
                border-radius:var(--radius-md);
                border:1px solid ${isActive ? 'var(--accent)' : 'var(--border-subtle)'};
                background:${isActive ? 'var(--accent-soft)' : 'var(--bg-card-2)'};
                color:var(--text-primary);
                cursor:pointer;
                font-family:inherit;
                display:flex;
                flex-direction:column;
                gap:8px;
                transition:border-color 140ms ease-out, background 140ms ease-out;
              "
            >
              <div style="height:8px;width:100%;border-radius:99px;background:${p.swatch};"></div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                <span style="font-weight:650;font-size:13.2px;color:var(--text-primary);">${esc(p.name)}</span>
                ${isActive ? '<span class="badge badge-accent" style="font-size:10px;padding:1px 6px;">Ativo</span>' : ''}
              </div>
              <span style="font-size:11.8px;color:var(--text-secondary);line-height:1.4;">${esc(p.desc)}</span>
            </button>
          `;
        }).join('');

        presetsGrid.querySelectorAll('[data-preset-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const preset = PRESETS.find((item) => item.id === btn.dataset.presetId);
            if (!preset) return;
            state = { ...preset.values };
            activePreset = preset.id;
            syncControls();
            if (preset.id === 'default') {
              doReset(false);
            } else {
              sendApplyImmediate(preset.name);
            }
          });
        });
      }

      function syncControls() {
        brightnessInput.value = String(state.brightness);
        contrastInput.value = String(state.contrast);
        gammaInput.value = state.gamma.toFixed(2);
        warmthInput.value = String(state.warmth);

        brightnessVal.textContent = formatSigned(state.brightness, '%');
        contrastVal.textContent = formatSigned(state.contrast, '%');
        gammaVal.textContent = state.gamma.toFixed(2);
        if (state.warmth > 0) {
          warmthVal.textContent = `+${Math.round(state.warmth)} (Quente)`;
        } else if (state.warmth < 0) {
          warmthVal.textContent = `${Math.round(state.warmth)} (Frio)`;
        } else {
          warmthVal.textContent = '0 (Neutro)';
        }

        previewBox.style.filter = buildPreviewFilter(state);

        activePreset = detectPresetId(state);
        const found = PRESETS.find((p) => p.id === activePreset);
        presetBadge.textContent = found ? found.name : 'Personalizado';
        if (lastRenderedPreset !== activePreset) {
          renderPresets();
        }
      }

      async function sendApplyImmediate(label) {
        if (!alive) return;
        if (!window.pulse || typeof window.pulse.applyColors !== 'function') {
          statusText.textContent = 'Indisponível';
          return;
        }
        const seq = ++applySeq;
        applying = true;
        statusText.textContent = 'Aplicando...';
        try {
          const payload = {
            brightness: Math.round(state.brightness),
            contrast: Math.round(state.contrast),
            gamma: Number(state.gamma.toFixed(2)),
            warmth: Math.round(state.warmth),
            temperature: Math.round(state.warmth),
            preset: activePreset,
          };
          const res = await window.pulse.applyColors(payload);
          if (!alive || seq !== applySeq) return;
          const inner = res && res.data && typeof res.data === 'object' ? res.data : res;
          if (res && res.ok !== false && (!inner || inner.ok !== false)) {
            statusText.textContent = 'Aplicado';
            if (label) {
              A.toast(`Perfil "${label}" aplicado na tela.`, 'success', 2400);
            }
          } else {
            statusText.textContent = 'Erro ao aplicar';
            A.toast((inner && inner.message) || (res && res.error) || 'Não foi possível aplicar as cores no monitor.', 'error');
          }
        } catch (err) {
          if (!alive || seq !== applySeq) return;
          statusText.textContent = 'Erro';
          A.toast(err.message || 'Falha ao aplicar cores.', 'error');
        } finally {
          if (seq === applySeq) applying = false;
        }
      }

      function scheduleApply() {
        if (debounceTimer) clearTimeout(debounceTimer);
        statusText.textContent = 'Ajustando...';
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          sendApplyImmediate(null);
        }, 80);
      }

      async function doReset(showToast = true) {
        if (debounceTimer) {
          clearTimeout(debounceTimer);
          debounceTimer = null;
        }
        const seq = ++applySeq;
        state = { brightness: 0, contrast: 0, gamma: 1.0, warmth: 0 };
        activePreset = 'default';
        syncControls();

        if (!window.pulse || typeof window.pulse.resetColors !== 'function') {
          return;
        }
        statusText.textContent = 'Restaurando...';
        try {
          const res = await window.pulse.resetColors();
          if (!alive || seq !== applySeq) return;
          if (res && res.ok !== false) {
            statusText.textContent = 'Padrão do Windows';
            if (showToast) {
              A.toast('Cores restauradas para o padrão do Windows.', 'info');
            }
          } else {
            statusText.textContent = 'Erro ao restaurar';
            A.toast((res && res.error) || 'Não foi possível restaurar as cores.', 'error');
          }
        } catch (err) {
          if (!alive || seq !== applySeq) return;
          statusText.textContent = 'Erro';
          A.toast(err.message || 'Erro ao restaurar cores.', 'error');
        }
      }

      function onSliderInput() {
        state = {
          brightness: clamp(brightnessInput.value, -40, 40, 0),
          contrast: clamp(contrastInput.value, -40, 40, 0),
          gamma: clamp(gammaInput.value, 0.6, 2.0, 1.0),
          warmth: clamp(warmthInput.value, -30, 30, 0),
        };
        syncControls();
        scheduleApply();
      }

      brightnessInput.addEventListener('input', onSliderInput);
      contrastInput.addEventListener('input', onSliderInput);
      gammaInput.addEventListener('input', onSliderInput);
      warmthInput.addEventListener('input', onSliderInput);

      root.querySelector('#colResetTopBtn').addEventListener('click', () => doReset(true));
      root.querySelector('#colResetBottomBtn').addEventListener('click', () => doReset(true));

      // Load current state from backend
      syncControls();
      if (window.pulse && typeof window.pulse.getColors === 'function') {
        try {
          const res = await window.pulse.getColors();
          if (alive && res && res.ok !== false) {
            const d = res.data || res;
            if (d && typeof d === 'object') {
              state = {
                brightness: clamp(d.brightness, -40, 40, 0),
                contrast: clamp(d.contrast, -40, 40, 0),
                gamma: clamp(d.gamma, 0.6, 2.0, 1.0),
                warmth: clamp(d.warmth !== undefined ? d.warmth : d.temperature, -30, 30, 0),
              };
              syncControls();
            }
          }
        } catch {
          // keep default state
        }
      }

      return () => {
        alive = false;
        if (debounceTimer) {
          clearTimeout(debounceTimer);
          debounceTimer = null;
        }
      };
    },
  };
})();
