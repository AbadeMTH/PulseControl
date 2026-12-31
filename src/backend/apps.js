'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const winutil = require('./winutil');

const CATALOG_PATH = path.join(__dirname, 'apps-catalog.json');
let cachedCatalog = null;
let cachedWingetExe = null;

/**
 * Localiza o executável do winget (PATH, %LOCALAPPDATA%\Microsoft\WindowsApps ou %ProgramFiles%\WindowsApps).
 */
async function resolveWingetExe() {
  if (cachedWingetExe && (cachedWingetExe === 'winget.exe' || fs.existsSync(cachedWingetExe))) {
    return cachedWingetExe;
  }

  // 1. Verifica se está acessível no PATH
  const probe = await winutil.runCommand('where.exe', ['winget.exe'], { timeoutMs: 4000 });
  if (probe.code === 0 && probe.stdout) {
    const first = String(probe.stdout).split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first && fs.existsSync(first)) {
      cachedWingetExe = first;
      return cachedWingetExe;
    }
  }

  // 2. Alias padrão em %LOCALAPPDATA%\Microsoft\WindowsApps\winget.exe
  const localApps = path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
    'Microsoft',
    'WindowsApps',
    'winget.exe'
  );
  if (fs.existsSync(localApps)) {
    cachedWingetExe = localApps;
    return cachedWingetExe;
  }

  // 3. Pacote em %ProgramFiles%\WindowsApps\Microsoft.DesktopAppInstaller_*_8wekyb3d8bbwe\winget.exe
  const winAppsDir = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'WindowsApps');
  try {
    if (fs.existsSync(winAppsDir)) {
      const dirs = fs
        .readdirSync(winAppsDir)
        .filter((d) => /^Microsoft\.DesktopAppInstaller_.*_8wekyb3d8bbwe$/i.test(d))
        .sort()
        .reverse();
      for (const dir of dirs) {
        const candidate = path.join(winAppsDir, dir, 'winget.exe');
        if (fs.existsSync(candidate)) {
          cachedWingetExe = candidate;
          return cachedWingetExe;
        }
      }
    }
  } catch {
    // WindowsApps pode negar listagem sem permissão
  }

  cachedWingetExe = 'winget.exe';
  return cachedWingetExe;
}

function isMsStoreId(wingetId) {
  return /^[A-Z0-9]{12}$/.test(String(wingetId || '').trim());
}

function loadCatalogRaw() {
  if (cachedCatalog) return cachedCatalog;
  const content = fs.readFileSync(CATALOG_PATH, 'utf8');
  const parsed = JSON.parse(content);
  cachedCatalog = Array.isArray(parsed) ? parsed : [];
  return cachedCatalog;
}

/**
 * Retorna o catálogo curado de aplicativos disponíveis via winget.
 */
function getCatalog() {
  return loadCatalogRaw().map((item) => ({ ...item }));
}

function resolveAppEntry(idOrWingetId) {
  const query = String(idOrWingetId || '').trim();
  if (!query) return null;

  const catalog = loadCatalogRaw();
  const lower = query.toLowerCase();
  const found = catalog.find(
    (a) => a.id.toLowerCase() === lower || a.wingetId.toLowerCase() === lower
  );
  if (found) return found;

  // Permite instalar/desinstalar também um wingetId direto, desde que seja sintaticamente seguro
  if (/^[A-Za-z0-9._\-+]+$/.test(query)) {
    return { id: query, name: query, wingetId: query };
  }
  return null;
}

/**
 * Consulta os IDs de pacotes winget instalados no Windows.
 * Prioriza `winget export -o <tmp.json>` (JSON estruturado, sem truncamento) com fallback para `winget list`.
 */
