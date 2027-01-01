(function () {
  'use strict';

  function formatTime(ms) {
    if (!Number.isFinite(ms)) return '--:--:--';
    const d = new Date(ms);
    return d.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  }

  function formatDateLine(ms) {
    if (!Number.isFinite(ms)) return '—';
    const d = new Date(ms);
    return d.toLocaleDateString('pt-BR', {
      weekday: 'long',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
  }

  window.PulsePages = window.PulsePages || {};

  function formatOffsetHuman(offsetMs) {
    if (!Number.isFinite(offsetMs)) return '—';
    const abs = Math.abs(offsetMs);
    if (Math.round(abs) < 1000) return `${offsetMs >= 0 ? '+' : '-'}${Math.round(abs)} ms`;
    const sign = offsetMs > 0 ? '+' : '-';
    const totalSec = abs / 1000;
    if (totalSec < 59.95) return `${sign}${totalSec.toFixed(2)} s`;
    const roundedSec = Math.round(totalSec);
    const totalMin = Math.floor(roundedSec / 60);
    const remSec = roundedSec % 60;
    if (totalMin < 60) return `${sign}${totalMin} min ${remSec} s`;
    const totalHours = Math.floor(totalMin / 60);
    const remMin = totalMin % 60;
    if (totalHours < 24) return `${sign}${totalHours} h ${remMin} min`;
    const days = Math.floor(totalHours / 24);
    const remHours = totalHours % 24;
    return `${sign}${days} d ${remHours} h`;
  }

  function directionText(offsetMs) {
    if (!Number.isFinite(offsetMs) || Math.abs(offsetMs) <= 2000) {
      return 'Sincronizado com precisão';
    }
    return offsetMs > 0
      ? 'O relógio do PC está atrasado em relação ao horário oficial'
      : 'O relógio do PC está adiantado em relação ao horário oficial';
  }

  window.PulsePages.clock = {
    render(root) {
      const A = window.PulseApp;
      let alive = true;
      let lastCheck = null;
      let lastSyncResult = null;
      let checking = false;
      let syncing = false;
      let checkError = null;
      let syncError = null;
      let tickTimer = null;

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Relógio e Hora</h1>
            <p class="page-subtitle">
              Verifica a precisão do horário do PC em servidores oficiais (NTP.br, Cloudflare, Google e HTTP) e corrige automaticamente mesmo quando o sincronizador do Windows falha.
            </p>
          </div>
          <div class="page-header-actions">
            <button id="clkRefreshBtn" class="btn btn-secondary" type="button">
              ${A.icon('refresh', 15)} Verificar novamente
            </button>
            <button id="clkSyncBtn" class="btn btn-primary" type="button">
              ${A.icon('clock', 15)} <span id="clkSyncBtnLabel">${A.isDryRun() ? 'Simular correção' : 'Corrigir horário agora'}</span>
            </button>
          </div>
        </div>

        <!-- Status Hero Card -->
        <div class="card" id="clkHeroCard" style="margin-bottom:16px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;margin-bottom:16px;">
            <div style="display:flex;align-items:center;gap:12px;">
              <div id="clkStatusIcon" style="width:44px;height:44px;border-radius:12px;background:var(--accent-soft);color:var(--accent);display:flex;align-items:center;justify-content:center;flex-shrink:0;">
                ${A.icon('clock', 22)}
              </div>
              <div>
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <h2 id="clkStatusTitle" style="margin:0;font-size:17px;font-weight:700;color:var(--text-primary);">Verificando horário oficial...</h2>
                  <span id="clkStatusBadge" class="badge badge-muted">Consultando</span>
                </div>
                <p id="clkStatusDesc" style="margin:3px 0 0 0;font-size:13px;color:var(--text-secondary);">
                  Consultando servidores NTP.br / Cloudflare / Google...
                </p>
              </div>
            </div>
            <label style="display:inline-flex;align-items:center;gap:8px;font-size:12.5px;color:var(--text-secondary);cursor:pointer;user-select:none;">
              <input id="clkConfigureNtpChk" type="checkbox" checked />
              <span>Configurar NTP.br e reativar serviço <code>w32time</code></span>
            </label>
          </div>

          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;">
            <div style="padding:16px;border-radius:12px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
              <div style="font-size:11.5px;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-muted);font-weight:600;margin-bottom:6px;">
                Horário atual do PC
              </div>
              <div id="clkLocalTime" class="tabular" style="font-size:32px;font-weight:700;line-height:1.1;color:var(--text-primary);letter-spacing:-0.02em;">
                ${formatTime(Date.now())}
              </div>
              <div id="clkLocalDate" style="margin-top:6px;font-size:12.5px;color:var(--text-secondary);text-transform:capitalize;">
                ${A.escapeHtml(formatDateLine(Date.now()))}
              </div>
            </div>

            <div style="padding:16px;border-radius:12px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
              <div style="font-size:11.5px;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-muted);font-weight:600;margin-bottom:6px;">
                Horário oficial (servidor)
              </div>
              <div id="clkServerTime" class="tabular" style="font-size:32px;font-weight:700;line-height:1.1;color:var(--accent);letter-spacing:-0.02em;">
                --:--:--
              </div>
              <div id="clkServerDate" style="margin-top:6px;font-size:12.5px;color:var(--text-secondary);text-transform:capitalize;">
                Aguardando consulta...
              </div>
            </div>
          </div>

          <div id="clkSyncResultBox" class="hidden" style="margin-top:14px;padding:11px 13px;border-radius:10px;background:rgba(34, 197, 94, 0.10);border:1px solid rgba(34, 197, 94, 0.28);font-size:12.5px;color:var(--text-primary);"></div>
          <div id="clkErrorBox" class="callout callout-red hidden" style="margin-top:14px;"></div>
        </div>

        <!-- Diagnostic Cards (4-column responsive grid) -->
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-bottom:16px;">
          <div class="card" style="padding:16px;display:flex;flex-direction:column;justify-content:space-between;gap:8px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <span style="font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);">Diferença de horário</span>
              <span style="color:var(--accent);display:inline-flex;">${A.icon('clock', 15)}</span>
            </div>
            <div id="clkOffsetVal" class="tabular" style="font-size:22px;font-weight:700;line-height:1.2;color:var(--text-primary);">—</div>
            <div id="clkOffsetMeta" style="font-size:12px;color:var(--text-secondary);line-height:1.4;">Tolerância ideal: ±2,0 s</div>
          </div>

          <div class="card" style="padding:16px;display:flex;flex-direction:column;justify-content:space-between;gap:8px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <span style="font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);">Servidor oficial</span>
              <span style="color:var(--accent);display:inline-flex;">${A.icon('globe', 15)}</span>
            </div>
            <div id="clkSourceVal" class="mono" style="font-size:15px;font-weight:700;line-height:1.3;color:var(--text-primary);word-break:break-word;">—</div>
            <div id="clkSourceMeta" style="font-size:12px;color:var(--text-secondary);line-height:1.4;">NTP.br / Cloudflare / HTTP</div>
          </div>

          <div class="card" style="padding:16px;display:flex;flex-direction:column;justify-content:space-between;gap:8px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <span style="font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);">Fuso horário</span>
              <span style="color:var(--accent);display:inline-flex;">${A.icon('info', 15)}</span>
            </div>
            <div id="clkTzVal" style="font-size:15px;font-weight:700;line-height:1.3;color:var(--text-primary);word-break:break-word;">—</div>
            <div id="clkTzMeta" style="font-size:12px;color:var(--text-secondary);line-height:1.4;">Configuração regional do Windows</div>
          </div>

          <div class="card" style="padding:16px;display:flex;flex-direction:column;justify-content:space-between;gap:8px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <span style="font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);">Serviço do Windows</span>
              <span style="color:var(--accent);display:inline-flex;">${A.icon('wrench', 15)}</span>
            </div>
            <div id="clkSvcVal" style="font-size:15px;font-weight:700;line-height:1.3;color:var(--text-primary);">—</div>
            <div id="clkSvcMeta" style="font-size:12px;color:var(--text-secondary);line-height:1.4;">Relógio da placa-mãe</div>
          </div>
        </div>

        <!-- Reliability Explanation Card -->
        <div class="card">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
            <span style="color:var(--accent);display:inline-flex;">${A.icon('info', 17)}</span>
            <h3 style="margin:0;font-size:14.5px;font-weight:700;color:var(--text-primary);">
              Por que o botão padrão do Windows às vezes falha — e como o PulseControl resolve
            </h3>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;font-size:12.5px;line-height:1.55;color:var(--text-secondary);">
            <div style="padding:11px 13px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
              <strong style="color:var(--text-primary);display:block;margin-bottom:4px;">1. Desvio grande (dias, meses ou anos)</strong>
              O serviço padrão do Windows (<code>w32tm</code>) recusa sincronizar quando o erro passa de algumas horas (ex.: bateria CMOS fraca). O PulseControl aplica o UTC exato direto via API Win32 <code>SetSystemTime</code>.
            </div>
            <div style="padding:11px 13px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
              <strong style="color:var(--text-primary);display:block;margin-bottom:4px;">2. Porta UDP 123 (NTP) bloqueada</strong>
              Alguns provedores, roteadores ou VPNs bloqueiam a porta 123. Se o NTP.br e Cloudflare NTP falharem, o PulseControl usa automaticamente o cabeçalho HTTP <code>Date</code> (sem depender de certificado HTTPS vencido).
            </div>
            <div style="padding:11px 13px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
              <strong style="color:var(--text-primary);display:block;margin-bottom:4px;">3. Serviço w32time desativado</strong>
              Se o serviço <em>Horário do Windows</em> estiver parado ou desativado, o PulseControl reativa e configura os servidores oficiais <code>a.st1.ntp.br</code> + Cloudflare para manter a hora correta nos próximos boots.
            </div>
          </div>
        </div>
      `;

      const refreshBtn = root.querySelector('#clkRefreshBtn');
      const syncBtn = root.querySelector('#clkSyncBtn');
      const syncBtnLabel = root.querySelector('#clkSyncBtnLabel');
      const configureNtpChk = root.querySelector('#clkConfigureNtpChk');
      const statusIcon = root.querySelector('#clkStatusIcon');
      const statusTitle = root.querySelector('#clkStatusTitle');
      const statusBadge = root.querySelector('#clkStatusBadge');
      const statusDesc = root.querySelector('#clkStatusDesc');
      const localTimeEl = root.querySelector('#clkLocalTime');
      const localDateEl = root.querySelector('#clkLocalDate');
      const serverTimeEl = root.querySelector('#clkServerTime');
      const serverDateEl = root.querySelector('#clkServerDate');
      const syncResultBox = root.querySelector('#clkSyncResultBox');
      const errorBox = root.querySelector('#clkErrorBox');
      const offsetVal = root.querySelector('#clkOffsetVal');
      const offsetMeta = root.querySelector('#clkOffsetMeta');
      const sourceVal = root.querySelector('#clkSourceVal');
      const sourceMeta = root.querySelector('#clkSourceMeta');
      const tzVal = root.querySelector('#clkTzVal');
      const tzMeta = root.querySelector('#clkTzMeta');
      const svcVal = root.querySelector('#clkSvcVal');
      const svcMeta = root.querySelector('#clkSvcMeta');

      function updateDryRunLabel() {
        if (!syncBtnLabel) return;
        syncBtnLabel.textContent = A.isDryRun() ? 'Simular correção' : 'Corrigir horário agora';
      }

      function updateLiveClocks() {
        if (!alive) return;
        const now = Date.now();
        if (localTimeEl) localTimeEl.textContent = formatTime(now);
        if (localDateEl) localDateEl.textContent = formatDateLine(now);
        if (lastCheck && Number.isFinite(lastCheck.offsetMs)) {
          const estServerNow = now + lastCheck.offsetMs;
          if (serverTimeEl) serverTimeEl.textContent = formatTime(estServerNow);
          if (serverDateEl) serverDateEl.textContent = formatDateLine(estServerNow);
        }
      }

      function paintCheckState() {
        if (!alive) return;
        if (refreshBtn) refreshBtn.disabled = checking || syncing;
        if (syncBtn) syncBtn.disabled = checking || syncing;

        if (checkError) {
          if (errorBox) {
            errorBox.classList.remove('hidden');
            errorBox.innerHTML = `<strong>Falha ao consultar horário:</strong> ${A.escapeHtml(checkError)}`;
          }
          if (statusTitle) statusTitle.textContent = 'Não foi possível verificar o horário';
          if (statusBadge) {
            statusBadge.className = 'badge badge-err';
            statusBadge.textContent = 'Erro de rede';
          }
          if (statusDesc) statusDesc.textContent = 'Verifique sua conexão com a internet e clique em "Verificar novamente".';
          return;
        }

        if (errorBox) {
          const activeErr = checkError || syncError;
          if (activeErr) {
            errorBox.classList.remove('hidden');
            errorBox.innerHTML = `<strong>${checkError ? 'Falha ao consultar horário:' : 'Erro ao corrigir horário:'}</strong> ${A.escapeHtml(activeErr)}`;
          } else {
            errorBox.classList.add('hidden');
          }
        }
        if (syncResultBox) {
          if (lastSyncResult && lastSyncResult.ok && !syncError) {
            const r = lastSyncResult;
            const protoPill = r.usedHttpFallback
              ? '<span class="badge badge-warn">Fallback HTTP Date</span>'
              : '<span class="badge badge-ok">NTP (UDP 123)</span>';
            syncResultBox.classList.remove('hidden');
            syncResultBox.innerHTML = `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                <div>
                  <strong style="color:var(--status-ok);">${r.dryRun ? '[Simulação] ' : ''}Última sincronização:</strong>
                  <span class="tabular" style="margin-left:4px;">Antes ${A.escapeHtml(formatOffsetHuman(r.beforeOffsetMs))} → Agora ${A.escapeHtml(formatOffsetHuman(r.afterOffsetMs))}</span>
                  <span style="color:var(--text-secondary);margin-left:6px;">via ${A.escapeHtml(r.method || 'Win32')}</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  ${protoPill}
                  ${r.w32timeConfigured ? '<span class="badge badge-muted">w32time Automático</span>' : ''}
                </div>
              </div>
            `;
          } else {
            syncResultBox.classList.add('hidden');
          }
        }
        if (!lastCheck) return;

        const st = lastCheck.status;
        if (st === 'ok') {
          statusTitle.textContent = 'Horário do computador está correto';
          statusBadge.className = 'badge badge-ok';
          statusBadge.textContent = 'Sincronizado';
          statusIcon.style.background = 'rgba(34, 197, 94, 0.14)';
          statusIcon.style.color = 'var(--status-ok)';
          statusIcon.innerHTML = A.icon('check', 22);
        } else if (st === 'warn') {
          statusTitle.textContent = 'Pequeno desvio de horário detectado';
          statusBadge.className = 'badge badge-warn';
          statusBadge.textContent = 'Desvio leve';
          statusIcon.style.background = 'rgba(245, 158, 11, 0.14)';
          statusIcon.style.color = 'var(--status-warn)';
          statusIcon.innerHTML = A.icon('warn', 22);
        } else {
          statusTitle.textContent = 'Horário do computador está incorreto!';
          statusBadge.className = 'badge badge-err';
          statusBadge.textContent = 'Fora de sincronia';
          statusIcon.style.background = 'rgba(239, 68, 68, 0.14)';
          statusIcon.style.color = 'var(--status-err)';
          statusIcon.innerHTML = A.icon('warn', 22);
        }

        statusDesc.textContent = `${directionText(lastCheck.offsetMs)} (${formatOffsetHuman(lastCheck.offsetMs)}).`;

        offsetVal.textContent = formatOffsetHuman(lastCheck.offsetMs);
        offsetVal.style.color =
          st === 'ok' ? 'var(--status-ok)' : st === 'warn' ? 'var(--status-warn)' : 'var(--status-err)';
        offsetMeta.textContent = `Via ${lastCheck.protocol} · Latência ${lastCheck.rttMs} ms`;

        sourceVal.textContent = lastCheck.host || lastCheck.source || '—';
        sourceMeta.textContent = lastCheck.source || 'Servidor oficial';

        tzVal.textContent = (lastCheck.timezone && lastCheck.timezone.label) || '—';
        tzMeta.textContent = (lastCheck.timezone && lastCheck.timezone.iana) || 'Fuso do sistema';

        const svc = lastCheck.w32time || {};
        svcVal.textContent = svc.statusText || '—';
        const biosMode = lastCheck.utcBiosClock ? 'BIOS UTC (Dual-boot)' : 'BIOS Horário Local';
        svcMeta.textContent = `w32time (${svc.startType || '?'}) · ${biosMode}`;

        updateLiveClocks();
      }

      async function runCheck() {
        if (checking) return;
        checking = true;
        checkError = null;
        if (refreshBtn) refreshBtn.disabled = true;
        if (syncBtn) syncBtn.disabled = true;
        if (statusBadge && !lastCheck) {
          statusBadge.className = 'badge badge-muted';
          statusBadge.textContent = 'Consultando...';
        }
        try {
          const res = await window.pulse.checkClock();
          if (!alive) return;
          if (!res || !res.ok || !res.data) {
            checkError = (res && res.error) || 'Resposta inválida ao consultar horário.';
          } else {
            lastCheck = res.data;
            checkError = null;
          }
        } catch (err) {
          if (!alive) return;
          checkError = (err && err.message) || 'Erro inesperado ao verificar horário.';
          A.toast(checkError, 'error');
        } finally {
          checking = false;
          if (alive) paintCheckState();
        }
      }

      async function runSync() {
        if (syncing || checking) return;
        syncing = true;
        syncError = null;
        if (refreshBtn) refreshBtn.disabled = true;
        if (syncBtn) syncBtn.disabled = true;
        const dryRun = A.isDryRun();
        const configureNtp = configureNtpChk ? configureNtpChk.checked : true;

        try {
          await A.runTask({
            title: 'Corrigir Horário do Windows',
            subtitle: 'Sincronização multi-fallback (Win32 SetSystemTime → PowerShell Set-Date → w32time)',
            dryRun,
            executor: async (taskId) => {
              const res = await window.pulse.syncClock({
                dryRun,
                configureNtp,
                taskId,
              });
              if (alive) {
                if (!res || !res.ok || !res.data || res.data.ok === false) {
                  const msg = (res && (res.error || (res.data && res.data.error))) || 'Não foi possível corrigir o horário.';
                  syncError = msg;
                  if (res && res.data && res.data.check) lastCheck = res.data.check;
                } else {
                  const d = res.data;
                  lastSyncResult = d;
                  if (d.check) lastCheck = d.check;
                  checkError = null;
                  syncError = null;
                }
                paintCheckState();
              }
              return res;
            },
          });
        } catch (err) {
          if (alive) {
            syncError = (err && err.message) || 'Erro inesperado ao corrigir horário.';
            A.toast(syncError, 'error', 5000);
          }
        } finally {
          syncing = false;
          if (alive) {
            updateDryRunLabel();
            paintCheckState();
          }
        }
      }

      if (refreshBtn) refreshBtn.addEventListener('click', () => runCheck());
      if (syncBtn) syncBtn.addEventListener('click', () => runSync());

      const onThemeOrSettings = () => {
        if (!alive) return;
        updateDryRunLabel();
      };
      window.addEventListener('pulse:theme-changed', onThemeOrSettings);

      tickTimer = setInterval(() => {
        if (alive && !document.hidden) {
          updateLiveClocks();
        }
      }, 1000);

      // Start non-blocking check immediately
      runCheck();

      return () => {
        alive = false;
        if (tickTimer) {
          clearInterval(tickTimer);
          tickTimer = null;
        }
        window.removeEventListener('pulse:theme-changed', onThemeOrSettings);
      };
    },
  };
})();
