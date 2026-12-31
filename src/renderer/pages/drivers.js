(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  const CAT_ICONS = {
    video: 'gpu',
    network: 'network',
    audio: 'volume',
    chipset: 'cpu',
    storage: 'disk',
    usb: 'bolt',
    bluetooth: 'globe',
    monitor: 'monitor',
  };

  window.PulsePages.drivers = {
    render(root) {
      const A = window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let loading = true;
      let checkingUpdates = false;
      let drivers = [];
      let vendors = [];
      let updates = [];
      let updatesChecked = false;
      let selectedUpdateIds = new Set();
      let activeTab = 'installed'; // 'installed' | 'vendors' | 'backup'
      let activeCategory = 'all';
      let search = '';

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Drivers do Sistema</h1>
            <p class="page-subtitle">
              Veja os drivers do seu computador e busque atualizações oficiais assinadas pela Microsoft (WHQL), com Ponto de Restauração automático.
            </p>
          </div>
          <div class="page-header-actions">
            <button id="drvRefreshBtn" class="btn btn-ghost btn-sm" type="button" title="Recarregar lista de drivers">
              ${A.icon('refresh', 14)} Recarregar
            </button>
          </div>
        </div>

        <!-- Primary Action Hero Card (Unmistakable Update CTA) -->
        <div class="card" id="drvHeroCard" style="padding:20px 22px;margin-bottom:18px;border-color:var(--border-accent);">
          <div class="row-between" style="gap:16px;flex-wrap:wrap;align-items:center;">
            <div style="display:flex;align-items:center;gap:14px;min-width:240px;flex:1;">
              <div id="drvHeroIcon" style="width:48px;height:48px;border-radius:14px;background:var(--accent-soft);color:var(--accent);display:flex;align-items:center;justify-content:center;flex-shrink:0;">
                ${A.icon('driver', 24)}
              </div>
              <div style="min-width:0;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <h2 id="drvHeroTitle" style="margin:0;font-size:17px;font-weight:700;color:var(--text-primary);">
                    Verificar atualizações de drivers
                  </h2>
                  <span id="drvHeroBadge" class="badge badge-muted">Não verificado ainda</span>
                </div>
                <p id="drvHeroDesc" style="margin:4px 0 0 0;font-size:13px;line-height:1.5;color:var(--text-secondary);">
                  Clique no botão ao lado para consultar o catálogo oficial do Windows Update. Só instalamos drivers assinados (WHQL) para nunca causar tela azul.
                </p>
              </div>
            </div>

            <div class="row" style="gap:10px;flex-shrink:0;flex-wrap:wrap;">
              <button id="drvCheckUpdBtn" class="btn btn-primary" type="button" style="padding:10px 18px;font-size:13.5px;font-weight:600;">
                ${A.icon('refresh', 15)} <span id="drvCheckUpdLabel">Buscar atualizações agora</span>
              </button>
            </div>
          </div>

          <!-- Inline updates checklist (only shown when WHQL updates are found) -->
          <div id="drvUpdatesMount" class="hidden" style="margin-top:16px;padding-top:16px;border-top:1px solid var(--border-subtle);"></div>
        </div>

        <!-- Clean 3-Tab Navigation -->
        <div class="tabs-bar" id="drvMainTabs" style="margin-bottom:16px;">
          <button class="tab-btn active" data-main-tab="installed" type="button">
            Drivers instalados <span id="drvTabCount" class="badge badge-slate" style="margin-left:6px;">—</span>
          </button>
          <button class="tab-btn" data-main-tab="vendors" type="button">
            Sites oficiais (GPU &amp; Chipset) <span id="drvVendorsCount" class="badge badge-slate" style="margin-left:6px;">—</span>
          </button>
          <button class="tab-btn" data-main-tab="backup" type="button">
            Backup &amp; Segurança
          </button>
        </div>

        <!-- Tab 1: Installed Drivers -->
        <div id="drvTabInstalled">
          <div class="row-between" style="gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:12px;">
            <div class="tabs-bar" id="drvCatTabs" style="margin:0;flex-wrap:wrap;">
              <button class="tab-btn active" data-cat="all" type="button">Todos</button>
              <button class="tab-btn" data-cat="video" type="button">Vídeo</button>
              <button class="tab-btn" data-cat="network" type="button">Rede</button>
              <button class="tab-btn" data-cat="audio" type="button">Áudio</button>
              <button class="tab-btn" data-cat="chipset" type="button">Chipset</button>
              <button class="tab-btn" data-cat="storage" type="button">Armazenamento</button>
              <button class="tab-btn" data-cat="usb" type="button">USB / BT</button>
            </div>
            <input id="drvSearchInput" class="input" type="search" placeholder="Buscar driver ou fabricante..." style="width:240px;" />
          </div>
          <div id="drvListWrap"></div>
        </div>

        <!-- Tab 2: Official Vendor Portals -->
        <div id="drvTabVendors" class="hidden"></div>

        <!-- Tab 3: Backup & Safety -->
        <div id="drvTabBackup" class="hidden">
          <div class="card" style="padding:18px 20px;">
            <div class="row-between" style="gap:16px;flex-wrap:wrap;align-items:center;margin-bottom:14px;">
              <div style="max-width:600px;">
                <h3 style="margin:0 0 4px 0;font-size:15.5px;font-weight:700;color:var(--text-primary);">
                  Backup completo dos drivers atuais
                </h3>
                <p style="margin:0;font-size:13px;line-height:1.5;color:var(--text-secondary);">
                  Exporta uma cópia oficial de todos os drivers instalados hoje no seu PC (usando <code>pnputil</code> do Windows) para a pasta <strong>Documentos</strong>. Ideal antes de atualizar drivers ou formatar o computador.
                </p>
              </div>
              <button id="drvBackupBtn" class="btn btn-primary" type="button">
                ${A.icon('folder', 15)} <span id="drvBackupBtnLabel">${A.isDryRun() ? 'Simular backup' : 'Fazer backup dos drivers'}</span>
              </button>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;font-size:12.5px;line-height:1.5;color:var(--text-secondary);">
              <div style="padding:12px 14px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
                <strong style="color:var(--text-primary);display:block;margin-bottom:4px;">Por que alguns drivers têm data antiga?</strong>
                Muitas peças (como placa de rede, áudio ou USB) funcionam perfeitamente com um driver estável de anos atrás. Se o Windows Update não mostrar atualização, significa que o fabricante não lançou versão mais nova — não é um erro.
              </div>
              <div style="padding:12px 14px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);">
                <strong style="color:var(--text-primary);display:block;margin-bottom:4px;">100% Oficial (Zero Tela Azul)</strong>
                Diferente de programas de terceiros que baixam drivers genéricos arriscados, o PulseControl só instala drivers assinados (WHQL) direto da Microsoft e cria um Ponto de Restauração antes.
              </div>
            </div>
          </div>
        </div>
      `;

      const refreshBtn = root.querySelector('#drvRefreshBtn');
      const heroCard = root.querySelector('#drvHeroCard');
      const heroIcon = root.querySelector('#drvHeroIcon');
      const heroTitle = root.querySelector('#drvHeroTitle');
      const heroBadge = root.querySelector('#drvHeroBadge');
      const heroDesc = root.querySelector('#drvHeroDesc');
      const checkUpdBtn = root.querySelector('#drvCheckUpdBtn');
      const checkUpdLabel = root.querySelector('#drvCheckUpdLabel');
      const updatesMount = root.querySelector('#drvUpdatesMount');
      const mainTabs = root.querySelector('#drvMainTabs');
      const tabCount = root.querySelector('#drvTabCount');
      const vendorsCount = root.querySelector('#drvVendorsCount');
      const tabInstalled = root.querySelector('#drvTabInstalled');
      const tabVendors = root.querySelector('#drvTabVendors');
      const tabBackup = root.querySelector('#drvTabBackup');
      const catTabs = root.querySelector('#drvCatTabs');
      const searchInput = root.querySelector('#drvSearchInput');
      const listWrap = root.querySelector('#drvListWrap');
      const backupBtn = root.querySelector('#drvBackupBtn');
      const backupBtnLabel = root.querySelector('#drvBackupBtnLabel');

      function switchMainTab(tab) {
        activeTab = tab;
        if (mainTabs) {
          mainTabs.querySelectorAll('[data-main-tab]').forEach((b) =>
            b.classList.toggle('active', b.getAttribute('data-main-tab') === tab)
          );
        }
        if (tabInstalled) tabInstalled.classList.toggle('hidden', tab !== 'installed');
        if (tabVendors) tabVendors.classList.toggle('hidden', tab !== 'vendors');
        if (tabBackup) tabBackup.classList.toggle('hidden', tab !== 'backup');
      }

      function renderSkeleton() {
        if (!listWrap) return;
        listWrap.innerHTML = `<div class="stack-sm">${Array.from({ length: 5 })
          .map(
            () => `
          <div class="skeleton-card">
            <div class="skeleton-bar" style="width:38%;height:14px;"></div>
            <div class="skeleton-bar" style="width:58%;height:11px;"></div>
          </div>`
          )
          .join('')}</div>`;
      }

      function renderError(msg) {
        if (!listWrap) return;
        listWrap.innerHTML = `
          <div class="card empty-state">
            <div class="empty-state-title">Não foi possível listar os drivers</div>
            <p class="page-subtitle">${esc(msg)}</p>
            <button id="drvRetryBtn" class="btn btn-primary btn-sm" type="button" style="margin-top:10px;">
              ${A.icon('refresh', 14)} Tentar novamente
            </button>
          </div>
        `;
        const retryBtn = listWrap.querySelector('#drvRetryBtn');
        if (retryBtn) retryBtn.addEventListener('click', () => loadDrivers(true));
      }

      function driverHasPendingUpdate(d) {
        if (!updatesChecked || !updates.length) return false;
        const nameLow = String(d.name || '').toLowerCase();
        const provLow = String(d.provider || '').toLowerCase();
        return updates.some((u) => {
          const hay = `${u.title} ${u.model} ${u.manufacturer} ${u.driverClass}`.toLowerCase();
          if (u.model && nameLow.includes(u.model.toLowerCase())) return true;
          if (d.category === 'video' && /display|video|radeon|nvidia|geforce|intel.*graphics/i.test(hay)) return true;
          if (d.category === 'network' && /net|ethernet|wi-?fi|wireless|realtek.*gbe/i.test(hay) && provLow && hay.includes(provLow.split(' ')[0])) return true;
          if (d.category === 'audio' && /audio|sound|media/i.test(hay) && provLow && hay.includes(provLow.split(' ')[0])) return true;
          return false;
        });
      }

      function renderVendorsTab() {
        if (!tabVendors) return;
        if (vendorsCount) vendorsCount.textContent = String(vendors.length);

        if (!vendors.length) {
          tabVendors.innerHTML = `
            <div class="card empty-state">
              <div class="empty-state-title">Nenhum portal específico detectado</div>
              <p class="page-subtitle">Use o botão "Buscar atualizações agora" acima para verificar drivers oficiais pelo Windows Update.</p>
            </div>
          `;
          return;
        }

        tabVendors.innerHTML = `
          <div class="card" style="padding:18px 20px;">
            <div style="margin-bottom:14px;">
              <h3 style="margin:0 0 4px 0;font-size:15.5px;font-weight:700;color:var(--text-primary);">
                Portais oficiais para as peças do seu PC
              </h3>
              <p style="margin:0;font-size:13px;color:var(--text-secondary);">
                Para <strong>Placa de Vídeo</strong> e <strong>Chipset</strong>, os fabricantes lançam versões novas antes do Windows Update. Clique abaixo para baixar direto da fonte oficial:
              </p>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px;">
              ${vendors
                .map(
                  (v) => `
                <div style="padding:14px 16px;border-radius:12px;background:var(--bg-card-2);border:1px solid var(--border-subtle);display:flex;flex-direction:column;justify-content:space-between;gap:12px;">
                  <div>
                    <div style="font-size:14px;font-weight:700;color:var(--text-primary);">${esc(v.name)}</div>
                    <div style="font-size:12.5px;color:var(--text-secondary);margin-top:4px;line-height:1.45;">${esc(v.desc)}</div>
                  </div>
                  <div>
                    <button class="btn btn-primary btn-sm" data-vendor-url="${esc(v.url)}" type="button">
                      Abrir site oficial ↗
                    </button>
                  </div>
                </div>`
                )
                .join('')}
            </div>
          </div>
        `;

        tabVendors.querySelectorAll('[data-vendor-url]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const url = btn.getAttribute('data-vendor-url');
            if (url) window.open(url, '_blank', 'noopener');
          });
        });
      }

      function renderHeroAndUpdates() {
        if (!updatesChecked) {
          if (updatesMount) updatesMount.classList.add('hidden');
          return;
        }

        if (!updates.length) {
          if (heroCard) heroCard.style.borderColor = 'rgba(34, 197, 94, 0.4)';
          if (heroIcon) {
            heroIcon.style.background = 'rgba(34, 197, 94, 0.14)';
            heroIcon.style.color = 'var(--status-ok)';
            heroIcon.innerHTML = A.icon('check', 24);
          }
          if (heroTitle) heroTitle.textContent = 'Tudo em dia no Windows Update!';
          if (heroBadge) {
            heroBadge.className = 'badge badge-ok';
            heroBadge.textContent = '0 pendentes';
          }
          if (heroDesc) {
            heroDesc.innerHTML =
              'O catálogo oficial da Microsoft confirmou que <strong>não há atualizações pendentes</strong> para os seus drivers. Mesmo que algum driver abaixo tenha data antiga, isso apenas indica que o fabricante não lançou versão mais nova. Para drivers recentes de GPU, confira a aba <strong>Sites oficiais</strong>.';
          }
          if (updatesMount) updatesMount.classList.add('hidden');
          return;
        }

        const isDry = A.isDryRun();
        const selCount = selectedUpdateIds.size;

        if (heroCard) heroCard.style.borderColor = 'var(--accent)';
        if (heroIcon) {
          heroIcon.style.background = 'var(--accent-soft)';
          heroIcon.style.color = 'var(--accent)';
          heroIcon.innerHTML = A.icon('driver', 24);
        }
        if (heroTitle) heroTitle.textContent = `${updates.length} atualização(ões) oficial(is) pronta(s) para instalar`;
        if (heroBadge) {
          heroBadge.className = 'badge badge-accent';
          heroBadge.textContent = `${updates.length} disponível(is)`;
        }
        if (heroDesc) {
          heroDesc.textContent =
            'Selecione abaixo os drivers assinados (WHQL) que deseja instalar. Um Ponto de Restauração será criado automaticamente antes.';
        }

        if (!updatesMount) return;
        updatesMount.classList.remove('hidden');
        updatesMount.innerHTML = `
          <div class="stack-sm" style="margin-bottom:14px;">
            ${updates
              .map((u) => {
                const checked = selectedUpdateIds.has(u.id);
                const sz = u.maxDownloadSizeBytes > 0 ? A.formatBytes(u.maxDownloadSizeBytes) : '—';
                return `
                  <label style="display:flex;align-items:flex-start;gap:10px;padding:11px 13px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);cursor:pointer;">
                    <input type="checkbox" data-upd-id="${esc(u.id)}" ${checked ? 'checked' : ''} style="margin-top:3px;" />
                    <div style="min-width:0;flex:1;">
                      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;">
                        <span style="font-size:13.5px;font-weight:700;color:var(--text-primary);">${esc(u.title)}</span>
                        <span class="badge badge-cyan">${esc(u.driverClass || 'Driver')}</span>
                        ${u.rebootRequired ? '<span class="badge badge-warn">Requer reinício</span>' : ''}
                      </div>
                      <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:4px;font-size:12px;color:var(--text-secondary);">
                        ${u.manufacturer ? `<span>${esc(u.manufacturer)}</span>` : ''}
                        ${u.driverVerDate ? `<span class="tabular">Data: ${esc(u.driverVerDate)}</span>` : ''}
                        <span class="tabular">Download: ${esc(sz)}</span>
                      </div>
                    </div>
                  </label>
                `;
              })
              .join('')}
          </div>
          <div class="row-between" style="gap:10px;flex-wrap:wrap;align-items:center;">
            <button id="drvSelectAllUpdBtn" class="btn btn-ghost btn-sm" type="button">Selecionar todos</button>
            <button id="drvInstallSelBtn" class="btn btn-primary" type="button" ${selCount === 0 ? 'disabled' : ''}>
              ${A.icon('shield', 15)} ${isDry ? `Simular instalação (${selCount})` : `Instalar selecionados (${selCount})`}
            </button>
          </div>
        `;

        updatesMount.querySelectorAll('input[data-upd-id]').forEach((chk) => {
          chk.addEventListener('change', () => {
            const id = chk.getAttribute('data-upd-id');
            if (chk.checked) selectedUpdateIds.add(id);
            else selectedUpdateIds.delete(id);
            const btn = updatesMount.querySelector('#drvInstallSelBtn');
            if (btn) {
              btn.disabled = selectedUpdateIds.size === 0;
              btn.innerHTML = `${A.icon('shield', 15)} ${A.isDryRun() ? `Simular instalação (${selectedUpdateIds.size})` : `Instalar selecionados (${selectedUpdateIds.size})`}`;
            }
          });
        });

        const selAllBtn = updatesMount.querySelector('#drvSelectAllUpdBtn');
        if (selAllBtn) {
          selAllBtn.addEventListener('click', () => {
            updates.forEach((u) => selectedUpdateIds.add(u.id));
            renderHeroAndUpdates();
          });
        }

        const installBtn = updatesMount.querySelector('#drvInstallSelBtn');
        if (installBtn) {
          installBtn.addEventListener('click', () => runInstallSelected());
        }
      }

      function renderDriversList() {
        if (!listWrap) return;
        const q = search.trim().toLowerCase();
        const filtered = drivers.filter((d) => {
          if (activeCategory === 'usb') {
            if (d.category !== 'usb' && d.category !== 'bluetooth') return false;
          } else if (activeCategory !== 'all' && d.category !== activeCategory) {
            return false;
          }
          if (q) {
            const hay = `${d.name} ${d.provider} ${d.version} ${d.categoryLabel}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        if (tabCount) tabCount.textContent = String(drivers.length);

        if (!filtered.length) {
          listWrap.innerHTML = `
            <div class="card empty-state">
              <div class="empty-state-title">Nenhum driver encontrado</div>
              <p class="page-subtitle">Tente escolher outra categoria ou limpar a busca.</p>
            </div>
          `;
          return;
        }

        listWrap.innerHTML = `<div class="stack-sm">${filtered
          .map((d) => {
            const ic = CAT_ICONS[d.category] || 'cpu';
            const hasUpd = driverHasPendingUpdate(d);

            let statusBadge = '';
            if (hasUpd) {
              statusBadge = '<span class="badge badge-accent">Atualização disponível</span>';
            } else if (updatesChecked) {
              statusBadge = '<span class="badge badge-ok" title="Confirmado pelo Windows Update: não há versão mais nova pendente para este dispositivo">Em dia</span>';
            } else if (d.isWindowsInbox) {
              statusBadge = '<span class="badge badge-muted">Nativo do Windows</span>';
            } else {
              statusBadge = '<span class="badge badge-slate">Instalado</span>';
            }

            return `
              <div class="card" style="padding:12px 15px;">
                <div class="row-between" style="gap:12px;flex-wrap:wrap;align-items:center;">
                  <div style="display:flex;align-items:center;gap:12px;min-width:0;flex:1;">
                    <div style="width:36px;height:36px;border-radius:10px;background:var(--bg-card-2);border:1px solid var(--border-subtle);color:var(--accent);display:flex;align-items:center;justify-content:center;flex-shrink:0;">
                      ${A.icon(ic, 17)}
                    </div>
                    <div style="min-width:0;flex:1;">
                      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;">
                        <span style="font-size:13.5px;font-weight:700;color:var(--text-primary);">${esc(d.name)}</span>
                        <span class="badge badge-muted">${esc(d.categoryLabel)}</span>
                      </div>
                      <div style="display:flex;flex-wrap:wrap;gap:12px;margin-top:4px;font-size:12px;color:var(--text-secondary);">
                        <span>${esc(d.provider)}</span>
                        <span class="mono" style="color:var(--text-muted);">Versão ${esc(d.version)}</span>
                        <span class="tabular" style="color:var(--text-muted);">Data: ${esc(d.driverDateFormatted)}</span>
                      </div>
                    </div>
                  </div>
                  <div style="flex-shrink:0;">
                    ${statusBadge}
                  </div>
                </div>
              </div>
            `;
          })
          .join('')}</div>`;
      }

      async function loadDrivers(force = false) {
        loading = true;
        if (refreshBtn) refreshBtn.disabled = true;
        if (!drivers.length) renderSkeleton();
        try {
          const res = await window.pulse.listDrivers(force ? { force: true } : undefined);
          if (!alive) return;
          if (!res || !res.ok || !res.data || !Array.isArray(res.data.drivers)) {
            const msg = (res && res.error) || 'Falha ao ler drivers instalados.';
            renderError(msg);
            A.toast(msg, 'error');
            return;
          }
          drivers = res.data.drivers;
          vendors = res.data.vendors || [];
          renderVendorsTab();
          renderDriversList();
        } catch (err) {
          if (!alive) return;
          renderError((err && err.message) || 'Erro inesperado ao carregar drivers.');
        } finally {
          loading = false;
          if (alive && refreshBtn) refreshBtn.disabled = false;
        }
      }

      async function runCheckUpdates() {
        if (checkingUpdates) return;
        checkingUpdates = true;
        if (checkUpdBtn) checkUpdBtn.disabled = true;
        if (checkUpdLabel) checkUpdLabel.textContent = 'Buscando no Windows Update...';
        if (heroBadge) {
          heroBadge.className = 'badge badge-cyan';
          heroBadge.textContent = 'Consultando...';
        }
        try {
          const res = await window.pulse.checkDriverUpdates();
          if (!alive) return;
          if (!res || !res.ok || !res.data) {
            const msg = (res && res.error) || 'Não foi possível consultar o Windows Update.';
            A.toast(msg, 'error', 5000);
            if (heroBadge) {
              heroBadge.className = 'badge badge-err';
              heroBadge.textContent = 'Falha na consulta';
            }
            return;
          }
          updates = Array.isArray(res.data.updates) ? res.data.updates : [];
          updatesChecked = true;
          selectedUpdateIds = new Set(updates.map((u) => u.id));
          renderHeroAndUpdates();
          renderDriversList();
          A.toast(
            updates.length > 0
              ? `${updates.length} atualização(ões) oficial(is) de driver encontrada(s)!`
              : 'Tudo em dia! Nenhuma atualização de driver pendente no Windows Update.',
            updates.length > 0 ? 'info' : 'success'
          );
        } catch (err) {
          if (!alive) return;
          A.toast((err && err.message) || 'Erro ao consultar atualizações de drivers.', 'error');
        } finally {
          checkingUpdates = false;
          if (alive) {
            if (checkUpdBtn) checkUpdBtn.disabled = false;
            if (checkUpdLabel) checkUpdLabel.textContent = 'Buscar novamente';
          }
        }
      }

      async function runInstallSelected() {
        const ids = Array.from(selectedUpdateIds);
        if (!ids.length) return;
        const isDry = A.isDryRun();
        const confirmed = await A.confirmModal({
          title: isDry ? 'Simular atualização de drivers' : 'Instalar atualizações oficiais de drivers',
          body: isDry
            ? `Simular a instalação de ${ids.length} driver(s) via Windows Update (nenhuma alteração real será feita).`
            : `O PulseControl criará um Ponto de Restauração e instalará ${ids.length} driver(s) oficial(is) assinados pela Microsoft. Você pode minimizar para segundo plano enquanto baixa/instala. Deseja continuar?`,
          confirmText: isDry ? 'Simular' : 'Instalar agora',
        });
        if (!confirmed || !alive) return;

        const res = await A.runTask({
          title: 'Atualizar Drivers Oficiais (WHQL)',
          subtitle: `${ids.length} driver(s) via Microsoft Update`,
          dryRun: isDry,
          executor: (taskId) =>
            window.pulse.installDriverUpdates({
              updateIds: ids,
              dryRun: isDry,
              taskId,
            }),
        });
        if (!alive) return;
        if (res && res.ok && !isDry) {
          await loadDrivers(true);
          await runCheckUpdates();
        }
      }

      async function runBackup() {
        const isDry = A.isDryRun();
        await A.runTask({
          title: 'Backup Oficial de Drivers (pnputil)',
          subtitle: 'Exporta todos os drivers OEM instalados para Documentos',
          dryRun: isDry,
          executor: (taskId) =>
            window.pulse.backupDrivers({
              dryRun: isDry,
              taskId,
            }),
        });
      }

      if (refreshBtn) refreshBtn.addEventListener('click', () => loadDrivers(true));
      if (checkUpdBtn) checkUpdBtn.addEventListener('click', () => runCheckUpdates());
      if (backupBtn) backupBtn.addEventListener('click', () => runBackup());

      if (mainTabs) {
        mainTabs.querySelectorAll('[data-main-tab]').forEach((btn) => {
          btn.addEventListener('click', () => switchMainTab(btn.getAttribute('data-main-tab') || 'installed'));
        });
      }

      if (searchInput) {
        searchInput.addEventListener('input', () => {
          search = searchInput.value || '';
          renderDriversList();
        });
      }

      if (catTabs) {
        catTabs.querySelectorAll('.tab-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            activeCategory = btn.dataset.cat || 'all';
            catTabs.querySelectorAll('.tab-btn').forEach((b) =>
              b.classList.toggle('active', b === btn)
            );
            renderDriversList();
          });
        });
      }

      const onThemeOrSettings = () => {
        if (!alive) return;
        if (backupBtnLabel) {
          backupBtnLabel.textContent = A.isDryRun() ? 'Simular backup' : 'Fazer backup dos drivers';
        }
        if (updatesChecked) renderHeroAndUpdates();
      };
      window.addEventListener('pulse:theme-changed', onThemeOrSettings);

      renderSkeleton();
      loadDrivers(false);

      return () => {
        alive = false;
        window.removeEventListener('pulse:theme-changed', onThemeOrSettings);
      };
    },
  };
})();
