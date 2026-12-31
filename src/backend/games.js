'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const winutil = require('./winutil');
const history = require('./history');

const GPU_PREF_SUBKEY = 'Software\\Microsoft\\DirectX\\UserGpuPreferences';
const APPCOMPAT_SUBKEY = 'Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers';
const PROGRAM_DATA = process.env.ProgramData || 'C:\\ProgramData';
const PROGRAM_FILES_X86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
const EPIC_MANIFESTS_DIR = path.join(PROGRAM_DATA, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
const RIOT_INSTALLS_PATH = path.join(PROGRAM_DATA, 'Riot Games', 'RiotClientInstalls.json');

const BATTLENET_CODES = {
  prometheus: 'Pro',
  fenris: 'Fen',
  hs_beta: 'WTCG',
  wow: 'WoW',
  diablo3: 'D3',
  osi: 'OSI',
  heroes: 'Hero',
};

let gamesListCache = null;
let gamesListCacheTs = 0;
const GAMES_CACHE_TTL_MS = 15000;

function invalidateGamesCache() {
  gamesListCache = null;
  gamesListCacheTs = 0;
}

const DEFAULT_GAME_SETTINGS = Object.freeze({
  highPerfGpu: false,
  classicFullscreen: false,
  highPriority: false,
  pCoresOnly: false,
  freeRam: true,
  profileId: null,
  colorPreset: null,
});

const STEAM_SKIP_APPIDS = new Set([
  '228980',  // Steamworks Common Redistributables
  '1070560', // Steam Linux Runtime
  '1391110', // Steam Linux Runtime - Soldier
  '1628350', // Steam Linux Runtime - Sniper
  '1493710', // Proton Experimental
  '1826330', // Proton EasyAntiCheat Runtime
  '1161040', // Proton BattlEye Runtime
  '2180100', // Proton Hotfix
  '2348590', // Proton 8
  '961940',  // Proton 3.16
]);

const STEAM_SKIP_NAME_RE = /\b(redistributable|steamworks|proton|steam linux runtime|soundtrack|dedicated server|server tool|sdk|directx|vcredist|workshop tool)\b/i;

const EXE_EXCLUDE_RE = /(unins|uninstall|setup|install|redist|vcredist|dxsetup|crash|reporter|handler|updater|launcher_helper|easyanticheat|battleye|beservice|ue4prereq|ueprereq|dotnet|physx|benchmark|config|settings|editor|server|helper|cefprocess|qtwebengine|webview)/i;

// --- Persistência em %LOCALAPPDATA%\PulseControl\games.json ---

function getGamesStorePath() {
  return path.join(winutil.getDataDir(), 'games.json');
}

function loadGamesStore() {
  const filePath = getGamesStorePath();
  if (!fs.existsSync(filePath)) {
    return { customGames: [], settings: {} };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      customGames: Array.isArray(parsed && parsed.customGames) ? parsed.customGames : [],
      settings: (parsed && parsed.settings && typeof parsed.settings === 'object') ? parsed.settings : {},
    };
  } catch {
    return { customGames: [], settings: {} };
  }
}

