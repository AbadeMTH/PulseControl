'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const winutil = require('./winutil');

// ============================================================================
// SAFETY DENYLISTS (Filesystem & Registry)
// ============================================================================

const GENERIC_TOKENS = new Set([
  'app', 'apps', 'application', 'applications',
  'game', 'games', 'gaming',
  'setup', 'installer', 'install', 'uninstall', 'uninstaller',
  'client', 'launcher', 'loader', 'manager', 'helper', 'agent', 'updater', 'update', 'updates',
  'windows', 'win32', 'win64', 'microsoft',
  'runtime', 'redistributable', 'redist', 'driver', 'drivers',
  'tool', 'tools', 'utility', 'utilities',
  'data', 'common', 'system', 'program', 'programs', 'files', 'file',
  'temp', 'tmp', 'cache', 'logs', 'config', 'settings',
  'software', 'edition', 'version', 'build', 'release', 'portable',
  'free', 'pro', 'plus', 'home', 'studio', 'server', 'service', 'core', 'base',
  'pack', 'package', 'plugin', 'extension', 'module', 'component', 'framework',
  'sdk', 'api', 'cli', 'gui', 'desktop', 'mobile', 'web', 'cloud',
]);

// Protected vendor/system/launcher folder basenames that must NEVER be deleted as a root
const PROTECTED_ROOT_NAMES = new Set([
  'windows', 'system32', 'syswow64', 'winsxs',
  'program files', 'program files (x86)', 'programdata', 'common files',
  'users', 'public', 'default', 'all users',
  'appdata', 'local', 'roaming', 'locallow', 'temp', 'packages', 'programs',
  'documents', 'my games', 'saved games', 'desktop', 'downloads', 'pictures', 'videos', 'music', 'onedrive',
  'microsoft', 'windowsapps', 'windows defender', 'windowspowershell', 'powershell',
  'pulsecontrol',
  'nvidia', 'nvidia corporation', 'amd', 'intel',
  'steam', 'steamapps', 'epic games', 'riot games', 'ubisoft', 'origin games', 'ea games', 'gog galaxy', 'xboxgames',
  'google', 'mozilla', 'apple', 'adobe', 'valve', 'electronic arts', 'rockstar games', 'blizzard', 'battle.net',
  'package cache', '$recycle.bin', 'system volume information', 'recovery', 'perflogs',
]);

const PROTECTED_REGISTRY_NAMES = new Set([
  'software', 'microsoft', 'windows', 'classes', 'policies', 'wow6432node',
  'registeredapplications', 'clients', 'odbc', 'mozilla', 'google',
  'nvidia corporation', 'nvidia', 'amd', 'intel', 'valve', 'steam',
  'pulsecontrol', 'epic games', 'riot games', 'adobe', 'apple',
  'khronos', 'vulkan', 'directx', 'dotnet', 'javasoft', 'python', 'nodejs',
]);

let cachedProtectedRoots = null;

function normalizeFsPath(p) {
  if (typeof p !== 'string' || !p.trim()) return '';
  let expanded = winutil.expandEnv(p.trim());
  expanded = expanded.replace(/^"+|"+$/g, '').trim();
  if (!expanded) return '';
  try {
    let resolved = path.resolve(expanded);
    // Keep drive root as "C:\" but strip trailing slashes for everything else
    if (resolved.length > 3) {
      resolved = resolved.replace(/[\\/]+$/, '');
    }
    return resolved;
  } catch (_) {
    return '';
  }
}

function getProtectedRoots() {
  if (cachedProtectedRoots) return cachedProtectedRoots;

  const sysDrive = (process.env.SystemDrive || 'C:').replace(/[\\/]+$/, '');
  const winDir = normalizeFsPath(process.env.SystemRoot || process.env.WINDIR || `${sysDrive}\\Windows`);
  const pf = normalizeFsPath(process.env.ProgramFiles || `${sysDrive}\\Program Files`);
  const pf86 = normalizeFsPath(process.env['ProgramFiles(x86)'] || `${sysDrive}\\Program Files (x86)`);
  const programData = normalizeFsPath(process.env.ProgramData || `${sysDrive}\\ProgramData`);
  const userProfile = normalizeFsPath(process.env.USERPROFILE || os.homedir());
  const appData = normalizeFsPath(process.env.APPDATA || path.join(userProfile, 'AppData', 'Roaming'));
  const localAppData = normalizeFsPath(process.env.LOCALAPPDATA || path.join(userProfile, 'AppData', 'Local'));
  const localLow = normalizeFsPath(path.join(userProfile, 'AppData', 'LocalLow'));
  const documents = normalizeFsPath(path.join(userProfile, 'Documents'));
  const myGames = normalizeFsPath(path.join(documents, 'My Games'));
  const savedGames = normalizeFsPath(path.join(userProfile, 'Saved Games'));
  const desktop = normalizeFsPath(path.join(userProfile, 'Desktop'));
  const downloads = normalizeFsPath(path.join(userProfile, 'Downloads'));
  const appDataRoot = normalizeFsPath(path.join(userProfile, 'AppData'));
  const usersRoot = normalizeFsPath(path.dirname(userProfile));
  const pulseDataDir = normalizeFsPath(winutil.getDataDir());
  const pulseAppDir = normalizeFsPath(path.resolve(__dirname, '..', '..'));

  // Exact protected paths (cannot delete these roots themselves)
  const exact = new Set(
    [
      `${sysDrive}\\`,
      winDir,
      pf,
      pf86,
      pf ? path.join(pf, 'Common Files') : '',
      pf86 ? path.join(pf86, 'Common Files') : '',
      programData,
      usersRoot,
      userProfile,
      appDataRoot,
      appData,
      localAppData,
      localLow,
      documents,
      myGames,
      savedGames,
      desktop,
      downloads,
      path.join(userProfile, 'Pictures'),
      path.join(userProfile, 'Videos'),
      path.join(userProfile, 'Music'),
      path.join(userProfile, 'OneDrive'),
      path.join(localAppData, 'Programs'),
      path.join(localAppData, 'Packages'),
      path.join(localAppData, 'Temp'),
      path.join(pf, 'Steam'),
      path.join(pf86, 'Steam'),
      path.join(pf, 'Steam', 'steamapps'),
      path.join(pf86, 'Steam', 'steamapps'),
      path.join(pf, 'Steam', 'steamapps', 'common'),
      path.join(pf86, 'Steam', 'steamapps', 'common'),
      path.join(pf, 'Epic Games'),
      path.join(pf86, 'Epic Games'),
      path.join(pf, 'Riot Games'),
      path.join(pf86, 'Riot Games'),
      `${sysDrive}\\Riot Games`,
      `${sysDrive}\\Games`,
    ]
      .filter(Boolean)
      .map((x) => normalizeFsPath(x).toLowerCase())
  );

  // Prefix-protected subtrees (NEVER delete anything inside these!)
  const prefixes = [
    winDir,
    pf ? path.join(pf, 'WindowsApps') : '',
    pf86 ? path.join(pf86, 'WindowsApps') : '',
    pf ? path.join(pf, 'Windows Defender') : '',
    pf ? path.join(pf, 'Microsoft') : '',
    pf86 ? path.join(pf86, 'Microsoft') : '',
    programData ? path.join(programData, 'Microsoft') : '',
    appData ? path.join(appData, 'Microsoft') : '',
    localAppData ? path.join(localAppData, 'Microsoft') : '',
    pulseDataDir,
    pulseAppDir,
  ]
    .filter(Boolean)
    .map((x) => normalizeFsPath(x).toLowerCase());

  cachedProtectedRoots = {
    sysDriveLower: sysDrive.toLowerCase(),
    exact,
    prefixes,
    userProfile,
    appData,
    localAppData,
    localLow,
    programData,
    documents,
    myGames,
    savedGames,
  };
  return cachedProtectedRoots;
}

