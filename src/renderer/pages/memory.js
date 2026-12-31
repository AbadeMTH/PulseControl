(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  window.PulsePages.memory = {
    async render(root) {
      const A = window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let timerId = null;
      let inFlight = false;
      const ramHistory = [];
      let lastSamplePushAt = 0;
      let lastPct = 0;
      let lastProcSig = '';
      let ramSpeedLabel = 'RAM';
      let cachedThemeColors = { errColor: '#ef4444', accColor: '#1a9dff', accRgb: '26, 157, 255' };

      function refreshThemeColors() {
        const cs = getComputedStyle(document.documentElement);
        cachedThemeColors = {
          errColor: cs.getPropertyValue('--status-err').trim() || '#ef4444',
          accColor: cs.getPropertyValue('--accent').trim() || '#1a9dff',
          accRgb: cs.getPropertyValue('--accent-rgb').trim() || '26, 157, 255',
        };
      }
      refreshThemeColors();

      // Hydrate real RAM DDR type/MHz from getSystemInfo() (10-min cached)
      try {
        if (window.pulse && typeof window.pulse.getSystemInfo === 'function') {
          window.pulse.getSystemInfo().then((infoRes) => {
            if (!alive || !infoRes || !infoRes.ok || !infoRes.data) return;
            const d = infoRes.data;
            const mem = d.memory || d.ram || {};
            const typeStr = mem.type && mem.type !== 'Desconhecido' ? mem.type : mem.ddr || '';
            const mhz = mem.configuredSpeedMhz || mem.speedMhz || mem.speed || '';
            if (typeStr && mhz) ramSpeedLabel = `${typeStr} ${mhz}`;
            else if (mhz) ramSpeedLabel = `${mhz} MHz`;
            else if (typeStr) ramSpeedLabel = String(typeStr);
            const artEl = root.querySelector('#memRamArtWrap');
            if (artEl && window.PulseArt && typeof window.PulseArt.ramSticks === 'function') {
              artEl.innerHTML = window.PulseArt.ramSticks(ramSpeedLabel);
            }
          }).catch(() => {});
        }
      } catch {
        // ignora
      }

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Memória RAM</h1>
            <p class="page-subtitle">Monitore o uso real em tempo real, libere Working Set / cache ocioso e feche aplicativos pesados com segurança.</p>
          </div>
          <div class="page-actions">
            <button id="memRefreshBtn" class="btn btn-ghost btn-sm" type="button">
              ${A.icon('refresh', 14)} Atualizar
            </button>
          </div>
        </div>

        <div class="stack-md">
          <div id="memCleanResult" class="callout callout-emerald hidden"></div>

          <!-- Top Memory Visual Card: RAM Art + Big KPIs + 36-Pill Segmented Bar -->
          <div class="card" style="padding:20px;">
            <div style="display:flex;gap:24px;align-items:center;flex-wrap:wrap;">
              <!-- Left: RAM Sticks Art + Compact Usage Ring -->
              <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;min-width:176px;padding:12px 16px;border-radius:12px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
                <div id="memRamArtWrap">
                  ${window.PulseArt && typeof window.PulseArt.ramSticks === 'function' ? window.PulseArt.ramSticks(ramSpeedLabel) : ''}
                </div>
                <div id="memRingWrap">${A.renderScoreRing(0, 'RAM em uso', 102, { invertColor: true })}</div>
              </div>

              <!-- Right: Big KPIs + 36-Pill Segmented Bar + 3 Action Buttons -->
              <div style="flex:1;min-width:280px;" class="stack-md">
                <div class="grid-4" style="gap:10px;">
                  <div style="padding:10px 12px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
                    <div style="font-size:10.5px;font-weight:700;letter-spacing:0.55px;color:var(--text-muted);">EM USO</div>
                    <div id="memUsedVal" class="tabular" style="font-size:18px;font-weight:800;color:var(--text-primary);margin-top:2px;">--</div>
                  </div>
                  <div style="padding:10px 12px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
                    <div style="font-size:10.5px;font-weight:700;letter-spacing:0.55px;color:var(--text-muted);">DISPONÍVEL</div>
                    <div id="memAvailVal" class="tabular" style="font-size:18px;font-weight:800;color:var(--status-ok);margin-top:2px;">--</div>
                  </div>
                  <div style="padding:10px 12px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
                    <div style="font-size:10.5px;font-weight:700;letter-spacing:0.55px;color:var(--text-muted);">CACHE</div>
                    <div id="memCachedVal" class="tabular" style="font-size:18px;font-weight:800;color:var(--status-warn);margin-top:2px;">--</div>
                  </div>
                  <div style="padding:10px 12px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
                    <div style="font-size:10.5px;font-weight:700;letter-spacing:0.55px;color:var(--text-muted);">TOTAL</div>
                    <div id="memTotalVal" class="tabular" style="font-size:18px;font-weight:800;color:var(--text-primary);margin-top:2px;">--</div>
                  </div>
                </div>

                <div>
                  <div class="row-between" style="margin-bottom:8px;">
                    <span style="font-size:12.8px;font-weight:700;color:var(--text-primary);">Para onde vai a memória</span>
                    <span id="memPctPill" class="badge badge-cyan tabular">--%</span>
                  </div>
                  <div id="memSegBarMount"></div>
                  <div id="memSegLegend" class="seg-pill-legend">
                    <span class="seg-pill-legend-item"><span class="seg-pill-dot" style="background:#2294ff;"></span>Programas abertos</span>
                    <span class="seg-pill-legend-item"><span class="seg-pill-dot" style="background:#8b5cf6;"></span>Sistema &amp; drivers</span>
                    <span class="seg-pill-legend-item"><span class="seg-pill-dot" style="background:#f59e0b;"></span>Cache em espera</span>
                    <span class="seg-pill-legend-item"><span class="seg-pill-dot" style="background:#22c55e;"></span>Livre</span>
                  </div>
                </div>

                <div class="row-wrap" style="gap:10px;align-items:center;padding-top:4px;">
                  <button id="memCleanBtn" class="btn btn-primary btn-sm" type="button">
                    ${A.icon('bolt', 14)} Liberar memória
                  </button>
                  <label class="btn btn-ghost btn-sm" style="display:inline-flex;align-items:center;gap:8px;cursor:pointer;">
                    <span style="font-size:12.5px;font-weight:600;">Auto-limpar &gt; 85%</span>
                    <span class="switch" style="transform:scale(0.86);transform-origin:right center;">
                      <input id="memAutoCleanSwitch" type="checkbox" ${A.state.settings.autoCleanRam85 ? 'checked' : ''} />
                      <span class="switch-slider"></span>
                    </span>
                  </label>
                  <button id="memGoGamesBtn" class="btn btn-ghost btn-sm" type="button" style="margin-left:auto;">
                    Ir para Jogos ›
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Live 60s Sparkline -->
          <div class="card" style="padding:14px 18px;">
            <div class="row-between">
              <div>
                <h3 class="card-title">Histórico ao Vivo (60s)</h3>
                <p class="card-subtitle">Acompanhamento contínuo enquanto esta janela está em foco.</p>
              </div>
              <span class="metric-sub">Atualização automática a cada 5s</span>
            </div>
            <canvas id="memSparkCanvas" class="sparkline-canvas" style="height:78px;margin-top:8px;"></canvas>
          </div>

          <!-- Top Processes Table -->
          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">Processos com Maior Uso de RAM</h3>
                <p class="card-subtitle">Processos críticos do Windows ficam protegidos automaticamente contra encerramento acidental.</p>
              </div>
              <span id="memProcCount" class="badge badge-slate">0 processos</span>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Processo</th>
                    <th>PID</th>
                    <th>Memória (RSS)</th>
                    <th>Status</th>
                    <th style="text-align:right;">Ação</th>
                  </tr>
                </thead>
                <tbody id="memProcBody">
                  <tr><td colspan="5"><div class="loading-box" style="padding:20px;"><span class="spinner"></span><span>Lendo processos...</span></div></td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;

      function drawRamSparkline() {
        if (!alive) return;
        const canvas = root.querySelector('#memSparkCanvas');
        if (!canvas) return;
        const { errColor, accColor, accRgb } = cachedThemeColors;
        const isHigh = lastPct >= 85;
        A.drawSparkline(canvas, ramHistory, {
          color: isHigh ? errColor : accColor,
          fillTop: isHigh ? 'rgba(239, 68, 68, 0.22)' : `rgba(${accRgb}, 0.22)`,
        });
      }

      function renderProcError(msg) {
        const tbody = root.querySelector('#memProcBody');
        if (!tbody) return;
        lastProcSig = '';
        tbody.innerHTML = `
          <tr>
            <td colspan="5" style="text-align:center;padding:20px;">
              <div style="color:var(--status-err);font-weight:600;margin-bottom:8px;">${esc(msg || 'Não foi possível ler os processos.')}</div>
              <button id="memProcRetryBtn" class="btn btn-primary btn-xs" type="button">Tentar novamente</button>
            </td>
          </tr>
        `;
      }

      async function refreshStats() {
        if (!alive || inFlight) return;
        inFlight = true;
        let res;
        try {
          res = await window.pulse.getMemoryStats();
        } catch (err) {
          const msg = (err && err.message) || 'Erro ao ler estatísticas de memória.';
          if (alive) {
            A.toast(msg, 'error');
            renderProcError(msg);
          }
          return;
        } finally {
          inFlight = false;
        }
        if (!alive) return;
        if (!res || !res.ok || !res.data) {
          const msg = (res && res.error) || 'Falha ao obter estatísticas de memória.';
          renderProcError(msg);
          return;
        }
        const d = res.data;

        const total = Number(d.totalBytes) || 1;
        const used = Number(d.usedBytes) || 0;
        const cached = Number(d.cachedBytes) || 0;
        const avail = Number(d.availableBytes ?? d.freeBytes) || 0;
        const pct = Math.max(0, Math.min(100, Math.round(Number(d.usedPercent) || (used / total) * 100)));
        lastPct = pct;

        const nowMs = Date.now();
        if (ramHistory.length === 0 || nowMs - lastSamplePushAt >= 4000) {
          ramHistory.push(pct);
          while (ramHistory.length > 12) ramHistory.shift();
          lastSamplePushAt = nowMs;
        }

        const ring = root.querySelector('#memRingWrap');
        if (ring) ring.innerHTML = A.renderScoreRing(pct, 'RAM em uso', 102, { invertColor: true });

        const usedEl = root.querySelector('#memUsedVal');
        const availEl = root.querySelector('#memAvailVal');
        const cachedEl = root.querySelector('#memCachedVal');
        const totalEl = root.querySelector('#memTotalVal');
        if (usedEl) usedEl.textContent = A.formatBytes(used);
        if (availEl) availEl.textContent = A.formatBytes(avail);
        if (cachedEl) cachedEl.textContent = A.formatBytes(cached);
        if (totalEl) totalEl.textContent = A.formatBytes(total);

        const pill = root.querySelector('#memPctPill');
        if (pill) {
          pill.textContent = `${pct}% em uso`;
          pill.className = `badge tabular ${pct >= 85 ? 'badge-rose' : pct >= 70 ? 'badge-amber' : 'badge-cyan'}`;
        }

        // Compute 4 segments for the 36-pill segmented bar
        const procs = Array.isArray(d.topProcesses) ? d.topProcesses : [];
        const procSum = procs.reduce((acc, p) => acc + (Number(p.rssBytes) || 0), 0);
        const appsBytes = procSum > 0 ? Math.min(used, procSum) : Math.round(used * 0.65);
        const sysBytes = Math.max(0, used - appsBytes);
        const standbyBytes = Math.min(cached, Math.max(0, total - used));
        const freeBytes = Math.max(0, total - used - standbyBytes);

        const appsPct = (appsBytes / total) * 100;
        const sysPct = (sysBytes / total) * 100;
        const standbyPct = (standbyBytes / total) * 100;
        const freePct = (freeBytes / total) * 100;

        const barMount = root.querySelector('#memSegBarMount');
        if (barMount) {
          const segItems = [
            { label: 'Programas abertos', percent: appsPct, color: '#2294ff' },
            { label: 'Sistema & drivers', percent: sysPct, color: '#8b5cf6' },
            { label: 'Cache em espera', percent: standbyPct, color: '#f59e0b' },
            { label: 'Livre', percent: freePct, color: '#22c55e' },
          ];
          if (window.PulseArt && typeof window.PulseArt.segmentedBar === 'function') {
            barMount.innerHTML = window.PulseArt.segmentedBar(segItems, 36);
          } else {
            barMount.innerHTML = `
              <div class="ram-bar">
                <div class="ram-seg-used" style="width:${(appsPct + sysPct).toFixed(1)}%"></div>
                <div class="ram-seg-cached" style="width:${standbyPct.toFixed(1)}%"></div>
                <div class="ram-seg-free" style="width:${freePct.toFixed(1)}%"></div>
              </div>
            `;
          }
        }

        const legendEl = root.querySelector('#memSegLegend');
        if (legendEl) {
          legendEl.innerHTML = `
            <span class="seg-pill-legend-item"><span class="seg-pill-dot" style="background:#2294ff;"></span>Programas abertos (${esc(A.formatBytes(appsBytes))})</span>
            <span class="seg-pill-legend-item"><span class="seg-pill-dot" style="background:#8b5cf6;"></span>Sistema &amp; drivers (${esc(A.formatBytes(sysBytes))})</span>
            <span class="seg-pill-legend-item"><span class="seg-pill-dot" style="background:#f59e0b;"></span>Cache em espera (${esc(A.formatBytes(standbyBytes))})</span>
            <span class="seg-pill-legend-item"><span class="seg-pill-dot" style="background:#22c55e;"></span>Livre (${esc(A.formatBytes(freeBytes))})</span>
          `;
        }

        drawRamSparkline();

        const cntEl = root.querySelector('#memProcCount');
        if (cntEl) cntEl.textContent = `Top ${procs.length}`;

        const tbody = root.querySelector('#memProcBody');
        if (tbody) {
          const procSig = procs.length
            ? procs.map((p) => `${p.pid}:${p.rssBytes || 0}:${p.protected === true || p.canClose === false ? 1 : 0}`).join('|')
            : 'empty';
          if (procSig !== lastProcSig) {
            lastProcSig = procSig;
            if (!procs.length) {
              tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-secondary);">Nenhum processo listado.</td></tr>';
            } else {
              tbody.innerHTML = procs
                .map((p) => {
                  const isProtected = p.protected === true || p.canClose === false;
                  return `
                    <tr>
                      <td style="font-weight:600;">${esc(p.name)}</td>
                      <td class="mono">${esc(p.pid)}</td>
                      <td class="mono">${esc(A.formatBytes(p.rssBytes || 0))}</td>
                      <td>
                        ${
                          isProtected
                            ? '<span class="badge badge-slate">Protegido</span>'
                            : '<span class="badge badge-emerald">Seguro fechar</span>'
                        }
                      </td>
                      <td style="text-align:right;">
                        ${
                          isProtected
                            ? '<span class="metric-sub">—</span>'
                            : `<button class="btn btn-danger-soft btn-xs" data-kill-pid="${esc(p.pid)}" data-kill-pids="${esc(Array.isArray(p.pids) ? p.pids.join(',') : '')}" data-kill-name="${esc(p.name)}" type="button">Fechar</button>`
                        }
                      </td>
                    </tr>
                  `;
                })
                .join('');
            }
          }
        }
      }

      const procBodyEl = root.querySelector('#memProcBody');
      if (procBodyEl) {
        procBodyEl.addEventListener('click', async (e) => {
          const retryBtn = e.target.closest('#memProcRetryBtn');
          if (retryBtn) {
            refreshStats();
            return;
          }
          const btn = e.target.closest('[data-kill-pid]');
          if (!btn) return;
          const pid = Number(btn.dataset.killPid);
          const pidsRaw = String(btn.dataset.killPids || '').trim();
          const pids = pidsRaw
            ? pidsRaw
                .split(',')
                .map((x) => Number(x))
                .filter((n) => Number.isFinite(n) && n > 0)
            : undefined;
          const name = btn.dataset.killName;
          const ok = await A.confirmModal({
            title: `Fechar "${name}" (PID ${pid})?`,
            body: 'Certifique-se de ter salvo qualquer trabalho aberto neste aplicativo antes de encerrá-lo.',
            confirmText: 'Fechar Processo',
            danger: true,
          });
          if (!ok || !alive) return;
          try {
            const killRes = await window.pulse.killProcess(pid, false, pids && pids.length ? pids : undefined);
            if (!alive) return;
            if (killRes && killRes.ok && (!killRes.data || killRes.data.ok !== false)) {
              A.toast(`Processo "${name}" encerrado.`, 'success');
              refreshStats();
            } else {
              const errMsg = killRes?.error || killRes?.data?.message || 'O processo não respondeu ao encerramento normal.';
              const forceOk = await A.confirmModal({
                title: `Forçar encerramento de "${name}"?`,
                body: `${errMsg} Deseja tentar encerrar à força (pode descartar alterações não salvas)?`,
                confirmText: 'Forçar Encerramento',
                danger: true,
              });
              if (!forceOk || !alive) return;
              const forceRes = await window.pulse.killProcess(pid, true, pids && pids.length ? pids : undefined);
              if (!alive) return;
              if (forceRes && forceRes.ok && (!forceRes.data || forceRes.data.ok !== false)) {
                A.toast(`Processo "${name}" encerrado à força.`, 'success');
                refreshStats();
              } else {
                A.toast(forceRes?.error || forceRes?.data?.message || 'Não foi possível encerrar o processo.', 'error');
              }
            }
          } catch (err) {
            if (alive) A.toast((err && err.message) || 'Erro ao encerrar processo.', 'error');
          }
        });
      }

      root.querySelector('#memCleanBtn').addEventListener('click', async () => {
        const btn = root.querySelector('#memCleanBtn');
        const banner = root.querySelector('#memCleanResult');
        btn.disabled = true;
        btn.textContent = 'Liberando...';
        try {
          const dryRun = A.isDryRun();
          const res = await window.pulse.cleanMemory({ dryRun });
          if (!alive) return;
          if (res && res.ok && res.data && res.data.ok !== false) {
            const d = res.data;
            const freed = d.freedHuman || A.formatBytes(d.freedBytes || 0);
            const msg = dryRun
              ? `[Simulação] Limpeza de memória simulada: ${d.beforePercent ?? '--'}% → ${d.afterPercent ?? '--'}%.`
              : `Memória liberada com sucesso: ${freed} recuperados (${d.beforePercent ?? '--'}% → ${d.afterPercent ?? '--'}%).`;
            banner.textContent = msg;
            banner.classList.remove('hidden');
            A.toast(msg, 'success');
            await refreshStats();
          } else {
            A.toast(res?.error || res?.data?.error || res?.data?.message || 'Erro ao limpar memória.', 'error');
          }
        } catch (err) {
          if (alive) A.toast((err && err.message) || 'Erro inesperado ao limpar memória.', 'error');
        } finally {
          if (alive) {
            btn.disabled = false;
            btn.innerHTML = `${A.icon('bolt', 14)} Liberar memória`;
          }
        }
      });

      root.querySelector('#memAutoCleanSwitch').addEventListener('change', async (e) => {
        const checked = !!e.target.checked;
        await A.updateSettings({ autoCleanRam85: checked });
        if (!alive) return;
        A.toast(
          checked ? 'Limpeza automática de RAM (>85%) ativada.' : 'Limpeza automática de RAM desativada.',
          'info'
        );
      });

      root.querySelector('#memGoGamesBtn').addEventListener('click', () => {
        if (typeof A.navigate === 'function') A.navigate('games');
      });

      root.querySelector('#memRefreshBtn').addEventListener('click', refreshStats);

      function isPageActive() {
        return alive && !document.hidden && document.hasFocus();
      }

      const onVisibilityOrFocus = () => {
        if (isPageActive()) {
          refreshStats();
        }
      };

      const onThemeChanged = () => {
        refreshThemeColors();
        drawRamSparkline();
      };

      document.addEventListener('visibilitychange', onVisibilityOrFocus);
      window.addEventListener('focus', onVisibilityOrFocus);
      window.addEventListener('pulse:theme-changed', onThemeChanged);

      refreshStats();
      timerId = setInterval(() => {
        if (isPageActive()) {
          refreshStats();
        }
      }, 5000);

      return () => {
        alive = false;
        if (timerId) clearInterval(timerId);
        document.removeEventListener('visibilitychange', onVisibilityOrFocus);
        window.removeEventListener('focus', onVisibilityOrFocus);
        window.removeEventListener('pulse:theme-changed', onThemeChanged);
      };
    },
  };
})();
