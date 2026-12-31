'use strict';

const winutil = require('./winutil');

/**
 * Catálogo curado de aplicativos UWP/Appx pré-instalados no Windows.
 * Suporta padrões exatos ou curingas (ex.: *CandyCrush*, Disney.*).
 */
const CATALOG = [
  {
    pattern: 'Microsoft.Copilot',
    title: 'Microsoft Copilot',
    description: 'Assistente de IA integrado do Windows.',
    caution: false,
  },
  {
    pattern: 'Microsoft.Windows.Ai.Copilot.Provider',
    title: 'Provedor Copilot do Windows',
    description: 'Componente de integração do Copilot no sistema.',
    caution: false,
  },
  {
    pattern: 'Microsoft.MicrosoftDesigner*',
    title: 'Microsoft Designer',
    description: 'Aplicativo de criação gráfica com IA da Microsoft.',
    caution: false,
  },
  {
    pattern: 'Microsoft.BingNews',
    title: 'Notícias (Bing News)',
    description: 'Feed de notícias Microsoft Start / Bing News.',
    caution: false,
  },
  {
    pattern: 'Microsoft.BingWeather',
    title: 'Clima (Bing Weather)',
    description: 'Aplicativo de previsão do tempo pré-instalado.',
    caution: false,
  },
  {
    pattern: 'Microsoft.BingSearch',
    title: 'Pesquisa Bing na Web',
    description: 'Provedor de resultados web do Bing no Menu Iniciar.',
    caution: false,
  },
  {
    pattern: 'Microsoft.BingFinance',
    title: 'Finanças (Bing Finance)',
    description: 'Aplicativo de notícias financeiras e cotações.',
    caution: false,
  },
  {
    pattern: 'Microsoft.BingSports',
    title: 'Esportes (Bing Sports)',
    description: 'Aplicativo de placares e notícias esportivas.',
    caution: false,
  },
  {
    pattern: 'Microsoft.GetHelp',
    title: 'Obter Ajuda (Get Help)',
    description: 'Assistente de suporte automatizado da Microsoft.',
    caution: false,
  },
  {
    pattern: 'Microsoft.Getstarted',
    title: 'Dicas do Windows (Get Started)',
    description: 'Guia introdutório e dicas do Windows.',
    caution: false,
  },
  {
    pattern: 'Microsoft.MicrosoftSolitaireCollection',
    title: 'Microsoft Solitaire Collection',
    description: 'Coleção de jogos de paciência pré-instalada com anúncios.',
    caution: false,
  },
  {
    pattern: 'Microsoft.MicrosoftOfficeHub',
    title: 'Microsoft 365 (Office Hub)',
    description: 'Atalho promocional para assinatura do Microsoft 365.',
    caution: false,
  },
  {
    pattern: 'Microsoft.People',
    title: 'Pessoas (People)',
    description: 'Agenda de contatos legada integrada ao Windows.',
    caution: false,
  },
  {
    pattern: 'Microsoft.SkypeApp',
    title: 'Skype',
    description: 'Versão Microsoft Store pré-instalada do Skype.',
    caution: false,
  },
  {
    pattern: 'Microsoft.WindowsFeedbackHub',
    title: 'Hub de Feedback',
    description: 'Aplicativo para envio de diagnósticos e sugestões à Microsoft.',
    caution: false,
  },
  {
    pattern: 'Microsoft.WindowsMaps',
    title: 'Mapas do Windows',
    description: 'Aplicativo de mapas offline/online pré-instalado.',
    caution: false,
  },
  {
    pattern: 'Microsoft.ZuneVideo',
    title: 'Filmes e TV',
    description: 'Reprodutor e loja de filmes/séries da Microsoft.',
    caution: false,
  },
  {
    pattern: 'Microsoft.Todos',
    title: 'Microsoft To Do',
    description: 'Aplicativo de lista de tarefas da Microsoft.',
    caution: false,
  },
  {
    pattern: 'Microsoft.PowerAutomateDesktop',
    title: 'Power Automate Desktop',
    description: 'Ferramenta de automação RPA pré-instalada no Windows 11.',
    caution: false,
  },
  {
    pattern: 'Microsoft.549981C3F5F10',
    title: 'Cortana',
    description: 'Assistente de voz descontinuada da Microsoft.',
    caution: false,
  },
  {
    pattern: 'Microsoft.OutlookForWindows',
    title: 'Novo Outlook para Windows',
    description: 'Cliente de e-mail baseado na web pré-instalado.',
    caution: false,
  },
  {
    pattern: 'Microsoft.Windows.DevHome',
    title: 'Dev Home',
    description: 'Painel de monitoramento e configuração para desenvolvedores.',
    caution: false,
  },
  {
    pattern: 'MicrosoftCorporationII.MicrosoftFamily',
    title: 'Segurança Familiar (Microsoft Family)',
    description: 'Aplicativo de controle parental e grupo familiar.',
    caution: false,
  },
  {
    pattern: 'MicrosoftCorporationII.QuickAssist',
    title: 'Assistência Rápida (Quick Assist)',
    description: 'Ferramenta de suporte remoto entre PCs Windows.',
    caution: false,
  },
  {
    pattern: 'MSTeams',
    title: 'Microsoft Teams (Pessoal)',
    description: 'Cliente Teams integrado à barra de tarefas do Windows 11.',
    caution: false,
  },
  {
    pattern: 'MicrosoftTeams',
    title: 'Microsoft Teams (Clássico/Chat)',
    description: 'Pacote legado do Chat / Microsoft Teams pré-instalado no Windows 11.',
    caution: false,
  },
  {
    pattern: 'Microsoft.Wallet',
    title: 'Microsoft Wallet / Pay',
    description: 'Serviço legado de pagamentos da Microsoft.',
    caution: false,
  },
  {
    pattern: 'Microsoft.MSPaint',
    title: 'Paint 3D',
    description: 'Editor 3D legado pré-instalado (não afeta o Paint clássico).',
    caution: false,
  },
  {
    pattern: 'Microsoft.XboxSpeechToTextOverlay',
    title: 'Xbox Speech-to-Text Overlay',
    description: 'Sobreposição de transcrição de voz do Xbox.',
    caution: false,
  },
  {
    pattern: 'Clipchamp.Clipchamp',
    title: 'Clipchamp',
    description: 'Editor de vídeo online empacotado pela Microsoft.',
    caution: false,
  },
  {
    pattern: 'SpotifyAB.SpotifyMusic',
    title: 'Spotify (Microsoft Store)',
    description: 'Aplicativo promocional do Spotify pré-instalado via Store.',
    caution: false,
  },
  {
    pattern: 'Disney.*',
    title: 'Disney+',
    description: 'Atalho/aplicativo promocional do Disney+.',
    caution: false,
  },
  {
    pattern: '*CandyCrush*',
    title: 'Candy Crush',
    description: 'Jogos promocionais Candy Crush pré-instalados pela loja.',
    caution: false,
  },
  {
    pattern: '*Facebook*',
    title: 'Facebook',
    description: 'Aplicativo promocional do Facebook pré-instalado.',
    caution: false,
  },
  {
    pattern: '*Instagram*',
    title: 'Instagram',
    description: 'Aplicativo promocional do Instagram pré-instalado.',
    caution: false,
  },
  {
    pattern: '*TikTok*',
    title: 'TikTok',
    description: 'Aplicativo promocional do TikTok pré-instalado.',
    caution: false,
  },
  {
    pattern: 'AmazonVideo.PrimeVideo',
    title: 'Amazon Prime Video',
    description: 'Aplicativo promocional do Prime Video pré-instalado.',
    caution: false,
  },
  {
    pattern: 'Microsoft.Microsoft3DViewer',
    title: 'Visualizador 3D',
    description: 'Visualizador de modelos 3D legado do Windows.',
    caution: false,
  },
  {
    pattern: 'Microsoft.MixedReality.Portal',
    title: 'Portal de Realidade Mista',
    description: 'Software legado para headsets Windows Mixed Reality.',
    caution: false,
  },
  {
    pattern: 'Microsoft.WindowsAlarms',
    title: 'Relógio e Alarmes',
    description: 'Aplicativo nativo de relógio, cronômetro e sessões de foco.',
    note: 'Remover este app desativa alarmes e temporizadores nativos do Windows.',
    caution: true,
  },
  {
    pattern: 'Microsoft.WindowsSoundRecorder',
    title: 'Gravador de Som',
    description: 'Aplicativo nativo para gravação simples de microfone.',
    note: 'Você perderá o gravador de áudio padrão do Windows (pode reinstalar pela Store).',
    caution: true,
  },
  {
    pattern: 'Microsoft.MicrosoftStickyNotes',
    title: 'Notas Autoadesivas (Sticky Notes)',
    description: 'Bloco de anotações rápidas na área de trabalho.',
    note: 'Certifique-se de fazer backup das suas notas antes de remover.',
    caution: true,
  },
  {
    pattern: 'Microsoft.YourPhone',
    title: 'Vincular ao Celular (Phone Link)',
    description: 'Integração de chamadas, SMS e fotos com Android/iOS.',
    note: 'Desativa a sincronização nativa entre PC e smartphone.',
    caution: true,
  },
  {
    pattern: 'Microsoft.GamingApp',
    title: 'Aplicativo Xbox',
    description: 'Hub de jogos Xbox e assinatura PC Game Pass.',
    note: 'Atenção: necessário para baixar e iniciar jogos do Xbox / PC Game Pass.',
    caution: true,
  },
  {
    pattern: 'Microsoft.XboxGamingOverlay',
    title: 'Xbox Game Bar',
    description: 'Sobreposição de jogos (Win+G), capturas e monitoramento.',
    note: 'Atenção: em CPUs AMD Ryzen X3D, a Game Bar ajuda o Windows a priorizar os núcleos com 3D V-Cache.',
    caution: true,
  },
  {
    pattern: 'Microsoft.XboxGameOverlay',
    title: 'Sobreposição de Jogos Xbox',
    description: 'Componente auxiliar da Xbox Game Bar.',
    note: 'Necessário para convites, áudio e recursos da Game Bar.',
    caution: true,
  },
  {
    pattern: 'Microsoft.Xbox.TCUI',
    title: 'Xbox Live TCUI',
    description: 'Interface de autenticação Xbox Live em jogos.',
    note: 'Atenção: remover pode impedir login em jogos da Microsoft Store e Minecraft.',
    caution: true,
  },
  {
    pattern: 'Microsoft.WindowsCamera',
    title: 'Câmera do Windows',
    description: 'Aplicativo padrão para tirar fotos e gravar com a webcam.',
    note: 'A webcam continuará funcionando em navegadores/OBS, mas o app nativo será removido.',
    caution: true,
  },
  {
    pattern: 'Microsoft.ScreenSketch',
    title: 'Ferramenta de Captura (Snipping Tool)',
    description: 'Ferramenta padrão de print e gravação de tela (Win+Shift+S).',
    note: 'Atenção: o atalho Win+Shift+S deixará de funcionar se você não usar outra ferramenta (ex.: ShareX).',
    caution: true,
  },
];

