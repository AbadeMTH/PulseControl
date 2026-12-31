(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  window.PulsePages.profiles = {
    async render(root) {
      const A = window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let profiles = [];
      let catalogTweaks = [];

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Boost & Perfis</h1>
            <p class="page-subtitle">Aplique conjuntos prontos de otimizações com 1 clique ou crie, exporte e importe seus próprios perfis JSON.</p>
          </div>
          <div class="page-actions">
            <button id="profImportBtn" class="btn btn-ghost btn-sm" type="button">Importar JSON</button>
            <button id="profNewBtn" class="btn btn-primary btn-sm" type="button">+ Criar Perfil Personalizado</button>
          </div>
        </div>
        <div id="profilesBody">
          <div class="loading-box"><span class="spinner"></span><span>Carregando perfis...</span></div>
        </div>
      `;

      async function loadAll() {
        try {
          const [profRes, catRes] = await Promise.all([window.pulse.listProfiles(), window.pulse.getTweaksCatalog()]);
          if (!alive) return;
          if (!profRes || !profRes.ok) {
            throw new Error((profRes && profRes.error) || 'Não foi possível carregar os perfis.');
          }
          profiles = Array.isArray(profRes.data) ? profRes.data : [];
          catalogTweaks = catRes && catRes.ok && catRes.data && Array.isArray(catRes.data.tweaks) ? catRes.data.tweaks : [];
          renderGrid();
        } catch (err) {
          if (!alive) return;
          const errMsg = (err && err.message) || 'Erro inesperado ao carregar perfis.';
          A.toast(errMsg, 'error');
          const body = root.querySelector('#profilesBody');
          if (body) {
            body.innerHTML = `
              <div class="card empty-state">
                <div class="empty-state-title">Falha ao carregar perfis</div>
                <p class="page-subtitle">${esc(errMsg)}</p>
                <button id="profRetryBtn" class="btn btn-primary btn-sm" type="button" style="margin-top:10px;">Tentar novamente</button>
              </div>
            `;
            const retryBtn = body.querySelector('#profRetryBtn');
            if (retryBtn) retryBtn.addEventListener('click', () => loadAll());
          }
        }
      }

      function renderGrid() {
        const body = root.querySelector('#profilesBody');
        if (!body) return;
        if (!profiles.length) {
          body.innerHTML = '<div class="empty-state"><div class="empty-state-title">Nenhum perfil disponível</div></div>';
          return;
        }

        const builtins = profiles.filter((p) => p.builtin !== false && !p.custom && !p.isUser);
        const customs = profiles.filter((p) => p.builtin === false || p.custom || p.isUser);

        const renderCard = (p, isCustom) => {
          const isRevert = p.action === 'revert_all';
          const tweakCount = Array.isArray(p.tweakIds) ? p.tweakIds.length : 0;
          const highlights = Array.isArray(p.highlights) && p.highlights.length
            ? p.highlights
            : Array.isArray(p.bullets) && p.bullets.length
              ? p.bullets
              : [isRevert ? 'Reverte todas as alterações gravadas no Histórico local' : `Contém ${tweakCount} ajustes selecionados`];
          const badgeTone = isRevert
            ? 'badge-emerald'
            : p.caution || /competitivo|extremo|max/i.test(p.name || '')
              ? 'badge-amber'
              : isCustom
                ? 'badge-indigo'
                : 'badge-cyan';

          return `
            <div class="card card-hover" style="display:flex;flex-direction:column;justify-content:space-between;gap:14px;">
              <div>
                <div class="row-between" style="margin-bottom:8px;">
                  <span class="badge ${badgeTone}">${isCustom ? 'Personalizado' : esc(p.tag || p.badge || 'Integrado')}</span>
                  <span class="badge badge-slate">${isRevert ? 'Reversão' : `${tweakCount} ajustes`}</span>
                </div>
                <h3 class="card-title" style="font-size:16px;">${esc(p.name)}</h3>
                <p class="card-subtitle" style="margin-top:5px;">${esc(p.description || 'Conjunto de ajustes do Windows.')}</p>
                <ul class="bullet-list">
                  ${highlights.slice(0, 5).map((h) => `<li>${esc(h)}</li>`).join('')}
                </ul>
              </div>

              <div class="stack-sm">
                <div class="row" style="gap:8px;">
                  <button class="btn ${isRevert ? 'btn-amber-soft' : 'btn-primary'} btn-sm" style="flex:1;" data-apply="${esc(p.id)}" type="button">
                    ${isRevert ? (A.isDryRun() ? 'Simular Restauração' : 'Restaurar Padrão') : A.isDryRun() ? 'Simular Perfil' : 'Aplicar Perfil'}
                  </button>
                </div>
                <div class="row-between" style="gap:6px;">
                  <button class="btn btn-ghost btn-xs" data-view="${esc(p.id)}" type="button">Ver ajustes</button>
                  <div class="row" style="gap:6px;">
                    <button class="btn btn-ghost btn-xs" data-export="${esc(p.id)}" type="button">Exportar JSON</button>
                    ${isCustom ? `<button class="btn btn-danger-soft btn-xs" data-delete="${esc(p.id)}" type="button">Excluir</button>` : ''}
                  </div>
                </div>
              </div>
            </div>
          `;
        };

        body.innerHTML = `
          <div class="stack-lg">
            <div>
              <div class="row-between" style="margin-bottom:10px;">
                <h2 class="card-title">Perfis Integrados</h2>
                <span class="metric-sub">${builtins.length} perfis prontos e reversíveis</span>
              </div>
              <div class="grid-3">
                ${builtins.map((p) => renderCard(p, false)).join('')}
              </div>
            </div>

            <div>
              <div class="row-between" style="margin-bottom:10px;">
                <h2 class="card-title">Meus Perfis Personalizados</h2>
                <span class="metric-sub">${customs.length} salvo(s) localmente</span>
              </div>
              ${
                customs.length
                  ? `<div class="grid-3">${customs.map((p) => renderCard(p, true)).join('')}</div>`
                  : `<div class="card empty-state" style="padding:26px;">
                      <div class="empty-state-title">Você ainda não criou nenhum perfil personalizado</div>
                      <p class="page-subtitle">Monte combinações sob medida de ajustes e exporte em JSON para usar em qualquer PC.</p>
                    </div>`
              }
            </div>
          </div>
        `;

        body.querySelectorAll('[data-apply]').forEach((btn) => {
          btn.addEventListener('click', () => runProfile(btn.dataset.apply, A.isDryRun()));
        });
        body.querySelectorAll('[data-view]').forEach((btn) => {
          btn.addEventListener('click', () => showProfileDetails(btn.dataset.view));
        });
        body.querySelectorAll('[data-export]').forEach((btn) => {
          btn.addEventListener('click', () => handleExport(btn.dataset.export));
        });
        body.querySelectorAll('[data-delete]').forEach((btn) => {
          btn.addEventListener('click', () => handleDelete(btn.dataset.delete));
        });
      }

      async function runProfile(id, dryRun) {
        const profile = profiles.find((p) => p.id === id);
        if (!profile) return;
        const isRevert = profile.action === 'revert_all';
        const ok = await A.confirmModal({
          title: isRevert
            ? dryRun
              ? 'Simular restauração ao padrão do Windows?'
              : 'Restaurar alterações ao padrão do Windows?'
            : dryRun
              ? `Simular "${profile.name}"?`
              : `Aplicar perfil "${profile.name}"?`,
          body: isRevert
            ? dryRun
              ? 'Modo simulação: listará as otimizações registradas no Histórico que seriam revertidas.'
              : 'Todas as otimizações ativas registradas no Histórico local serão desfeitas em ordem inversa.'
            : dryRun
              ? `Modo simulação: ${(profile.tweakIds || []).length} ajustes serão verificados sem nenhuma alteração real.`
              : `Serão aplicados ${(profile.tweakIds || []).length} ajustes. Um snapshot reversível será salvo no Histórico.`,
          confirmText: dryRun ? 'Executar Simulação' : isRevert ? 'Restaurar Padrão' : 'Aplicar Agora',
          danger: isRevert && !dryRun,
        });
        if (!ok || !alive) return;

        await A.runTask({
          title: `Perfil: ${profile.name}`,
          subtitle: profile.description || '',
          dryRun,
          executor: (taskId) =>
            window.pulse.applyProfile({
              id: profile.id,
              dryRun,
              createRestorePoint: A.state.settings.autoRestorePoint,
              taskId,
            }),
        });
      }

      function showProfileDetails(id) {
        const profile = profiles.find((p) => p.id === id);
        if (!profile) return;
        const tweakMap = new Map(catalogTweaks.map((t) => [t.id, t]));
        const itemsHtml = (profile.tweakIds || [])
          .map((tid) => {
            const t = tweakMap.get(tid);
            return `
              <div class="kv-row">
                <span class="kv-key" style="color:var(--text-primary);font-weight:500;">${esc(t ? t.title || t.name : tid)}</span>
                <span class="badge badge-slate">${esc(t ? t.category || 'geral' : 'id')}</span>
              </div>
            `;
          })
          .join('');

        A.openInfoModal({
          title: profile.name,
          subtitle:
            profile.action === 'revert_all'
              ? 'Perfil especial de restauração via Histórico local'
              : `${(profile.tweakIds || []).length} ajustes incluídos neste perfil`,
          bodyHtml: `
            <p style="margin:0 0 14px;color:var(--text-secondary)">${esc(profile.description || '')}</p>
            <div class="kv-list">${itemsHtml || (profile.action === 'revert_all' ? '<div class="metric-sub">Reverte todas as otimizações reversíveis registradas no Histórico local do PulseControl.</div>' : '<div class="metric-sub">Nenhum ajuste listado.</div>')}</div>
          `,
        });
      }

      async function handleExport(id) {
        const profile = profiles.find((p) => p.id === id);
        if (!profile) return;
        const slug = String(profile.name || profile.id).toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const dlg = await window.pulse.saveFileDialog({
          title: `Exportar perfil "${profile.name}"`,
          defaultPath: `pulsecontrol-perfil-${slug}.json`,
          filters: [{ name: 'Perfil JSON', extensions: ['json'] }],
        });
        if (!dlg || !dlg.ok || !dlg.data || dlg.data.canceled || !dlg.data.filePath) return;
        if (!alive) return;

        const res = await window.pulse.exportProfile(profile.id, dlg.data.filePath);
        if (!alive) return;
        if (res && res.ok) {
          A.toast(`Perfil exportado para ${dlg.data.filePath}`, 'success');
        } else {
          A.toast(res?.error || 'Erro ao exportar perfil.', 'error');
        }
      }

      async function handleImport() {
        const dlg = await window.pulse.openFileDialog({
          title: 'Importar perfil JSON do PulseControl',
          filters: [{ name: 'Perfil JSON', extensions: ['json'] }],
        });
        if (!dlg || !dlg.ok || !dlg.data || dlg.data.canceled || !dlg.data.filePath) return;
        if (!alive) return;

        const res = await window.pulse.importProfile(dlg.data.filePath);
        if (!alive) return;
        if (res && res.ok && res.data) {
          const unknown = Array.isArray(res.data.unknownIds) ? res.data.unknownIds.length : 0;
          A.toast(
            unknown > 0
              ? `Perfil importado (${unknown} ajuste(s) desconhecido(s) ignorado(s)).`
              : `Perfil "${res.data.profile?.name || 'Importado'}" importado com sucesso!`,
            'success'
          );
          await loadAll();
        } else {
          A.toast(res?.error || 'Falha ao importar perfil JSON.', 'error');
        }
      }

      async function handleDelete(id) {
        const profile = profiles.find((p) => p.id === id);
        if (!profile) return;
        const ok = await A.confirmModal({
          title: `Excluir perfil "${profile.name}"?`,
          body: 'Esta ação remove apenas o perfil salvo localmente; ajustes já aplicados no Windows não são alterados.',
          confirmText: 'Excluir',
          danger: true,
        });
        if (!ok || !alive) return;
        const res = await window.pulse.deleteProfile(id);
        if (!alive) return;
        if (res && res.ok) {
          A.toast('Perfil excluído.', 'info');
          await loadAll();
        } else {
          A.toast(res?.error || 'Erro ao excluir perfil.', 'error');
        }
      }

      function openCreateProfileModal() {
        const selectedIds = new Set(catalogTweaks.filter((t) => t.recommended).map((t) => t.id));

        const renderTweakList = (query = '') => {
          const q = query.trim().toLowerCase();
          return catalogTweaks
            .filter((t) => !q || `${t.title || t.name} ${t.category} ${t.description || ''}`.toLowerCase().includes(q))
            .map(
              (t) => `
              <label class="row" style="padding:7px 8px;border-radius:8px;cursor:pointer;border-bottom:1px solid var(--border-subtle);">
                <input type="checkbox" class="checkbox" data-tid="${esc(t.id)}" ${selectedIds.has(t.id) ? 'checked' : ''} />
                <div style="flex:1;min-width:0;">
                  <div style="font-weight:600;font-size:12.8px;">${esc(t.title || t.name)}</div>
                  <div class="metric-sub truncate">${esc(t.description || '')}</div>
                </div>
                <span class="badge badge-slate">${esc(t.category || 'geral')}</span>
              </label>
            `
            )
            .join('');
        };

        A.openInfoModal({
          title: 'Criar Perfil Personalizado',
          subtitle: 'Escolha um nome e os ajustes que farão parte deste perfil local',
          bodyHtml: `
            <div class="stack-md">
              <div class="stack-sm">
                <label class="metric-sub">Nome do perfil</label>
                <input id="newProfName" class="input" type="text" placeholder="Ex.: Meu Modo Jogos + Privacidade" maxlength="60" />
              </div>
              <div class="stack-sm">
                <label class="metric-sub">Descrição (opcional)</label>
                <input id="newProfDesc" class="input" type="text" placeholder="Para jogos competitivos sem desligar recursos essenciais" maxlength="140" />
              </div>
              <div class="stack-sm">
                <div class="row-between">
                  <span class="metric-sub">Selecionar ajustes (<strong id="newProfCount">${selectedIds.size}</strong>)</span>
                  <input id="newProfFilter" class="input" style="height:30px;width:200px;" type="text" placeholder="Filtrar ajustes..." />
                </div>
                <div id="newProfList" style="max-height:240px;overflow-y:auto;border:1px solid var(--border-subtle);border-radius:10px;padding:6px;">
                  ${renderTweakList('')}
                </div>
              </div>
            </div>
          `,
          footerHtml: `
            <button class="btn btn-ghost" data-close-modal="1" type="button">Cancelar</button>
            <button id="saveNewProfBtn" class="btn btn-primary" type="button">Salvar Perfil</button>
          `,
          onMount({ bodyEl, footerEl, close }) {
            const listEl = bodyEl.querySelector('#newProfList');
            const countEl = bodyEl.querySelector('#newProfCount');
            const filterEl = bodyEl.querySelector('#newProfFilter');

            const wireCheckboxes = () => {
              listEl.querySelectorAll('input[data-tid]').forEach((cb) => {
                cb.addEventListener('change', () => {
                  if (cb.checked) selectedIds.add(cb.dataset.tid);
                  else selectedIds.delete(cb.dataset.tid);
                  countEl.textContent = String(selectedIds.size);
                });
              });
            };
            wireCheckboxes();

            filterEl.addEventListener('input', () => {
              listEl.innerHTML = renderTweakList(filterEl.value);
              wireCheckboxes();
            });

            const saveBtn = footerEl.querySelector('#saveNewProfBtn');
            saveBtn.addEventListener('click', async () => {
              const name = bodyEl.querySelector('#newProfName').value.trim();
              const description = bodyEl.querySelector('#newProfDesc').value.trim();
              if (!name) {
                A.toast('Informe um nome para o perfil.', 'warn');
                return;
              }
              if (selectedIds.size === 0) {
                A.toast('Selecione pelo menos um ajuste.', 'warn');
                return;
              }
              saveBtn.disabled = true;
              try {
                const res = await window.pulse.saveProfile({
                  name,
                  description,
                  tweakIds: Array.from(selectedIds),
                });
                if (!alive) return;
                if (res && res.ok) {
                  A.toast(`Perfil "${name}" salvo!`, 'success');
                  close();
                  await loadAll();
                } else {
                  A.toast(res?.error || 'Erro ao salvar perfil.', 'error');
                }
              } catch (err) {
                if (alive) A.toast((err && err.message) || 'Erro inesperado ao salvar perfil.', 'error');
              } finally {
                if (alive && saveBtn) saveBtn.disabled = false;
              }
            });
          },
        });
      }

      root.querySelector('#profImportBtn').addEventListener('click', handleImport);
      root.querySelector('#profNewBtn').addEventListener('click', openCreateProfileModal);

      await loadAll();

      return () => {
        alive = false;
      };
    },
  };
})();