async function getInstalledWingetIds() {
  const wingetExe = await resolveWingetExe();
  const foundIds = new Set();
  let exportOk = false;
  let exportErr = null;

  // 1. Tentativa estruturada via winget export -o <tmp.json>
  const tmpExport = path.join(
    os.tmpdir(),
    `pulsecontrol_winget_export_${process.pid}_${crypto.randomBytes(4).toString('hex')}.json`
  );
  try {
    const expRes = await winutil.runCommand(
      wingetExe,
      ['export', '-o', tmpExport, '--accept-source-agreements', '--disable-interactivity'],
      { timeoutMs: 45000 }
    );
    if (expRes.code === 0 && fs.existsSync(tmpExport)) {
      exportOk = true;
      const raw = JSON.parse(fs.readFileSync(tmpExport, 'utf8'));
      const sources = Array.isArray(raw && raw.Sources) ? raw.Sources : [];
      for (const src of sources) {
        const pkgs = Array.isArray(src && src.Packages) ? src.Packages : [];
        for (const p of pkgs) {
          if (p && p.PackageIdentifier) {
            foundIds.add(String(p.PackageIdentifier).trim());
          }
        }
      }
      if (foundIds.size > 0) {
        return Array.from(foundIds);
      }
    } else {
      exportErr = (expRes.stderr || expRes.stdout || `winget export falhou (código ${expRes.code})`).trim();
    }
  } catch (err) {
    exportErr = err && err.message ? err.message : String(err);
  } finally {
    try {
      if (fs.existsSync(tmpExport)) fs.unlinkSync(tmpExport);
    } catch {
      // ignora
    }
  }

  // 2. Fallback: parser de tabela do winget list
  let res;
  try {
    res = await winutil.runCommand(
      wingetExe,
      ['list', '--accept-source-agreements', '--disable-interactivity'],
      { timeoutMs: 45000 }
    );
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    throw new Error(`winget indisponível ou falhou ao listar aplicativos instalados: ${msg}`);
  }

  const output = String(res.stdout || '');
  if (res.code !== 0 && !output.trim()) {
    const detail = (res.stderr || exportErr || `código ${res.code}`).trim();
    throw new Error(`winget indisponível ou falhou ao consultar aplicativos instalados (${detail}).`);
  }
  if (!output.trim()) {
    if (!exportOk && res.code !== 0) {
      throw new Error(`winget falhou ao consultar aplicativos instalados (${exportErr || `código ${res.code}`}).`);
    }
    return [];
  }

  const lines = output.split(/\r?\n/).map((line) => line.split('\r').pop());

  // Extração por posição de coluna a partir do cabeçalho da tabela do winget
  let idColStart = -1;
  let idColEnd = -1;
  let headerSeparatorIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^-{5,}/.test(line.trim())) {
      headerSeparatorIdx = i;
      const headerLine = i > 0 ? lines[i - 1] : '';
      const idMatch = /\bId\b/i.exec(headerLine);
      if (idMatch) {
        idColStart = idMatch.index;
        const afterId = headerLine.slice(idColStart + 2);
        const nextColMatch = /\s{2,}(\S)/.exec(afterId);
        if (nextColMatch) {
          idColEnd = idColStart + 2 + nextColMatch.index + nextColMatch[0].length - 1;
        }
      }
      break;
    }
  }

  if (headerSeparatorIdx >= 0 && idColStart >= 0) {
    for (let i = headerSeparatorIdx + 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line || line.length <= idColStart) continue;
      const slice =
        idColEnd > idColStart
          ? line.slice(idColStart, idColEnd).trim()
          : line.slice(idColStart).trim();
      const token = slice.split(/\s+/)[0];
      if (token && /^[A-Za-z0-9._\-+]+$/.test(token) && !token.endsWith('…')) {
        foundIds.add(token);
      }
    }
  }

  // Verificação direta pelos IDs conhecidos do catálogo (resiliente a colunas estreitas/truncadas)
  const lowerOutput = output.toLowerCase();
  for (const app of loadCatalogRaw()) {
    const wid = app.wingetId;
    if (!wid) continue;
    if (lowerOutput.includes(wid.toLowerCase())) {
      foundIds.add(wid);
    }
  }

  if (foundIds.size === 0 && !exportOk && res.code !== 0) {
    const detail = (res.stderr || exportErr || `código ${res.code}`).trim();
    throw new Error(`winget indisponível ou falhou ao consultar aplicativos instalados (${detail}).`);
  }

  return Array.from(foundIds);
}

