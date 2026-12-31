(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  const REPAIR_GROUPS = [
    {
      id: 'windows',
      title: 'Windows',
      icon: 'wrench',
      tileClass: 'tile-blue',
    },
    {
      id: 'network',
      title: 'Internet e rede',
      icon: 'network',
      tileClass: 'tile-indigo',
    },
    {
      id: 'devices',
      title: 'Som, vídeo e aparelhos',
      icon: 'volume',
      tileClass: 'tile-emerald',
    },
  ];

  const DEVICE_TASK_IDS = new Set(['audio', 'gpu', 'bluetooth', 'spooler', 'scan_hw']);
  const NETWORK_TASK_IDS = new Set(['dns', 'renew_ip', 'net_reset']);

  function classifyRepairGroup(task) {
    const id = String((task && task.id) || '').toLowerCase();
    const grp = String((task && task.group) || '').toLowerCase();
    if (NETWORK_TASK_IDS.has(id) || grp === 'rede') return 'network';
    if (DEVICE_TASK_IDS.has(id)) return 'devices';
    return 'windows';
  }

  function getTaskIcon(task) {
    const id = String((task && task.id) || '').toLowerCase();
    if (id === 'dns' || id === 'renew_ip' || id === 'net_reset') return { icon: 'network', tile: 'tile-indigo' };
    if (id === 'audio') return { icon: 'volume', tile: 'tile-emerald' };
    if (id === 'gpu') return { icon: 'gpu', tile: 'tile-indigo' };
    if (id === 'bluetooth' || id === 'scan_hw' || id === 'spooler') return { icon: 'cpu', tile: 'tile-emerald' };
    if (id === 'chkdsk') return { icon: 'disk', tile: 'tile-blue' };
    if (id === 'restore_point') return { icon: 'shield', tile: 'tile-emerald' };
    if (id === 'explorer' || id === 'icons' || id === 'reregister') return { icon: 'eye', tile: 'tile-amber' };
    return { icon: 'wrench', tile: 'tile-blue' };
  }

  window.PulsePages.repair = {
    async render(root) {
      const A = window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let tasks = [];

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Reparo &amp; Manutenção do Windows</h1>
            <p class="page-subtitle">Verifique a saúde do disco, corrija arquivos corrompidos do Windows e resolva problemas comuns de rede, som, vídeo e sistema.</p>
          </div>
          <div class="page-actions">
            <button id="repCreateRestoreBtn" class="btn btn-secondary btn-sm" type="button">
              ${A.icon('shield', 14)} Criar Ponto de Restauração
            </button>
          </div>
        </div>

        <div id="repContent">
          <div class="loading-box"><span class="spinner"></span><span>Carregando ferramentas de reparo...</span></div>
        </div>
      `;

      async function runRepair(task) {
        const dryRun = A.isDryRun();
        const ok = await A.confirmModal({
          title: dryRun ? `Simular "${task.title || task.name}"?` : `Executar "${task.title || task.name}"?`,
          body: task.description || 'Esta rotina executará comandos oficiais de reparo do Windows.',
          confirmText: dryRun ? 'Simular' : 'Executar Agora',
        });
        if (!ok || !alive) return;

        await A.runTask({
          title: task.title || task.name || task.id,
          subtitle: task.description || '',
          dryRun,
          executor: (runId) =>
            window.pulse.runRepairTask({
              taskId: task.id,
              runId,
              dryRun,
            }),
        });
      }

      function syncDryRunButtons() {
        if (!alive) return;
        const dryRun = A.isDryRun();
        const wBtn = root.querySelector('#repRunWeeklyBtn');
        if (wBtn) {
          wBtn.innerHTML = `${A.icon('wrench', 15)} ${dryRun ? 'Simular revisão agora' : 'Fazer a revisão agora'}`;
        }
        root.querySelectorAll('[data-repair-id]').forEach((btn) => {
          btn.textContent = dryRun ? 'Simular' : 'Executar';
        });
      }

      function renderError(msg) {
        const box = root.querySelector('#repContent');
        if (!box) return;
        box.innerHTML = `
          <div class="card empty-state">
            <div class="empty-state-title">Não foi possível carregar as ferramentas de reparo</div>
            <p class="page-subtitle">${esc(msg || 'Erro inesperado.')}</p>
            <button id="repRetryBtn" class="btn btn-primary btn-sm" type="button" style="margin-top:10px;">Tentar novamente</button>
          </div>
        `;
        const retryBtn = box.querySelector('#repRetryBtn');
        if (retryBtn) retryBtn.addEventListener('click', () => loadTasks());
      }

      async function loadTasks() {
        const box = root.querySelector('#repContent');
        if (box) {
          box.innerHTML = '<div class="loading-box"><span class="spinner"></span><span>Carregando ferramentas de reparo...</span></div>';
        }
        try {
          const res = await window.pulse.listRepairTasks();
          if (!alive) return;
          if (!res || !res.ok || !Array.isArray(res.data)) {
            const errMsg = (res && res.error) || 'Falha ao carregar lista de tarefas de reparo.';
            renderError(errMsg);
            A.toast(errMsg, 'error');
            return;
          }
          tasks = res.data;
        } catch (err) {
          if (!alive) return;
          const errMsg = (err && err.message) || 'Erro inesperado ao carregar ferramentas de reparo.';
          renderError(errMsg);
          A.toast(errMsg, 'error');
          return;
        }

        if (!box) return;

        if (!tasks.length) {
          box.innerHTML = '<div class="card empty-state"><div class="empty-state-title">Nenhuma tarefa de reparo listada</div></div>';
          return;
        }

        const weekly =
          tasks.find((t) => /semanal|weekly|dism.*sfc|completo|full/i.test(`${t.id} ${t.title || t.name}`)) || null;
        const quickTasks = weekly ? tasks.filter((t) => t.id !== weekly.id) : tasks;

        const byGroup = {
          windows: [],
          network: [],
          devices: [],
        };
        for (const t of quickTasks) {
          const g = classifyRepairGroup(t);
          byGroup[g].push(t);
        }

        const dryRun = A.isDryRun();

        const weeklyHeroHtml = weekly
          ? `
            <div class="card card-accent" style="padding:20px 22px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap;">
                <div style="flex:1;min-width:280px;" class="stack-sm">
                  <div class="row-wrap" style="gap:8px;align-items:center;">
                    <span class="badge badge-emerald">Recomendado semanalmente</span>
                    ${weekly.estimatedTime ? `<span class="badge badge-muted tabular">${esc(weekly.estimatedTime)}</span>` : ''}
                    ${weekly.requiresAdmin !== false ? '<span class="badge badge-indigo">Requer Admin</span>' : ''}
                  </div>
                  <h2 style="margin:0;font-family:var(--font-display);font-size:19px;font-weight:750;color:var(--text-primary);letter-spacing:-0.2px;">
                    Revisão semanal
                  </h2>
                  <p class="card-subtitle" style="margin:0;font-size:13px;max-width:680px;">
                    ${esc(weekly.description || 'Rotina automática em 3 etapas com ferramentas oficiais da Microsoft para manter o disco e os arquivos do Windows saudáveis.')}
                  </p>

                  <!-- 3-Step Visual Flow -->
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:6px;">
                    <span style="display:inline-flex;align-items:center;gap:7px;padding:6px 11px;border-radius:8px;background:var(--bg-card-2);border:1px solid var(--border-subtle);font-size:12px;font-weight:600;color:var(--text-primary);">
                      <span style="width:18px;height:18px;border-radius:50%;background:var(--accent);color:var(--accent-fg);font-size:11px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;">1</span>
                      Verificar o disco
                    </span>
                    <span style="color:var(--text-muted);font-weight:700;">→</span>
                    <span style="display:inline-flex;align-items:center;gap:7px;padding:6px 11px;border-radius:8px;background:var(--bg-card-2);border:1px solid var(--border-subtle);font-size:12px;font-weight:600;color:var(--text-primary);">
                      <span style="width:18px;height:18px;border-radius:50%;background:var(--accent);color:var(--accent-fg);font-size:11px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;">2</span>
                      Arquivos protegidos
                    </span>
                    <span style="color:var(--text-muted);font-weight:700;">→</span>
                    <span style="display:inline-flex;align-items:center;gap:7px;padding:6px 11px;border-radius:8px;background:var(--bg-card-2);border:1px solid var(--border-subtle);font-size:12px;font-weight:600;color:var(--text-primary);">
                      <span style="width:18px;height:18px;border-radius:50%;background:var(--accent);color:var(--accent-fg);font-size:11px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;">3</span>
                      Reparar imagem do Windows
                    </span>
                  </div>
                </div>

                <div style="flex-shrink:0;">
                  <button id="repRunWeeklyBtn" class="btn btn-primary" style="padding:11px 20px;font-weight:700;" type="button">
                    ${A.icon('wrench', 15)} ${dryRun ? 'Simular revisão agora' : 'Fazer a revisão agora'}
                  </button>
                </div>
              </div>
            </div>
          `
          : '';

        const sectionsHtml = REPAIR_GROUPS.map((grp) => {
          const list = byGroup[grp.id] || [];
          if (!list.length) return '';
          return `
            <section class="stack-sm">
              <div class="tweak-subgroup-head">
                <div class="tweak-subgroup-left">
                  <span class="tweak-subgroup-icon">${A.icon(grp.icon, 14)}</span>
                  <span class="tweak-subgroup-title">${esc(grp.title)}</span>
                </div>
                <span class="tweak-subgroup-count tabular">${list.length} ferramenta${list.length === 1 ? '' : 's'}</span>
              </div>

              <div class="repair-grid-3">
                ${list
                  .map((t) => {
                    const ic = getTaskIcon(t);
                    return `
                      <article class="card card-hover" style="padding:15px;display:flex;flex-direction:column;justify-content:space-between;gap:12px;">
                        <div style="display:flex;align-items:flex-start;gap:11px;">
                          <span class="tweak-icon-tile ${ic.tile}">${A.icon(ic.icon, 16)}</span>
                          <div style="min-width:0;flex:1;">
                            <div class="row-wrap" style="gap:6px;align-items:center;margin-bottom:4px;">
                              <h4 style="margin:0;font-size:13.5px;font-weight:650;color:var(--text-primary);line-height:1.3;">${esc(t.title || t.name || t.id)}</h4>
                            </div>
                            <p class="card-subtitle" style="margin:0;font-size:12.2px;line-height:1.45;">${esc(t.description || '')}</p>
                          </div>
                        </div>

                        <div class="row-between" style="padding-top:8px;border-top:1px solid var(--border-subtle);gap:8px;">
                          <div class="row-wrap" style="gap:6px;">
                            ${t.estimatedTime ? `<span class="badge badge-muted tabular">${esc(t.estimatedTime)}</span>` : ''}
                            ${t.requiresAdmin ? '<span class="badge badge-indigo">Admin</span>' : ''}
                          </div>
                          <button class="btn btn-secondary btn-sm" data-repair-id="${esc(t.id)}" type="button">
                            ${dryRun ? 'Simular' : 'Executar'}
                          </button>
                        </div>
                      </article>
                    `;
                  })
                  .join('')}
              </div>
            </section>
          `;
        }).join('');

        box.innerHTML = `<div class="stack-lg">${weeklyHeroHtml}${sectionsHtml}</div>`;

        if (weekly) {
          const wBtn = box.querySelector('#repRunWeeklyBtn');
          if (wBtn) wBtn.addEventListener('click', () => runRepair(weekly));
        }

        box.querySelectorAll('[data-repair-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const task = tasks.find((x) => x.id === btn.dataset.repairId);
            if (task) runRepair(task);
          });
        });
      }

      root.querySelector('#repCreateRestoreBtn').addEventListener('click', async () => {
        if (A.isDryRun()) {
          A.toast('[Simulação] Ponto de Restauração não foi criado (Modo Simulação ativo).', 'info');
          return;
        }
        const btn = root.querySelector('#repCreateRestoreBtn');
        btn.disabled = true;
        btn.textContent = 'Criando ponto...';
        try {
          const res = await window.pulse.createRestorePoint(`PulseControl Manutenção (${new Date().toLocaleDateString('pt-BR')})`);
          if (!alive) return;
          if (res && res.ok && (!res.data || res.data.ok !== false)) {
            A.toast('Ponto de Restauração do Windows criado com sucesso!', 'success');
          } else {
            A.toast(res?.error || res?.data?.output || 'Não foi possível criar Ponto de Restauração (verifique privilégios de Admin e Proteção do Sistema).', 'warn');
          }
        } catch (err) {
          if (alive) A.toast((err && err.message) || 'Erro inesperado ao criar Ponto de Restauração.', 'error');
        } finally {
          if (alive) {
            btn.disabled = false;
            btn.innerHTML = `${A.icon('shield', 14)} Criar Ponto de Restauração`;
          }
        }
      });

      window.addEventListener('pulse:theme-changed', syncDryRunButtons);

      loadTasks();

      return () => {
        alive = false;
        window.removeEventListener('pulse:theme-changed', syncDryRunButtons);
      };
    },
  };
})();
