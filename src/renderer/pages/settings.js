(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  const ACCENTS = [
    { id: 'blue', label: 'Azul', color: '#1a9dff' },
    { id: 'emerald', label: 'Esmeralda', color: '#16a34a' },
    { id: 'indigo', label: 'Índigo', color: '#6366f1' },
    { id: 'amber', label: 'Âmbar', color: '#d97706' },
  ];

  const UI_THEMES = [
    { id: 'dark', label: 'Midnight Cobalt', desc: 'Superfícies escuras confortáveis com alto contraste', icon: 'moon' },
    { id: 'light', label: 'Claro Limpo', desc: 'Interface clara e nítida para ambientes bem iluminados', icon: 'sun' },
  ];

  const FALLBACK_ICONS = {
    moon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>',
    sun: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>',
  };

  window.PulsePages.settings = {
    async render(root) {
      const A = window.PulseUI || window.PulseApp;
      const esc = A.escapeHtml;
      const getIcon = (name, size = 16) =>
        typeof A.icon === 'function' ? A.icon(name, size) : FALLBACK_ICONS[name] || '';

      const s = (A.state && A.state.settings) || {};
      const info = (A.state && A.state.appInfo) || {};
      const currentTheme = s.theme || document.documentElement.getAttribute('data-theme') || 'dark';
      const currentAccent = s.accentTheme === 'cyan' || !s.accentTheme ? 'blue' : s.accentTheme;

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Configurações</h1>
            <p class="page-subtitle">Preferências locais do PulseControl — tudo salvo apenas no seu PC, sem conta e sem envio de dados.</p>
          </div>
        </div>

        <div class="stack-md">
          <!-- Appearance: Theme + Accent -->
          <div class="card">
            <div class="card-header" style="margin-bottom:12px;">
              <div>
                <h3 class="card-title" style="margin:0;font-size:15px;">Aparência</h3>
                <p class="card-subtitle" style="margin-top:3px;">Escolha o tema da interface e a cor de destaque.</p>
              </div>
            </div>

            <div class="stack-md">
              <div>
                <div style="font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:8px;">Tema da Interface</div>
                <div id="setUiThemeGrid" class="grid-2" style="gap:10px;">
                  ${UI_THEMES.map(
                    (th) => `
                    <button
                      class="tweak-row-card"
                      data-ui-theme="${esc(th.id)}"
                      type="button"
                      style="text-align:left;cursor:pointer;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:12px;border-color:${currentTheme === th.id ? 'var(--accent, #1a9dff)' : 'var(--border-subtle)'};"
                    >
                      <div style="display:flex;align-items:center;gap:10px;">
                        <span style="display:inline-flex;color:${currentTheme === th.id ? 'var(--accent, #1a9dff)' : 'var(--text-secondary)'};">${getIcon(th.icon, 18)}</span>
                        <div>
                          <div style="font-weight:600;font-size:13.5px;color:var(--text-primary);">${esc(th.label)}</div>
                          <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">${esc(th.desc)}</div>
                        </div>
                      </div>
                      <span class="badge ${currentTheme === th.id ? 'badge-ok' : 'badge-muted'}" data-theme-badge="${esc(th.id)}">${currentTheme === th.id ? 'Ativo' : 'Usar'}</span>
                    </button>
                  `
                  ).join('')}
                </div>
              </div>

              <div>
                <div style="font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:8px;">Cor de Destaque</div>
                <div id="setThemeSwatches" class="row-wrap" style="gap:10px;">
                  ${ACCENTS.map(
                    (t) => `
                    <button class="btn ${currentAccent === t.id ? 'btn-secondary' : 'btn-ghost'} btn-sm" data-accent="${esc(t.id)}" type="button" style="display:inline-flex;align-items:center;gap:8px;">
                      <span style="width:11px;height:11px;border-radius:50%;background:${t.color};display:inline-block;"></span>
                      <span>${esc(t.label)}</span>
                    </button>
                  `
                  ).join('')}
                </div>
              </div>
            </div>
          </div>

          <!-- Safety & Automation -->
          <div class="card">
            <div class="card-header" style="margin-bottom:12px;">
              <div>
                <h3 class="card-title" style="margin:0;font-size:15px;">Segurança & Automação Local</h3>
                <p class="card-subtitle" style="margin-top:3px;">Controle como o PulseControl aplica alterações, inicia com o Windows e cuida da memória RAM.</p>
              </div>
            </div>

            <div class="stack-sm">
              <label class="tweak-row-card" style="cursor:pointer;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:14px;">
                <div>
                  <div style="font-weight:600;font-size:13.5px;color:var(--text-primary);">Iniciar com o Windows (na bandeja como Administrador)</div>
                  <div style="font-size:12.5px;color:var(--text-secondary);margin-top:2px;">Inicia o PulseControl automaticamente na bandeja do sistema ao entrar no Windows, já elevado e sem aviso de UAC. <span id="setAutostartStatus" class="mono">Verificando status...</span></div>
                </div>
                <span class="switch">
                  <input id="setAutostart" type="checkbox" ${s.autostart ? 'checked' : ''} disabled />
                  <span class="switch-slider"></span>
                </span>
              </label>

              <label class="tweak-row-card" style="cursor:pointer;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:14px;">
                <div>
                  <div style="font-weight:600;font-size:13.5px;color:var(--text-primary);">Minimizar para a bandeja do sistema (Tray)</div>
                  <div style="font-size:12.5px;color:var(--text-secondary);margin-top:2px;">Ao clicar no botão fechar (✕), mantém o PulseControl discreto na bandeja do Windows para acesso rápido.</div>
                </div>
                <span class="switch">
                  <input id="setTray" type="checkbox" ${s.minimizeToTray ? 'checked' : ''} />
                  <span class="switch-slider"></span>
                </span>
              </label>

              <label class="tweak-row-card" style="cursor:pointer;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:14px;">
                <div>
                  <div style="font-weight:600;font-size:13.5px;color:var(--text-primary);">Criar Ponto de Restauração automaticamente</div>
                  <div style="font-size:12.5px;color:var(--text-secondary);margin-top:2px;">Tenta criar um Ponto de Restauração do Windows antes de aplicar ajustes em lote ou perfis em modo real.</div>
                </div>
                <span class="switch">
                  <input id="setAutoRp" type="checkbox" ${s.autoRestorePoint ? 'checked' : ''} />
                  <span class="switch-slider"></span>
                </span>
              </label>

              <label class="tweak-row-card" style="cursor:pointer;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:14px;">
                <div>
                  <div style="font-weight:600;font-size:13.5px;color:var(--text-primary);">Limpeza automática de RAM acima de 85%</div>
                  <div style="font-size:12.5px;color:var(--text-secondary);margin-top:2px;">Monitora o uso de memória a cada 60 segundos e libera cache ocioso automaticamente (no máximo 1x a cada 10 minutos).</div>
                </div>
                <span class="switch">
                  <input id="setAutoRam" type="checkbox" ${s.autoCleanRam85 ? 'checked' : ''} />
                  <span class="switch-slider"></span>
                </span>
              </label>

              <label class="tweak-row-card" style="cursor:pointer;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:14px;">
                <div>
                  <div style="font-weight:600;font-size:13.5px;color:var(--text-primary);">Modo Simulação (Dry-Run) Global</div>
                  <div style="font-size:12.5px;color:var(--text-secondary);margin-top:2px;">Quando ativado, Perfis, Ajustes, Limpeza, Debloat e Reparos apenas simulam as ações sem alterar nada no Windows.</div>
                </div>
                <span class="switch">
                  <input id="setDryRun" type="checkbox" ${s.dryRun ? 'checked' : ''} />
                  <span class="switch-slider"></span>
                </span>
              </label>
            </div>
          </div>

          <!-- Auto-Updater (GitHub Releases — Zero Credentials) -->
          <div class="card">
            <div class="card-header" style="margin-bottom:10px;">
              <div>
                <h3 class="card-title" style="margin:0;font-size:15px;">Atualizações do PulseControl</h3>
                <p class="card-subtitle" style="margin-top:3px;">Download direto via HTTPS do GitHub Releases com verificação SHA-256 — sem conta e sem credenciais embutidas.</p>
              </div>
              <button class="btn btn-primary btn-sm" id="setCheckUpdatesBtn" type="button">
                ${getIcon('refresh', 14)} Verificar atualizações
              </button>
            </div>

            <div class="kv-list" style="margin-bottom:10px;">
              <div class="kv-row"><span class="kv-key">Versão instalada</span><span class="kv-val mono">v${esc(info.version || '2.7.11')}</span></div>
              <div class="kv-row"><span class="kv-key">Canal de releases</span><span id="setUpdaterChannel" class="kv-val mono">Carregando...</span></div>
            </div>

            <div id="setUpdaterStatusBox" class="hidden" style="padding:11px 13px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);font-size:13px;color:var(--text-secondary);"></div>
          </div>

          <!-- About PulseControl -->
          <div class="card">
            <div class="card-header" style="margin-bottom:10px;">
              <div>
                <h3 class="card-title" style="margin:0;font-size:15px;">Sobre o PulseControl</h3>
                <p class="card-subtitle" style="margin-top:3px;">v${esc(info.version || '2.7.11')} · 100% Local · Sem conta · Sem bloqueio por PC</p>
              </div>
              <span class="badge badge-ok">100% Local & Livre</span>
            </div>

            <p style="margin:0 0 12px;font-size:13px;color:var(--text-secondary);line-height:1.5;">
              O <strong>PulseControl</strong> funciona totalmente offline no seu computador. Não exige criação de conta, não faz login, não vincula licença ao hardware (HWID) e não envia telemetria. Seus perfis, histórico reversível e preferências ficam salvos exclusivamente na pasta local do usuário.
            </p>

            <div class="kv-list">
              <div class="kv-row"><span class="kv-key">Versão</span><span class="kv-val mono">v${esc(info.version || '2.7.11')}</span></div>
              <div class="kv-row"><span class="kv-key">Privilégios atuais</span><span class="kv-val">${info.isAdmin ? '<span class="badge badge-ok">Administrador</span>' : '<span class="badge badge-warn">Usuário Padrão</span>'}</span></div>
              <div class="kv-row"><span class="kv-key">Pasta de dados local</span><span class="kv-val mono">${esc(info.dataDir || '%LOCALAPPDATA%\\PulseControl')}</span></div>
              <div class="kv-row"><span class="kv-key">Runtime</span><span class="kv-val mono">${esc(`Electron ${info.electron || '—'} · Node ${info.node || '—'} · ${info.arch || 'x64'}`)}</span></div>
            </div>
          </div>
        </div>
      `;

      function syncThemeAndAccentUi(theme, accent) {
        const normTheme = theme === 'light' ? 'light' : 'dark';
        const normAccent = !accent || accent === 'cyan' ? 'blue' : accent;

        root.querySelectorAll('[data-ui-theme]').forEach((b) => {
          const active = b.dataset.uiTheme === normTheme;
          b.style.borderColor = active ? 'var(--accent, #1a9dff)' : 'var(--border-subtle)';
          const iconWrap = b.querySelector('span');
          if (iconWrap) iconWrap.style.color = active ? 'var(--accent, #1a9dff)' : 'var(--text-secondary)';
          const badge = b.querySelector('[data-theme-badge]');
          if (badge) {
            badge.className = `badge ${active ? 'badge-ok' : 'badge-muted'}`;
            badge.textContent = active ? 'Ativo' : 'Usar';
          }
        });

        root.querySelectorAll('[data-accent]').forEach((b) => {
          const active = b.dataset.accent === normAccent;
          b.classList.toggle('btn-secondary', active);
          b.classList.toggle('btn-ghost', !active);
        });
      }

      const onThemeChanged = (ev) => {
        const detail = (ev && ev.detail) || {};
        syncThemeAndAccentUi(
          detail.theme || document.documentElement.getAttribute('data-theme'),
          detail.accent || document.documentElement.getAttribute('data-accent')
        );
      };
      window.addEventListener('pulse:theme-changed', onThemeChanged);

      // Theme selector
      root.querySelectorAll('[data-ui-theme]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const theme = btn.dataset.uiTheme;
          if (typeof A.setTheme === 'function') {
            await A.setTheme(theme);
          } else {
            await A.updateSettings({ theme });
          }
          syncThemeAndAccentUi(theme, document.documentElement.getAttribute('data-accent'));
          A.toast(theme === 'light' ? 'Tema Claro Limpo ativado.' : 'Tema Midnight Cobalt ativado.', 'success');
        });
      });

      // Accent selector
      root.querySelectorAll('[data-accent]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const accentTheme = btn.dataset.accent;
          if (typeof A.setAccent === 'function') {
            await A.setAccent(accentTheme);
          } else {
            await A.updateSettings({ accentTheme });
          }
          syncThemeAndAccentUi(document.documentElement.getAttribute('data-theme'), accentTheme);
          A.toast('Cor de destaque atualizada.', 'success');
        });
      });

      // Safety & Automation switches
      root.querySelector('#setDryRun').addEventListener('change', async (e) => {
        if (typeof A.setDryRun === 'function') {
          await A.setDryRun(!!e.target.checked);
        } else {
          await A.updateSettings({ dryRun: !!e.target.checked });
        }
      });

      root.querySelector('#setAutoRp').addEventListener('change', async (e) => {
        const next = !!e.target.checked;
        const res = await A.updateSettings({ autoRestorePoint: next });
        if (!res || res.ok === false) {
          e.target.checked = !next;
          A.toast((res && res.error) || 'Não foi possível salvar a preferência de Ponto de Restauração.', 'error');
          return;
        }
        A.toast('Preferência de Ponto de Restauração salva.', 'success');
      });

      root.querySelector('#setAutoRam').addEventListener('change', async (e) => {
        const next = !!e.target.checked;
        const res = await A.updateSettings({ autoCleanRam85: next });
        if (!res || res.ok === false) {
          e.target.checked = !next;
          A.toast((res && res.error) || 'Não foi possível salvar a preferência de limpeza automática de RAM.', 'error');
          return;
        }
        A.toast('Preferência de limpeza automática de RAM salva.', 'success');
      });

      root.querySelector('#setTray').addEventListener('change', async (e) => {
        const next = !!e.target.checked;
        const res = await A.updateSettings({ minimizeToTray: next });
        if (!res || res.ok === false) {
          e.target.checked = !next;
          A.toast((res && res.error) || 'Não foi possível salvar a preferência da bandeja do sistema.', 'error');
          return;
        }
        A.toast('Preferência da bandeja do sistema salva.', 'success');
      });

      // Autostart with Windows (Elevated Tray)
      const autostartInput = root.querySelector('#setAutostart');
      const autostartStatusEl = root.querySelector('#setAutostartStatus');

      const formatAutostartStatus = (data) => {
        if (data && data.enabled) {
          if (data.highestAvailable && data.trayArg) {
            return 'Status: Ativo (Tarefa Agendada · Privilégios de Administrador · Bandeja)';
          }
          return 'Status: Ativo (Tarefa Agendada)';
        }
        return 'Status: Desativado';
      };

      (async () => {
        try {
          const res = await window.pulse.getAutostartStatus();
          if (!autostartInput || !autostartInput.isConnected) return;
          if (res && res.ok && res.data) {
            autostartInput.checked = !!res.data.enabled;
            if (A.state && A.state.settings) A.state.settings.autostart = !!res.data.enabled;
            autostartStatusEl.textContent = formatAutostartStatus(res.data);
          } else {
            autostartStatusEl.textContent = 'Status: Indisponível';
          }
        } catch {
          if (autostartStatusEl && autostartStatusEl.isConnected) {
            autostartStatusEl.textContent = 'Status: Indisponível';
          }
        } finally {
          if (autostartInput && autostartInput.isConnected) {
            autostartInput.disabled = false;
          }
        }
      })();

      autostartInput.addEventListener('change', async (e) => {
        const desired = !!e.target.checked;
        autostartInput.disabled = true;
        autostartStatusEl.textContent = desired
          ? 'Ativando inicialização automática...'
          : 'Desativando inicialização automática...';
        try {
          const res = await window.pulse.setAutostart(desired);
          if (!autostartInput.isConnected) return;
          if (res && res.ok) {
            const data = res.data || { enabled: desired };
            const isEnabled = typeof data.enabled === 'boolean' ? data.enabled : desired;
            autostartInput.checked = isEnabled;
            if (A.state && A.state.settings) A.state.settings.autostart = isEnabled;
            autostartStatusEl.textContent = formatAutostartStatus({ ...data, enabled: isEnabled });
            A.toast(
              isEnabled
                ? 'Inicialização com o Windows ativada (bandeja como Administrador).'
                : 'Inicialização com o Windows desativada.',
              'success'
            );
          } else {
            autostartInput.checked = !desired;
            autostartStatusEl.textContent = formatAutostartStatus({ enabled: !desired });
            A.toast(
              (res && res.error) || 'Não foi possível alterar a inicialização automática. Execute como Administrador.',
              'error'
            );
          }
        } catch (err) {
          if (!autostartInput.isConnected) return;
          autostartInput.checked = !desired;
          autostartStatusEl.textContent = formatAutostartStatus({ enabled: !desired });
          A.toast((err && err.message) || 'Erro ao alterar inicialização automática.', 'error');
        } finally {
          if (autostartInput.isConnected) {
            autostartInput.disabled = false;
          }
        }
      });

      // Updater section
      const updaterChannelEl = root.querySelector('#setUpdaterChannel');
      const updaterStatusBox = root.querySelector('#setUpdaterStatusBox');
      const checkUpdatesBtn = root.querySelector('#setCheckUpdatesBtn');

      (async () => {
        try {
          const res = await window.pulse.getUpdaterConfig();
          if (!updaterChannelEl || !updaterChannelEl.isConnected) return;
          const cfg = res && res.ok ? res.data : null;
          if (cfg && cfg.configured) {
            updaterChannelEl.textContent = `${cfg.owner}/${cfg.repo} (GitHub Releases)`;
          } else {
            updaterChannelEl.textContent = 'Ainda não vinculado (defina pulseUpdater.owner no package.json)';
          }
        } catch {
          if (updaterChannelEl && updaterChannelEl.isConnected) {
            updaterChannelEl.textContent = 'Indisponível';
          }
        }
      })();

      if (checkUpdatesBtn) {
        checkUpdatesBtn.addEventListener('click', async () => {
          checkUpdatesBtn.disabled = true;
          checkUpdatesBtn.textContent = 'Verificando...';
          updaterStatusBox.classList.remove('hidden');
          updaterStatusBox.innerHTML = 'Consultando GitHub Releases via HTTPS...';
          try {
            const res = await window.pulse.checkAppUpdates();
            if (!updaterStatusBox.isConnected) return;
            if (!res || !res.ok || !res.data) {
              updaterStatusBox.innerHTML = `<span style="color:var(--status-err);">${esc((res && res.error) || 'Não foi possível consultar atualizações agora.')}</span>`;
              return;
            }
            const d = res.data;
            if (!d.configured) {
              updaterStatusBox.innerHTML = `<span style="color:var(--status-warn);">${esc(d.message || 'Canal de atualização ainda não configurado.')}</span>`;
            } else if (d.updateAvailable) {
              updaterStatusBox.innerHTML = `
                <div class="row-between" style="flex-wrap:wrap;gap:10px;">
                  <div>
                    <strong style="color:var(--status-ok);">Nova versão disponível: v${esc(d.latestVersion)}</strong>
                    <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">Arquivo oficial: <span class="mono">${esc(d.assetName)}</span></div>
                  </div>
                  <button class="btn btn-primary btn-sm" id="setInstallUpdateBtn" type="button">Baixar e atualizar agora</button>
                </div>
              `;
              const instBtn = updaterStatusBox.querySelector('#setInstallUpdateBtn');
              if (instBtn) {
                instBtn.addEventListener('click', () => {
                  if (typeof A.openUpdateModal === 'function') {
                    A.openUpdateModal(d);
                  }
                });
              }
            } else {
              updaterStatusBox.innerHTML = `<span style="color:var(--status-ok);">✓ Você já está na versão mais recente (v${esc(d.currentVersion)}).</span>`;
            }
          } catch (err) {
            if (updaterStatusBox.isConnected) {
              updaterStatusBox.innerHTML = `<span style="color:var(--status-err);">${esc((err && err.message) || 'Erro ao verificar atualizações.')}</span>`;
            }
          } finally {
            if (checkUpdatesBtn.isConnected) {
              checkUpdatesBtn.disabled = false;
              checkUpdatesBtn.innerHTML = `${getIcon('refresh', 14)} Verificar atualizações`;
            }
          }
        });
      }

      return () => {
        window.removeEventListener('pulse:theme-changed', onThemeChanged);
      };
    },
  };
})();