/**
 * Instala aplicativos selecionados usando winget em modo silencioso.
 * Suporta dryRun (simulação), streaming de logs e AbortSignal.
 */
async function installApps(ids, opts = {}) {
  const dryRun = Boolean(opts.dryRun);
  const onLog = typeof opts.onLog === 'function' ? opts.onLog : () => {};
  const signal = opts.signal || null;

  const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
  const results = [];

  for (const rawId of list) {
    if (signal && signal.aborted) {
      onLog('Instalação cancelada pelo usuário.');
      break;
    }

    const app = resolveAppEntry(rawId);
    if (!app) {
      onLog(`Aplicativo inválido ignorado: ${rawId}`);
      results.push({ id: String(rawId), ok: false, message: 'ID de aplicativo inválido.' });
      continue;
    }

    const args = [
      'install',
      '--id',
      app.wingetId,
      '-e',
      '--silent',
      '--accept-package-agreements',
      '--accept-source-agreements',
      '--disable-interactivity',
    ];
    if (isMsStoreId(app.wingetId)) {
      args.push('--source', 'msstore');
    }

    if (dryRun) {
      onLog(`[Simulação] Executaria: winget ${args.join(' ')}`);
      results.push({
        id: app.id,
        name: app.name,
        wingetId: app.wingetId,
        ok: true,
        dryRun: true,
        message: 'Simulação concluída.',
      });
      continue;
    }

    onLog(`Instalando ${app.name} (${app.wingetId})...`);
    try {
      const wingetExe = await resolveWingetExe();
      let res = await winutil.runCommand(wingetExe, args, {
        timeoutMs: 600000,
        signal,
        onLine: (line) => {
          const clean = String(line || '').trim();
          if (clean && !/^[-\\|/]+$/.test(clean)) onLog(clean);
        },
      });

      // -1978335215 / 2316632081 = requer --location explícito em alguns instaladores
      if (res.code === -1978335215 || res.code === 2316632081) {
        const locDir = path.join(
          process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
          'Programs',
          String(app.id || app.wingetId).replace(/[^A-Za-z0-9._-]/g, '_')
        );
        onLog(`Tentando novamente instalação de ${app.name} com --location "${locDir}"...`);
        res = await winutil.runCommand(wingetExe, [...args, '--location', locDir], {
          timeoutMs: 600000,
          signal,
          onLine: (line) => {
            const clean = String(line || '').trim();
            if (clean && !/^[-\\|/]+$/.test(clean)) onLog(clean);
          },
        });
      }

      // 0 = sucesso;
      // -1978335189 / 2316632107 (0x8A15002B) = já instalado / sem atualização aplicável;
      // -1978335135 / 2316632161 (0x8A150061) = PACKAGE_ALREADY_INSTALLED
      const alreadyInstalled =
        res.code === -1978335189 ||
        res.code === 2316632107 ||
        res.code === -1978335135 ||
        res.code === 2316632161;
      const ok = res.code === 0 || alreadyInstalled;
      const message = alreadyInstalled
        ? `${app.name} já está instalado na versão mais recente.`
        : ok
          ? `${app.name} instalado com sucesso.`
          : `Falha ao instalar ${app.name} (código ${res.code}).`;

      onLog(message);
      results.push({
        id: app.id,
        name: app.name,
        wingetId: app.wingetId,
        ok,
        code: res.code,
        message,
      });
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      onLog(`Erro ao instalar ${app.name}: ${msg}`);
      results.push({
        id: app.id,
        name: app.name,
        wingetId: app.wingetId,
        ok: false,
        message: msg,
      });
    }
  }

  return {
    ok: !(signal && signal.aborted) && results.every((r) => r.ok),
    results,
  };
}

/**
 * Desinstala aplicativos selecionados usando winget em modo silencioso.
 * Suporta dryRun (simulação), streaming de logs e AbortSignal.
 */