function saveGamesStore(store) {
  const filePath = getGamesStorePath();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
    try {
      fs.renameSync(tmpPath, filePath);
    } catch {
      fs.copyFileSync(tmpPath, filePath);
      try { fs.unlinkSync(tmpPath); } catch {}
    }
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

function normalizeSettings(raw, antiCheat) {
  const merged = {
    ...DEFAULT_GAME_SETTINGS,
    ...(raw && typeof raw === 'object' ? raw : {}),
  };
  merged.highPerfGpu = Boolean(merged.highPerfGpu);
  merged.classicFullscreen = Boolean(merged.classicFullscreen);
  merged.freeRam = merged.freeRam !== undefined ? Boolean(merged.freeRam) : true;
  merged.profileId = merged.profileId ? String(merged.profileId) : null;
  const validColorPresets = ['gamer', 'sharp', 'night', 'cinema'];
  merged.colorPreset =
    merged.colorPreset && validColorPresets.includes(String(merged.colorPreset))
      ? String(merged.colorPreset)
      : null;
  // Regra crítica de segurança: nunca alterar prioridade/afinidade de jogos com anti-cheat
  if (antiCheat) {
    merged.highPriority = false;
    merged.pCoresOnly = false;
  } else {
    merged.highPriority = Boolean(merged.highPriority);
    merged.pCoresOnly = Boolean(merged.pCoresOnly);
  }
  return merged;
}

// --- Utilitários de sistema de arquivos & detecção de executável / anti-cheat ---

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function collectFilesShallow(rootDir, maxDepth = 3, maxEntries = 250) {
  const found = [];
  if (!rootDir || !fs.existsSync(rootDir)) return found;

  const queue = [{ dir: rootDir, depth: 0 }];
  while (queue.length > 0 && found.length < maxEntries) {
    const { dir, depth } = queue.shift();
    const entries = safeReaddir(dir);
    for (const ent of entries) {
      if (found.length >= maxEntries) break;
      const fullPath = path.join(dir, ent.name);
      found.push({ name: ent.name, fullPath, isDir: ent.isDirectory(), depth });
      if (ent.isDirectory() && depth < maxDepth) {
        const lower = ent.name.toLowerCase();
        if (lower !== 'node_modules' && lower !== '.git' && lower !== 'saves' && lower !== 'logs' && lower !== 'screenshots') {
          queue.push({ dir: fullPath, depth: depth + 1 });
        }
      }
    }
  }
  return found;
}

function guessMainExe(installDir, gameName = '', preScannedEntries = null) {
  if (!installDir || !fs.existsSync(installDir)) return null;
  const entries = Array.isArray(preScannedEntries)
    ? preScannedEntries
    : collectFilesShallow(installDir, 3, 300);
  const exes = entries.filter((e) => !e.isDir && /\.exe$/i.test(e.name));
  if (!exes.length) return null;

  const normGame = String(gameName || path.basename(installDir))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  const scored = [];
  for (const e of exes) {
    const lowerName = e.name.toLowerCase();
    const base = lowerName.replace(/\.exe$/, '');
    const normBase = base.replace(/[^a-z0-9]/g, '');
    let score = 0;

    if (EXE_EXCLUDE_RE.test(lowerName)) score -= 120;
    if (/win64-shipping\.exe$/i.test(lowerName)) score += 60;
    if (e.depth === 0) score += 25;
    if (normGame && normBase && (normBase === normGame || normGame.includes(normBase) || normBase.includes(normGame))) {
      score += 50;
    }

    try {
      const st = fs.statSync(e.fullPath);
      if (st.size > 5 * 1024 * 1024) score += 20;
      else if (st.size > 1 * 1024 * 1024) score += 10;
      score += Math.min(15, Math.floor(st.size / (10 * 1024 * 1024)));
    } catch {
      // ignora
    }

    scored.push({ fullPath: e.fullPath, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored[0] ? scored[0].fullPath : null;
}

/**
 * Detecta sistemas anti-cheat conhecidos inspecionando executável e pasta de instalação.
 * @param {string|null} installDir
 * @param {string|null} exePath
 * @returns {string|null}
 */
function detectAntiCheat(installDir, exePath, preScannedEntries = null) {
  const exeBase = exePath ? path.basename(exePath).toLowerCase() : '';
  const dirLower = installDir ? String(installDir).toLowerCase() : '';

  // Verificação direta pelo executável
  if (
    exeBase === 'valorant.exe' ||
    exeBase === 'valorant-win64-shipping.exe' ||
    exeBase === 'league of legends.exe' ||
    dirLower.includes('\\valorant') ||
    dirLower.includes('\\league of legends')
  ) {
    return 'Vanguard';
  }
  if (exeBase === 'cs2.exe' || exeBase === 'dota2.exe') {
    return 'VAC';
  }
  if (exeBase === 'cod.exe' || exeBase === 'cod22-cod.exe' || exeBase === 'sp22-cod.exe' || exeBase === 'iw9-cod.exe') {
    return 'Ricochet';
  }
  if (exeBase === 'deltaforceclient.exe' || exeBase === 'deltaforceclient-win64-shipping.exe') {
    return 'AntiCheatExpert';
  }
  if (exeBase === 'overwatch.exe' || exeBase === 'wow.exe' || exeBase === 'diablo iv.exe') {
    return 'Warden';
  }
  if (
    exeBase === 'start_protected_game.exe' ||
    exeBase === 'r5apex.exe' ||
    exeBase === 'fortniteclient-win64-shipping.exe' ||
    exeBase === 'thefinals.exe' ||
    /easyanticheat/i.test(exeBase)
  ) {
    return 'Easy Anti-Cheat';
  }
  if (
    exeBase === 'rainbowsix.exe' ||
    exeBase === 'tslgame.exe' ||
    /_be\.exe$/i.test(exeBase) ||
    /battleye/i.test(exeBase)
  ) {
    return 'BattlEye';
  }
  if (exeBase === 'marvel-win64-shipping.exe') {
    return 'NetEase Anti-Cheat';
  }

  // Varredura rápida da pasta do jogo (até profundidade 2), reutilizando scan prévio quando disponível
  if (Array.isArray(preScannedEntries) || (installDir && fs.existsSync(installDir))) {
    const entries = Array.isArray(preScannedEntries)
      ? preScannedEntries
      : collectFilesShallow(installDir, 2, 220);
    for (const ent of entries) {
      if (ent.depth > 2) continue;
      const n = ent.name.toLowerCase();
      if (n === 'easyanticheat' || n === 'easyanticheat_eos' || n.includes('easyanticheat') || n === 'start_protected_game.exe') {
        return 'Easy Anti-Cheat';
      }
      if (n === 'battleye' || n.includes('battleye') || n.startsWith('beservice') || n.endsWith('_be.exe')) {
        return 'BattlEye';
      }
      if (n === 'valorant.exe' || n === 'valorant-win64-shipping.exe' || n === 'vgk.sys') {
        return 'Vanguard';
      }
      if (n === 'cod.exe' || n === 'randgrid.sys') {
        return 'Ricochet';
      }
      if (n === 'deltaforceclient.exe' || n.includes('anticheatexpert') || n === 'ace-base.sys' || n === 'sguard64.exe') {
        return 'AntiCheatExpert';
      }
      if (n === 'overwatch.exe') {
        return 'Warden';
      }
    }
  }

  return null;
}

function findSteamLocalCover(steamRoot, appId) {
  if (!steamRoot || !appId) return null;
  const cacheDir = path.join(steamRoot, 'appcache', 'librarycache');
  const candidates = [
    path.join(cacheDir, `${appId}_library_600x900.jpg`),
    path.join(cacheDir, String(appId), 'library_600x900.jpg'),
    path.join(cacheDir, `${appId}_library_capsule.jpg`),
    path.join(cacheDir, String(appId), 'library_capsule.jpg'),
    path.join(cacheDir, `${appId}_header.jpg`),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return 'file:///' + candidate.replace(/\\/g, '/');
      }
    } catch {
      // ignora erro de permissão/acesso
    }
  }
  return null;
}

// --- Descoberta por loja ---

async function discoverSteamGames() {
  const results = [];
  let steamPath = null;

  try {
    const hkcu = await winutil.regGet('HKCU', 'Software\\Valve\\Steam', 'SteamPath');
    if (hkcu.exists && hkcu.value) steamPath = String(hkcu.value).replace(/\//g, '\\');
  } catch {}

  if (!steamPath) {
    try {
      const hklm = await winutil.regGet('HKLM', 'SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath');
      if (hklm.exists && hklm.value) steamPath = String(hklm.value);
    } catch {}
  }

  const defaultSteamPath = path.join(PROGRAM_FILES_X86, 'Steam');
  if (!steamPath && fs.existsSync(defaultSteamPath)) {
    steamPath = defaultSteamPath;
  }
  if (!steamPath || !fs.existsSync(steamPath)) return results;

  const libraries = new Set([path.normalize(steamPath)]);
  const vdfPath = path.join(steamPath, 'steamapps', 'libraryfolders.vdf');
  if (fs.existsSync(vdfPath)) {
    try {
      const content = fs.readFileSync(vdfPath, 'utf8');
      const pathRe = /"path"\s+"([^"]+)"/gi;
      let m;
      while ((m = pathRe.exec(content)) !== null) {
        const lib = path.normalize(m[1].replace(/\\\\/g, '\\'));
        if (fs.existsSync(lib)) libraries.add(lib);
      }
    } catch {}
  }

  for (const lib of libraries) {
    const steamapps = path.join(lib, 'steamapps');
    if (!fs.existsSync(steamapps)) continue;
    const files = safeReaddir(steamapps).filter((e) => !e.isDir && /^appmanifest_\d+\.acf$/i.test(e.name));

    for (const f of files) {
      try {
        const raw = fs.readFileSync(path.join(steamapps, f.name), 'utf8');
        const appidMatch = raw.match(/"appid"\s+"(\d+)"/i);
        const nameMatch = raw.match(/"name"\s+"([^"]+)"/i);
        const dirMatch = raw.match(/"installdir"\s+"([^"]+)"/i);
        if (!appidMatch || !nameMatch || !dirMatch) continue;

        const appid = appidMatch[1];
        const name = nameMatch[1].trim();
        const installFolder = dirMatch[1].trim();

        if (STEAM_SKIP_APPIDS.has(appid) || STEAM_SKIP_NAME_RE.test(name)) continue;

        const installDir = path.join(steamapps, 'common', installFolder);
        if (!fs.existsSync(installDir)) continue;

        const scanned = collectFilesShallow(installDir, 3, 300);
        const exePath = guessMainExe(installDir, name, scanned);
        const antiCheat = detectAntiCheat(installDir, exePath, scanned);
        const coverUrl = findSteamLocalCover(steamPath, appid);
        results.push({
          key: `steam:${appid}`,
          appId: appid,
          name,
          store: 'Steam',
          exePath,
          installDir,
          launchUri: `steam://rungameid/${appid}`,
          antiCheat,
          coverUrl,
        });
      } catch {
        // ignora manifesto corrompido
      }
    }
  }

  return results;
}

