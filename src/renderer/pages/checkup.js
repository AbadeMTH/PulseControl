(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  const GUIDANCE_BY_ID = {
    'secure-boot': 'Entre na BIOS do PC ao ligar (geralmente tecla DEL ou F2) e ative a opção "Secure Boot" — exigido por jogos como Valorant e Battlefield.',
    tpm: 'Ative o TPM 2.0 (fTPM em AMD ou PTT em Intel) na BIOS para garantir compatibilidade com Windows 11 e anti-cheats modernos.',
    'ram-speed': 'Ative o perfil XMP (Intel) ou EXPO/DOCP (AMD) na BIOS para sua memória RAM rodar na velocidade real anunciada.',
    'ram-xmp': 'Ative o perfil XMP (Intel) ou EXPO/DOCP (AMD) na BIOS para destravar a frequência máxima da sua memória RAM.',
    'disk-space': 'Abra a aba Limpeza de Disco no PulseControl para liberar espaço temporário e manter pelo menos 15% livres no SSD.',
    'display-hz': 'Abra Meu PC ou Teste de monitor e clique em "Aplicar Hz Máximo" para aproveitar toda a fluidez do seu monitor.',
    'power-plan': 'Abra a aba Ajustes e ative o plano de energia Alto Desempenho para evitar quedas de FPS.',
  };

  function getGuidance(item) {
    if (!item || (item.status !== 'warn' && item.status !== 'fail')) return '';
    if (item.guidance) return item.guidance;
    const id = String(item.id || '').toLowerCase();
    if (GUIDANCE_BY_ID[id]) return GUIDANCE_BY_ID[id];
    if (id.includes('secure')) return GUIDANCE_BY_ID['secure-boot'];
    if (id.includes('tpm')) return GUIDANCE_BY_ID.tpm;
    if (id.includes('ram')) return GUIDANCE_BY_ID['ram-speed'];
    if (id.includes('space') || id.includes('disk')) return GUIDANCE_BY_ID['disk-space'];
    if (id.includes('hz') || id.includes('display')) return GUIDANCE_BY_ID['display-hz'];
    if (id.includes('power') || id.includes('energia')) return GUIDANCE_BY_ID['power-plan'];
    return item.detail || 'Verifique a recomendação acima para melhorar a saúde e o desempenho do PC.';
  }

  function resolveActionTarget(item) {
    if (!item) return null;
    if (item.id === 'display-hz') return { page: 'monitor_test', label: 'Ajustar Hz ›' };
    if (item.actionPage === 'hardware') return { page: 'mypc', label: 'Ver em Meu PC ›' };
    if (item.actionPage === 'cleanup') return { page: 'cleanup', label: 'Limpar disco ›' };
    if (item.actionPage === 'tweaks') return { page: 'tweaks', label: 'Abrir Ajustes ›' };
    if (item.actionPage === 'memory') return { page: 'memory', label: 'Abrir Memória ›' };
    if (item.actionPage) return { page: item.actionPage, label: 'Resolver ›' };
    return null;
  }

  window.PulsePages.checkup = {
    async render(root) {
      const A = window.PulseUI || window.PulseApp;
      const esc = A.escapeHtml;

      let alive = true;
      let checkupData = null;

      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">Check-up de Saúde do PC</h1>
            <p class="page-subtitle">Verificação rápida e segura (somente leitura) de Secure Boot, TPM 2.0, RAM, SSD, Hz do monitor, espaço em disco e energia.</p>
          </div>
          <div class="page-actions">
            <button id="chkGoMyPcBtn" class="btn btn-secondary btn-sm" type="button">Ver especificações em Meu PC ›</button>
            <button id="chkRefreshBtn" class="btn btn-primary btn-sm" type="button">Executar novamente</button>
          </div>
        </div>

        <div id="chkPanelCheckup">
          <div class="loading-box"><span class="spinner"></span><span>Analisando saúde do sistema (somente leitura)...</span></div>
        </div>
      `;

      const CHECKUP_SKELETON_CATEGORIES = [
        { title: 'Secure Boot & BIOS', desc: 'Verificando modo de inicialização segura e compatibilidade com anti-cheats...' },
        { title: 'TPM 2.0', desc: 'Verificando módulo de segurança de hardware (fTPM / PTT)...' },
        { title: 'Memória RAM & XMP/EXPO', desc: 'Verificando velocidade real, módulos e canal da memória...' },
        { title: 'Armazenamento & Espaço Livre', desc: 'Verificando saúde dos discos e espaço livre na unidade C:...' },
        { title: 'Monitor & Taxa de Atualização (Hz)', desc: 'Comparando Hz atual com o máximo suportado pelo monitor...' },
        { title: 'Plano de Energia & Sistema', desc: 'Verificando plano de energia ativo e configurações do Windows...' },
      ];

      function renderProgressiveSkeleton() {
        const panel = root.querySelector('#chkPanelCheckup');
        if (!panel) return;
        panel.innerHTML = `
          <div class="stack-md">
            <div class="card">
              <div style="display:flex;gap:22px;align-items:center;flex-wrap:wrap;">
                ${A.renderScoreRing(0, 'Analisando...', 136)}
                <div style="flex:1;min-width:240px;">
                  <div style="display:flex;align-items:center;gap:10px;">
                    <span class="spinner"></span>
                    <h2 class="card-title" style="font-size:17px;margin:0;">Executando check-up de saúde do PC...</h2>
                  </div>
                  <p class="card-subtitle" style="margin-top:6px;">Verificando todas as categorias em modo somente leitura — nada será alterado no seu Windows.</p>
                </div>
              </div>
            </div>

            <div class="card">
              <div class="card-header" style="margin-bottom:10px;">
                <h3 class="card-title" style="margin:0;font-size:15px;">Verificações em andamento</h3>
                <span class="badge badge-muted">${CHECKUP_SKELETON_CATEGORIES.length} categorias</span>
              </div>
              <div class="stack-sm">
                ${CHECKUP_SKELETON_CATEGORIES.map(
                  (c) => `
                  <div class="tweak-row-card" style="padding:12px 14px;">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
                      <div style="flex:1;min-width:0;">
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                          <span class="badge badge-muted">Verificando...</span>
                          <span style="font-weight:650;font-size:13.8px;color:var(--text-primary);">${esc(c.title)}</span>
                        </div>
                        <div style="margin-top:4px;font-size:12.5px;color:var(--text-secondary);">${esc(c.desc)}</div>
                      </div>
                    </div>
                  </div>
                `
                ).join('')}
              </div>
            </div>
          </div>
        `;
      }

      const refreshBtn = root.querySelector('#chkRefreshBtn');

      async function loadCheckup(force = false) {
        renderProgressiveSkeleton();
        if (refreshBtn) refreshBtn.disabled = true;

        try {
          const res = await window.pulse.runCheckup(force ? { force: true } : undefined);
          if (!alive) return;
          if (!res || !res.ok || !res.data) {
            const errMsg = (res && res.error) || 'Não foi possível concluir o check-up.';
            const panel = root.querySelector('#chkPanelCheckup');
            if (panel) {
              panel.innerHTML = `
                <div class="card empty-state">
                  <div class="empty-state-title">Falha no check-up</div>
                  <p class="page-subtitle">${esc(errMsg)}</p>
                  <button id="chkRetryBtn" class="btn btn-primary btn-sm" type="button" style="margin-top:10px;">Tentar novamente</button>
                </div>
              `;
              const retryBtn = panel.querySelector('#chkRetryBtn');
              if (retryBtn) retryBtn.addEventListener('click', () => loadCheckup(true));
            }
            A.toast(errMsg, 'error');
            return;
          }
          checkupData = res.data;
          if (A.state) A.state.lastCheckup = checkupData;
          renderCheckup();
        } catch (err) {
          if (!alive) return;
          const errMsg = (err && err.message) || 'Erro inesperado durante o check-up.';
          A.toast(errMsg, 'error');
          const panel = root.querySelector('#chkPanelCheckup');
          if (panel) {
            panel.innerHTML = `
              <div class="card empty-state">
                <div class="empty-state-title">Erro ao executar check-up</div>
                <p class="page-subtitle">${esc(errMsg)}</p>
                <button id="chkRetryBtn" class="btn btn-primary btn-sm" type="button" style="margin-top:10px;">Tentar novamente</button>
              </div>
            `;
            const retryBtn = panel.querySelector('#chkRetryBtn');
            if (retryBtn) retryBtn.addEventListener('click', () => loadCheckup(true));
          }
        } finally {
          if (alive && refreshBtn) refreshBtn.disabled = false;
        }
      }

      function renderCheckup() {
        const panel = root.querySelector('#chkPanelCheckup');
        if (!panel || !checkupData) return;

        const score = checkupData.score || { ok: 0, warn: 0, fail: 0, total: 1 };
        const items = Array.isArray(checkupData.items) ? checkupData.items : [];
        const total = Math.max(1, (Number(score.ok) || 0) + (Number(score.warn) || 0) + (Number(score.fail) || 0));
        const pct = Math.round(((Number(score.ok) || 0) / total) * 100);

        const groups = new Map();
        items.forEach((it) => {
          const g = it.group || 'Geral';
          if (!groups.has(g)) groups.set(g, []);
          groups.get(g).push(it);
        });

        const statusBadge = (s) => {
          if (s === 'ok') return '<span class="badge badge-ok">OK</span>';
          if (s === 'warn') return '<span class="badge badge-warn">Atenção</span>';
          if (s === 'fail') return '<span class="badge badge-err">Crítico</span>';
          return '<span class="badge badge-muted">Info</span>';
        };

        const summaryHeadline =
          (score.fail || 0) > 0
            ? 'Encontramos pontos importantes para corrigir'
            : (score.warn || 0) > 0
              ? 'Seu PC está bom, mas pode ficar ainda melhor'
              : 'Tudo certo! Seu PC passou em todas as verificações';

        panel.innerHTML = `
          <div class="stack-md">
            <div class="card">
              <div style="display:flex;gap:22px;align-items:center;flex-wrap:wrap;">
                ${A.renderScoreRing(pct, 'Saúde do PC', 136)}
                <div style="flex:1;min-width:240px;">
                  <h2 class="card-title" style="font-size:17px;margin:0;">${esc(summaryHeadline)}</h2>
                  <p class="card-subtitle" style="margin-top:4px;">Esta análise apenas lê as configurações do Windows — nada foi alterado automaticamente.</p>
                  <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:12px;font-size:13px;" class="tabular">
                    <span style="color:var(--status-ok, #22c55e);font-weight:600;">● ${score.ok || 0} saudáveis</span>
                    <span style="color:var(--status-warn, #f59e0b);font-weight:600;">● ${score.warn || 0} atenção</span>
                    <span style="color:var(--status-err, #ef4444);font-weight:600;">● ${score.fail || 0} críticos</span>
                    <span style="color:var(--text-muted);">${items.length} verificações</span>
                  </div>
                </div>
              </div>
            </div>

            ${Array.from(groups.entries())
              .map(
                ([groupName, list]) => `
                <div class="card">
                  <div class="card-header" style="margin-bottom:10px;">
                    <h3 class="card-title" style="margin:0;font-size:15px;">${esc(groupName)}</h3>
                    <span class="tabular" style="font-size:12px;color:var(--text-muted);">${list.length} verificação(ões)</span>
                  </div>
                  <div class="stack-sm">
                    ${list
                      .map((it) => {
                        const action = resolveActionTarget(it);
                        const guidance = getGuidance(it);
                        const needsHelp = it.status === 'warn' || it.status === 'fail';
                        return `
                          <div class="tweak-row-card" style="padding:12px 14px;">
                            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">
                              <div style="flex:1;min-width:0;">
                                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                  ${statusBadge(it.status)}
                                  <span style="font-weight:650;font-size:13.8px;color:var(--text-primary);">${esc(it.title)}</span>
                                </div>
                                ${it.headline ? `<div style="margin-top:5px;font-size:13px;color:var(--text-primary);">${esc(it.headline)}</div>` : ''}
                                ${it.detail ? `<div style="margin-top:3px;font-size:12.5px;color:var(--text-secondary);line-height:1.45;">${esc(it.detail)}</div>` : ''}
                                ${
                                  needsHelp && guidance && guidance !== it.detail
                                    ? `<div style="margin-top:8px;padding:8px 10px;border-radius:var(--radius-sm);background:var(--bg-card-2);border:1px solid var(--border-subtle);font-size:12px;color:var(--text-secondary);line-height:1.45;">
                                         <strong style="color:var(--text-primary);">O que fazer:</strong> ${esc(guidance)}
                                       </div>`
                                    : ''
                                }
                              </div>
                              ${
                                action
                                  ? `<button class="btn btn-secondary btn-xs" data-goto="${esc(action.page)}" type="button" style="flex-shrink:0;">${esc(action.label)}</button>`
                                  : ''
                              }
                            </div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                </div>
              `
              )
              .join('')}
          </div>
        `;

        panel.querySelectorAll('[data-goto]').forEach((btn) => {
          btn.addEventListener('click', () => {
            A.navigate(btn.dataset.goto);
          });
        });
      }

      root.querySelector('#chkGoMyPcBtn').addEventListener('click', () => A.navigate('mypc'));
      refreshBtn.addEventListener('click', () => loadCheckup(true));

      loadCheckup(false);

      return () => {
        alive = false;
      };
    },
  };
})();