async function uninstallApps(ids, opts = {}) {
  const dryRun = Boolean(opts.dryRun);
  const onLog = typeof opts.onLog === 'function' ? opts.onLog : () => {};
  const signal = opts.signal || null;

  const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
  const results = [];

  for (const rawId of list) {
    if (signal && signal.aborted) {
      onLog('Desinstalação cancelada pelo usuário.');
      break;
    }

    const app = resolveAppEntry(rawId);
    if (!app) {
      onLog(`Aplicativo inválido ignorado: ${rawId}`);
      results.push({ id: String(rawId), ok: false, message: 'ID de aplicativo inválido.' });
      continue;
    }

    const args = [
      'uninstall',
      '--id',
      app.wingetId,
      '-e',
      '--silent',
      '--accept-source-agreements',
      '--disable-interactivity',
    ];

    if (dryRun) {
      onLog(`[Simulação] Executaria: winget ${args.join(' ')}`);
      results.push({
        id: app.id,
        name: app.name,
        wingetId: app.wingetId,
        ok: true,
        dryRun: true,
        message: 'Simulação concluída.',
      });
      continue;
    }

    onLog(`Desinstalando ${app.name} (${app.wingetId})...`);
    try {
      const wingetExe = await resolveWingetExe();
      const res = await winutil.runCommand(wingetExe, args, {
        timeoutMs: 300000,
        signal,
        onLine: (line) => {
          const clean = String(line || '').trim();
          if (clean && !/^[-\\|/]+$/.test(clean)) onLog(clean);
        },
      });

      // -1978335212 / 2316632084 = pacote não encontrado / já desinstalado
      const alreadyUninstalled = res.code === -1978335212 || res.code === 2316632084;
      const ok = res.code === 0 || alreadyUninstalled;
      const message = alreadyUninstalled
        ? `${app.name} já não está instalado neste sistema.`
        : ok
          ? `${app.name} desinstalado com sucesso.`
          : `Falha ao desinstalar ${app.name} (código ${res.code}).`;

      onLog(message);
      results.push({
        id: app.id,
        name: app.name,
        wingetId: app.wingetId,
        ok,
        code: res.code,
        message,
      });
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      onLog(`Erro ao desinstalar ${app.name}: ${msg}`);
      results.push({
        id: app.id,
        name: app.name,
        wingetId: app.wingetId,
        ok: false,
        message: msg,
      });
    }
  }

  return {
    ok: !(signal && signal.aborted) && results.every((r) => r.ok),
    results,
  };
}

/**
 * Atualiza todos os aplicativos suportados pelo winget em modo silencioso.
 * Suporta dryRun (simulação), streaming de logs e AbortSignal.
 */
async function upgradeAllApps(opts = {}) {
  const dryRun = Boolean(opts.dryRun);
  const onLog = typeof opts.onLog === 'function' ? opts.onLog : () => {};
  const signal = opts.signal || null;

  const args = [
    'upgrade',
    '--all',
    '--silent',
    '--accept-package-agreements',
    '--accept-source-agreements',
    '--disable-interactivity',
  ];

  if (dryRun) {
    const msg = `[Simulação] Executaria: winget ${args.join(' ')}`;
    onLog(msg);
    return { ok: true, output: msg };
  }

  onLog('Verificando e atualizando todos os aplicativos via winget...');
  try {
    const wingetExe = await resolveWingetExe();
    const res = await winutil.runCommand(wingetExe, args, {
      timeoutMs: 1200000,
      signal,
      onLine: (line) => {
        const clean = String(line || '').trim();
        if (clean && !/^[-\\|/]+$/.test(clean)) onLog(clean);
      },
    });

    const output = (res.stdout || res.stderr || '').trim();
    // 0 = sucesso; -1978335189 = nenhuma atualização aplicável encontrada
    const ok = res.code === 0 || res.code === -1978335189 || res.code === 2316632107;
    onLog(
      ok
        ? 'Atualização de aplicativos concluída.'
        : `Atualização finalizada com código ${res.code}.`
    );
    return { ok, output };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    onLog(`Erro ao atualizar aplicativos: ${msg}`);
    return { ok: false, output: msg };
  }
}

module.exports = {
  getCatalog,
  getInstalledWingetIds,
  installApps,
  uninstallApps,
  upgradeAllApps,
};