/**
 * Retorna true se o caminho for protegido e NUNCA puder ser escaneado/removido.
 * @param {string} p
 * @returns {boolean}
 */
function isProtectedPath(p) {
  if (typeof p !== 'string' || !p.trim()) return true;
  if (/[<>|?*]/.test(p)) return true;

  const norm = normalizeFsPath(p);
  if (!norm) return true;
  if (!/^[a-zA-Z]:\\/.test(norm)) return true;

  const lower = norm.toLowerCase();

  // Drive root (e.g. C:\, D:\)
  if (/^[a-z]:\\?$/.test(lower)) return true;

  const roots = getProtectedRoots();

  // Exact match on any protected root
  if (roots.exact.has(lower)) return true;

  // Prefix match on forbidden system/PulseControl subtrees
  for (const pref of roots.prefixes) {
    if (lower === pref || lower.startsWith(`${pref}\\`)) {
      return true;
    }
  }

  // Never allow top-level folder directly on system drive (e.g. C:\Users, C:\Windows, C:\ProgramData, C:\AMD)
  const parts = lower.split('\\').filter(Boolean); // e.g. ['c:', 'program files', 'app']
  if (parts.length <= 1) return true;
  if (parts[0] === roots.sysDriveLower && parts.length === 2) return true;

  // Check basename against protected root/vendor/system names
  const baseName = parts[parts.length - 1];
  if (PROTECTED_ROOT_NAMES.has(baseName)) return true;

  // Never touch anything named steamapps or common directly
  if (baseName === 'steamapps' || baseName === 'common' || baseName === 'workshop') return true;

  // Never touch PulseControl anywhere
  if (parts.some((seg) => seg === 'pulsecontrol')) return true;

  return false;
}

/**
 * Valida se uma chave de registro é protegida e NUNCA deve ser excluída.
 * @param {string} hive
 * @param {string} subkey
 * @returns {boolean}
 */
function isProtectedRegistryKey(hive, subkey) {
  const normHive = String(hive || '').trim().toUpperCase();
  if (normHive !== 'HKCU' && normHive !== 'HKLM') return true;

  const clean = String(subkey || '').trim().replace(/^\\+|\\+$/g, '');
  if (!clean) return true;

  const parts = clean.split('\\').filter(Boolean);
  if (parts.length < 2) return true;

  const lowerParts = parts.map((s) => s.toLowerCase());
  if (lowerParts[0] !== 'software') return true;

  // Allow specific Uninstall leaf keys ONLY (depth >= 5 for normal, >= 6 for WOW6432Node)
  const lowerFull = lowerParts.join('\\');
  const isUninstallNormal = lowerFull.startsWith('software\\microsoft\\windows\\currentversion\\uninstall\\');
  const isUninstallWow = lowerFull.startsWith('software\\wow6432node\\microsoft\\windows\\currentversion\\uninstall\\');
  if (isUninstallNormal || isUninstallWow) {
    const leaf = lowerParts[lowerParts.length - 1];
    if (!leaf || leaf === 'uninstall' || PROTECTED_REGISTRY_NAMES.has(leaf)) return true;
    return false;
  }

  // Block Microsoft / Windows / Policies / Classes / PulseControl subtrees
  if (lowerParts[1] === 'microsoft' || lowerParts[1] === 'classes' || lowerParts[1] === 'policies') {
    return true;
  }
  if (lowerParts.some((s) => s === 'pulsecontrol')) return true;

  // For WOW6432Node, require at least Software\WOW6432Node\<App>
  const leafIndex = lowerParts[1] === 'wow6432node' ? 2 : 1;
  if (parts.length <= leafIndex) return true;

  const leaf = lowerParts[lowerParts.length - 1];
  if (PROTECTED_REGISTRY_NAMES.has(leaf)) return true;

  // If it's a top-level vendor key right under Software\, block protected vendors
  if (parts.length === leafIndex + 1 && PROTECTED_REGISTRY_NAMES.has(lowerParts[leafIndex])) {
    return true;
  }

  return false;
}

// ============================================================================
// APP LISTING (3 Registry Uninstall Trees)
// ============================================================================

