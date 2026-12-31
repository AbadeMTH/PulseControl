(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  window.PulsePages.history = {
    async render(root) {
      const A = window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let entries = [];

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Histórico & Restaurar</h1>
            <p class="page-subtitle">Cada alteração aplicada grava um ponto de retorno local. Desfaça itens individualmente ou reverta tudo em 1 clique.</p>
          </div>
          <div class="page-actions">
            <button id="histCreateRpBtn" class="btn btn-secondary btn-sm" type="button">${A.icon('shield', 14)} Criar Ponto de Restauração</button>
            <button id="histRevertAllBtn" class="btn btn-danger-soft btn-sm" type="button">${A.icon('history', 14)} Reverter Todas as Otimizações</button>
          </div>
        </div>

        <div class="stack-md">
          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">Linha do Tempo de Alterações</h3>
                <p id="histSubtitle" class="card-subtitle">Histórico salvo localmente apenas no seu computador</p>
              </div>
              <div class="row" style="gap:8px;">
                <button id="histRefreshBtn" class="btn btn-ghost btn-xs" type="button">Atualizar</button>
                <button id="histClearBtn" class="btn btn-ghost btn-xs" type="button">Limpar Registros</button>
              </div>
            </div>

            <div id="histTimeline">
              <div class="loading-box"><span class="spinner"></span><span>Carregando histórico local...</span></div>
            </div>
          </div>
        </div>
      `;

      function syncActionButtons() {
        const activeReversible = entries.filter((e) => !e.undone && e.reversible !== false).length;
        const revertAllBtn = root.querySelector('#histRevertAllBtn');
        const clearBtn = root.querySelector('#histClearBtn');
        if (revertAllBtn) revertAllBtn.disabled = activeReversible === 0;
        if (clearBtn) clearBtn.disabled = entries.length === 0;
      }

      function renderError(msg) {
        const box = root.querySelector('#histTimeline');
        if (!box) return;
        box.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-title">Não foi possível carregar o histórico</div>
            <p class="page-subtitle">${esc(msg || 'Erro inesperado.')}</p>
            <button id="histRetryBtn" class="btn btn-primary btn-sm" type="button" style="margin-top:10px;">Tentar novamente</button>
          </div>
        `;
        const retryBtn = box.querySelector('#histRetryBtn');
        if (retryBtn) retryBtn.addEventListener('click', () => loadHistory());
        syncActionButtons();
      }

      async function loadHistory() {
        const box = root.querySelector('#histTimeline');
        if (box) {
          box.innerHTML = '<div class="loading-box"><span class="spinner"></span><span>Carregando histórico...</span></div>';
        }
        try {
          const res = await window.pulse.listHistory();
          if (!alive) return;
          if (!res || !res.ok || !Array.isArray(res.data)) {
            const errMsg = (res && res.error) || 'Falha ao ler histórico local.';
            entries = [];
            renderError(errMsg);
            A.toast(errMsg, 'error');
            return;
          }
          entries = res.data;
          renderTimeline();
        } catch (err) {
          if (!alive) return;
          const errMsg = (err && err.message) || 'Erro inesperado ao carregar histórico.';
          entries = [];
          renderError(errMsg);
          A.toast(errMsg, 'error');
        }
      }

      function renderTimeline() {
        const box = root.querySelector('#histTimeline');
        const sub = root.querySelector('#histSubtitle');
        if (!box) return;

        const activeCount = entries.filter((e) => !e.undone && e.reversible !== false).length;
        if (sub) {
          sub.textContent = `${entries.length} registro(s) no histórico · ${activeCount} ativo(s) e reversível(is)`;
        }
        syncActionButtons();

        if (!entries.length) {
          box.innerHTML = `
            <div class="empty-state">
              <div class="empty-state-title">Nenhuma alteração registrada ainda</div>
              <p class="page-subtitle">Quando você aplicar perfis ou ajustes do Windows, cada mudança aparecerá aqui com opção de desfazer.</p>
            </div>
          `;
          return;
        }

        box.innerHTML = `<div class="stack-sm">${entries
          .map((e) => {
            const undone = !!e.undone;
            const reversible = e.reversible !== false && !undone;
            const opsCount = Array.isArray(e.ops) ? e.ops.length : 0;

            return `
              <div class="tweak-card" style="opacity:${undone ? '0.62' : '1'};">
                <div class="tweak-body">
                  <div class="row-between" style="gap:10px;align-items:flex-start;">
                    <div>
                      <div class="tweak-title">${esc(e.title || e.tweakId || 'Alteração')}</div>
                      <div class="tweak-meta" style="margin-top:6px;">
                        <span class="badge badge-slate">${esc(A.formatDate(e.timestamp || e.createdAt))}</span>
                        <span class="badge badge-cyan">${esc(e.category || e.kind || 'sistema')}</span>
                        <span class="badge badge-slate">${opsCount} operação(ões)</span>
                        ${
                          undone
                            ? '<span class="badge badge-emerald">Desfeito</span>'
                            : reversible
                              ? '<span class="badge badge-indigo">Reversível</span>'
                              : '<span class="badge badge-slate">Informativo</span>'
                        }
                      </div>
                    </div>
                    <div>
                      ${
                        reversible
                          ? `<button class="btn btn-amber-soft btn-xs" data-undo-id="${esc(e.id)}" type="button">${A.icon('history', 13)} Desfazer</button>`
                          : undone
                            ? '<span class="metric-sub">Já revertido</span>'
                            : '<span class="metric-sub">—</span>'
                      }
                    </div>
                  </div>
                </div>
              </div>
            `;
          })
          .join('')}</div>`;

        box.querySelectorAll('[data-undo-id]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const entryId = btn.dataset.undoId;
            const entry = entries.find((x) => x.id === entryId);
            const dryRun = A.isDryRun();
            const ok = await A.confirmModal({
              title: dryRun ? 'Simular reversão deste item?' : `Desfazer "${entry ? entry.title : entryId}"?`,
              body: 'Os valores originais salvos no snapshot serão restaurados no Windows.',
              confirmText: dryRun ? 'Simular' : 'Desfazer',
            });
            if (!ok || !alive) return;

            await A.runTask({
              title: `Desfazendo: ${entry ? entry.title : entryId}`,
              dryRun,
              executor: (taskId) => window.pulse.undoHistory({ entryId, dryRun, taskId }),
            });
            if (!alive) return;
            await loadHistory();
          });
        });
      }

      root.querySelector('#histCreateRpBtn').addEventListener('click', async () => {
        if (A.isDryRun()) {
          A.toast('[Simulação] Ponto de Restauração não foi criado (Modo Simulação ativo).', 'info');
          return;
        }
        const btn = root.querySelector('#histCreateRpBtn');
        btn.disabled = true;
        btn.textContent = 'Criando...';
        try {
          const res = await window.pulse.createRestorePoint(`PulseControl (${new Date().toLocaleDateString('pt-BR')})`);
          if (!alive) return;
          if (res && res.ok && (!res.data || res.data.ok !== false)) {
            A.toast('Ponto de Restauração criado com sucesso!', 'success');
          } else {
            A.toast(res?.error || res?.data?.output || 'Não foi possível criar o Ponto de Restauração.', 'warn');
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

      root.querySelector('#histRevertAllBtn').addEventListener('click', async () => {
        const dryRun = A.isDryRun();
        const ok = await A.confirmModal({
          title: dryRun ? 'Simular reversão total?' : 'Reverter TODAS as otimizações?',
          body: dryRun
            ? 'Modo simulação: serão listadas todas as reversões pendentes sem alterar o sistema.'
            : 'Todas as otimizações registradas no Histórico serão desfeitas em ordem inversa.',
          confirmText: dryRun ? 'Simular Reversão' : 'Reverter Tudo',
          danger: !dryRun,
        });
        if (!ok || !alive) return;

        await A.runTask({
          title: 'Reverter Todas as Otimizações',
          dryRun,
          executor: (taskId) => window.pulse.revertAllTweaks({ dryRun, taskId }),
        });
        if (!alive) return;
        await loadHistory();
      });

      root.querySelector('#histClearBtn').addEventListener('click', async () => {
        const ok = await A.confirmModal({
          title: 'Limpar histórico local?',
          body: 'Isso apaga apenas o registro visual do histórico salvo no seu computador. Não reverte otimizações já aplicadas.',
          confirmText: 'Limpar Histórico',
          danger: true,
        });
        if (!ok || !alive) return;
        try {
          const res = await window.pulse.clearHistory();
          if (!alive) return;
          if (res && res.ok) {
            A.toast('Histórico limpo.', 'info');
            await loadHistory();
          } else {
            A.toast(res?.error || 'Erro ao limpar histórico.', 'error');
          }
        } catch (err) {
          if (alive) A.toast((err && err.message) || 'Erro inesperado ao limpar histórico.', 'error');
        }
      });

      root.querySelector('#histRefreshBtn').addEventListener('click', loadHistory);

      loadHistory();

      return () => {
        alive = false;
      };
    },
  };
})();