function wildcardToRegExp(pattern) {
  const escaped = String(pattern)
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

const COMPILED_CATALOG = CATALOG.map((entry) => ({
  ...entry,
  regex: wildcardToRegExp(entry.pattern),
}));

function matchCatalog(packageName) {
  for (const item of COMPILED_CATALOG) {
    if (item.regex.test(packageName)) {
      return item;
    }
  }
  return null;
}

/**
 * Lista os pacotes Appx do catálogo que estão atualmente instalados no sistema.
 */
async function listInstalledBloat() {
  const psScript = `
$pkgs = Get-AppxPackage | Select-Object Name, PackageFullName, NonRemovable
@($pkgs) | ConvertTo-Json -Depth 3 -Compress
`;

  const parsed = await winutil.runPowerShellJson(psScript, { timeoutMs: 20000 });
  let raw = [];
  if (Array.isArray(parsed)) {
    raw = parsed;
  } else if (parsed && typeof parsed === 'object') {
    raw = [parsed];
  }

  const seen = new Set();
  const matched = [];

  for (const pkg of raw) {
    if (!pkg || !pkg.Name) continue;
    const name = String(pkg.Name);
    const fullName = String(pkg.PackageFullName || name);
    if (seen.has(fullName.toLowerCase())) continue;

    const def = matchCatalog(name);
    if (!def) continue;

    seen.add(fullName.toLowerCase());
    matched.push({
      pattern: def.pattern,
      name,
      packageFullName: fullName,
      title: def.title,
      description: def.description,
      note: def.note || undefined,
      caution: Boolean(def.caution),
      removable: !Boolean(pkg.NonRemovable),
    });
  }

  matched.sort((a, b) => {
    if (a.caution !== b.caution) return a.caution ? 1 : -1;
    return a.title.localeCompare(b.title, 'pt-BR');
  });

  return matched;
}

/**
 * Remove os aplicativos Appx selecionados (por Name ou PackageFullName).
 * Suporta dryRun (simulação) e AbortSignal.
 */
async function removeBloatApps(names, opts = {}) {
  const dryRun = Boolean(opts.dryRun);
  const onLog = typeof opts.onLog === 'function' ? opts.onLog : () => {};
  const signal = opts.signal || null;

  const list = Array.isArray(names) ? names.filter(Boolean) : [];
  const removed = [];
  const failed = [];

  for (const rawTarget of list) {
    if (signal && signal.aborted) {
      onLog('Remoção de apps cancelada pelo usuário.');
      break;
    }

    const target = String(rawTarget).trim();
    // Validação estrita contra injeção de comandos no PowerShell
    if (!/^[A-Za-z0-9._\-~]+$/.test(target)) {
      onLog(`Nome de pacote inválido ignorado: ${target}`);
      failed.push({ name: target, error: 'Nome de pacote inválido.' });
      continue;
    }

    if (dryRun) {
      onLog(`[Simulação] Removeria o pacote Appx: ${target}`);
      removed.push(target);
      continue;
    }

    onLog(`Removendo ${target}...`);
    const escaped = target.replace(/'/g, "''");
    const isFullName = /_\d+\.\d+\.\d+\.\d+_/.test(target);
    const cmd = isFullName
      ? `Remove-AppxPackage -Package '${escaped}' -ErrorAction Stop`
      : `$pkgs = Get-AppxPackage -Name '${escaped}'; if (-not $pkgs) { throw 'Pacote não encontrado.' }; $pkgs | Remove-AppxPackage -ErrorAction Stop`;

    try {
      const res = await winutil.runPowerShell(cmd, {
        timeoutMs: 60000,
        signal,
      });

      if (res.code === 0) {
        onLog(`Removido com sucesso: ${target}`);
        removed.push(target);
      } else {
        const errText = (res.stderr || res.stdout || 'Falha ao remover pacote.').trim();
        onLog(`Falha ao remover ${target}: ${errText}`);
        failed.push({ name: target, error: errText });
      }
    } catch (err) {
      const errText = err && err.message ? err.message : String(err);
      onLog(`Erro ao remover ${target}: ${errText}`);
      failed.push({ name: target, error: errText });
    }
  }

  return {
    ok: !(signal && signal.aborted) && failed.length === 0,
    dryRun,
    removed,
    failed,
  };
}

module.exports = {
  CATALOG,
  listInstalledBloat,
  removeBloatApps,
};
