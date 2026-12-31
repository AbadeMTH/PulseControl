(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  window.PulsePages.network = {
    async render(root) {
      const A = window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let speedRunning = false;
      let speedTaskId = null;
      let traceRunning = false;
      let traceTaskId = null;
      let plRunning = false;
      let lastSpeedResult = null;
      const packets = [];
      let traceHops = [];

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Rede — Velocidade, Perda de Pacotes & Rota</h1>
            <p class="page-subtitle">Meça sua conexão direto pela infraestrutura Cloudflare, monitore jitter/perda de pacotes ICMP e analise saltos da rota.</p>
          </div>
          <div class="page-actions">
            <button id="netExportCsvBtn" class="btn btn-ghost btn-sm" type="button" disabled>Exportar CSV</button>
          </div>
        </div>

        <div class="stack-md">
          <!-- Panel 1: Cloudflare Speedtest -->
          <div class="card card-accent">
            <div class="card-header">
              <div>
                <h3 class="card-title">Teste de Velocidade (Cloudflare)</h3>
                <p id="spdStatusText" class="card-subtitle">Pronto para testar ping, jitter, download e upload.</p>
              </div>
              <div class="row" style="gap:8px;">
                <button id="spdCancelBtn" class="btn btn-danger-soft btn-sm hidden" type="button">Cancelar</button>
                <button id="spdStartBtn" class="btn btn-primary btn-sm" type="button">▶ Iniciar Speedtest</button>
              </div>
            </div>

            <div class="progress-track" style="margin-bottom:14px;">
              <div id="spdProgressBar" class="progress-fill" style="width:0%"></div>
            </div>

            <div class="grid-4">
              <div class="card" style="padding:14px;background:var(--bg-card-2);">
                <div class="metric-sub">Ping</div>
                <div id="spdPingVal" class="metric-value">-- <span style="font-size:13px;font-weight:500;color:var(--text-secondary);">ms</span></div>
              </div>
              <div class="card" style="padding:14px;background:var(--bg-card-2);">
                <div class="metric-sub">Jitter</div>
                <div id="spdJitterVal" class="metric-value">-- <span style="font-size:13px;font-weight:500;color:var(--text-secondary);">ms</span></div>
              </div>
              <div class="card" style="padding:14px;background:var(--bg-card-2);">
                <div class="metric-sub">Download</div>
                <div id="spdDownVal" class="metric-value" style="color:var(--accent);">-- <span style="font-size:13px;font-weight:500;color:var(--text-secondary);">Mbps</span></div>
              </div>
              <div class="card" style="padding:14px;background:var(--bg-card-2);">
                <div class="metric-sub">Upload</div>
                <div id="spdUpVal" class="metric-value" style="color:var(--status-ok);">-- <span style="font-size:13px;font-weight:500;color:var(--text-secondary);">Mbps</span></div>
              </div>
            </div>

            <div id="spdVerdictBox" class="callout hidden" style="margin-top:12px;"></div>
          </div>

          <!-- Panel 2: Packet Loss & Traceroute -->
          <div class="card">
            <div class="card-header" style="flex-wrap:wrap;">
              <div>
                <h3 class="card-title">Perda de Pacotes & Análise de Rota</h3>
                <p class="card-subtitle">Monitoramento em tempo real pacote a pacote (azul = OK, amarelo = latência alta, vermelho = perdido).</p>
              </div>
              <div class="row-wrap">
                <button class="chip active" data-preset="1.1.1.1" type="button">Cloudflare 1.1.1.1</button>
                <button class="chip" data-preset="8.8.8.8" type="button">Google 8.8.8.8</button>
              </div>
            </div>

            <div class="row-wrap" style="margin-bottom:14px;gap:10px;">
              <input id="netHostInput" class="input" style="width:220px;" type="text" value="1.1.1.1" placeholder="IP ou domínio (ex.: 1.1.1.1)" />
              <select id="netCountSelect" class="select" style="width:140px;">
                <option value="30">30 pacotes</option>
                <option value="60" selected>60 pacotes</option>
                <option value="120">120 pacotes</option>
              </select>
              <button id="plToggleBtn" class="btn btn-primary btn-sm" type="button">▶ Iniciar Monitor</button>
              <button id="traceRunBtn" class="btn btn-secondary btn-sm" type="button">Analisar Rota (Traceroute)</button>
              <button id="traceCancelBtn" class="btn btn-danger-soft btn-sm hidden" type="button">Cancelar Rota</button>
            </div>

            <!-- Live Bar Chart -->
            <div id="plBarChart" class="packet-chart">
              <div class="metric-sub" style="margin:auto;">Clique em "Iniciar Monitor" para visualizar os pacotes em tempo real.</div>
            </div>

            <div class="grid-4" style="margin-top:12px;">
              <div class="callout" style="padding:10px 12px;">
                <div class="metric-sub">Enviados</div>
                <div id="plSentVal" style="font-size:17px;font-weight:700;">0</div>
              </div>
              <div class="callout" style="padding:10px 12px;">
                <div class="metric-sub">Perda de Pacotes</div>
                <div id="plLossVal" style="font-size:17px;font-weight:700;">0.0%</div>
              </div>
              <div class="callout" style="padding:10px 12px;">
                <div class="metric-sub">Latência Média</div>
                <div id="plAvgVal" style="font-size:17px;font-weight:700;">-- ms</div>
              </div>
              <div class="callout" style="padding:10px 12px;">
                <div class="metric-sub">Mín / Máx</div>
                <div id="plMinMaxVal" style="font-size:17px;font-weight:700;">-- / -- ms</div>
              </div>
            </div>

            <div id="plVerdictBox" class="callout hidden" style="margin-top:12px;"></div>

            <!-- Traceroute Table -->
            <div id="traceSection" class="hidden" style="margin-top:16px;">
              <div class="divider"></div>
              <div class="row-between" style="margin-bottom:10px;">
                <h4 class="card-title">Resultado da Rota (Traceroute)</h4>
                <span id="traceVerdictBadge" class="badge badge-cyan">Analisado</span>
              </div>
              <div id="traceVerdictBox" class="callout callout-cyan" style="margin-bottom:12px;"></div>
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Salto</th>
                      <th>IP / Host</th>
                      <th>Latência Média</th>
                      <th>Perda</th>
                    </tr>
                  </thead>
                  <tbody id="traceTableBody"></tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      `;

      function syncExportBtn() {
        const btn = root.querySelector('#netExportCsvBtn');
        if (btn) btn.disabled = !lastSpeedResult && packets.length === 0 && traceHops.length === 0;
      }

      const unsubSpeed = window.pulse.onSpeedProgress((prog) => {
        if (!alive || !prog) return;
        const bar = root.querySelector('#spdProgressBar');
        const st = root.querySelector('#spdStatusText');
        const pct = typeof prog.percent === 'number' ? prog.percent : prog.progress;
        if (bar && typeof pct === 'number') bar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
        if (st && (prog.message || prog.stage || prog.phase)) st.textContent = String(prog.message || prog.stage || prog.phase);
        if (typeof prog.pingMs === 'number') {
          root.querySelector('#spdPingVal').innerHTML = `${prog.pingMs.toFixed(1)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary);">ms</span>`;
        }
        if (typeof prog.jitterMs === 'number') {
          root.querySelector('#spdJitterVal').innerHTML = `${prog.jitterMs.toFixed(1)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary);">ms</span>`;
        }
        if (typeof prog.downloadMbps === 'number') {
          root.querySelector('#spdDownVal').innerHTML = `${prog.downloadMbps.toFixed(1)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary);">Mbps</span>`;
        }
        if (typeof prog.uploadMbps === 'number') {
          root.querySelector('#spdUpVal').innerHTML = `${prog.uploadMbps.toFixed(1)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary);">Mbps</span>`;
        }
      });

      function renderPackets() {
        const chart = root.querySelector('#plBarChart');
        if (!chart) return;
        if (!packets.length) return;

        const maxMs = Math.max(100, ...packets.map((p) => (p.lost ? 0 : Number(p.ms) || 0)));
        const slice = packets.slice(-60);
        chart.innerHTML = slice
          .map((p) => {
            if (p.lost) {
              return `<div class="packet-bar lost" title="Seq #${esc(p.seq)}: PERDIDO"></div>`;
            }
            const ms = Number(p.ms) || 0;
            const hPct = Math.max(10, Math.min(100, Math.round((ms / maxMs) * 100)));
            const cls = ms >= 90 ? 'high' : 'ok';
            return `<div class="packet-bar ${cls}" style="height:${hPct}%" title="Seq #${esc(p.seq)}: ${ms.toFixed(1)} ms"></div>`;
          })
          .join('');

        const sent = packets.length;
        const lostCount = packets.filter((p) => p.lost).length;
        const okMs = packets.filter((p) => !p.lost).map((p) => Number(p.ms) || 0);
        const lossPct = sent ? (lostCount / sent) * 100 : 0;
        const avg = okMs.length ? okMs.reduce((a, b) => a + b, 0) / okMs.length : null;
        const min = okMs.length ? Math.min(...okMs) : null;
        const max = okMs.length ? Math.max(...okMs) : null;

        root.querySelector('#plSentVal').textContent = String(sent);
        const lossEl = root.querySelector('#plLossVal');
        lossEl.textContent = `${lossPct.toFixed(1)}%`;
        lossEl.style.color = lossPct > 2 ? 'var(--status-err)' : lossPct > 0 ? 'var(--status-warn)' : 'var(--status-ok)';
        root.querySelector('#plAvgVal').textContent = avg !== null ? `${avg.toFixed(1)} ms` : '-- ms';
        root.querySelector('#plMinMaxVal').textContent =
          min !== null && max !== null ? `${min.toFixed(0)} / ${max.toFixed(0)} ms` : '-- / -- ms';
        syncExportBtn();

        const plVerdict = root.querySelector('#plVerdictBox');
        if (plVerdict && sent >= 5) {
          plVerdict.classList.remove('hidden');
          if (lossPct > 0) {
            plVerdict.className = lossPct > 2 ? 'callout callout-rose' : 'callout callout-amber';
            plVerdict.textContent = `Perda de pacotes detectada (${lossPct.toFixed(1)}%) — pode causar lag, travadinhas ou teleporte em jogos online.`;
          } else if (avg !== null && avg >= 85) {
            plVerdict.className = 'callout callout-amber';
            plVerdict.textContent = `Sem perda de pacotes, mas a latência média está alta (${avg.toFixed(1)} ms) — pode causar atraso em jogos competitivos.`;
          } else {
            plVerdict.className = 'callout callout-emerald';
            plVerdict.textContent = 'Conexão ótima para jogos online — 0% de perda de pacotes e latência estável.';
          }
        }
      }

      const unsubTick = window.pulse.onPacketLossTick((tick) => {
        if (!alive || !tick) return;
        const rawMs = tick.ms !== undefined ? tick.ms : tick.rttMs;
        const lost = tick.lost === true || tick.ok === false || rawMs === null || rawMs === undefined;
        packets.push({
          seq: tick.seq ?? packets.length + 1,
          ms: lost ? null : Number(rawMs),
          lost,
          ts: new Date().toISOString(),
        });
        renderPackets();
      });

      const unsubDone = window.pulse.onPacketLossDone((summary) => {
        if (!alive) return;
        plRunning = false;
        const btn = root.querySelector('#plToggleBtn');
        if (btn) {
          btn.textContent = '▶ Iniciar Monitor';
          btn.className = 'btn btn-primary btn-sm';
        }
        const plVerdict = root.querySelector('#plVerdictBox');
        if (plVerdict && summary && typeof summary === 'object') {
          const lossPct = Number(summary.lossPercent ?? summary.lossPct ?? 0);
          const avgMs = summary.avgMs != null ? Number(summary.avgMs) : null;
          const jitterMs = summary.jitterMs != null ? Number(summary.jitterMs) : null;
          const baseVerdict = summary.verdict ? String(summary.verdict) : '';
          if (baseVerdict) {
            const hasJitter = /jitter/i.test(baseVerdict);
            const jitterText =
              !hasJitter && Number.isFinite(jitterMs) ? ` (Jitter: ${jitterMs.toFixed(1)} ms)` : '';
            plVerdict.classList.remove('hidden');
            plVerdict.className =
              lossPct > 2
                ? 'callout callout-rose'
                : lossPct > 0 || (avgMs !== null && avgMs >= 85)
                  ? 'callout callout-amber'
                  : 'callout callout-emerald';
            plVerdict.textContent = `${baseVerdict}${jitterText}`;
          }
        }
      });

      // Speedtest cancel button
      root.querySelector('#spdCancelBtn').addEventListener('click', async () => {
        if (!speedTaskId) return;
        const cBtn = root.querySelector('#spdCancelBtn');
        if (cBtn) cBtn.disabled = true;
        try {
          await window.pulse.cancelTask(speedTaskId);
        } catch {
          // ignore
        }
      });

      // Speedtest button
      root.querySelector('#spdStartBtn').addEventListener('click', async () => {
        if (speedRunning) return;
        speedRunning = true;
        speedTaskId = `speed-${Date.now()}`;
        const btn = root.querySelector('#spdStartBtn');
        const cancelBtn = root.querySelector('#spdCancelBtn');
        const st = root.querySelector('#spdStatusText');
        const bar = root.querySelector('#spdProgressBar');
        const spdVerdict = root.querySelector('#spdVerdictBox');
        btn.disabled = true;
        btn.textContent = 'Testando...';
        if (cancelBtn) {
          cancelBtn.disabled = false;
          cancelBtn.classList.remove('hidden');
        }
        st.textContent = 'Conectando aos servidores Cloudflare...';
        bar.style.width = '8%';
        if (spdVerdict) spdVerdict.classList.add('hidden');

        try {
          const res = await window.pulse.runSpeedtest({ taskId: speedTaskId });
          if (!alive) return;
          if (res && res.ok && res.data) {
            const d = res.data;
            const ping = Number(d.pingMs || 0);
            const jitter = Number(d.jitterMs || 0);
            const down = Number(d.downloadMbps || 0);
            const up = Number(d.uploadMbps || 0);
            bar.style.width = '100%';
            root.querySelector('#spdPingVal').innerHTML = `${ping.toFixed(1)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary);">ms</span>`;
            root.querySelector('#spdJitterVal').innerHTML = `${jitter.toFixed(1)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary);">ms</span>`;
            root.querySelector('#spdDownVal').innerHTML = `${down.toFixed(1)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary);">Mbps</span>`;
            root.querySelector('#spdUpVal').innerHTML = `${up.toFixed(1)} <span style="font-size:13px;font-weight:500;color:var(--text-secondary);">Mbps</span>`;
            const srvLabel =
              typeof d.serverInfo === 'string'
                ? d.serverInfo
                : d.serverInfo && (d.serverInfo.label || d.serverInfo.colo)
                  ? d.serverInfo.label || d.serverInfo.colo
                  : '';
            lastSpeedResult = {
              pingMs: ping,
              jitterMs: jitter,
              downloadMbps: down,
              uploadMbps: up,
              server: srvLabel,
              ts: new Date().toISOString(),
            };
            syncExportBtn();
            st.textContent = `Teste concluído${srvLabel ? ` · ${srvLabel}` : ''}.`;
            if (spdVerdict) {
              spdVerdict.classList.remove('hidden');
              if (ping > 85 || jitter > 25) {
                spdVerdict.className = 'callout callout-amber';
                spdVerdict.textContent = 'Latência ou oscilação (jitter) elevada — pode causar atraso em jogos online. Prefira cabo Ethernet ao Wi-Fi.';
              } else if (down >= 50 && ping <= 45) {
                spdVerdict.className = 'callout callout-emerald';
                spdVerdict.textContent = 'Conexão ótima para jogos online, streaming e downloads rápidos.';
              } else {
                spdVerdict.className = 'callout callout-cyan';
                spdVerdict.textContent = 'Conexão estável para uso diário e jogos online.';
              }
            }
            A.toast('Teste de velocidade concluído!', 'success');
          } else {
            bar.style.width = '0%';
            st.textContent = res?.error || 'Erro ao executar speedtest.';
            A.toast(res?.error || 'Erro no teste de velocidade.', 'error');
          }
        } catch (err) {
          if (alive) {
            bar.style.width = '0%';
            const msg = (err && err.message) || 'Erro inesperado ao executar speedtest.';
            st.textContent = msg;
            A.toast(msg, 'error');
          }
        } finally {
          speedRunning = false;
          speedTaskId = null;
          if (alive) {
            btn.disabled = false;
            btn.textContent = '▶ Iniciar Speedtest';
            if (cancelBtn) {
              cancelBtn.disabled = false;
              cancelBtn.classList.add('hidden');
            }
          }
        }
      });

      // Presets & custom host input
      root.querySelectorAll('[data-preset]').forEach((chip) => {
        chip.addEventListener('click', () => {
          root.querySelector('#netHostInput').value = chip.dataset.preset;
          root.querySelectorAll('[data-preset]').forEach((c) => c.classList.toggle('active', c === chip));
        });
      });

      root.querySelector('#netHostInput').addEventListener('input', (e) => {
        const val = String(e.target.value || '').trim();
        root.querySelectorAll('[data-preset]').forEach((c) => {
          c.classList.toggle('active', c.dataset.preset === val);
        });
      });

      // Packet loss start/stop
      root.querySelector('#plToggleBtn').addEventListener('click', async () => {
        const btn = root.querySelector('#plToggleBtn');
        if (plRunning) {
          await window.pulse.stopPacketLoss();
          if (!alive) return;
          plRunning = false;
          btn.textContent = '▶ Iniciar Monitor';
          btn.className = 'btn btn-primary btn-sm';
          return;
        }
        const host = root.querySelector('#netHostInput').value.trim() || '1.1.1.1';
        const count = Number(root.querySelector('#netCountSelect').value) || 60;
        packets.length = 0;
        root.querySelector('#plBarChart').innerHTML = '';
        root.querySelector('#plSentVal').textContent = '0';
        const lossEl = root.querySelector('#plLossVal');
        lossEl.textContent = '0.0%';
        lossEl.style.color = '';
        root.querySelector('#plAvgVal').textContent = '-- ms';
        root.querySelector('#plMinMaxVal').textContent = '-- / -- ms';
        syncExportBtn();
        const plVerdict = root.querySelector('#plVerdictBox');
        if (plVerdict) plVerdict.classList.add('hidden');
        plRunning = true;
        btn.textContent = '■ Parar Monitor';
        btn.className = 'btn btn-danger btn-sm';

        const res = await window.pulse.startPacketLoss({ host, count, intervalMs: 400 });
        if (!alive) return;
        if (!res || !res.ok) {
          plRunning = false;
          btn.textContent = '▶ Iniciar Monitor';
          btn.className = 'btn btn-primary btn-sm';
          A.toast(res?.error || 'Erro ao iniciar teste de perda de pacotes.', 'error');
        }
      });

      // Traceroute cancel button
      root.querySelector('#traceCancelBtn').addEventListener('click', async () => {
        if (!traceTaskId) return;
        const cBtn = root.querySelector('#traceCancelBtn');
        if (cBtn) cBtn.disabled = true;
        try {
          await window.pulse.cancelTask(traceTaskId);
        } catch {
          // ignore
        }
      });

      // Traceroute
      root.querySelector('#traceRunBtn').addEventListener('click', async () => {
        if (traceRunning) return;
        traceRunning = true;
        traceTaskId = `trace-${Date.now()}`;
        const host = root.querySelector('#netHostInput').value.trim() || '1.1.1.1';
        const btn = root.querySelector('#traceRunBtn');
        const cancelBtn = root.querySelector('#traceCancelBtn');
        const section = root.querySelector('#traceSection');
        const tbody = root.querySelector('#traceTableBody');
        const verdictBox = root.querySelector('#traceVerdictBox');

        btn.disabled = true;
        btn.textContent = 'Analisando rota...';
        if (cancelBtn) {
          cancelBtn.disabled = false;
          cancelBtn.classList.remove('hidden');
        }
        section.classList.remove('hidden');
        verdictBox.textContent = `Executando traceroute até ${host}... aguarde alguns segundos.`;
        tbody.innerHTML = '<tr><td colspan="4"><div class="loading-box" style="padding:16px;"><span class="spinner"></span><span>Mapeando saltos da rota...</span></div></td></tr>';

        try {
          const res = await window.pulse.runTraceroute(host, traceTaskId);
          if (!alive) return;
          if (res && res.ok && res.data) {
            traceHops = Array.isArray(res.data.hops) ? res.data.hops : [];
            verdictBox.textContent = res.data.verdict || `Rota até ${host} mapeada (${traceHops.length} saltos).`;
            tbody.innerHTML = traceHops.length
              ? traceHops
                  .map(
                    (h) => `
                    <tr>
                      <td class="mono">${esc(h.hop)}</td>
                      <td class="mono">${esc(h.ip || '*')}</td>
                      <td class="mono">${h.avgMs != null ? esc(`${Number(h.avgMs).toFixed(1)} ms`) : '—'}</td>
                      <td><span class="badge ${(h.lossPercent || 0) > 0 ? 'badge-rose' : 'badge-emerald'}">${esc(h.lossPercent ?? 0)}%</span></td>
                    </tr>
                  `
                  )
                  .join('')
              : '<tr><td colspan="4" style="text-align:center;color:var(--text-secondary);">Nenhum salto retornado.</td></tr>';
            syncExportBtn();
          } else {
            verdictBox.textContent = res?.error || 'Falha ao analisar rota.';
            tbody.innerHTML = '';
          }
        } catch (err) {
          if (alive) {
            const msg = (err && err.message) || 'Erro inesperado ao analisar rota.';
            verdictBox.textContent = msg;
            tbody.innerHTML = '';
            A.toast(msg, 'error');
          }
        } finally {
          traceRunning = false;
          traceTaskId = null;
          if (alive) {
            btn.disabled = false;
            btn.textContent = 'Analisar Rota (Traceroute)';
            if (cancelBtn) {
              cancelBtn.disabled = false;
              cancelBtn.classList.add('hidden');
            }
          }
        }
      });

      // Export CSV
      root.querySelector('#netExportCsvBtn').addEventListener('click', async () => {
        const lines = ['tipo,seq_ou_salto,host_ou_ip,latencia_ms,perda_ou_status,timestamp'];
        const host = root.querySelector('#netHostInput').value.trim() || '1.1.1.1';
        if (lastSpeedResult) {
          lines.push(
            `speedtest,1,"${lastSpeedResult.server || 'Cloudflare'}",${lastSpeedResult.pingMs.toFixed(1)},"Down ${lastSpeedResult.downloadMbps.toFixed(1)} Mbps / Up ${lastSpeedResult.uploadMbps.toFixed(1)} Mbps / Jitter ${lastSpeedResult.jitterMs.toFixed(1)} ms",${lastSpeedResult.ts}`
          );
        }
        packets.forEach((p) => {
          lines.push(`packet,${p.seq},"${host}",${p.lost ? '' : p.ms},${p.lost ? 'PERDIDO' : 'OK'},${p.ts}`);
        });
        traceHops.forEach((h) => {
          lines.push(`hop,${h.hop},"${h.ip || '*'}",${h.avgMs ?? ''},${h.lossPercent ?? 0}%,`);
        });
        try {
          const res = await window.pulse.saveFileDialog({
            title: 'Exportar relatório de rede (CSV)',
            defaultPath: `pulsecontrol-rede-${Date.now()}.csv`,
            filters: [{ name: 'Arquivo CSV', extensions: ['csv'] }],
            content: lines.join('\n'),
          });
          if (!alive) return;
          if (res && res.ok && res.data && !res.data.canceled) {
            A.toast(`CSV exportado em ${res.data.filePath}`, 'success');
          } else if (res && res.ok === false) {
            A.toast(res.error || 'Erro ao exportar CSV.', 'error');
          }
        } catch (err) {
          if (alive) A.toast((err && err.message) || 'Erro inesperado ao exportar CSV.', 'error');
        }
      });

      return () => {
        alive = false;
        unsubSpeed();
        unsubTick();
        unsubDone();
        if (speedTaskId) {
          window.pulse.cancelTask(speedTaskId).catch(() => {});
        }
        if (traceTaskId) {
          window.pulse.cancelTask(traceTaskId).catch(() => {});
        }
        if (plRunning) {
          window.pulse.stopPacketLoss().catch(() => {});
        }
      };
    },
  };
})();