function discoverEpicGames() {
  const results = [];
  if (!fs.existsSync(EPIC_MANIFESTS_DIR)) return results;

  const files = safeReaddir(EPIC_MANIFESTS_DIR).filter((e) => !e.isDir && /\.item$/i.test(e.name));
  for (const f of files) {
    try {
      const raw = fs.readFileSync(path.join(EPIC_MANIFESTS_DIR, f.name), 'utf8');
      const item = JSON.parse(raw);
      if (!item || item.bIsIncompleteInstall) continue;
      if (item.MainGameAppName && item.AppName && item.MainGameAppName !== item.AppName) continue;

      const name = String(item.DisplayName || item.AppName || '').trim();
      const installDir = item.InstallLocation ? path.normalize(String(item.InstallLocation)) : null;
      if (!name || !installDir || !fs.existsSync(installDir)) continue;

      let exePath = null;
      let scanned = null;
      if (item.LaunchExecutable) {
        const candidate = path.join(installDir, String(item.LaunchExecutable));
        if (fs.existsSync(candidate)) exePath = candidate;
      }
      if (!exePath) {
        scanned = collectFilesShallow(installDir, 3, 300);
        exePath = guessMainExe(installDir, name, scanned);
      }

      const appIdParts = [item.CatalogNamespace, item.CatalogItemId, item.AppName].filter(Boolean);
      const launchTarget = appIdParts.length === 3 ? appIdParts.join(':') : String(item.AppName || '');
      const launchUri = launchTarget
        ? `com.epicgames.launcher://apps/${encodeURIComponent(launchTarget)}?action=launch&silent=true`
        : null;

      const antiCheat = detectAntiCheat(installDir, exePath, scanned);
      results.push({
        key: `epic:${item.AppName || name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        name,
        store: 'Epic Games',
        exePath,
        installDir,
        launchUri,
        antiCheat,
      });
    } catch {
      // ignora manifesto inválido
    }
  }

  return results;
}

async function discoverBattleNetGames() {
  const results = [];
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$paths = @(
  'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
$items = Get-ItemProperty -Path $paths -ErrorAction SilentlyContinue | Where-Object {
  $_.DisplayName -and (
    ($_.UninstallString -match 'battle\\.net|--uid=') -or
    ($_.Publisher -match 'Blizzard Entertainment' -and $_.DisplayName -ne 'Battle.net')
  )
} | Select-Object DisplayName, InstallLocation, DisplayIcon, UninstallString
@($items) | ConvertTo-Json -Depth 3 -Compress
`;
  try {
    const raw = await winutil.runPowerShellJson(ps, { timeoutMs: 10000 });
    const list = Array.isArray(raw) ? raw : (raw ? [raw] : []);
    for (const entry of list) {
      const name = String(entry.DisplayName || '').trim();
      if (!name || /^battle\.net$/i.test(name)) continue;

      const uninstallStr = String(entry.UninstallString || '');
      const uidMatch = uninstallStr.match(/--uid=([a-zA-Z0-9_-]+)/);
      const uid = uidMatch ? uidMatch[1] : null;

      const installDir = entry.InstallLocation ? path.normalize(String(entry.InstallLocation)) : null;
      if (installDir && !fs.existsSync(installDir)) continue;

      let exePath = null;
      let scanned = null;
      if (entry.DisplayIcon) {
        const iconPath = String(entry.DisplayIcon).split(',')[0].replace(/^"|"$/g, '').trim();
        if (/\.exe$/i.test(iconPath) && fs.existsSync(iconPath)) exePath = iconPath;
      }
      if (!exePath && installDir) {
        scanned = collectFilesShallow(installDir, 3, 300);
        exePath = guessMainExe(installDir, name, scanned);
      }

      const slug = (uid || name).toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const bnetCode = uid ? (BATTLENET_CODES[uid.toLowerCase()] || uid) : null;
      const antiCheat = detectAntiCheat(installDir, exePath, scanned);
      results.push({
        key: `battlenet:${slug}`,
        name,
        store: 'Battle.net',
        exePath,
        installDir,
        launchUri: bnetCode ? `battlenet://${bnetCode}` : null,
        antiCheat,
      });
    }
  } catch {
    // ignora falha na leitura do registro
  }
  return results;
}

function discoverXboxGames() {
  const results = [];
  const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const ch of letters) {
    const xboxRoot = `${ch}:\\XboxGames`;
    if (!fs.existsSync(xboxRoot)) continue;

    const dirs = safeReaddir(xboxRoot).filter((e) => e.isDirectory());
    for (const d of dirs) {
      const gameRoot = path.join(xboxRoot, d.name);
      const contentDir = fs.existsSync(path.join(gameRoot, 'Content'))
        ? path.join(gameRoot, 'Content')
        : gameRoot;

      let name = d.name;
      let exePath = null;

      const cfgPath = fs.existsSync(path.join(contentDir, 'MicrosoftGame.config'))
        ? path.join(contentDir, 'MicrosoftGame.config')
        : (fs.existsSync(path.join(gameRoot, 'MicrosoftGame.config'))
          ? path.join(gameRoot, 'MicrosoftGame.config')
          : null);

      if (cfgPath) {
        try {
          const xml = fs.readFileSync(cfgPath, 'utf8');
          const titleMatch = xml.match(/DefaultDisplayName="([^"]+)"/i);
          if (titleMatch && titleMatch[1] && !titleMatch[1].startsWith('ms-resource:')) {
            name = titleMatch[1].trim();
          }
          const exeMatch = xml.match(/<Executable\b[^>]*Name="([^"]+\.exe)"/i);
          if (exeMatch && exeMatch[1]) {
            const candidate = path.join(contentDir, exeMatch[1]);
            if (fs.existsSync(candidate)) exePath = candidate;
          }
        } catch {
          // ignora XML inválido
        }
      }

      let scanned = null;
      if (!exePath) {
        scanned = collectFilesShallow(contentDir, 3, 300);
        exePath = guessMainExe(contentDir, name, scanned);
      }
      const slug = d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const antiCheat = detectAntiCheat(contentDir, exePath, scanned);
      results.push({
        key: `xbox:${slug}`,
        name,
        store: 'Xbox',
        exePath,
        installDir: contentDir,
        launchUri: null,
        antiCheat,
      });
    }
  }
  return results;
}

async function discoverRiotGames() {
  const results = [];
  let riotClientExe = null;
  if (fs.existsSync(RIOT_INSTALLS_PATH)) {
    try {
      const data = JSON.parse(fs.readFileSync(RIOT_INSTALLS_PATH, 'utf8'));
      const candidate = data && (data.rc_live || data.rc_default || data.rc_beta);
      if (candidate && fs.existsSync(candidate)) {
        riotClientExe = candidate;
      }
    } catch {
      // ignora JSON inválido
    }
  }

  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$paths = @(
  'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
$items = Get-ItemProperty -Path $paths -ErrorAction SilentlyContinue | Where-Object {
  $_.DisplayName -and (
    ($_.Publisher -match 'Riot Games') -or
    ($_.UninstallString -match 'RiotClientServices\\.exe')
  ) -and ($_.DisplayName -notmatch '^Riot Client|^Riot Vanguard')
} | Select-Object DisplayName, InstallLocation, DisplayIcon, UninstallString
@($items) | ConvertTo-Json -Depth 3 -Compress
`;
  try {
    const raw = await winutil.runPowerShellJson(ps, { timeoutMs: 10000 });
    const list = Array.isArray(raw) ? raw : (raw ? [raw] : []);
    for (const entry of list) {
      const name = String(entry.DisplayName || '').trim();
      if (!name) continue;
      const installDir = entry.InstallLocation ? path.normalize(String(entry.InstallLocation)) : null;
      if (installDir && !fs.existsSync(installDir)) continue;

      let exePath = null;
      let scanned = null;
      if (entry.DisplayIcon) {
        const iconPath = String(entry.DisplayIcon).split(',')[0].replace(/^"|"$/g, '').trim();
        if (/\.exe$/i.test(iconPath) && fs.existsSync(iconPath)) exePath = iconPath;
      }
      if (!exePath && installDir) {
        scanned = collectFilesShallow(installDir, 3, 300);
        exePath = guessMainExe(installDir, name, scanned);
      }
      if (!exePath) exePath = riotClientExe;

      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const antiCheat = detectAntiCheat(installDir, exePath, scanned) || 'Vanguard';
      results.push({
        key: `riot:${slug}`,
        name,
        store: 'Riot Games',
        exePath,
        installDir,
        launchUri: null,
        antiCheat,
      });
    }
  } catch {
    // ignora falha
  }
  return results;
}

// --- API pública ---

/**
 * Descobre jogos instalados (Steam, Epic Games, Battle.net, Riot Games, Xbox e Personalizados) com detecção de anti-cheat e ajustes salvos.
 */
async function listGames(opts = {}) {
  const forceRefresh = Boolean(opts && opts.forceRefresh);
  const now = Date.now();
  const store = loadGamesStore();

  if (!forceRefresh && gamesListCache && (now - gamesListCacheTs) < GAMES_CACHE_TTL_MS) {
    return gamesListCache.map((g) => ({
      ...g,
      settings: normalizeSettings(store.settings[g.key], g.antiCheat),
    }));
  }

  const [steamRes, bnetRes, riotRes] = await Promise.allSettled([
    discoverSteamGames(),
    discoverBattleNetGames(),
    discoverRiotGames(),
  ]);

  const steam = steamRes.status === 'fulfilled' ? steamRes.value : [];
  const epic = discoverEpicGames();
  const bnet = bnetRes.status === 'fulfilled' ? bnetRes.value : [];
  const riot = riotRes.status === 'fulfilled' ? riotRes.value : [];
  const xbox = discoverXboxGames();

  const custom = store.customGames
    .filter((g) => g && g.key && g.exePath)
    .map((g) => {
      const installDir = g.installDir || path.dirname(g.exePath);
      const antiCheat = detectAntiCheat(installDir, g.exePath);
      return {
        key: g.key,
        name: g.name || path.basename(g.exePath, '.exe'),
        store: 'Personalizado',
        exePath: g.exePath,
        installDir,
        launchUri: null,
        antiCheat,
      };
    });

  const byKey = new Map();
  for (const game of [...steam, ...epic, ...bnet, ...riot, ...xbox, ...custom]) {
    if (!byKey.has(game.key)) {
      byKey.set(game.key, {
        ...game,
        settings: normalizeSettings(store.settings[game.key], game.antiCheat),
      });
    }
  }

  const sorted = Array.from(byKey.values()).sort((a, b) =>
    a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })
  );
  gamesListCache = sorted;
  gamesListCacheTs = Date.now();
  return sorted;
}

/**
 * Adiciona um jogo personalizado apontando para o executável (.exe).
 * @param {string} exePath
 * @param {string} [name]
 */
async function addCustomGame(exePath, name) {
  if (!exePath || typeof exePath !== 'string') {
    throw new Error('Caminho do executável inválido.');
  }
  const normalizedExe = path.resolve(exePath.trim().replace(/^"|"$/g, ''));
  if (!fs.existsSync(normalizedExe) || !/\.exe$/i.test(normalizedExe)) {
    throw new Error('Arquivo .exe não encontrado no caminho informado.');
  }

  const installDir = path.dirname(normalizedExe);
  const displayName = (name && String(name).trim()) || path.basename(normalizedExe, path.extname(normalizedExe));
  const hash = crypto.createHash('sha1').update(normalizedExe.toLowerCase()).digest('hex').slice(0, 10);
  const key = `custom:${hash}`;

  const store = loadGamesStore();
  const existingIdx = store.customGames.findIndex((g) => g.key === key);
  const record = { key, name: displayName, exePath: normalizedExe, installDir };
  if (existingIdx >= 0) {
    store.customGames[existingIdx] = record;
  } else {
    store.customGames.push(record);
  }
  saveGamesStore(store);
  invalidateGamesCache();

  const antiCheat = detectAntiCheat(installDir, normalizedExe);
  return {
    key,
    name: displayName,
    store: 'Personalizado',
    exePath: normalizedExe,
    installDir,
    launchUri: null,
    antiCheat,
    settings: normalizeSettings(store.settings[key], antiCheat),
  };
}

/**
 * Remove um jogo personalizado pelo seu key.
 * @param {string} key
 * @returns {Promise<boolean>}
 */
async function removeCustomGame(key) {
  if (!key || typeof key !== 'string') return false;
  const store = loadGamesStore();
  const before = store.customGames.length;
  store.customGames = store.customGames.filter((g) => g.key !== key);
  if (store.settings[key]) {
    delete store.settings[key];
  }
  if (store.customGames.length !== before) {
    saveGamesStore(store);
    invalidateGamesCache();
    return true;
  }
  return false;
}

/**
 * Persiste configurações por jogo e aplica ajustes seguros em nível de Windows (GPU Preferida / Tela Cheia Clássica)
 * gravando snapshots reversíveis no histórico.
 * @param {string} key
 * @param {object} config
 */
async function setGameSettings(key, config = {}) {
  if (!key || typeof key !== 'string') {
    throw new Error('Identificador de jogo inválido.');
  }

  const games = await listGames();
  const game = games.find((g) => g.key === key) || null;
  const antiCheat = game ? game.antiCheat : null;

  const store = loadGamesStore();
  const prev = normalizeSettings(store.settings[key], antiCheat);
  const next = normalizeSettings({ ...prev, ...(config || {}) }, antiCheat);

  store.settings[key] = next;
  saveGamesStore(store);

  const ops = [];
  const exePath = game && game.exePath ? game.exePath : null;

  // Ajustes seguros de registro do Windows (não modificam arquivos nem processo do jogo)
  if (exePath) {
    // 1. GPU de Alto Desempenho (DirectX UserGpuPreferences)
    if (Object.prototype.hasOwnProperty.call(config, 'highPerfGpu')) {
      try {
        const snap = await winutil.regSnapshot('HKCU', GPU_PREF_SUBKEY, exePath);
        if (next.highPerfGpu) {
          await winutil.regSet('HKCU', GPU_PREF_SUBKEY, exePath, 'REG_SZ', 'GpuPreference=2;');
          ops.push({ type: 'regRestore', snapshot: snap });
        } else if (snap.exists && String(snap.value || '').includes('GpuPreference=2')) {
          await winutil.regDelete('HKCU', GPU_PREF_SUBKEY, exePath);
          ops.push({ type: 'regRestore', snapshot: snap });
        }
      } catch {
        // não falha persistência se registro estiver bloqueado
      }
    }

    // 2. Desativar otimizações de tela cheia (DISABLEDXMAXIMIZEDWINDOWEDMODE)
    if (Object.prototype.hasOwnProperty.call(config, 'classicFullscreen')) {
      try {
        const snap = await winutil.regSnapshot('HKCU', APPCOMPAT_SUBKEY, exePath);
        const currentStr = snap.exists && snap.value ? String(snap.value) : '';
        const tokens = currentStr.split(/\s+/).filter((t) => t && t !== '~' && t !== 'DISABLEDXMAXIMIZEDWINDOWEDMODE');

        if (next.classicFullscreen) {
          tokens.push('DISABLEDXMAXIMIZEDWINDOWEDMODE');
          const newVal = `~ ${tokens.join(' ')}`;
          await winutil.regSet('HKCU', APPCOMPAT_SUBKEY, exePath, 'REG_SZ', newVal);
          ops.push({ type: 'regRestore', snapshot: snap });
        } else if (snap.exists && currentStr.includes('DISABLEDXMAXIMIZEDWINDOWEDMODE')) {
          if (tokens.length > 0) {
            await winutil.regSet('HKCU', APPCOMPAT_SUBKEY, exePath, 'REG_SZ', `~ ${tokens.join(' ')}`);
          } else {
            await winutil.regDelete('HKCU', APPCOMPAT_SUBKEY, exePath);
          }
          ops.push({ type: 'regRestore', snapshot: snap });
        }
      } catch {
        // ignora
      }
    }
  }

  if (ops.length > 0) {
    try {
      history.recordChange({
        kind: 'game',
        title: `Ajustes do jogo: ${game ? game.name : key}`,
        category: 'jogos',
        ops,
        reversible: true,
      });
    } catch {
      // ignora erro de histórico
    }
  }

  return {
    ...(game || { key }),
    settings: next,
  };
}

/**
 * Eleva a prioridade e/ou restringe afinidade para jogos SEM anti-cheat após o spawn (não bloqueante).
 */
function scheduleSafeProcessTuning(exePath, { highPriority, pCoresOnly }, log) {
  const baseName = path.basename(exePath, path.extname(exePath));
  if (!/^[a-zA-Z0-9 _.-]+$/.test(baseName)) return;

  const escaped = baseName.replace(/'/g, "''");
  const cpus = require('os').cpus() || [];
  const cpuCount = Math.max(1, cpus.length);
  const cpuModel = cpus[0] ? String(cpus[0].model || '') : '';
  // Só restringe afinidade em CPUs híbridas (Intel 12ª/13ª/14ª geração / Core Ultra) para não cortar núcleos pela metade em CPUs homogêneas
  const isHybridCpu = /intel.*(1[234]\d{2,3}|ultra\s+[579])/i.test(cpuModel) && cpuCount >= 12;
  const pCoreThreads = Math.min(16, Math.max(4, Math.floor(cpuCount / 2)));
  const affinityMask = (1 << Math.min(30, pCoreThreads)) - 1;
  const applyAffinity = Boolean(pCoresOnly && isHybridCpu);

  const ps = `
$target = '${escaped}'
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Seconds 2
  $procs = @(Get-Process -Name $target -ErrorAction SilentlyContinue)
  if ($procs.Count -gt 0) {
    foreach ($p in $procs) {
      ${highPriority ? "try { $p.PriorityClass = 'High' } catch {}" : ''}
      ${applyAffinity ? `try { $p.ProcessorAffinity = [IntPtr]${affinityMask} } catch {}` : ''}
    }
    break
  }
}
`;
  winutil.runPowerShell(ps, { timeoutMs: 50000 }).catch(() => {});
  const parts = [];
  if (highPriority) parts.push('Prioridade Alta');
  if (applyAffinity) parts.push(`Afinidade P-Cores (${pCoreThreads} threads)`);
  if (parts.length) {
    log(`${parts.join(' + ')} agendada para "${baseName}" (jogo sem anti-cheat).`);
  }
}

/**
 * Prepara o sistema e inicia o jogo respeitando estritamente proteções de anti-cheat.
 * @param {string} key
 * @param {object} [options]
 * @param {{ onLog?: (msg: string) => void }} [opts]
 * @returns {Promise<{ ok: boolean, message: string, antiCheatProtected: boolean }>}
 */
async function launchGame(key, options = {}, opts = {}) {
  const log = typeof opts.onLog === 'function' ? opts.onLog : () => {};
  const games = await listGames();
  const game = games.find((g) => g.key === key);

  if (!game) {
    return {
      ok: false,
      message: 'Jogo não encontrado na biblioteca.',
      antiCheatProtected: false,
    };
  }

  const antiCheatProtected = Boolean(game.antiCheat);
  const cfg = normalizeSettings({ ...game.settings, ...(options || {}) }, game.antiCheat);

  log(`Preparando "${game.name}" (${game.store})...`);

  // 1. Limpeza de memória RAM antes de abrir o jogo (seguro inclusive com anti-cheat)
  if (cfg.freeRam) {
    try {
      log('Liberando memória RAM antes de iniciar o jogo...');
      const memory = require('./memory');
      if (memory && typeof memory.cleanMemory === 'function') {
        const res = await memory.cleanMemory({ dryRun: false, onLog: log });
        if (res && res.freedHuman) {
          log(`Memória liberada: ${res.freedHuman}.`);
        }
      }
    } catch (err) {
      log(`Aviso: não foi possível limpar a RAM antes do lançamento (${err.message || err}).`);
    }
  }

  // 2. Aplicar perfil selecionado (opcional) antes do lançamento
  if (cfg.profileId) {
    try {
      const profiles = require('./profiles');
      const tweaksEngine = require('./tweaks-engine');
      const profile = profiles && typeof profiles.getProfileById === 'function'
        ? profiles.getProfileById(cfg.profileId)
        : null;
      if (profile && Array.isArray(profile.tweakIds) && profile.tweakIds.length > 0 && tweaksEngine && typeof tweaksEngine.applyTweaks === 'function') {
        log(`Aplicando perfil "${profile.name}" antes de iniciar...`);
        await tweaksEngine.applyTweaks(profile.tweakIds, { dryRun: false, onLog: log });
      }
    } catch (err) {
      log(`Aviso: falha ao aplicar perfil selecionado (${err.message || err}).`);
    }
  }

  // 2.5. Aplicar perfil de cores da tela do jogo (seguro inclusive com anti-cheat)
  if (cfg.colorPreset) {
    try {
      const colors = require('./colors');
      if (colors && typeof colors.applyColors === 'function') {
        log(`Aplicando perfil de cores "${cfg.colorPreset}" para o monitor...`);
        await colors.applyColors({ preset: cfg.colorPreset, persist: false });
      }
    } catch (err) {
      log(`Aviso: falha ao aplicar cores da tela (${err.message || err}).`);
    }
  }

  // 3. Lançamento do jogo via URI da loja ou executável direto
  let launched = false;
  try {
    if (game.launchUri) {
      log(`Iniciando via ${game.store} (${game.launchUri})...`);
      const child = spawn('explorer.exe', [game.launchUri], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
      launched = true;
    } else if (game.exePath && fs.existsSync(game.exePath)) {
      log(`Iniciando executável: ${game.exePath}...`);
      const child = spawn(game.exePath, [], {
        cwd: game.installDir || path.dirname(game.exePath),
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      launched = true;
    }
  } catch (err) {
    return {
      ok: false,
      message: `Falha ao iniciar "${game.name}": ${err.message || err}`,
      antiCheatProtected,
    };
  }

  if (!launched) {
    return {
      ok: false,
      message: `Executável ou atalho da loja não encontrado para "${game.name}".`,
      antiCheatProtected,
    };
  }

  // 4. Regra de segurança anti-cheat: NUNCA tocar no processo se anti-cheat for detectado
  if (antiCheatProtected) {
    log(`Proteção ativa (${game.antiCheat}): nenhuma alteração será aplicada ao processo do jogo (prioridade e afinidade bloqueadas por segurança).`);
  } else if ((cfg.highPriority || cfg.pCoresOnly) && game.exePath) {
    scheduleSafeProcessTuning(game.exePath, { highPriority: cfg.highPriority, pCoresOnly: cfg.pCoresOnly }, log);
  }

  return {
    ok: true,
    message: antiCheatProtected
      ? `"${game.name}" iniciado com modo seguro (${game.antiCheat} detectado — processo não alterado).`
      : `"${game.name}" preparado e iniciado com sucesso.`,
    antiCheatProtected,
  };
}

module.exports = {
  listGames,
  addCustomGame,
  removeCustomGame,
  setGameSettings,
  launchGame,
  detectAntiCheat,
  normalizeSettings,
};