const GAME_PATH_RE = /\\(steamapps\\common|epic games|riot games|ubisoft game launcher\\games|ea games|origin games|gog galaxy\\games|xboxgames|battle\.net|rockstar games|minecraft|roblox)\\/i;
const GAME_PUBLISHER_RE = /\b(valve|re-logic|riot games|epic games|ubisoft|electronic arts|activision|blizzard|rockstar games|bethesda|capcom|square enix|bandai namco|sega|cd projekt|larian|fromsoftware|mihoyo|hoyoverse|mojang|roblox|supergiant|team cherry|concerneda?pe|paradox interactive|2k games|take-two|bungie|digital extremes|grinding gear games|facepunch|innersloth|coffee stain|iron gate|klei|devolver|indie)\b/i;
const GAME_EXCLUDE_LAUNCHER_RE = /^(steam|epic games launcher|epic online services|riot client|riot vanguard|ubisoft connect|ea app|origin|gog galaxy|battle\.net|rockstar games launcher|rockstar games social club|xbox|microsoft visual c\+\+|directx|physx|openal|vulkan)/i;

function formatInstallDate(raw) {
  const s = String(raw || '').trim();
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s;
}

function cleanDirValue(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let s = raw.trim().replace(/^"+|"+$/g, '').trim();
  if (!s) return '';
  // Strip trailing backslash except drive root
  if (s.length > 3) s = s.replace(/[\\/]+$/, '');
  return s;
}

function resolveAppIconPath(displayIconRaw, installLocation, uninstallString) {
  const candidates = [];

  if (displayIconRaw && typeof displayIconRaw === 'string') {
    // Strip trailing icon index like ",0" or ",-101" and outer quotes
    let p = displayIconRaw.trim().replace(/,\s*-?\d+\s*$/, '').trim();
    if (p.startsWith('"')) {
      const endQ = p.indexOf('"', 1);
      p = endQ > 1 ? p.slice(1, endQ) : p.replace(/^"+|"+$/g, '');
    } else {
      p = p.replace(/^"+|"+$/g, '');
    }
    p = winutil.expandEnv(p.trim());
    if (p) candidates.push(p);
  }

  // Fallback 1: executable inside uninstallString (skip generic msiexec/cmd/powershell/rundll32)
  if (uninstallString && typeof uninstallString === 'string') {
    let u = uninstallString.trim();
    let exe = '';
    if (u.startsWith('"')) {
      const endQ = u.indexOf('"', 1);
      if (endQ > 1) exe = u.slice(1, endQ);
    } else {
      const m = u.match(/^([^\s]+?\.exe)\b/i);
      if (m) exe = m[1];
    }
    exe = winutil.expandEnv(exe.trim());
    if (exe && !/\b(msiexec|cmd|powershell|pwsh|rundll32|wscript|cscript)\.exe$/i.test(exe)) {
      candidates.push(exe);
    }
  }

  for (const c of candidates) {
    try {
      if (c && fs.existsSync(c) && fs.statSync(c).isFile()) {
        return c;
      }
    } catch {}
  }

  // Fallback 2: primary .exe inside installLocation (excluding unins*/setup*/crash*)
  if (installLocation && typeof installLocation === 'string') {
    try {
      if (fs.existsSync(installLocation) && fs.statSync(installLocation).isDirectory()) {
        const entries = fs.readdirSync(installLocation, { withFileTypes: true });
        const exes = entries
          .filter((e) => e.isFile() && /\.exe$/i.test(e.name) && !/^(unins|uninstall|setup|crash|update|helper)/i.test(e.name))
          .map((e) => path.join(installLocation, e.name));
        if (exes.length > 0) return exes[0];
      }
    } catch {}
  }

  return '';
}

function detectIsGame(entry) {
  const name = String(entry.name || '');
  if (GAME_EXCLUDE_LAUNCHER_RE.test(name)) return false;
  if (entry.isSteam) return true;
  if (entry.installLocation && GAME_PATH_RE.test(`${entry.installLocation}\\`)) return true;
  if (entry.publisher && GAME_PUBLISHER_RE.test(entry.publisher)) return true;
  return false;
}

/**
 * Lista todos os aplicativos instalados lendo as 3 árvores do Registro do Windows
 * em um único script PowerShell rápido.
 * @returns {Promise<Array<object>>}
 */
async function listInstalledApps() {
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$roots = @(
  @{ Path = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'; Hive = 'HKLM'; Base = 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall'; Scope = 'Sistema' },
  @{ Path = 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'; Hive = 'HKLM'; Base = 'SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'; Scope = 'Sistema' },
  @{ Path = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'; Hive = 'HKCU'; Base = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'; Scope = 'Usuário' }
)

$out = New-Object System.Collections.Generic.List[object]

foreach ($r in $roots) {
  $items = Get-ItemProperty -Path $r.Path -ErrorAction SilentlyContinue
  if ($null -eq $items) { continue }
  foreach ($it in $items) {
    $dn = [string]$it.DisplayName
    if ([string]::IsNullOrWhiteSpace($dn)) { continue }
    $dn = $dn.Trim()

    if ($it.SystemComponent -eq 1) { continue }
    if (-not [string]::IsNullOrWhiteSpace([string]$it.ParentKeyName)) { continue }

    $rt = [string]$it.ReleaseType
    if (-not [string]::IsNullOrWhiteSpace($rt) -and $rt -match '(Update|Hotfix|Security Update|KB\\d+)') { continue }
    if ($dn -match '^(KB\\d+|Security Update for|Update for Microsoft Windows|Hotfix for Windows)') { continue }

    $uninst = [string]$it.UninstallString
    $quiet = [string]$it.QuietUninstallString
    if ([string]::IsNullOrWhiteSpace($uninst) -and [string]::IsNullOrWhiteSpace($quiet)) { continue }

    $childName = [string]$it.PSChildName
    $estKb = 0
    try {
      if ($null -ne $it.EstimatedSize) { $estKb = [int64]$it.EstimatedSize }
    } catch {}

    $out.Add([PSCustomObject]@{
      keyName              = $childName
      name                 = $dn
      publisher            = ([string]$it.Publisher).Trim()
      version              = ([string]$it.DisplayVersion).Trim()
      installDate          = ([string]$it.InstallDate).Trim()
      estimatedSizeKb      = $estKb
      installLocation      = ([string]$it.InstallLocation).Trim()
      displayIcon          = ([string]$it.DisplayIcon).Trim()
      uninstallString      = $uninst.Trim()
      quietUninstallString = $quiet.Trim()
      windowsInstaller     = ($it.WindowsInstaller -eq 1)
      registryHive         = $r.Hive
      registrySubkey       = ($r.Base + '\\' + $childName)
      scope                = $r.Scope
    })
  }
}

if ($out.Count -eq 0) {
  '[]'
} else {
  $out | ConvertTo-Json -Depth 3 -Compress
}
`;

  const raw = await winutil.runPowerShellJson(script, { timeoutMs: 25000 });
  const list = Array.isArray(raw) ? raw : (raw ? [raw] : []);

  const dedup = new Map();

  for (const item of list) {
    if (!item || !item.name) continue;
    const name = String(item.name).trim();
    const version = String(item.version || '').trim();
    const uninstallString = String(item.uninstallString || '').trim();
    const quietUninstallString = String(item.quietUninstallString || '').trim();
    const installLocation = cleanDirValue(item.installLocation);
    const displayIconRaw = String(item.displayIcon || '').trim();
    const iconPath = resolveAppIconPath(displayIconRaw, installLocation, uninstallString);
    const estimatedSizeBytes = Number(item.estimatedSizeKb) > 0 ? Math.round(Number(item.estimatedSizeKb) * 1024) : 0;

    const isMsi = Boolean(
      item.windowsInstaller ||
      /msiexec(\.exe)?/i.test(uninstallString) ||
      /msiexec(\.exe)?/i.test(quietUninstallString)
    );
    const isSteam = Boolean(
      /^Steam App \d+$/i.test(String(item.keyName || '')) ||
      /steam:\/\/uninstall\/\d+/i.test(uninstallString)
    );

    const normalized = {
      id: `${item.registryHive}\\${item.registrySubkey}`,
      name,
      publisher: String(item.publisher || '').trim(),
      version,
      installDate: formatInstallDate(item.installDate),
      estimatedSizeBytes,
      installLocation,
      iconPath,
      uninstallString,
      quietUninstallString,
      registryHive: item.registryHive === 'HKCU' ? 'HKCU' : 'HKLM',
      registrySubkey: String(item.registrySubkey || ''),
      isMsi,
      isSteam,
      isGame: false,
      scope: item.scope === 'Usuário' ? 'Usuário' : 'Sistema',
    };
    normalized.isGame = detectIsGame(normalized);

    const dedupKey = `${name.toLowerCase()}||${version.toLowerCase()}`;
    const existing = dedup.get(dedupKey);
    if (!existing) {
      dedup.set(dedupKey, normalized);
    } else {
      // Prefer richer record (installLocation, size, quiet uninstall, 64-bit HKLM)
      const score = (x) =>
        (x.installLocation ? 4 : 0) +
        (x.estimatedSizeBytes > 0 ? 2 : 0) +
        (x.quietUninstallString ? 2 : 0) +
        (!x.registrySubkey.toLowerCase().includes('wow6432node') ? 1 : 0);
      if (score(normalized) > score(existing)) {
        dedup.set(dedupKey, normalized);
      }
    }
  }

  return Array.from(dedup.values()).sort((a, b) =>
    a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })
  );
}

// ============================================================================
// SMART TOKEN EXTRACTION & MATCHING
// ============================================================================

function normalizeToken(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[™®©]/g, '')
    .replace(/\((?:64-?bit|32-?bit|x64|x86|amd64|arm64|win64|win32|v?\d[\d._-]*)\)/gi, ' ')
    .replace(/\b(?:64-?bit|32-?bit|x64|x86|amd64|arm64|win64|win32)\b/gi, ' ')
    .replace(/\bv?\d+(?:\.\d+)+(?:[-._a-z0-9]*)?\b/gi, ' ')
    .replace(/[^a-z0-9\s\-_]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactToken(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function isValidToken(tok) {
  if (!tok) return false;
  const compact = compactToken(tok);
  if (compact.length < 4) return false;
  if (GENERIC_TOKENS.has(tok.toLowerCase()) || GENERIC_TOKENS.has(compact)) return false;
  if (PROTECTED_ROOT_NAMES.has(tok.toLowerCase()) || PROTECTED_ROOT_NAMES.has(compact)) return false;
  return true;
}

function extractSearchTokens(app) {
  const primarySet = new Set();
  const compactSet = new Set();
  const publisherSet = new Set();

  const addPrimary = (raw) => {
    const norm = normalizeToken(raw);
    if (!norm) return;
    if (isValidToken(norm)) {
      primarySet.add(norm);
      compactSet.add(compactToken(norm));
    }
    // If name has a colon or dash subtitle (e.g. "Game: Definitive Edition"), also add the main prefix
    const head = norm.split(/\s+-\s+|:\s+/)[0].trim();
    if (head && head !== norm && isValidToken(head)) {
      primarySet.add(head);
      compactSet.add(compactToken(head));
    }
  };

  if (app && app.name) {
    addPrimary(app.name);
  }

  if (app && app.installLocation) {
    const normLoc = normalizeFsPath(app.installLocation);
    if (normLoc && !isProtectedPath(normLoc)) {
      const base = path.basename(normLoc);
      if (base && isValidToken(normalizeToken(base))) {
        addPrimary(base);
      }
    }
  }

  if (app && app.publisher) {
    const pubNorm = normalizeToken(app.publisher)
      .replace(/\b(inc|llc|ltd|corp|corporation|co|gmbh|sa|s\.a\.|limited|technologies|studios|interactive|entertainment)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (pubNorm && compactToken(pubNorm).length >= 3) {
      publisherSet.add(pubNorm);
      publisherSet.add(compactToken(pubNorm));
    }
    const rawPub = String(app.publisher).trim().toLowerCase();
    if (rawPub.length >= 3) {
      publisherSet.add(rawPub);
    }
  }

  return {
    primary: Array.from(primarySet),
    compact: Array.from(compactSet),
    publishers: Array.from(publisherSet),
  };
}

function matchesAppName(entryName, tokens) {
  if (!entryName) return false;
  const normEntry = normalizeToken(entryName);
  const compEntry = compactToken(entryName);
  if (!compEntry || compEntry.length < 4) return false;
  if (PROTECTED_ROOT_NAMES.has(entryName.trim().toLowerCase())) return false;
  if (GENERIC_TOKENS.has(normEntry) || GENERIC_TOKENS.has(compEntry)) return false;

  for (const tok of tokens.primary) {
    if (normEntry === tok) return true;
    // Allow prefix match with clear separator (e.g. "terraria" matches "terraria 1.4" or "terraria_mod")
    if (tok.length >= 5 && (normEntry.startsWith(`${tok} `) || normEntry.startsWith(`${tok}_`) || normEntry.startsWith(`${tok}-`))) {
      return true;
    }
  }

  for (const comp of tokens.compact) {
    if (compEntry === comp) return true;
  }

  return false;
}

function matchesPublisher(entryName, tokens) {
  if (!entryName || !tokens.publishers.length) return false;
  const rawLower = entryName.trim().toLowerCase();
  const norm = normalizeToken(entryName);
  const comp = compactToken(entryName);
  for (const pub of tokens.publishers) {
    if (rawLower === pub || norm === pub || (comp.length >= 4 && comp === pub)) {
      return true;
    }
  }
  return false;
}

// ============================================================================
// DEEP LEFTOVER SCANNER (7 Categories, Async & Bounded)
// ============================================================================

async function pathExists(p) {
  try {
    await fs.promises.access(p);
    return true;
  } catch (_) {
    return false;
  }
}

async function measureDirBounded(dirPath, opts = {}) {
  const maxDepth = opts.maxDepth || 8;
  const maxEntries = opts.maxEntries || 8000;
  const budgetMs = opts.budgetMs || 250;
  const deadline = Date.now() + budgetMs;

  let sizeBytes = 0;
  let fileCount = 0;
  let visited = 0;
  let truncated = false;

  try {
    const rootStat = await fs.promises.lstat(dirPath);
    if (rootStat.isSymbolicLink()) return { sizeBytes: 0, fileCount: 0, truncated: false };
    if (rootStat.isFile()) return { sizeBytes: rootStat.size || 0, fileCount: 1, truncated: false };
  } catch (_) {
    return { sizeBytes: 0, fileCount: 0, truncated: false };
  }

  const stack = [{ dir: dirPath, depth: 0 }];

  while (stack.length > 0) {
    if (visited >= maxEntries || Date.now() > deadline) {
      truncated = true;
      break;
    }
    const { dir, depth } = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (_) {
      continue;
    }

    for (const ent of entries) {
      visited += 1;
      if (visited >= maxEntries || Date.now() > deadline) {
        truncated = true;
        break;
      }
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (depth < maxDepth) {
          stack.push({ dir: full, depth: depth + 1 });
        }
      } else if (ent.isFile()) {
        fileCount += 1;
        try {
          const st = await fs.promises.stat(full);
          sizeBytes += st.size || 0;
        } catch (_) {
          // ignore unreadable file
        }
      }
    }
  }

  return { sizeBytes, fileCount, truncated };
}

async function scanRootForMatches(rootDir, tokens) {
  const matches = [];
  if (!rootDir) return matches;

  let entries;
  try {
    entries = await fs.promises.readdir(rootDir, { withFileTypes: true });
  } catch (_) {
    return matches;
  }

  for (const ent of entries) {
    if (!ent.isDirectory() || ent.isSymbolicLink()) continue;
    const childPath = path.join(rootDir, ent.name);

    if (matchesAppName(ent.name, tokens)) {
      if (!isProtectedPath(childPath)) {
        matches.push(childPath);
      }
      continue;
    }

    // Nested Publisher\AppName lookup (NEVER adds bare Publisher folder!)
    if (matchesPublisher(ent.name, tokens)) {
      let subEntries;
      try {
        subEntries = await fs.promises.readdir(childPath, { withFileTypes: true });
      } catch (_) {
        continue;
      }
      for (const sub of subEntries) {
        if (!sub.isDirectory() || sub.isSymbolicLink()) continue;
        if (matchesAppName(sub.name, tokens)) {
          const nestedPath = path.join(childPath, sub.name);
          if (!isProtectedPath(nestedPath)) {
            matches.push(nestedPath);
          }
        }
      }
    }
  }

  return matches;
}

async function scanRegistryLeftovers(app, tokens, isOrphanedUninstall) {
  const results = [];
  const primaryJson = JSON.stringify(tokens.primary);
  const compactJson = JSON.stringify(tokens.compact);
  const pubJson = JSON.stringify(tokens.publishers);
  const uninstallHive = app && app.registryHive ? app.registryHive : '';
  const uninstallSubkey = app && app.registrySubkey ? app.registrySubkey : '';

  const script = `
$ErrorActionPreference = 'SilentlyContinue'
$roots = @(
  @{ PsPath = 'HKCU:\\Software'; Hive = 'HKCU'; Base = 'Software' },
  @{ PsPath = 'HKLM:\\SOFTWARE'; Hive = 'HKLM'; Base = 'SOFTWARE' },
  @{ PsPath = 'HKLM:\\SOFTWARE\\WOW6432Node'; Hive = 'HKLM'; Base = 'SOFTWARE\\WOW6432Node' }
)

$found = New-Object System.Collections.Generic.List[object]

foreach ($r in $roots) {
  $keys = Get-ChildItem -Path $r.PsPath -ErrorAction SilentlyContinue
  if ($null -eq $keys) { continue }
  foreach ($k in $keys) {
    $name = [string]$k.PSChildName
    if ([string]::IsNullOrWhiteSpace($name)) { continue }
    $found.Add([PSCustomObject]@{
      hive = $r.Hive
      base = $r.Base
      name = $name
      psPath = $k.PSPath
    })
  }
}

$uninstallExists = $false
if (${winutil.psQuote(uninstallHive)} -and ${winutil.psQuote(uninstallSubkey)}) {
  $uPath = (${winutil.psQuote(uninstallHive)} + ':\\' + ${winutil.psQuote(uninstallSubkey)})
  $uninstallExists = Test-Path -LiteralPath $uPath
}

@{
  keys = $found
  uninstallExists = $uninstallExists
} | ConvertTo-Json -Depth 3 -Compress
`;

  let parsed = null;
  try {
    parsed = await winutil.runPowerShellJson(script, { timeoutMs: 12000 });
  } catch (_) {
    return results;
  }

  const allKeys = parsed && Array.isArray(parsed.keys) ? parsed.keys : [];
  const pubCandidates = [];

  for (const k of allKeys) {
    if (!k || !k.name) continue;
    const subkey = `${k.base}\\${k.name}`;
    if (matchesAppName(k.name, tokens)) {
      if (!isProtectedRegistryKey(k.hive, subkey)) {
        results.push({
          hive: k.hive,
          subkey,
          path: `${k.hive}\\${subkey}`,
        });
      }
    } else if (matchesPublisher(k.name, tokens)) {
      pubCandidates.push(k);
    }
  }

  // Check 1 level inside matched publisher keys (e.g. HKCU\Software\Re-Logic\Terraria)
  if (pubCandidates.length > 0 && pubCandidates.length <= 6) {
    const pathsPs = pubCandidates
      .map((p) => `@{ Hive = ${winutil.psQuote(p.hive)}; Sub = ${winutil.psQuote(`${p.base}\\${p.name}`)}; PsPath = ${winutil.psQuote(`${p.hive}:\\${p.base}\\${p.name}`)} }`)
      .join(', ');
    const subScript = `
$ErrorActionPreference = 'SilentlyContinue'
$list = @(${pathsPs})
$out = New-Object System.Collections.Generic.List[object]
foreach ($item in $list) {
  $kids = Get-ChildItem -Path $item.PsPath -ErrorAction SilentlyContinue
  if ($null -eq $kids) { continue }
  foreach ($c in $kids) {
    $out.Add([PSCustomObject]@{
      hive = $item.Hive
      subkey = ($item.Sub + '\\' + $c.PSChildName)
      name = [string]$c.PSChildName
    })
  }
}
if ($out.Count -eq 0) { '[]' } else { $out | ConvertTo-Json -Depth 3 -Compress }
`;
    try {
      const subRes = await winutil.runPowerShellJson(subScript, { timeoutMs: 8000 });
      const subArr = Array.isArray(subRes) ? subRes : (subRes ? [subRes] : []);
      for (const s of subArr) {
        if (s && s.name && matchesAppName(s.name, tokens)) {
          if (!isProtectedRegistryKey(s.hive, s.subkey)) {
            results.push({
              hive: s.hive,
              subkey: s.subkey,
              path: `${s.hive}\\${s.subkey}`,
            });
          }
        }
      }
    } catch (_) {
      // ignore nested registry error
    }
  }

  // Include the app's own Uninstall key ONLY if it still exists and appears orphaned
  if (parsed && parsed.uninstallExists && isOrphanedUninstall && uninstallHive && uninstallSubkey) {
    if (!isProtectedRegistryKey(uninstallHive, uninstallSubkey)) {
      results.push({
        hive: uninstallHive,
        subkey: uninstallSubkey,
        path: `${uninstallHive}\\${uninstallSubkey}`,
      });
    }
  }

  // Suppress unused variable warnings from future-proofing
  void primaryJson;
  void compactJson;
  void pubJson;

  return results;
}

function makeItemId(kind, fullPath) {
  return `${kind}_${crypto.createHash('sha1').update(String(fullPath).toLowerCase()).digest('hex').slice(0, 10)}`;
}

/**
 * Escaneia todas as 7 categorias de resquícios (pasta de instalação, AppData Roaming/Local/LocalLow,
 * ProgramData, Saves/Documentos e Registro do Windows) com validação estrita de segurança.
 * @param {object} app
 * @returns {Promise<{ ok: boolean, appName: string, items: Array<object>, totalBytes: number }>}
 */
async function scanLeftovers(app) {
  if (!app || !app.name) {
    return { ok: false, appName: '', items: [], totalBytes: 0, error: 'Aplicativo inválido.' };
  }

  const roots = getProtectedRoots();
  const tokens = extractSearchTokens(app);
  const items = [];
  const seen = new Set();

  const addFsCandidate = async (candidatePath, kind, label, defaultChecked) => {
    const norm = normalizeFsPath(candidatePath);
    if (!norm || isProtectedPath(norm)) return;
    const key = `fs:${norm.toLowerCase()}`;
    if (seen.has(key)) return;
    if (!(await pathExists(norm))) return;
    seen.add(key);

    const stats = await measureDirBounded(norm);
    items.push({
      id: makeItemId(kind, norm),
      kind,
      label,
      path: norm,
      sizeBytes: stats.sizeBytes,
      fileCount: stats.fileCount,
      defaultChecked: Boolean(defaultChecked),
      isRegistry: false,
      hive: null,
      subkey: null,
    });
  };

  // 1. Install Location
  let installExists = false;
  if (app.installLocation) {
    const normLoc = normalizeFsPath(app.installLocation);
    if (normLoc && !isProtectedPath(normLoc) && (await pathExists(normLoc))) {
      installExists = true;
      await addFsCandidate(normLoc, 'install', 'Pasta de instalação', true);
    }
  }

  // Categories 2–6 scanned in parallel for speed (< 1s)
  const scanSpecs = [
    { dir: roots.appData, kind: 'appdata', label: 'AppData (Roaming)', defaultChecked: true },
    { dir: roots.localAppData, kind: 'localappdata', label: 'AppData (Local)', defaultChecked: true },
    { dir: roots.localLow, kind: 'locallow', label: 'AppData (LocalLow)', defaultChecked: true },
    { dir: roots.programData, kind: 'programdata', label: 'ProgramData', defaultChecked: true },
    { dir: roots.myGames, kind: 'saves', label: 'Saves / Documentos', defaultChecked: false },
    { dir: roots.savedGames, kind: 'saves', label: 'Saves / Documentos', defaultChecked: false },
    { dir: roots.documents, kind: 'saves', label: 'Saves / Documentos', defaultChecked: false },
  ];

  // Determine whether the Uninstall registry key is orphaned (installLocation gone or uninstaller exe missing)
  let isOrphanedUninstall = false;
  if (app.installLocation && !installExists) {
    isOrphanedUninstall = true;
  } else if (app.uninstallString && !app.isMsi && !app.isSteam) {
    const parsedCmd = parseUninstallCommand(app.uninstallString);
    if (parsedCmd && parsedCmd.exe && /^[a-zA-Z]:\\/.test(parsedCmd.exe)) {
      const exeExists = await pathExists(parsedCmd.exe);
      if (!exeExists) isOrphanedUninstall = true;
    }
  }

  const [fsResults, regResults] = await Promise.all([
    Promise.all(
      scanSpecs.map(async (spec) => {
        if (!tokens.primary.length) return [];
        const matchedPaths = await scanRootForMatches(spec.dir, tokens);
        return matchedPaths.map((p) => ({ path: p, ...spec }));
      })
    ),
    tokens.primary.length || isOrphanedUninstall
      ? scanRegistryLeftovers(app, tokens, isOrphanedUninstall)
      : Promise.resolve([]),
  ]);

  const flatFs = fsResults.flat();
  await Promise.all(
    flatFs.map((hit) => addFsCandidate(hit.path, hit.kind, hit.label, hit.defaultChecked))
  );

  // 7. Registry leftovers
  for (const reg of regResults) {
    const key = `reg:${reg.path.toLowerCase()}`;
    if (seen.has(key)) continue;
    if (isProtectedRegistryKey(reg.hive, reg.subkey)) continue;
    seen.add(key);

    items.push({
      id: makeItemId('registry', reg.path),
      kind: 'registry',
      label: 'Registro do Windows',
      path: reg.path,
      sizeBytes: 0,
      fileCount: 0,
      defaultChecked: true,
      isRegistry: true,
      hive: reg.hive,
      subkey: reg.subkey,
    });
  }

  // Sort: install -> appdata/local/locallow/programdata -> saves -> registry
  const order = {
    install: 1,
    appdata: 2,
    localappdata: 3,
    locallow: 4,
    programdata: 5,
    saves: 6,
    registry: 7,
  };
  items.sort((a, b) => (order[a.kind] || 99) - (order[b.kind] || 99) || b.sizeBytes - a.sizeBytes);

  const totalBytes = items.reduce((acc, it) => acc + (Number(it.sizeBytes) || 0), 0);
  return {
    ok: true,
    appName: app.name,
    items,
    totalBytes,
  };
}

// ============================================================================
// OFFICIAL UNINSTALLER EXECUTION
// ============================================================================

function splitCommandArgs(argStr) {
  const args = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < argStr.length; i++) {
    const ch = argStr[i];
    if (ch === '"') {
      inQuote = !inQuote;
    } else if (/\s/.test(ch) && !inQuote) {
      if (cur.length > 0) {
        args.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0) args.push(cur);
  return args;
}

function parseUninstallCommand(rawCmd) {
  const cmd = winutil.expandEnv(String(rawCmd || '').trim());
  if (!cmd) return null;

  // Complex shell expressions (pipes, redirects, &&) -> delegate to cmd.exe /d /c
  if (/[&|<>^]/.test(cmd)) {
    return { useCmd: true, raw: cmd };
  }

  // Quoted executable at start: "C:\Path With Spaces\unins000.exe" /SILENT
  if (cmd.startsWith('"')) {
    const endQuote = cmd.indexOf('"', 1);
    if (endQuote > 1) {
      const exe = cmd.slice(1, endQuote).trim();
      const rest = cmd.slice(endQuote + 1).trim();
      return { useCmd: false, exe, args: splitCommandArgs(rest), raw: cmd };
    }
  }

  // Unquoted executable with spaces (e.g. C:\Program Files\App\unins000.exe /S)
  const exeMatch = cmd.match(/^([a-zA-Z]:\\[^"]*?\.(?:exe|msi|bat|cmd))(?:\s+(.*))?$/i);
  if (exeMatch) {
    const exe = exeMatch[1].trim();
    const rest = (exeMatch[2] || '').trim();
    return { useCmd: false, exe, args: splitCommandArgs(rest), raw: cmd };
  }

  // Bare executable name (e.g. MsiExec.exe /I{GUID})
  const parts = splitCommandArgs(cmd);
  if (parts.length > 0) {
    return { useCmd: false, exe: parts[0], args: parts.slice(1), raw: cmd };
  }

  return { useCmd: true, raw: cmd };
}

/**
 * Executa o desinstalador oficial do aplicativo (Fase 1).
 * @param {object} app
 * @param {{ silent?: boolean, dryRun?: boolean, onLog?: (line: string, level?: string) => void, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ ok: boolean, code: number, dryRun?: boolean, error?: string }>}
 */
async function uninstallApp(app, opts = {}) {
  const { silent = false, dryRun = false, onLog, signal } = opts || {};
  const log = (msg, level = 'info') => {
    if (typeof onLog === 'function') {
      try {
        onLog(msg, level);
      } catch (_) {}
    }
  };

  if (!app || !app.name) {
    return { ok: false, code: -1, error: 'Aplicativo inválido.' };
  }

  let cmdStr = (silent && app.quietUninstallString) ? app.quietUninstallString : (app.uninstallString || app.quietUninstallString || '');
  cmdStr = String(cmdStr).trim();

  if (!cmdStr) {
    log(`Nenhum comando de desinstalação oficial registrado para "${app.name}".`, 'warn');
    return { ok: false, code: -1, error: 'Nenhum comando de desinstalação encontrado no Registro.' };
  }

  // Convert MsiExec.exe /I{GUID} -> /X{GUID}
  const isMsiCmd = /msiexec(\.exe)?/i.test(cmdStr);
  if (isMsiCmd) {
    cmdStr = cmdStr.replace(/([/-])I(\s*\{)/gi, '$1X$2');
    if (silent && !/\/q[nbfr]?/i.test(cmdStr)) {
      cmdStr += ' /qn /norestart';
    }
  }

  if (dryRun) {
    log(`[Simulação] Executaria desinstalador oficial de "${app.name}":`, 'info');
    log(`[Simulação] Comando: ${cmdStr}`, 'info');
    return { ok: true, code: 0, dryRun: true };
  }

  log(`Iniciando desinstalador oficial de "${app.name}"...`, 'info');
  log(`Comando: ${cmdStr}`, 'info');

  const parsed = parseUninstallCommand(cmdStr);
  if (!parsed) {
    return { ok: false, code: -1, error: 'Não foi possível interpretar o comando de desinstalação.' };
  }

  let res;
  const runOpts = {
    timeoutMs: 10 * 60 * 1000, // 10 min
    signal,
    onLine: (line) => {
      if (line && line.trim()) log(line.trim(), 'info');
    },
  };

  if (parsed.useCmd || /\.(bat|cmd)$/i.test(parsed.exe || '')) {
    res = await winutil.runCommand('cmd.exe', ['/d', '/c', parsed.raw], runOpts);
  } else {
    res = await winutil.runCommand(parsed.exe, parsed.args, runOpts);
  }

  if (res.aborted) {
    log('Desinstalação cancelada pelo usuário.', 'warn');
    return { ok: false, code: res.code, aborted: true, error: 'Cancelado pelo usuário.' };
  }

  // 0 = success, 3010 = success (reboot required), 1605 = already uninstalled (MSI)
  const okCodes = isMsiCmd ? new Set([0, 3010, 1605]) : new Set([0, 3010]);
  const ok = okCodes.has(res.code);

  if (ok) {
    log(`Desinstalador oficial finalizado (código ${res.code}).`, 'ok');
    return { ok: true, code: res.code, dryRun: false };
  }

  const errDetail = (res.stderr || res.stdout || `Código de saída ${res.code}`).trim().slice(0, 300);
  log(`Desinstalador retornou código ${res.code}: ${errDetail}`, 'warn');
  return { ok: false, code: res.code, dryRun: false, error: errDetail };
}

// ============================================================================
// LEFTOVER CLEANER (Phase 2 — Re-validates EVERY item through safety denylist)
// ============================================================================

async function removeFsItemWithFallback(targetPath) {
  try {
    await fs.promises.rm(targetPath, { recursive: true, force: true, maxRetries: 2, retryDelay: 150 });
    return;
  } catch (firstErr) {
    // Fallback for read-only/system attributes on Windows
    try {
      await winutil.runCommand('attrib.exe', ['-R', '-S', '-H', targetPath, '/S', '/D'], { timeoutMs: 10000 });
    } catch (_) {
      // ignore attrib failure
    }
    await fs.promises.rm(targetPath, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 });
    void firstErr;
  }
}

/**
 * Remove os resquícios selecionados (pastas e chaves de registro), revalidando
 * TODOS os itens na lista de proteção antes de qualquer exclusão.
 * @param {Array<object>} items
 * @param {{ dryRun?: boolean, onLog?: (line: string, level?: string) => void }} [opts]
 * @returns {Promise<{ ok: boolean, dryRun?: boolean, removedCount: number, failedCount: number, freedBytes: number, errors: string[] }>}
 */
async function cleanLeftovers(items, opts = {}) {
  const { dryRun = false, onLog } = opts || {};
  const log = (msg, level = 'info') => {
    if (typeof onLog === 'function') {
      try {
        onLog(msg, level);
      } catch (_) {}
    }
  };

  const list = Array.isArray(items) ? items : [];
  let removedCount = 0;
  let failedCount = 0;
  let freedBytes = 0;
  const errors = [];

  for (const item of list) {
    if (!item) continue;

    if (item.isRegistry) {
      const hive = String(item.hive || '').trim().toUpperCase();
      const subkey = String(item.subkey || '').trim().replace(/^\\+|\\+$/g, '');
      const fullKey = `${hive}\\${subkey}`;

      if (isProtectedRegistryKey(hive, subkey)) {
        const msg = `Bloqueado por segurança (chave protegida): ${fullKey}`;
        log(msg, 'warn');
        errors.push(msg);
        failedCount += 1;
        continue;
      }

      if (dryRun) {
        log(`[Simulação] Removeria chave do Registro: ${fullKey}`, 'info');
        removedCount += 1;
        continue;
      }

      const res = await winutil.runCommand('reg.exe', ['delete', fullKey, '/f'], { timeoutMs: 10000 });
      if (res.code === 0) {
        log(`Chave removida: ${fullKey}`, 'ok');
        removedCount += 1;
      } else {
        const exists = await winutil.regKeyExists(hive, subkey);
        if (!exists) {
          removedCount += 1;
        } else {
          const msg = `Falha ao remover ${fullKey}: ${(res.stderr || res.stdout || `código ${res.code}`).trim()}`;
          log(msg, 'error');
          errors.push(msg);
          failedCount += 1;
        }
      }
      continue;
    }

    // Filesystem item
    const norm = normalizeFsPath(item.path);
    if (!norm || isProtectedPath(norm)) {
      const msg = `Bloqueado por segurança (caminho protegido): ${item.path}`;
      log(msg, 'warn');
      errors.push(msg);
      failedCount += 1;
      continue;
    }

    const bytes = Number(item.sizeBytes) || 0;

    if (dryRun) {
      log(`[Simulação] Removeria pasta: ${norm} (${winutil.humanSize(bytes)})`, 'info');
      removedCount += 1;
      freedBytes += bytes;
      continue;
    }

    try {
      await removeFsItemWithFallback(norm);
      log(`Pasta removida: ${norm} (${winutil.humanSize(bytes)})`, 'ok');
      removedCount += 1;
      freedBytes += bytes;
    } catch (err) {
      const msg = `Falha ao remover ${norm}: ${err && err.message ? err.message : String(err)}`;
      log(msg, 'error');
      errors.push(msg);
      failedCount += 1;
    }
  }

  return {
    ok: failedCount === 0 || removedCount > 0,
    dryRun: Boolean(dryRun),
    removedCount,
    failedCount,
    freedBytes,
    errors,
  };
}

module.exports = {
  isProtectedPath,
  isProtectedRegistryKey,
  listInstalledApps,
  scanLeftovers,
  uninstallApp,
  cleanLeftovers,
};
