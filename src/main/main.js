'use strict';

const { app, BrowserWindow, ipcMain, dialog, Tray, Menu, nativeImage, globalShortcut, shell, screen } = require('electron');

// Disable GPU hardware acceleration: 2D utility UI uses 0 MB VRAM and avoids --type=gpu-process contention with games
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');

const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');

const { IPC, EVENTS } = require('../shared/ipc-contract');
const pkg = require('../../package.json');

const IS_SMOKE_TEST = process.argv.includes('--smoke-test');
const IS_TRAY_START = process.argv.includes('--tray');

// Lazy-loaded backend modules (allows clean startup and clear error reporting)
const backendCache = new Map();
function getBackend(name) {
  if (!backendCache.has(name)) {
    const modPath = path.join(__dirname, '..', 'backend', `${name}.js`);
    backendCache.set(name, require(modPath));
  }
  return backendCache.get(name);
}

// Default persisted user settings (100% local, zero accounts/telemetry)
const DEFAULT_SETTINGS = {
  dryRun: false,
  autoRestorePoint: true,
  autoCleanRam85: false,
  minimizeToTray: true,
  autostart: true,
  accentTheme: 'blue',
  theme: 'dark',
  sidebarCollapsed: false,
  defenderPromptDismissed: false,
  defenderPromptVersion: '',
};

// Default persisted Overlay de Jogo configuration (never shown on startup or smoke-test)
const DEFAULT_OVERLAY_CONFIG = {
  visible: false,
  layout: 'horizontal',
  opacity: 0.88,
  scale: 1.0,
  shortcut: 'Alt+O',
  x: 24,
  y: 24,
  dragMode: false,
  metrics: {
    cpu: true,
    cpuTemp: true,
    gpu: true,
    gpuTemp: true,
    vram: true,
    ram: true,
    net: false,
  },
};

let mainWindow = null;
let overlayWindow = null;
let clipToastWindow = null;
let clipToastTimer = null;
let tray = null;
let isQuitting = false;
let quitCleanupDone = false;
let shortcutStatus = {
  overlayOk: true,
  saveClipOk: true,
  recordClipOk: true,
  conflicts: [],
};
let currentSettings = { ...DEFAULT_SETTINGS };

function getPrimaryDisplayBoundsSafe() {
  try {
    const primary = screen.getPrimaryDisplay();
    if (primary && primary.bounds) {
      return { ...primary.bounds };
    }
  } catch {
    // ignore if screen is unavailable
  }
  return { x: 0, y: 0, width: 1920, height: 1080 };
}

function getPrimaryDisplayPhysicalBounds() {
  try {
    const primary = screen.getPrimaryDisplay();
    if (primary && primary.bounds) {
      if (typeof screen.dipToScreenRect === 'function') {
        const phys = screen.dipToScreenRect(null, primary.bounds);
        if (phys && phys.width > 0 && phys.height > 0) {
          return {
            x: Math.round(phys.x),
            y: Math.round(phys.y),
            width: Math.round(phys.width),
            height: Math.round(phys.height),
          };
        }
      }
      const sf = Number(primary.scaleFactor) || 1;
      return {
        x: Math.round(primary.bounds.x * sf),
        y: Math.round(primary.bounds.y * sf),
        width: Math.round(primary.bounds.width * sf),
        height: Math.round(primary.bounds.height * sf),
      };
    }
  } catch {
    // ignore if screen is unavailable
  }
  return { x: 0, y: 0, width: 1920, height: 1080 };
}

function getShortcutConflictsPayload() {
  return {
    overlayOk: shortcutStatus.overlayOk,
    saveClipOk: shortcutStatus.saveClipOk,
    recordClipOk: shortcutStatus.recordClipOk,
    conflicts: [...shortcutStatus.conflicts],
  };
}
let overlayConfig = { ...DEFAULT_OVERLAY_CONFIG, metrics: { ...DEFAULT_OVERLAY_CONFIG.metrics } };
let overlayTelemetryTimer = null;
let overlayMetricInFlight = false;
let overlayMoveSaveTimer = null;
let ramWatcherTimer = null;
let lastAutoRamCleanAt = 0;

function isWindowActive() {
  return !!(
    mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.isVisible() &&
    !mainWindow.isMinimized() &&
    mainWindow.isFocused()
  );
}

function isOverlayVisible() {
  return !!(
    overlayWindow &&
    !overlayWindow.isDestroyed() &&
    overlayWindow.isVisible()
  );
}

function pauseMonitorSafe() {
  if (!backendCache.has('monitor')) return;
  if (isWindowActive() || isOverlayVisible()) return;
  try {
    const mon = getBackend('monitor');
    if (typeof mon.pauseMonitoring === 'function') mon.pauseMonitoring();
  } catch {
    // ignore monitor pause errors
  }
}

function resumeMonitorSafe() {
  try {
    const mon = getBackend('monitor');
    if (typeof mon.resumeMonitoring === 'function') mon.resumeMonitoring();
  } catch {
    // ignore monitor resume errors
  }
}

function shutdownMonitorSafe() {
  if (!backendCache.has('monitor')) return;
  try {
    const mon = getBackend('monitor');
    if (typeof mon.shutdownMonitor === 'function') mon.shutdownMonitor();
  } catch {
    // ignore monitor shutdown errors
  }
}

// Active AbortController map for cancellable long-running operations
const activeTasks = new Map();
let taskSeq = 1;

// Smart in-memory TTL cache with in-flight promise deduplication (0% background CPU)
const ipcDataCache = new Map(); // key -> { value, expiresAt }
const ipcInFlight = new Map();  // key -> Promise

async function cachedFetch(key, ttlMs, fn, force = false) {
  const now = Date.now();
  if (!force) {
    const entry = ipcDataCache.get(key);
    if (entry && entry.expiresAt > now) {
      return entry.value;
    }
    if (ipcInFlight.has(key)) {
      return ipcInFlight.get(key);
    }
  }
  const promise = Promise.resolve()
    .then(() => fn())
    .then((value) => {
      if (ipcInFlight.get(key) === promise) {
        ipcDataCache.set(key, { value, expiresAt: Date.now() + ttlMs });
        ipcInFlight.delete(key);
      }
      return value;
    })
    .catch((err) => {
      if (ipcInFlight.get(key) === promise) ipcInFlight.delete(key);
      throw err;
    });
  ipcInFlight.set(key, promise);
  return promise;
}

function invalidateCache(...keys) {
  for (const k of keys) {
    ipcDataCache.delete(k);
    ipcInFlight.delete(k);
  }
}

function nextTaskId(prefix = 'task') {
  return `${prefix}-${Date.now()}-${taskSeq++}`;
}

function getDataDirSafe() {
  try {
    const winutil = getBackend('winutil');
    if (typeof winutil.getDataDir === 'function') {
      return winutil.getDataDir();
    }
  } catch {
    // fallback below
  }
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const dir = path.join(base, 'PulseControl');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getSettingsPath() {
  return path.join(getDataDirSafe(), 'settings.json');
}

function getOverlayConfigPath() {
  return path.join(getDataDirSafe(), 'overlay.json');
}

function loadOverlayConfig() {
  const base = { ...DEFAULT_OVERLAY_CONFIG, metrics: { ...DEFAULT_OVERLAY_CONFIG.metrics } };
  try {
    const filePath = getOverlayConfigPath();
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (parsed.layout === 'horizontal' || parsed.layout === 'vertical') base.layout = parsed.layout;
        if (typeof parsed.opacity === 'number' && Number.isFinite(parsed.opacity)) {
          base.opacity = Math.max(0.3, Math.min(1.0, parsed.opacity));
        }
        if (typeof parsed.scale === 'number' && Number.isFinite(parsed.scale)) {
          base.scale = Math.max(0.75, Math.min(1.4, parsed.scale));
        }
        if (typeof parsed.shortcut === 'string' && parsed.shortcut.trim()) {
          base.shortcut = parsed.shortcut.trim();
        }
        if (typeof parsed.x === 'number' && Number.isFinite(parsed.x)) base.x = Math.round(parsed.x);
        if (typeof parsed.y === 'number' && Number.isFinite(parsed.y)) base.y = Math.round(parsed.y);
        if (parsed.metrics && typeof parsed.metrics === 'object') {
          for (const key of Object.keys(DEFAULT_OVERLAY_CONFIG.metrics)) {
            if (typeof parsed.metrics[key] === 'boolean') {
              base.metrics[key] = parsed.metrics[key];
            }
          }
        }
      }
    }
  } catch {
    // use defaults
  }
  // Never start with overlay visible or in drag mode on app launch
  base.visible = false;
  base.dragMode = false;
  overlayConfig = base;
  return overlayConfig;
}

function persistOverlayConfig() {
  try {
    const filePath = getOverlayConfigPath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const toSave = {
      ...overlayConfig,
      visible: false,
      dragMode: false,
      metrics: { ...overlayConfig.metrics },
    };
    fs.writeFileSync(filePath, JSON.stringify(toSave, null, 2), 'utf8');
  } catch {
    // ignore disk errors silently
  }
}

function getOverlayStatePayload() {
  return {
    ...overlayConfig,
    visible: isOverlayVisible(),
    metrics: { ...overlayConfig.metrics },
    shortcutConflicts: getShortcutConflictsPayload(),
  };
}

function broadcastOverlayState() {
  const payload = getOverlayStatePayload();
  sendEvent(EVENTS.OVERLAY_STATE, payload);
  if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.webContents) {
    try {
      overlayWindow.webContents.send(EVENTS.OVERLAY_STATE, payload);
    } catch {
      // overlay may be closing
    }
  }
}

function computeOverlayBounds(cfg) {
  const s = Math.max(0.75, Math.min(1.4, Number(cfg.scale) || 1.0));
  const m = cfg.metrics || DEFAULT_OVERLAY_CONFIG.metrics;
  const enabledCount = Math.max(
    1,
    Object.keys(DEFAULT_OVERLAY_CONFIG.metrics).filter((k) => !!m[k]).length
  );
  const dragExtra = cfg.dragMode ? 24 : 0;
  if (cfg.layout === 'vertical') {
    return {
      width: Math.round(196 * s),
      height: Math.round(Math.min(380, Math.max(72, 24 + enabledCount * 28 + dragExtra)) * s),
    };
  }
  // Horizontal compact pill
  const baseW = Math.min(760, Math.max(220, 28 + enabledCount * 88));
  return {
    width: Math.round(baseW * s),
    height: Math.round((64 + dragExtra) * s),
  };
}

function applyOverlayWindowProps() {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  const bounds = computeOverlayBounds(overlayConfig);
  const [curX, curY] = overlayWindow.getPosition();
  const targetX = Number.isFinite(overlayConfig.x) ? Math.round(overlayConfig.x) : curX;
  const targetY = Number.isFinite(overlayConfig.y) ? Math.round(overlayConfig.y) : curY;
  let clampedX = targetX;
  let clampedY = targetY;
  try {
    const nearest = screen.getDisplayNearestPoint({ x: targetX, y: targetY });
    const wa = nearest && nearest.workArea;
    if (wa) {
      const maxX = Math.max(wa.x, wa.x + wa.width - bounds.width);
      const maxY = Math.max(wa.y, wa.y + wa.height - bounds.height);
      clampedX = Math.min(Math.max(targetX, wa.x), maxX);
      clampedY = Math.min(Math.max(targetY, wa.y), maxY);
    }
  } catch {
    // ignore display clamping errors
  }
  try {
    overlayWindow.setBounds({
      x: clampedX,
      y: clampedY,
      width: bounds.width,
      height: bounds.height,
    });
  } catch {
    // ignore bounds errors
  }
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  if (overlayConfig.dragMode) {
    overlayWindow.setIgnoreMouseEvents(false);
    overlayWindow.setFocusable(true);
  } else {
    overlayWindow.setIgnoreMouseEvents(true, { forward: false });
    overlayWindow.setFocusable(false);
  }
}

function stopOverlayTelemetryTimer() {
  if (overlayTelemetryTimer) {
    clearInterval(overlayTelemetryTimer);
    overlayTelemetryTimer = null;
  }
}

async function pushOverlayMetrics() {
  if (!isOverlayVisible()) {
    stopOverlayTelemetryTimer();
    return;
  }
  if (overlayMetricInFlight) return;
  overlayMetricInFlight = true;
  try {
    const sample = await getBackend('monitor').sampleTelemetry();
    if (isOverlayVisible() && overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.webContents) {
      if (!overlayConfig.dragMode) {
        try {
          overlayWindow.setAlwaysOnTop(true, 'screen-saver');
        } catch {
          // ignore
        }
      }
      overlayWindow.webContents.send(EVENTS.OVERLAY_METRICS, sample);
    }
  } catch {
    // ignore transient telemetry errors
  } finally {
    overlayMetricInFlight = false;
  }
}

function startOverlayTelemetryTimer() {
  stopOverlayTelemetryTimer();
  if (!isOverlayVisible()) return;
  pushOverlayMetrics();
  overlayTelemetryTimer = setInterval(() => {
    pushOverlayMetrics();
  }, 1500);
  if (overlayTelemetryTimer.unref) overlayTelemetryTimer.unref();
}

function createOverlayWindow() {
  if (IS_SMOKE_TEST) return null;
  if (overlayWindow && !overlayWindow.isDestroyed()) return overlayWindow;

  const bounds = computeOverlayBounds(overlayConfig);
  overlayWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: Number.isFinite(overlayConfig.x) ? Math.round(overlayConfig.x) : 24,
    y: Number.isFinite(overlayConfig.y) ? Math.round(overlayConfig.y) : 24,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    focusable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  overlayWindow.setMenuBarVisibility(false);
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWindow.setIgnoreMouseEvents(true, { forward: false });

  overlayWindow.on('moved', () => {
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    const [nx, ny] = overlayWindow.getPosition();
    overlayConfig.x = nx;
    overlayConfig.y = ny;
    if (overlayMoveSaveTimer) clearTimeout(overlayMoveSaveTimer);
    overlayMoveSaveTimer = setTimeout(() => {
      overlayMoveSaveTimer = null;
      persistOverlayConfig();
      broadcastOverlayState();
    }, 250);
  });

  overlayWindow.on('closed', () => {
    stopOverlayTelemetryTimer();
    overlayWindow = null;
    overlayConfig.visible = false;
    overlayConfig.dragMode = false;
    pauseMonitorSafe();
    broadcastOverlayState();
  });

  overlayWindow.webContents.once('did-finish-load', () => {
    broadcastOverlayState();
    if (isOverlayVisible()) {
      pushOverlayMetrics();
    }
  });

  const overlayPath = path.join(__dirname, '..', 'renderer', 'overlay.html');
  overlayWindow.loadFile(overlayPath);
  return overlayWindow;
}

function toggleOverlay(explicitVisible) {
  const nextVisible = typeof explicitVisible === 'boolean' ? explicitVisible : !isOverlayVisible();
  if (IS_SMOKE_TEST) {
    overlayConfig.visible = nextVisible;
    return getOverlayStatePayload();
  }

  if (nextVisible) {
    const win = createOverlayWindow();
    if (!win) return getOverlayStatePayload();
    overlayConfig.visible = true;
    applyOverlayWindowProps();
    if (overlayConfig.dragMode) {
      win.show();
    } else {
      win.showInactive();
    }
    resumeMonitorSafe();
    startOverlayTelemetryTimer();
  } else {
    overlayConfig.visible = false;
    overlayConfig.dragMode = false;
    stopOverlayTelemetryTimer();
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.setIgnoreMouseEvents(true, { forward: false });
      overlayWindow.setFocusable(false);
      overlayWindow.hide();
    }
    pauseMonitorSafe();
  }

  broadcastOverlayState();
  return getOverlayStatePayload();
}

function setOverlayDragMode(enabled) {
  overlayConfig.dragMode = !!enabled;
  if (overlayConfig.dragMode && !isOverlayVisible()) {
    return toggleOverlay(true);
  }
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    applyOverlayWindowProps();
    if (overlayConfig.dragMode && isOverlayVisible()) {
      overlayWindow.show();
      overlayWindow.focus();
    }
  }
  broadcastOverlayState();
  return getOverlayStatePayload();
}

function updateOverlayConfig(partial) {
  let shortcutChanged = false;
  let visibilityRequested = null;

  if (partial && typeof partial === 'object') {
    if (partial.layout === 'horizontal' || partial.layout === 'vertical') {
      overlayConfig.layout = partial.layout;
    }
    if (typeof partial.opacity === 'number' && Number.isFinite(partial.opacity)) {
      overlayConfig.opacity = Math.max(0.3, Math.min(1.0, partial.opacity));
    }
    if (typeof partial.scale === 'number' && Number.isFinite(partial.scale)) {
      overlayConfig.scale = Math.max(0.75, Math.min(1.4, partial.scale));
    }
    if (typeof partial.shortcut === 'string' && partial.shortcut.trim()) {
      const nextShortcut = partial.shortcut.trim();
      if (nextShortcut !== overlayConfig.shortcut) {
        overlayConfig.shortcut = nextShortcut;
        shortcutChanged = true;
      }
    }
    if (typeof partial.x === 'number' && Number.isFinite(partial.x)) {
      overlayConfig.x = Math.round(partial.x);
    }
    if (typeof partial.y === 'number' && Number.isFinite(partial.y)) {
      overlayConfig.y = Math.round(partial.y);
    }
    if (typeof partial.dragMode === 'boolean') {
      overlayConfig.dragMode = partial.dragMode;
    }
    if (typeof partial.visible === 'boolean') {
      visibilityRequested = partial.visible;
    }
    if (partial.metrics && typeof partial.metrics === 'object') {
      for (const key of Object.keys(DEFAULT_OVERLAY_CONFIG.metrics)) {
        if (typeof partial.metrics[key] === 'boolean') {
          overlayConfig.metrics[key] = partial.metrics[key];
        }
      }
    }
  }

  persistOverlayConfig();

  if (visibilityRequested !== null && visibilityRequested !== isOverlayVisible()) {
    toggleOverlay(visibilityRequested);
  } else if (overlayWindow && !overlayWindow.isDestroyed()) {
    applyOverlayWindowProps();
    broadcastOverlayState();
  } else {
    broadcastOverlayState();
  }

  if (shortcutChanged) {
    syncGlobalShortcuts();
  }

  return getOverlayStatePayload();
}

function getClipsSettingsSafe() {
  if (backendCache.has('clips')) {
    try {
      const clips = backendCache.get('clips');
      const fn = clips.getSettings || clips.getClipsSettings;
      if (typeof fn === 'function') {
        const res = fn();
        if (res && typeof res === 'object' && typeof res.then !== 'function') {
          return res;
        }
      }
    } catch {
      // fallback to reading clips.json directly
    }
  }
  try {
    const filePath = path.join(getDataDirSafe(), 'clips.json');
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore disk/parse errors
  }
  return {};
}

function destroyClipToast() {
  if (clipToastTimer) {
    clearTimeout(clipToastTimer);
    clipToastTimer = null;
  }
  if (clipToastWindow && !clipToastWindow.isDestroyed()) {
    try {
      clipToastWindow.destroy();
    } catch {
      // ignore
    }
  }
  clipToastWindow = null;
}

function showClipToast({ title = 'Clipe salvo!', sub = 'PulseControl Clips', kind = 'ok' } = {}) {
  if (IS_SMOKE_TEST) return;
  destroyClipToast();

  try {
    const bounds = getPrimaryDisplayBoundsSafe();
    const toastW = 360;
    const toastH = 84;
    const x = Math.round(bounds.x + bounds.width - toastW - 18);
    const y = Math.round(bounds.y + 18);

    clipToastWindow = new BrowserWindow({
      width: toastW,
      height: toastH,
      x,
      y,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      focusable: false,
      hasShadow: false,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    clipToastWindow.setAlwaysOnTop(true, 'screen-saver');
    clipToastWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    clipToastWindow.setIgnoreMouseEvents(true, { forward: false });

    const toastPath = path.join(__dirname, '..', 'renderer', 'clip-toast.html');
    clipToastWindow.loadFile(toastPath, {
      query: {
        title: String(title || 'Clipe salvo!'),
        sub: String(sub || 'PulseControl Clips'),
        kind: String(kind || 'ok'),
      },
    });

    clipToastWindow.once('ready-to-show', () => {
      if (clipToastWindow && !clipToastWindow.isDestroyed()) {
        clipToastWindow.showInactive();
      }
    });

    clipToastTimer = setTimeout(() => {
      destroyClipToast();
    }, 3200);
    if (clipToastTimer.unref) clipToastTimer.unref();
  } catch {
    destroyClipToast();
  }
}

function formatClipToastSub(res) {
  if (!res || typeof res !== 'object') return 'Salvo em Vídeos\\PulseControl Clips';
  const parts = [];
  if (typeof res.durationSec === 'number' && res.durationSec > 0) parts.push(`${Math.round(res.durationSec)}s`);
  if (typeof res.sizeBytes === 'number' && res.sizeBytes > 0) {
    parts.push(`${(res.sizeBytes / (1024 * 1024)).toFixed(1)} MB`);
  }
  parts.push('PulseControl Clips');
  return parts.join(' · ');
}

function syncGlobalShortcuts() {
  if (IS_SMOKE_TEST) return;
  try {
    globalShortcut.unregisterAll();
  } catch {
    // ignore unregister errors
  }

  let overlayOk = true;
  let saveClipOk = true;
  let recordClipOk = true;
  const conflicts = [];

  // 1. Overlay toggle shortcut (default Alt+O)
  const overlayAccel = (overlayConfig.shortcut || 'Alt+O').trim();
  if (overlayAccel) {
    try {
      overlayOk = !!globalShortcut.register(overlayAccel, () => {
        try {
          toggleOverlay();
        } catch {
          // ignore
        }
      });
    } catch {
      overlayOk = false;
    }
    if (!overlayOk) {
      conflicts.push({ action: 'overlay', accelerator: overlayAccel });
    }
  }

  // 2. Clips shortcuts (Save Clip default Alt+F10, Record Toggle default Alt+F9)
  const clipsCfg = getClipsSettingsSafe() || {};
  const saveClipAccel = (clipsCfg.saveShortcut || clipsCfg.clipShortcut || 'Alt+F10').trim();
  const recordAccel = (clipsCfg.recordShortcut || 'Alt+F9').trim();

  if (saveClipAccel) {
    if (saveClipAccel === overlayAccel) {
      saveClipOk = false;
      conflicts.push({ action: 'saveClip', accelerator: saveClipAccel });
    } else {
      try {
        saveClipOk = !!globalShortcut.register(saveClipAccel, async () => {
          try {
            const clips = getBackend('clips');
            const statusFn = clips.getStatus || clips.getClipsStatus;
            const status = typeof statusFn === 'function' ? await statusFn() : null;
            if (status && (status.bufferActive || status.bufferRunning || status.buffering)) {
              const res = await clips.saveClip();
              const nextStatus = typeof statusFn === 'function' ? await statusFn() : res;
              sendEvent(EVENTS.CLIPS_STATE, {
                ...(nextStatus && typeof nextStatus === 'object' ? nextStatus : {}),
                shortcutConflicts: getShortcutConflictsPayload(),
                lastAction: 'clip-saved',
                lastClip: res,
              });
              if (res && res.ok) {
                showClipToast({
                  title: 'Clipe salvo!',
                  sub: formatClipToastSub(res),
                  kind: 'ok',
                });
              }
            }
          } catch {
            // ignore shortcut errors
          }
        });
      } catch {
        saveClipOk = false;
      }
      if (!saveClipOk) {
        conflicts.push({ action: 'saveClip', accelerator: saveClipAccel });
      }
    }
  }

  if (recordAccel) {
    if (recordAccel === overlayAccel || recordAccel === saveClipAccel) {
      recordClipOk = false;
      conflicts.push({ action: 'recordClip', accelerator: recordAccel });
    } else {
      try {
        recordClipOk = !!globalShortcut.register(recordAccel, async () => {
          try {
            const clips = getBackend('clips');
            const statusFn = clips.getStatus || clips.getClipsStatus;
            const status = typeof statusFn === 'function' ? await statusFn() : null;
            if (!status || !status.ffmpegInstalled) return;
            const isRec = !!(status.recordingActive || status.recording || status.isRecording);
            if (isRec) {
              const stopFn = clips.stopRecording || clips.stopClipsRecording;
              if (typeof stopFn === 'function') await stopFn();
            } else {
              const startFn = clips.startRecording || clips.startClipsRecording;
              if (typeof startFn === 'function') {
                await startFn({
                  displayBounds: getPrimaryDisplayPhysicalBounds(),
                  onState: (st) => sendEvent(EVENTS.CLIPS_STATE, st),
                });
              }
            }
            const nextStatus = typeof statusFn === 'function' ? await statusFn() : null;
            if (nextStatus) {
              sendEvent(EVENTS.CLIPS_STATE, {
                ...nextStatus,
                shortcutConflicts: getShortcutConflictsPayload(),
                lastAction: isRec ? 'record-stopped' : 'record-started',
              });
            }
            showClipToast({
              title: isRec ? 'Gravação salva!' : 'Gravação iniciada',
              sub: isRec ? 'Arquivo salvo em PulseControl Clips' : 'Aperte o atalho novamente para parar',
              kind: isRec ? 'ok' : 'rec',
            });
          } catch {
            // ignore shortcut errors
          }
        });
      } catch {
        recordClipOk = false;
      }
      if (!recordClipOk) {
        conflicts.push({ action: 'recordClip', accelerator: recordAccel });
      }
    }
  }

  shortcutStatus = {
    overlayOk,
    saveClipOk,
    recordClipOk,
    conflicts,
  };
}

async function syncClipsAutomation({ isStartup = false } = {}) {
  if (IS_SMOKE_TEST) return;
  try {
    const clips = getBackend('clips');
    const statusFn = clips.getStatus || clips.getClipsStatus;
    const settingsFn = clips.getSettings || clips.getClipsSettings;
    const status = typeof statusFn === 'function' ? await statusFn() : null;
    const settings = typeof settingsFn === 'function' ? await settingsFn() : {};

    if (!status || !status.ffmpegInstalled) {
      if (typeof clips.stopGameWatcher === 'function') {
        try {
          clips.stopGameWatcher();
        } catch {
          // ignore
        }
      }
      return;
    }

    if (settings && settings.autoGameMode) {
      if (typeof clips.startGameWatcher === 'function') {
        clips.startGameWatcher({
          displayBounds: getPrimaryDisplayPhysicalBounds(),
          onState: (st) => sendEvent(EVENTS.CLIPS_STATE, st),
          onAutoEvent: (ev) => {
            if (!ev || typeof ev !== 'object') return;
            if (ev.type === 'game-started') {
              showClipToast({
                title: 'Clipes ativados',
                sub: `Jogo detectado: ${ev.gameName || 'Jogo'}`,
                kind: 'info',
              });
            } else if (ev.type === 'game-stopped') {
              showClipToast({
                title: 'Clipes pausados',
                sub: 'Jogo fechado — recursos liberados',
                kind: 'info',
              });
            }
          },
        });
      }
    } else if (typeof clips.stopGameWatcher === 'function') {
      try {
        clips.stopGameWatcher();
      } catch {
        // ignore
      }
    }

    if (isStartup && settings && settings.autoStartWithApp && !status.bufferActive) {
      const startFn = clips.startBuffer || clips.startClipsBuffer;
      if (typeof startFn === 'function') {
        await startFn({
          displayBounds: getPrimaryDisplayPhysicalBounds(),
          onState: (st) => sendEvent(EVENTS.CLIPS_STATE, st),
        });
        if (typeof statusFn === 'function') {
          try {
            sendEvent(EVENTS.CLIPS_STATE, await statusFn());
          } catch {
            // ignore
          }
        }
      }
    }
  } catch {
    // ignore clips automation errors so app startup / settings stay resilient
  }
}

function loadSettings() {
  try {
    const filePath = getSettingsPath();
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      currentSettings = { ...DEFAULT_SETTINGS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
    }
  } catch {
    currentSettings = { ...DEFAULT_SETTINGS };
  }
  return currentSettings;
}

function saveSettings(partial) {
  const next = { ...currentSettings };
  if (partial && typeof partial === 'object') {
    if (typeof partial.dryRun === 'boolean') next.dryRun = partial.dryRun;
    if (typeof partial.autoRestorePoint === 'boolean') next.autoRestorePoint = partial.autoRestorePoint;
    if (typeof partial.autoCleanRam85 === 'boolean') next.autoCleanRam85 = partial.autoCleanRam85;
    if (typeof partial.minimizeToTray === 'boolean') next.minimizeToTray = partial.minimizeToTray;
    if (typeof partial.autostart === 'boolean') next.autostart = partial.autostart;
    if (typeof partial.accentTheme === 'string' && ['blue', 'cyan', 'emerald', 'indigo', 'amber'].includes(partial.accentTheme)) {
      next.accentTheme = partial.accentTheme;
    }
    if (typeof partial.theme === 'string' && ['dark', 'light'].includes(partial.theme)) {
      next.theme = partial.theme;
    }
    if (typeof partial.sidebarCollapsed === 'boolean') {
      next.sidebarCollapsed = partial.sidebarCollapsed;
    }
    if (typeof partial.defenderPromptDismissed === 'boolean') {
      next.defenderPromptDismissed = partial.defenderPromptDismissed;
    }
    if (typeof partial.defenderPromptVersion === 'string' && partial.defenderPromptVersion.length <= 32) {
      next.defenderPromptVersion = partial.defenderPromptVersion.trim();
    }
  }
  currentSettings = next;
  try {
    const filePath = getSettingsPath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(currentSettings, null, 2), 'utf8');
  } catch {
    // ignore disk errors silently
  }
  syncTrayVisibility();
  syncAutoRamWatcher();
  return currentSettings;
}

function sendEvent(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
    try {
      mainWindow.webContents.send(channel, payload);
    } catch {
      // window may be closing
    }
  }
}

function createTaskContext(requestedId, prefix = 'task') {
  const taskId = requestedId || nextTaskId(prefix);
  const controller = new AbortController();
  activeTasks.set(taskId, controller);

  const sendLog = (line, level = 'info', progress = null) => {
    let text = line;
    let lvl = level;
    let prog = progress;
    if (line && typeof line === 'object') {
      text = line.line || line.message || String(line);
      lvl = line.level || level;
      prog = typeof line.progress === 'number' ? line.progress : progress;
    }
    sendEvent(EVENTS.TASK_LOG, {
      taskId,
      line: String(text ?? ''),
      level: lvl,
      progress: prog,
    });
  };

  const finish = (ok, summary = '') => {
    activeTasks.delete(taskId);
    sendEvent(EVENTS.TASK_DONE, { taskId, ok: !!ok, summary });
  };

  return { taskId, controller, signal: controller.signal, sendLog, finish };
}

// Generate a clean 16x16 cyan-emerald pulse icon PNG programmatically (zero external asset deps)
function createProgrammaticTrayIcon() {
  const width = 16;
  const height = 16;
  const raw = Buffer.alloc((width * 4 + 1) * height);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0; // filter type None
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      const dx = x - 7.5;
      const dy = y - 7.5;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= 7.2) {
        // Dark obsidian circle with cyan ring and emerald pulse center
        if (dist >= 5.2) {
          raw[px] = 6;
          raw[px + 1] = 182;
          raw[px + 2] = 212;
          raw[px + 3] = 255;
        } else if (dist <= 2.4) {
          raw[px] = 16;
          raw[px + 1] = 185;
          raw[px + 2] = 129;
          raw[px + 3] = 255;
        } else {
          raw[px] = 11;
          raw[px + 1] = 18;
          raw[px + 2] = 32;
          raw[px + 3] = 255;
        }
      } else {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
      }
    }
  }

  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) {
        c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
      }
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  }

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const png = Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);

  return nativeImage.createFromBuffer(png);
}

function getAppIcon() {
  try {
    const iconPath = path.join(__dirname, '..', 'renderer', 'icon.png');
    if (fs.existsSync(iconPath)) {
      const img = nativeImage.createFromPath(iconPath);
      if (!img.isEmpty()) return img;
    }
  } catch {
    // fallback below
  }
  return createProgrammaticTrayIcon();
}

function openMainWindowMaximized() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow({ forceShowMaximized: true });
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.maximize();
  mainWindow.focus();
}

function getTrayIcon() {
  try {
    const icoPath = path.join(__dirname, '..', '..', 'build', 'icon.ico');
    if (fs.existsSync(icoPath)) {
      const img = nativeImage.createFromPath(icoPath);
      if (!img.isEmpty()) return img;
    }
  } catch {
    // fallback below
  }
  return getAppIcon().resize({ width: 32, height: 32 });
}

function ensureTray() {
  if (tray || IS_SMOKE_TEST) return;
  try {
    tray = new Tray(getTrayIcon());
    tray.setToolTip('PulseControl — Em segundo plano (clique para abrir)');
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Abrir PulseControl (Tela Inteira)',
        click: () => {
          openMainWindowMaximized();
        },
      },
      {
        label: 'Mostrar/Ocultar Overlay',
        click: () => {
          toggleOverlay();
        },
      },
      {
        label: 'Liberar Memória RAM Agora',
        click: async () => {
          try {
            const memory = getBackend('memory');
            await memory.cleanMemory({ dryRun: false });
          } catch {
            // ignore background errors
          }
        },
      },
      { type: 'separator' },
      {
        label: 'Sair do PulseControl',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(contextMenu);
    tray.on('click', () => {
      openMainWindowMaximized();
    });
    tray.on('double-click', () => {
      openMainWindowMaximized();
    });
  } catch {
    tray = null;
  }
}

function syncTrayVisibility() {
  if (IS_SMOKE_TEST) return;
  ensureTray();
}

function syncAutoRamWatcher() {
  if (ramWatcherTimer) {
    clearInterval(ramWatcherTimer);
    ramWatcherTimer = null;
  }
  if (IS_SMOKE_TEST || !currentSettings.autoCleanRam85) return;

  const TEN_MINUTES = 10 * 60 * 1000;
  ramWatcherTimer = setInterval(async () => {
    if (!currentSettings.autoCleanRam85) return;
    if (Date.now() - lastAutoRamCleanAt < TEN_MINUTES) return;
    try {
      const total = os.totalmem();
      const usedPct = total > 0 ? ((total - os.freemem()) / total) * 100 : 0;
      if (usedPct >= 85) {
        lastAutoRamCleanAt = Date.now();
        await getBackend('memory').cleanMemory({ dryRun: false });
      }
    } catch {
      // ignore transient errors
    }
  }, 60 * 1000);
  if (ramWatcherTimer.unref) ramWatcherTimer.unref();
}

// IPC wrapper guaranteeing `{ ok: true, data }` or `{ ok: false, error }`
function handleIpc(channel, fn) {
  ipcMain.handle(channel, async (event, payload) => {
    try {
      const data = await fn(event, payload || {});
      return { ok: true, data };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? String(err.message) : String(err),
      };
    }
  });
}

function registerIpcHandlers() {
  // ---- App / Janela / Configurações ----
  handleIpc(IPC.APP_INFO, async () => {
    let admin = false;
    try {
      admin = await getBackend('winutil').isAdmin();
    } catch {
      admin = false;
    }
    return {
      name: 'PulseControl',
      version: pkg.version || '2.0.1',
      isAdmin: !!admin,
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
      node: process.versions.node,
      dataDir: getDataDirSafe(),
      localOnly: true,
      settings: currentSettings,
    };
  });

  handleIpc(IPC.APP_RELAUNCH_ADMIN, async () => {
    const winutil = getBackend('winutil');
    const targetArgs = app.isPackaged ? [] : [app.getAppPath()];
    app.releaseSingleInstanceLock();
    const res = await winutil.relaunchAsAdmin(process.execPath, targetArgs);
    if (res && res.ok) {
      isQuitting = true;
      setTimeout(() => app.quit(), 350);
    } else {
      app.requestSingleInstanceLock();
    }
    return res;
  });

  handleIpc(IPC.APP_SETTINGS_GET, async () => {
    return currentSettings;
  });

  handleIpc(IPC.APP_SETTINGS_SET, async (_e, payload) => {
    return saveSettings(payload);
  });

  handleIpc(IPC.AUTOSTART_STATUS, async (_e, payload) => {
    return await cachedFetch(
      IPC.AUTOSTART_STATUS,
      60000,
      () => getBackend('autostart').getAutostartStatus({ exePath: process.execPath }),
      !!(payload && payload.force)
    );
  });

  handleIpc(IPC.AUTOSTART_SET, async (_e, payload) => {
    const autostart = getBackend('autostart');
    const enabled = !!(payload && payload.enabled);
    const dryRun = !!(payload && payload.dryRun);
    const res = enabled
      ? await autostart.enableAutostart({ exePath: process.execPath, dryRun })
      : await autostart.disableAutostart({ dryRun });
    if (res && res.ok === false) {
      throw new Error(res.error || res.message || 'Falha ao atualizar inicialização com o Windows.');
    }
    if (dryRun) {
      return res;
    }
    invalidateCache(IPC.AUTOSTART_STATUS);
    saveSettings({ autostart: enabled });
    const status = await autostart.getAutostartStatus({ exePath: process.execPath });
    return {
      ...(res && typeof res === 'object' ? res : {}),
      ...(status && typeof status === 'object' ? status : {}),
    };
  });

  handleIpc(IPC.WIN_MINIMIZE, async () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
    return { minimized: true };
  });

  handleIpc(IPC.WIN_MAXIMIZE, async () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
      return { maximized: mainWindow.isMaximized() };
    }
    return { maximized: false };
  });

  handleIpc(IPC.WIN_CLOSE, async () => {
    if (currentSettings.minimizeToTray && mainWindow && !mainWindow.isDestroyed() && !isQuitting) {
      ensureTray();
      mainWindow.hide();
      return { hiddenToTray: true };
    }
    isQuitting = true;
    app.quit();
    return { closed: true };
  });

  handleIpc(IPC.DIALOG_PICK_EXE, async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Selecionar executável do jogo (.exe)',
      properties: ['openFile'],
      filters: [
        { name: 'Executáveis do Windows', extensions: ['exe'] },
        { name: 'Todos os arquivos', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths || !res.filePaths.length) {
      return { canceled: true, filePath: null };
    }
    return { canceled: false, filePath: res.filePaths[0] };
  });

  handleIpc(IPC.DIALOG_SAVE_FILE, async (_e, payload) => {
    const res = await dialog.showSaveDialog(mainWindow, {
      title: payload.title || 'Salvar arquivo',
      defaultPath: payload.defaultPath || 'pulsecontrol-export.json',
      filters: payload.filters || [
        { name: 'JSON', extensions: ['json'] },
        { name: 'CSV', extensions: ['csv'] },
        { name: 'Todos os arquivos', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePath) {
      return { canceled: true, filePath: null };
    }
    if (typeof payload.content === 'string') {
      fs.writeFileSync(res.filePath, payload.content, 'utf8');
    }
    return { canceled: false, filePath: res.filePath };
  });

  handleIpc(IPC.DIALOG_OPEN_FILE, async (_e, payload) => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: payload.title || 'Abrir arquivo',
      properties: ['openFile'],
      filters: payload.filters || [
        { name: 'JSON', extensions: ['json'] },
        { name: 'Todos os arquivos', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths || !res.filePaths.length) {
      return { canceled: true, filePath: null };
    }
    return { canceled: false, filePath: res.filePaths[0] };
  });

  // ---- Tweaks & Perfis ----
  handleIpc(IPC.TWEAKS_CATALOG, async () => {
    const catalog = getBackend('tweaks-catalog');
    return {
      categories: catalog.CATEGORIES || [],
      tweaks: catalog.TWEAKS || [],
      debloatLevels: catalog.DEBLOAT_LEVELS || {},
    };
  });

  handleIpc(IPC.TWEAKS_STATES, async (_e, payload) => {
    return await cachedFetch(
      IPC.TWEAKS_STATES,
      60000,
      () => getBackend('tweaks-engine').readAllStates(),
      !!(payload && payload.force)
    );
  });

  handleIpc(IPC.TWEAKS_APPLY, async (_e, payload) => {
    const engine = getBackend('tweaks-engine');
    const ids = Array.isArray(payload.ids) ? payload.ids : [];
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const createRestorePoint =
      typeof payload.createRestorePoint === 'boolean'
        ? payload.createRestorePoint
        : currentSettings.autoRestorePoint;

    const ctx = createTaskContext(payload.taskId, 'tweaks-apply');
    try {
      ctx.sendLog(
        dryRun
          ? `[Simulação] Preparando ${ids.length} ajuste(s) sem alterar o sistema...`
          : `Aplicando ${ids.length} ajuste(s) no Windows...`,
        'info',
        5
      );
      const result = await engine.applyTweaks(ids, {
        dryRun,
        createRestorePoint: dryRun ? false : createRestorePoint,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      if (!dryRun) invalidateCache(IPC.TWEAKS_STATES);
      const appliedCount = Array.isArray(result?.applied) ? result.applied.length : 0;
      const failedCount = Array.isArray(result?.failed) ? result.failed.length : 0;
      const summary = dryRun
        ? `Simulação concluída (${appliedCount} simulado(s), ${failedCount} falha(s)).`
        : `Concluído: ${appliedCount} aplicado(s), ${failedCount} falha(s).`;
      ctx.finish(!!(result && result.ok !== false), summary);
      return { ...result, taskId: ctx.taskId, dryRun };
    } catch (err) {
      if (!dryRun) invalidateCache(IPC.TWEAKS_STATES);
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  handleIpc(IPC.TWEAKS_REVERT, async (_e, payload) => {
    const engine = getBackend('tweaks-engine');
    const ids = Array.isArray(payload.ids) ? payload.ids : [];
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;

    const ctx = createTaskContext(payload.taskId, 'tweaks-revert');
    try {
      ctx.sendLog(
        dryRun ? `[Simulação] Revertendo ${ids.length} ajuste(s)...` : `Revertendo ${ids.length} ajuste(s)...`,
        'info',
        5
      );
      const result = await engine.revertTweaks(ids, {
        dryRun,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      if (!dryRun) invalidateCache(IPC.TWEAKS_STATES);
      const revertedCount = Array.isArray(result?.reverted) ? result.reverted.length : 0;
      ctx.finish(!!(result && result.ok !== false), `Reversão concluída: ${revertedCount} ajuste(s).`);
      return { ...result, taskId: ctx.taskId, dryRun };
    } catch (err) {
      if (!dryRun) invalidateCache(IPC.TWEAKS_STATES);
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  handleIpc(IPC.TWEAKS_REVERT_ALL, async (_e, payload) => {
    const engine = getBackend('tweaks-engine');
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;

    const ctx = createTaskContext(payload.taskId, 'tweaks-revert-all');
    try {
      ctx.sendLog(
        dryRun ? '[Simulação] Revertendo todas as otimizações...' : 'Revertendo todas as otimizações registradas...',
        'warn',
        5
      );
      const result = await engine.revertAll({
        dryRun,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      if (!dryRun) invalidateCache(IPC.TWEAKS_STATES);
      const revertedCount = Array.isArray(result?.reverted) ? result.reverted.length : 0;
      ctx.finish(!!(result && result.ok !== false), `${revertedCount} otimização(ões) revertida(s).`);
      return { ...result, taskId: ctx.taskId, dryRun };
    } catch (err) {
      if (!dryRun) invalidateCache(IPC.TWEAKS_STATES);
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  handleIpc(IPC.PROFILES_LIST, async () => {
    return getBackend('profiles').listProfiles();
  });

  handleIpc(IPC.PROFILES_SAVE, async (_e, payload) => {
    return getBackend('profiles').saveUserProfile(payload);
  });

  handleIpc(IPC.PROFILES_DELETE, async (_e, payload) => {
    return getBackend('profiles').deleteUserProfile(payload.id);
  });

  handleIpc(IPC.PROFILES_EXPORT, async (_e, payload) => {
    return getBackend('profiles').exportProfile(payload.id, payload.filePath);
  });

  handleIpc(IPC.PROFILES_IMPORT, async (_e, payload) => {
    return getBackend('profiles').importProfile(payload.filePath);
  });

  handleIpc(IPC.PROFILES_APPLY, async (_e, payload) => {
    const profiles = getBackend('profiles');
    const engine = getBackend('tweaks-engine');
    const profile = profiles.getProfileById(payload.id);
    if (!profile) {
      throw new Error(`Perfil "${payload.id}" não encontrado.`);
    }
    const ids = Array.isArray(profile.tweakIds) ? profile.tweakIds : [];
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const createRestorePoint =
      typeof payload.createRestorePoint === 'boolean'
        ? payload.createRestorePoint
        : currentSettings.autoRestorePoint;

    const ctx = createTaskContext(payload.taskId, 'profile-apply');
    try {
      if (profile.action === 'revert_all') {
        ctx.sendLog(
          `${dryRun ? '[Simulação] ' : ''}Restaurando alterações do histórico via perfil "${profile.name}"...`,
          'warn',
          5
        );
        const result = await engine.revertAll({
          dryRun,
          onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
          signal: ctx.signal,
        });
        if (!dryRun) invalidateCache(IPC.TWEAKS_STATES);
        const revertedCount = Array.isArray(result?.reverted) ? result.reverted.length : 0;
        ctx.finish(!!(result && result.ok !== false), `Perfil "${profile.name}" concluído (${revertedCount} revertido(s)).`);
        return { ...result, profile, taskId: ctx.taskId, dryRun };
      }

      ctx.sendLog(
        `${dryRun ? '[Simulação] ' : ''}Aplicando perfil "${profile.name}" (${ids.length} ajustes)...`,
        'info',
        5
      );
      const result = await engine.applyTweaks(ids, {
        dryRun,
        createRestorePoint: dryRun ? false : createRestorePoint,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      if (!dryRun) invalidateCache(IPC.TWEAKS_STATES);
      const appliedCount = Array.isArray(result?.applied) ? result.applied.length : 0;
      ctx.finish(!!(result && result.ok !== false), `Perfil "${profile.name}" concluído (${appliedCount} ajustes).`);
      return { ...result, profile, taskId: ctx.taskId, dryRun };
    } catch (err) {
      if (!dryRun) invalidateCache(IPC.TWEAKS_STATES);
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  // ---- Histórico & Restauração ----
  handleIpc(IPC.HISTORY_LIST, async () => {
    return getBackend('history').loadHistory();
  });

  handleIpc(IPC.HISTORY_UNDO, async (_e, payload) => {
    const history = getBackend('history');
    const engine = getBackend('tweaks-engine');
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const ctx = createTaskContext(payload.taskId, 'history-undo');
    try {
      ctx.sendLog(`Desfazendo alteração ${payload.entryId}...`, 'info', 20);
      const result = await history.undoEntry(payload.entryId, engine.runUndoOps, {
        dryRun,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
      });
      if (!dryRun) invalidateCache(IPC.TWEAKS_STATES, IPC.STARTUP_LIST, IPC.GAMES_LIST);
      ctx.finish(!!(result && result.ok), result?.ok ? `Desfeito: ${result.title || payload.entryId}` : result?.error || 'Falha ao desfazer');
      return result;
    } catch (err) {
      if (!dryRun) invalidateCache(IPC.TWEAKS_STATES, IPC.STARTUP_LIST, IPC.GAMES_LIST);
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  handleIpc(IPC.HISTORY_CLEAR, async () => {
    getBackend('history').clearHistory();
    return { cleared: true };
  });

  handleIpc(IPC.RESTORE_POINT_CREATE, async (_e, payload) => {
    const winutil = getBackend('winutil');
    const desc = payload.description || `PulseControl (${new Date().toLocaleDateString('pt-BR')})`;
    return await winutil.createRestorePoint(desc);
  });

  // ---- Memória RAM ----
  handleIpc(IPC.MEMORY_STATS, async () => {
    return await getBackend('memory').getMemoryStats();
  });

  handleIpc(IPC.MEMORY_CLEAN, async (_e, payload) => {
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    return await getBackend('memory').cleanMemory({ dryRun });
  });

  handleIpc(IPC.MEMORY_KILL_PROCESS, async (_e, payload) => {
    const target =
      Array.isArray(payload && payload.pids) && payload.pids.length
        ? payload.pids
        : Number(payload && payload.pid);
    return await getBackend('memory').killProcess(target, {
      force: !!(payload && payload.force),
    });
  });

  // ---- Limpeza de Disco ----
  handleIpc(IPC.CLEANUP_TARGETS, async () => {
    return getBackend('cleanup').getTargets();
  });

  handleIpc(IPC.CLEANUP_MEASURE, async (_e, payload) => {
    return await getBackend('cleanup').measureTargets(payload.ids);
  });

  handleIpc(IPC.CLEANUP_RUN, async (_e, payload) => {
    const cleanup = getBackend('cleanup');
    const ids = Array.isArray(payload.ids) ? payload.ids : [];
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const ctx = createTaskContext(payload.taskId, 'cleanup');
    try {
      ctx.sendLog(
        dryRun
          ? `[Simulação] Calculando limpeza de ${ids.length} alvo(s)...`
          : `Iniciando limpeza de ${ids.length} alvo(s)...`,
        'info',
        5
      );
      const result = await cleanup.runCleanup(ids, {
        dryRun,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      const freed = result?.totalFreedHuman || '0 B';
      ctx.finish(!!(result && result.ok !== false), dryRun ? `Simulação: ${freed} liberáveis.` : `Limpeza concluída: ${freed} liberados.`);
      return { ...result, taskId: ctx.taskId };
    } catch (err) {
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  // ---- Debloat Appx ----
  handleIpc(IPC.DEBLOAT_LIST, async (_e, payload) => {
    return await cachedFetch(
      IPC.DEBLOAT_LIST,
      45000,
      () => getBackend('debloat').listInstalledBloat(),
      !!(payload && payload.force)
    );
  });

  handleIpc(IPC.DEBLOAT_REMOVE, async (_e, payload) => {
    const debloat = getBackend('debloat');
    const names = Array.isArray(payload.names) ? payload.names : [];
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const ctx = createTaskContext(payload.taskId, 'debloat');
    try {
      ctx.sendLog(
        dryRun
          ? `[Simulação] Simulando remoção de ${names.length} app(s)...`
          : `Removendo ${names.length} aplicativo(s) pré-instalado(s)...`,
        'info',
        5
      );
      const result = await debloat.removeBloatApps(names, {
        dryRun,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      if (!dryRun) invalidateCache(IPC.DEBLOAT_LIST);
      const count = Array.isArray(result?.removed) ? result.removed.length : 0;
      ctx.finish(!!(result && result.ok !== false), `${count} aplicativo(s) processado(s).`);
      return { ...result, taskId: ctx.taskId };
    } catch (err) {
      if (!dryRun) invalidateCache(IPC.DEBLOAT_LIST);
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  // ---- Inicialização ----
  handleIpc(IPC.STARTUP_LIST, async (_e, payload) => {
    return await cachedFetch(
      IPC.STARTUP_LIST,
      45000,
      () => getBackend('startup').listStartupItems(),
      !!(payload && payload.force)
    );
  });

  handleIpc(IPC.STARTUP_SET, async (_e, payload) => {
    const dryRun = typeof payload?.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const res = await getBackend('startup').setStartupEnabled(payload.item, !!payload.enabled, {
      dryRun,
    });
    if (!dryRun) invalidateCache(IPC.STARTUP_LIST);
    return res;
  });

  // ---- Apps (winget) ----
  handleIpc(IPC.APPS_CATALOG, async () => {
    return getBackend('apps').getCatalog();
  });

  handleIpc(IPC.APPS_INSTALLED, async (_e, payload) => {
    return await cachedFetch(
      IPC.APPS_INSTALLED,
      45000,
      () => getBackend('apps').getInstalledWingetIds(),
      !!(payload && payload.force)
    );
  });

  handleIpc(IPC.APPS_INSTALL, async (_e, payload) => {
    const appsMod = getBackend('apps');
    const ids = Array.isArray(payload.ids) ? payload.ids : [];
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const ctx = createTaskContext(payload.taskId, 'apps-install');
    try {
      ctx.sendLog(`${dryRun ? '[Simulação] ' : ''}Instalando/atualizando ${ids.length} aplicativo(s) via winget...`, 'info', 5);
      const result = await appsMod.installApps(ids, {
        dryRun,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      if (!dryRun) invalidateCache(IPC.APPS_INSTALLED);
      ctx.finish(!!(result && result.ok !== false), `Operação winget finalizada (${ids.length} item(ns)).`);
      return { ...result, taskId: ctx.taskId };
    } catch (err) {
      if (!dryRun) invalidateCache(IPC.APPS_INSTALLED);
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  handleIpc(IPC.APPS_UNINSTALL, async (_e, payload) => {
    const appsMod = getBackend('apps');
    const ids = Array.isArray(payload.ids) ? payload.ids : [];
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const ctx = createTaskContext(payload.taskId, 'apps-uninstall');
    try {
      ctx.sendLog(`${dryRun ? '[Simulação] ' : ''}Desinstalando ${ids.length} aplicativo(s) via winget...`, 'warn', 5);
      const result = await appsMod.uninstallApps(ids, {
        dryRun,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      if (!dryRun) invalidateCache(IPC.APPS_INSTALLED);
      ctx.finish(!!(result && result.ok !== false), `Desinstalação finalizada (${ids.length} item(ns)).`);
      return { ...result, taskId: ctx.taskId };
    } catch (err) {
      if (!dryRun) invalidateCache(IPC.APPS_INSTALLED);
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  handleIpc(IPC.APPS_UPGRADE_ALL, async (_e, payload) => {
    const appsMod = getBackend('apps');
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const ctx = createTaskContext(payload.taskId, 'apps-upgrade');
    try {
      ctx.sendLog(`${dryRun ? '[Simulação] ' : ''}Verificando e atualizando aplicativos via winget...`, 'info', 10);
      const result = await appsMod.upgradeAllApps({
        dryRun,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      if (!dryRun) invalidateCache(IPC.APPS_INSTALLED);
      ctx.finish(!!(result && result.ok !== false), 'Atualização global via winget concluída.');
      return { ...result, taskId: ctx.taskId };
    } catch (err) {
      if (!dryRun) invalidateCache(IPC.APPS_INSTALLED);
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  // ---- Reparo & Manutenção ----
  handleIpc(IPC.REPAIR_LIST, async () => {
    return getBackend('repair').listRepairTasks();
  });

  handleIpc(IPC.REPAIR_RUN, async (_e, payload) => {
    const repair = getBackend('repair');
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const targetId = payload.repairTaskId || payload.taskId || payload.id;
    const ctx = createTaskContext(payload.runId || payload.streamTaskId || targetId, 'repair');
    try {
      ctx.sendLog(`${dryRun ? '[Simulação] ' : ''}Executando reparo "${targetId}"...`, 'info', 5);
      const result = await repair.runRepairTask(targetId, {
        dryRun,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      ctx.finish(
        !!(result && result.ok !== false),
        result?.rebootHint ? 'Reparo concluído (reinicialização recomendada).' : 'Reparo concluído com sucesso.'
      );
      return { ...result, taskId: ctx.taskId };
    } catch (err) {
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  // ---- Relógio e Hora (NTP.br / Cloudflare / HTTP fallback / Win32 SetSystemTime) ----
  handleIpc(IPC.CLOCK_CHECK, async () => {
    return await getBackend('clock').checkClock();
  });

  handleIpc(IPC.CLOCK_SYNC, async (_e, payload = {}) => {
    const p = payload && typeof payload === 'object' ? payload : {};
    const dryRun = typeof p.dryRun === 'boolean' ? p.dryRun : currentSettings.dryRun;
    const configureNtp = p.configureNtp !== false;
    const ctx = createTaskContext(p.taskId, 'clock-sync');
    try {
      const result = await getBackend('clock').syncClock({
        dryRun,
        configureNtp,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      const ok = !!(result && result.ok !== false);
      const summary = dryRun
        ? `Simulação concluída. Desvio atual: ${(result.beforeOffsetMs / 1000).toFixed(2)} s (${result.source}).`
        : ok
          ? `Horário corrigido via ${result.method} (${result.protocol}). Antes: ${(result.beforeOffsetMs / 1000).toFixed(2)} s → Agora: ${(result.afterOffsetMs / 1000).toFixed(2)} s.`
          : result.error || 'Não foi possível corrigir o horário.';
      ctx.finish(ok, summary);
      return { ...result, taskId: ctx.taskId, dryRun };
    } catch (err) {
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  // ---- Drivers (Inventário + Windows Update WHQL + Backup pnputil) ----
  handleIpc(IPC.DRIVERS_LIST, async (_e, payload) => {
    const force = !!(payload && payload.force);
    return await cachedFetch(
      IPC.DRIVERS_LIST,
      300000,
      () => getBackend('drivers').listDrivers(),
      force
    );
  });

  handleIpc(IPC.DRIVERS_CHECK_UPDATES, async () => {
    return await getBackend('drivers').checkDriverUpdates();
  });

  handleIpc(IPC.DRIVERS_INSTALL_UPDATES, async (_e, payload) => {
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const createRestorePoint =
      typeof payload.createRestorePoint === 'boolean'
        ? payload.createRestorePoint
        : currentSettings.autoRestorePoint;
    const ctx = createTaskContext(payload.taskId, 'drivers-install');
    try {
      const result = await getBackend('drivers').installDriverUpdates(payload.updateIds || [], {
        dryRun,
        createRestorePoint,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      if (!dryRun) invalidateCache(IPC.DRIVERS_LIST);
      ctx.finish(
        !!(result && result.ok !== false),
        result?.rebootRequired
          ? 'Drivers instalados! Reinicialização recomendada para ativar os novos drivers.'
          : result?.message || 'Atualização de drivers concluída com sucesso.'
      );
      return { ...result, taskId: ctx.taskId, dryRun };
    } catch (err) {
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  handleIpc(IPC.DRIVERS_BACKUP, async (_e, payload) => {
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const ctx = createTaskContext(payload.taskId, 'drivers-backup');
    try {
      const result = await getBackend('drivers').backupDrivers({
        destDir: payload.destDir,
        dryRun,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      ctx.finish(
        !!(result && result.ok !== false),
        dryRun ? 'Simulação de backup concluída.' : `Backup salvo em ${result.destDir}`
      );
      return { ...result, taskId: ctx.taskId, dryRun };
    } catch (err) {
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  // ---- Atualizações do PulseControl (GitHub Releases público, zero credenciais, SHA-256) ----
  handleIpc(IPC.UPDATER_CONFIG, async () => {
    return getBackend('updater').getUpdaterConfig();
  });

  handleIpc(IPC.UPDATER_CHECK, async () => {
    return await getBackend('updater').checkForUpdates();
  });

  handleIpc(IPC.UPDATER_DOWNLOAD, async (_e, payload) => {
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const ctx = createTaskContext(payload.taskId, 'updater-download');
    try {
      const result = await getBackend('updater').downloadUpdate({
        dryRun,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      ctx.finish(
        !!(result && result.ok !== false),
        result?.downloaded
          ? `Download da v${result.latestVersion} concluído e validado!`
          : 'PulseControl já está atualizado.'
      );
      return { ...result, taskId: ctx.taskId, dryRun };
    } catch (err) {
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  handleIpc(IPC.UPDATER_APPLY_SILENT, async (_e, payload) => {
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const result = getBackend('updater').applyDownloadedUpdate({
      ...payload,
      dryRun,
      exePath: app.getPath('exe'),
      parentPid: process.pid,
    });
    if (result && result.shouldQuit && !dryRun) {
      setTimeout(() => {
        isQuitting = true;
        app.quit();
      }, 300);
    }
    return result;
  });

  handleIpc(IPC.UPDATER_CONSUME_PATCH_NOTES, async () => {
    return getBackend('updater').consumePendingPatchNotes();
  });

  handleIpc(IPC.UPDATER_INSTALL, async (_e, payload) => {
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const ctx = createTaskContext(payload.taskId, 'updater-install');
    try {
      const result = await getBackend('updater').downloadAndInstallUpdate({
        dryRun,
        exePath: app.getPath('exe'),
        parentPid: process.pid,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      ctx.finish(
        !!(result && result.ok !== false),
        result?.shouldQuit
          ? `Instalando v${result.latestVersion} silenciosamente em segundo plano...`
          : dryRun
            ? 'Simulação de atualização concluída.'
            : 'PulseControl já está atualizado.'
      );
      if (result && result.shouldQuit && !dryRun) {
        setTimeout(() => {
          isQuitting = true;
          app.quit();
        }, 400);
      }
      return { ...result, taskId: ctx.taskId, dryRun };
    } catch (err) {
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  // ---- Hardware, Check-up, Monitor & Display ----
  handleIpc(IPC.SYSINFO_QUICK || 'sysinfo:quick', async () => {
    const displays = screen.getAllDisplays();
    return getBackend('sysinfo').getQuickSystemInfo(displays);
  });

  handleIpc(IPC.SYSINFO_GET, async (_e, payload) => {
    return await cachedFetch(
      IPC.SYSINFO_GET,
      600000,
      () => getBackend('sysinfo').getSystemInfo(),
      !!(payload && payload.force)
    );
  });

  // ---- Cores da Tela ----
  handleIpc(IPC.COLORS_GET, async () => {
    const colorsMod = getBackend('colors');
    const fn = colorsMod.getColors || colorsMod.getCurrentColors;
    return await fn();
  });

  handleIpc(IPC.COLORS_APPLY, async (_e, payload) => {
    const colorsMod = getBackend('colors');
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    return await colorsMod.applyColors({ ...(payload || {}), dryRun });
  });

  handleIpc(IPC.COLORS_RESET, async (_e, payload) => {
    const colorsMod = getBackend('colors');
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    return await colorsMod.resetColors({ ...(payload || {}), dryRun });
  });

  // ---- Windows Defender & Dispositivos de Entrada ----
  handleIpc(IPC.DEFENDER_STATUS, async (_e, payload) => {
    const defenderMod = getBackend('defender');
    const appPath = app.isPackaged ? path.dirname(process.execPath) : app.getAppPath();
    return await cachedFetch(
      IPC.DEFENDER_STATUS,
      60000,
      () => defenderMod.getDefenderStatus({ appPath, dataDir: getDataDirSafe() }),
      !!(payload && payload.force)
    );
  });

  handleIpc(IPC.DEFENDER_ALLOW, async (_e, payload) => {
    const defenderMod = getBackend('defender');
    const appPath = app.isPackaged ? path.dirname(process.execPath) : app.getAppPath();
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const fn = defenderMod.allowAppInDefender || defenderMod.addDefenderExclusion;
    const res = await fn({ ...(payload || {}), appPath, dataDir: getDataDirSafe(), dryRun });
    if (!dryRun) invalidateCache(IPC.DEFENDER_STATUS);
    return res;
  });

  handleIpc(IPC.DEFENDER_REMOVE, async (_e, payload) => {
    const defenderMod = getBackend('defender');
    const appPath = app.isPackaged ? path.dirname(process.execPath) : app.getAppPath();
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const fn = defenderMod.removeAppExclusion || defenderMod.removeDefenderExclusion;
    const res = await fn({ ...(payload || {}), appPath, dataDir: getDataDirSafe(), dryRun });
    if (!dryRun) invalidateCache(IPC.DEFENDER_STATUS);
    return res;
  });

  handleIpc(IPC.DEVICES_INPUT, async (_e, payload) => {
    return await cachedFetch(
      IPC.DEVICES_INPUT,
      600000,
      () => getBackend('defender').getInputDevices(),
      !!(payload && payload.force)
    );
  });

  handleIpc(IPC.CHECKUP_RUN, async (_e, payload) => {
    const force = !!(payload && payload.force);
    return await cachedFetch(
      IPC.CHECKUP_RUN,
      60000,
      async () => {
        const sysinfoData = await cachedFetch(
          IPC.SYSINFO_GET,
          600000,
          () => getBackend('sysinfo').getSystemInfo(),
          false
        ).catch(() => null);
        return await getBackend('checkup').runCheckup({
          sysinfoData,
          onProgress: (p) => {
            const line =
              typeof p === 'string'
                ? p
                : p && typeof p === 'object'
                  ? `${p.step && p.total ? `[${p.step}/${p.total}] ` : ''}${p.label || p.message || ''}`
                  : '';
            if (line) sendEvent(EVENTS.TASK_LOG, { taskId: 'checkup', line, level: 'info' });
          },
        });
      },
      force
    );
  });

  handleIpc(IPC.MONITOR_SAMPLE, async () => {
    const mon = getBackend('monitor');
    if (!IS_SMOKE_TEST && !isWindowActive() && !isOverlayVisible()) {
      if (typeof mon.pauseMonitoring === 'function') {
        try {
          mon.pauseMonitoring();
        } catch {
          // ignore
        }
      }
    }
    return await mon.sampleTelemetry();
  });

  handleIpc(IPC.DISPLAY_LIST, async (_e, payload) => {
    return await cachedFetch(
      IPC.DISPLAY_LIST,
      60000,
      () => getBackend('display').listDisplays(),
      !!(payload && payload.force)
    );
  });

  handleIpc(IPC.DISPLAY_SET_MAX_HZ, async (_e, payload) => {
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const res = await getBackend('display').setMaxRefreshRates({ dryRun });
    if (!dryRun) invalidateCache(IPC.DISPLAY_LIST, IPC.TWEAKS_STATES, IPC.SYSINFO_GET, IPC.CHECKUP_RUN);
    return res;
  });

  // ---- Jogos ----
  handleIpc(IPC.GAMES_LIST, async (_e, payload) => {
    return await cachedFetch(
      IPC.GAMES_LIST,
      45000,
      () => getBackend('games').listGames(),
      !!(payload && payload.force)
    );
  });

  handleIpc(IPC.GAMES_ADD_CUSTOM, async (_e, payload) => {
    const res = await getBackend('games').addCustomGame(payload.exePath, payload.name);
    invalidateCache(IPC.GAMES_LIST);
    return res;
  });

  handleIpc(IPC.GAMES_REMOVE_CUSTOM, async (_e, payload) => {
    const res = await getBackend('games').removeCustomGame(payload.key);
    invalidateCache(IPC.GAMES_LIST);
    return res;
  });

  handleIpc(IPC.GAMES_SETTINGS_SET, async (_e, payload) => {
    const res = await getBackend('games').setGameSettings(payload.key, payload.config || {});
    invalidateCache(IPC.GAMES_LIST);
    return res;
  });

  handleIpc(IPC.GAMES_LAUNCH, async (_e, payload) => {
    const games = getBackend('games');
    const ctx = createTaskContext(payload.taskId, 'game-launch');
    try {
      ctx.sendLog('Preparando ambiente otimizado para o jogo...', 'info', 10);
      const result = await games.launchGame(payload.key, payload.options || {}, {
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
      });
      invalidateCache(IPC.TWEAKS_STATES);
      ctx.finish(!!(result && result.ok !== false), result?.message || 'Jogo iniciado!');
      return { ...result, taskId: ctx.taskId };
    } catch (err) {
      invalidateCache(IPC.TWEAKS_STATES);
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  // ---- Rede ----
  handleIpc(IPC.NETWORK_SPEEDTEST, async (_e, payload) => {
    const network = getBackend('network');
    const ctx = createTaskContext(payload.taskId, 'speedtest');
    try {
      const result = await network.runSpeedtest({
        onProgress: (prog) => sendEvent(EVENTS.SPEED_PROGRESS, prog),
        signal: ctx.signal,
      });
      activeTasks.delete(ctx.taskId);
      return result;
    } catch (err) {
      activeTasks.delete(ctx.taskId);
      throw err;
    }
  });

  handleIpc(IPC.NETWORK_PACKETLOSS_START, async (_e, payload) => {
    const network = getBackend('network');
    return await network.startPacketLoss({
      host: payload.host || '1.1.1.1',
      count: Number(payload.count) || 50,
      intervalMs: Number(payload.intervalMs) || 400,
      onTick: (tick) => sendEvent(EVENTS.PACKETLOSS_TICK, tick),
      onDone: (summary) => sendEvent(EVENTS.PACKETLOSS_DONE, summary),
    });
  });

  handleIpc(IPC.NETWORK_PACKETLOSS_STOP, async () => {
    return getBackend('network').stopPacketLoss();
  });

  handleIpc(IPC.NETWORK_TRACEROUTE, async (_e, payload) => {
    const network = getBackend('network');
    const ctx = createTaskContext(payload.taskId, 'traceroute');
    try {
      const result = await network.runTraceroute(payload.host || '1.1.1.1', {
        onProgress: (p) => ctx.sendLog(typeof p === 'string' ? p : JSON.stringify(p), 'info'),
        signal: ctx.signal,
      });
      activeTasks.delete(ctx.taskId);
      return result;
    } catch (err) {
      activeTasks.delete(ctx.taskId);
      throw err;
    }
  });

  // ---- Mouse Raw Input (Polling Rate nativo) ----
  handleIpc(IPC.MOUSE_RAW_START, async (_e, payload) => {
    const rawmouse = getBackend('rawmouse');
    const onTick = (tick) => sendEvent(EVENTS.MOUSE_RAW_TICK, tick);
    let bounds = payload && payload.bounds;
    if (bounds && payload.boundsIsDip && typeof screen.dipToScreenRect === 'function') {
      try {
        const phys = screen.dipToScreenRect(
          mainWindow && !mainWindow.isDestroyed() ? mainWindow : null,
          {
            x: Math.round(Number(bounds.x) || 0),
            y: Math.round(Number(bounds.y) || 0),
            width: Math.max(1, Math.round(Number(bounds.width) || 1)),
            height: Math.max(1, Math.round(Number(bounds.height) || 1)),
          }
        );
        if (phys && phys.width > 0 && phys.height > 0) {
          bounds = {
            x: Math.round(phys.x),
            y: Math.round(phys.y),
            width: Math.round(phys.width),
            height: Math.round(phys.height),
          };
        }
      } catch {
        // fallback to original bounds
      }
    }
    return await rawmouse.startRawMouse({
      bounds: bounds || getPrimaryDisplayPhysicalBounds(),
      onTick,
    });
  });

  handleIpc(IPC.MOUSE_RAW_STOP, async () => {
    const rawmouse = getBackend('rawmouse');
    return await rawmouse.stopRawMouse();
  });

  // ---- Clipes & Replay Instantâneo (FFmpeg local) ----
  handleIpc(IPC.CLIPS_STATUS, async () => {
    const clips = getBackend('clips');
    const fn = clips.getStatus || clips.getClipsStatus;
    const status = await fn();
    return {
      ...(status && typeof status === 'object' ? status : {}),
      shortcutConflicts: getShortcutConflictsPayload(),
    };
  });

  handleIpc(IPC.CLIPS_INSTALL_FFMPEG, async () => {
    const clips = getBackend('clips');
    const fn = clips.installFfmpeg || clips.installClipsFfmpeg;
    return await fn((prog) => sendEvent(EVENTS.CLIPS_INSTALL_PROGRESS, prog));
  });

  handleIpc(IPC.CLIPS_SETTINGS_GET, async () => {
    const clips = getBackend('clips');
    const fn = clips.getSettings || clips.getClipsSettings;
    return await fn();
  });

  handleIpc(IPC.CLIPS_AUDIO_DEVICES, async (_e, payload) => {
    const clips = getBackend('clips');
    if (typeof clips.listAudioDevices === 'function') {
      return await clips.listAudioDevices(payload || {});
    }
    return { ok: true, devices: [] };
  });

  handleIpc(IPC.CLIPS_SETTINGS_SET, async (_e, payload) => {
    const clips = getBackend('clips');
    const getSettingsFn = clips.getSettings || clips.getClipsSettings;
    const setSettingsFn = clips.setSettings || clips.setClipsSettings;
    const statusFn = clips.getStatus || clips.getClipsStatus;

    const prevSettings = typeof getSettingsFn === 'function' ? await getSettingsFn() : {};
    const res = await setSettingsFn(payload || {});
    const nextSettings = typeof getSettingsFn === 'function' ? await getSettingsFn() : (res && typeof res === 'object' ? res : {});

    syncGlobalShortcuts();
    await syncClipsAutomation({ isStartup: false });

    const captureKeys = ['durationSec', 'fps', 'resolution', 'captureSystemAudio', 'captureMic', 'micDevice'];
    const captureChanged = captureKeys.some(
      (k) => prevSettings && nextSettings && prevSettings[k] !== nextSettings[k]
    );

    let bufferRestarted = false;
    if (captureChanged && typeof statusFn === 'function') {
      try {
        const curStatus = await statusFn();
        if (curStatus && curStatus.bufferActive) {
          const stopFn = clips.stopBuffer || clips.stopClipsBuffer;
          const startFn = clips.startBuffer || clips.startClipsBuffer;
          if (typeof stopFn === 'function' && typeof startFn === 'function') {
            await stopFn();
            await startFn({
              displayBounds: getPrimaryDisplayPhysicalBounds(),
              onState: (st) => sendEvent(EVENTS.CLIPS_STATE, st),
            });
            bufferRestarted = true;
            try {
              sendEvent(EVENTS.CLIPS_STATE, await statusFn());
            } catch {
              // ignore
            }
          }
        }
      } catch {
        // ignore buffer restart errors
      }
    }

    if (res && typeof res === 'object') {
      return { ...res, bufferRestarted };
    }
    return res;
  });

  handleIpc(IPC.CLIPS_BUFFER_START, async (_e, payload) => {
    const clips = getBackend('clips');
    const fn = clips.startBuffer || clips.startClipsBuffer;
    const res = await fn({
      ...(payload || {}),
      displayBounds: (payload && payload.displayBounds) || getPrimaryDisplayPhysicalBounds(),
      onState: (st) => sendEvent(EVENTS.CLIPS_STATE, st),
    });
    const statusFn = clips.getStatus || clips.getClipsStatus;
    if (typeof statusFn === 'function') {
      try {
        sendEvent(EVENTS.CLIPS_STATE, await statusFn());
      } catch {
        // ignore
      }
    }
    return res;
  });

  handleIpc(IPC.CLIPS_BUFFER_STOP, async () => {
    const clips = getBackend('clips');
    const fn = clips.stopBuffer || clips.stopClipsBuffer;
    const res = await fn();
    const statusFn = clips.getStatus || clips.getClipsStatus;
    if (typeof statusFn === 'function') {
      try {
        sendEvent(EVENTS.CLIPS_STATE, await statusFn());
      } catch {
        // ignore
      }
    }
    return res;
  });

  handleIpc(IPC.CLIPS_SAVE, async (_e, payload) => {
    const clips = getBackend('clips');
    const res = await clips.saveClip(payload || {});
    if (res && res.ok) {
      showClipToast({
        title: 'Clipe salvo!',
        sub: formatClipToastSub(res),
        kind: 'ok',
      });
    }
    const statusFn = clips.getStatus || clips.getClipsStatus;
    if (typeof statusFn === 'function') {
      try {
        const st = await statusFn();
        sendEvent(EVENTS.CLIPS_STATE, { ...(st || {}), lastAction: 'clip-saved', lastClip: res });
      } catch {
        // ignore
      }
    }
    return res;
  });

  handleIpc(IPC.CLIPS_RECORD_START, async (_e, payload) => {
    const clips = getBackend('clips');
    const fn = clips.startRecording || clips.startClipsRecording;
    const res = await fn({
      ...(payload || {}),
      displayBounds: (payload && payload.displayBounds) || getPrimaryDisplayPhysicalBounds(),
      onState: (st) => sendEvent(EVENTS.CLIPS_STATE, st),
    });
    const statusFn = clips.getStatus || clips.getClipsStatus;
    if (typeof statusFn === 'function') {
      try {
        sendEvent(EVENTS.CLIPS_STATE, await statusFn());
      } catch {
        // ignore
      }
    }
    return res;
  });

  handleIpc(IPC.CLIPS_RECORD_STOP, async () => {
    const clips = getBackend('clips');
    const fn = clips.stopRecording || clips.stopClipsRecording;
    const res = await fn();
    const statusFn = clips.getStatus || clips.getClipsStatus;
    if (typeof statusFn === 'function') {
      try {
        sendEvent(EVENTS.CLIPS_STATE, await statusFn());
      } catch {
        // ignore
      }
    }
    return res;
  });

  handleIpc(IPC.CLIPS_LIST, async () => {
    const clips = getBackend('clips');
    return await clips.listClips();
  });

  handleIpc(IPC.CLIPS_OPEN_FOLDER, async () => {
    const clips = getBackend('clips');
    if (typeof clips.openClipsFolder === 'function') {
      return await clips.openClipsFolder();
    }
    const cfg = getClipsSettingsSafe();
    const dir = (cfg && cfg.outputDir) || path.join(os.homedir(), 'Videos', 'PulseControl');
    fs.mkdirSync(dir, { recursive: true });
    await shell.openPath(dir);
    return { ok: true, dir };
  });

  handleIpc(IPC.CLIPS_OPEN_FILE, async (_e, payload) => {
    const filePath = typeof payload === 'string' ? payload : payload && payload.filePath;
    if (!filePath || typeof filePath !== 'string') {
      throw new Error('Caminho do clipe inválido.');
    }
    const clips = getBackend('clips');
    if (typeof clips.openClipFile === 'function') {
      return await clips.openClipFile(filePath);
    }
    const errMsg = await shell.openPath(filePath);
    if (errMsg) throw new Error(errMsg);
    return { ok: true, filePath };
  });

  handleIpc(IPC.CLIPS_DELETE, async (_e, payload) => {
    const filePath = typeof payload === 'string' ? payload : payload && payload.filePath;
    const clips = getBackend('clips');
    return await clips.deleteClip(filePath);
  });

  // ---- Overlay de Jogo ----
  handleIpc(IPC.OVERLAY_CONFIG_GET, async () => {
    return getOverlayStatePayload();
  });

  handleIpc(IPC.OVERLAY_CONFIG_SET, async (_e, payload) => {
    return updateOverlayConfig(payload);
  });

  handleIpc(IPC.OVERLAY_TOGGLE, async (_e, payload) => {
    const explicit = payload && typeof payload.visible === 'boolean' ? payload.visible : undefined;
    return toggleOverlay(explicit);
  });

  handleIpc(IPC.OVERLAY_DRAG_MODE, async (_e, payload) => {
    const dragMode = !!(payload && payload.dragMode);
    return setOverlayDragMode(dragMode);
  });

  // ---- Desinstalador Completo ----
  const UNINSTALLER_LIST_KEY = IPC.UNINSTALLER_LIST || 'uninstaller:list';

  handleIpc(UNINSTALLER_LIST_KEY, async (_e, payload) => {
    return await cachedFetch(
      UNINSTALLER_LIST_KEY,
      60000,
      () => getBackend('uninstaller').listInstalledApps(),
      !!(payload && payload.force)
    );
  });

  handleIpc(IPC.UNINSTALLER_SCAN_LEFTOVERS || 'uninstaller:scan-leftovers', async (_e, payload) => {
    return await getBackend('uninstaller').scanLeftovers(payload.app || payload);
  });

  handleIpc(IPC.UNINSTALLER_RUN || 'uninstaller:run', async (_e, payload) => {
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const ctx = createTaskContext(payload.taskId, 'uninstaller');
    try {
      const appName = (payload.app && (payload.app.displayName || payload.app.name)) || 'aplicativo';
      ctx.sendLog(
        dryRun
          ? `[Simulação] Preparando desinstalação de "${appName}"...`
          : `Desinstalando "${appName}"...`,
        'info',
        5
      );
      const result = await getBackend('uninstaller').uninstallApp(payload.app, {
        silent: !!payload.silent,
        dryRun,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      if (!dryRun) invalidateCache(UNINSTALLER_LIST_KEY);
      ctx.finish(
        !!(result && result.ok !== false),
        result?.message || (dryRun ? 'Simulação de desinstalação concluída.' : 'Desinstalação concluída.')
      );
      return { ...result, taskId: ctx.taskId, dryRun };
    } catch (err) {
      if (!dryRun) invalidateCache(UNINSTALLER_LIST_KEY);
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  handleIpc(IPC.UNINSTALLER_CLEAN_LEFTOVERS || 'uninstaller:clean-leftovers', async (_e, payload) => {
    const dryRun = typeof payload.dryRun === 'boolean' ? payload.dryRun : currentSettings.dryRun;
    const ctx = createTaskContext(payload.taskId, 'uninstaller-clean');
    try {
      const count = Array.isArray(payload.items) ? payload.items.length : 0;
      ctx.sendLog(
        dryRun
          ? `[Simulação] Preparando limpeza de ${count} resíduo(s)...`
          : `Limpando ${count} resíduo(s) restantes...`,
        'info',
        5
      );
      const result = await getBackend('uninstaller').cleanLeftovers(payload.items, {
        dryRun,
        onLog: (line, level, progress) => ctx.sendLog(line, level || 'info', progress),
        signal: ctx.signal,
      });
      if (!dryRun) invalidateCache(UNINSTALLER_LIST_KEY);
      ctx.finish(
        !!(result && result.ok !== false),
        result?.message || (dryRun ? 'Simulação de limpeza concluída.' : 'Limpeza de resíduos concluída.')
      );
      return { ...result, taskId: ctx.taskId, dryRun };
    } catch (err) {
      if (!dryRun) invalidateCache(UNINSTALLER_LIST_KEY);
      ctx.sendLog(`Erro: ${err.message}`, 'error', 100);
      ctx.finish(false, err.message);
      throw err;
    }
  });

  const softwareIconCache = new Map();
  handleIpc(IPC.UNINSTALLER_ICONS || 'uninstaller:icons', async (_e, payload) => {
    const items = Array.isArray(payload && payload.items) ? payload.items : [];
    const out = {};
    const queue = items.filter((it) => it && it.id && it.iconPath && typeof it.iconPath === 'string');

    const resolveOne = async (it) => {
      const p = it.iconPath;
      if (softwareIconCache.has(p)) {
        const cached = softwareIconCache.get(p);
        if (cached) out[it.id] = cached;
        return;
      }
      try {
        if (!fs.existsSync(p)) {
          softwareIconCache.set(p, '');
          return;
        }
        const ext = path.extname(p).toLowerCase();
        let dataUrl = '';
        if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp') {
          const img = nativeImage.createFromPath(p);
          if (img && !img.isEmpty()) {
            dataUrl = img.resize({ width: 32, height: 32 }).toDataURL();
          }
        } else {
          const img = await app.getFileIcon(p, { size: 'normal' });
          if (img && !img.isEmpty()) {
            dataUrl = img.toDataURL();
          }
        }
        softwareIconCache.set(p, dataUrl);
        if (dataUrl) out[it.id] = dataUrl;
      } catch {
        softwareIconCache.set(p, '');
      }
    };

    const BATCH = 8;
    for (let i = 0; i < queue.length; i += BATCH) {
      await Promise.all(queue.slice(i, i + BATCH).map(resolveOne));
    }
    return out;
  });

  // ---- Cancelamento ----
  handleIpc(IPC.TASK_CANCEL, async (_e, payload) => {
    let cancelled = 0;
    if (payload && payload.taskId && activeTasks.has(payload.taskId)) {
      activeTasks.get(payload.taskId).abort();
      activeTasks.delete(payload.taskId);
      cancelled = 1;
    } else {
      for (const [id, ctrl] of activeTasks.entries()) {
        try {
          ctrl.abort();
          cancelled++;
        } catch {
          // ignore
        }
        activeTasks.delete(id);
      }
    }
    return { cancelled };
  });
}

function createMainWindow(opts = {}) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#090d16',
    icon: getAppIcon(),
    show: false,
    title: 'PulseControl',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow.setMenuBarVisibility(false);

  const rendererPath = path.join(__dirname, '..', 'renderer', 'index.html');
  mainWindow.loadFile(rendererPath);

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (IS_SMOKE_TEST) return;
    if (IS_TRAY_START && !opts.forceShowMaximized) {
      pauseMonitorSafe();
      return;
    }
    mainWindow.maximize();
    mainWindow.show();
    mainWindow.focus();
  });

  if (IS_TRAY_START && !opts.forceShowMaximized) {
    pauseMonitorSafe();
  }

  mainWindow.on('hide', () => {
    pauseMonitorSafe();
    ipcDataCache.clear();
    try {
      if (backendCache.has('rawmouse')) getBackend('rawmouse').stopRawMouse();
    } catch {
      // ignore rawmouse cleanup errors
    }
  });

  mainWindow.on('minimize', () => {
    pauseMonitorSafe();
    try {
      if (backendCache.has('rawmouse')) getBackend('rawmouse').stopRawMouse();
    } catch {
      // ignore rawmouse cleanup errors
    }
  });

  mainWindow.on('blur', () => {
    pauseMonitorSafe();
  });

  mainWindow.on('show', () => {
    resumeMonitorSafe();
  });

  mainWindow.on('restore', () => {
    resumeMonitorSafe();
  });

  mainWindow.on('focus', () => {
    if (isWindowActive()) {
      resumeMonitorSafe();
    }
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting && currentSettings.minimizeToTray && !IS_SMOKE_TEST) {
      e.preventDefault();
      ensureTray();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Automated QA smoke-test hook
  if (IS_SMOKE_TEST) {
    let smokeError = null;

    mainWindow.webContents.on('did-fail-load', (_e, code, desc) => {
      smokeError = `did-fail-load (${code}): ${desc}`;
    });

    mainWindow.webContents.on('render-process-gone', (_e, details) => {
      smokeError = `render-process-gone: ${details && details.reason}`;
    });

    mainWindow.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      // level 3 === console.error in Electron
      if (level >= 3) {
        smokeError = `renderer console error: ${message} (${sourceId}:${line})`;
      }
    });

    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (smokeError) {
          console.error(`[SMOKE-TEST] FAIL: ${smokeError}`);
          app.exit(1);
        } else {
          console.log('[SMOKE-TEST] OK: PulseControl window & renderer loaded cleanly.');
          app.exit(0);
        }
      }, 2000);
    });

    // Hard timeout guard
    setTimeout(() => {
      console.error('[SMOKE-TEST] FAIL: Timeout waiting for renderer to finish loading.');
      app.exit(1);
    }, 15000);
  }
}

const gotSingleInstanceLock = IS_SMOKE_TEST ? true : app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    openMainWindowMaximized();
  });

  app.whenReady().then(() => {
    loadSettings();
    loadOverlayConfig();
    registerIpcHandlers();
    if (!IS_SMOKE_TEST) {
      ensureTray();
      syncGlobalShortcuts();
      const clipsCfg = getClipsSettingsSafe();
      if (clipsCfg && (clipsCfg.autoGameMode || clipsCfg.autoStartWithApp)) {
        const clipsInitTimer = setTimeout(() => {
          syncClipsAutomation({ isStartup: true });
        }, 1500);
        if (clipsInitTimer.unref) clipsInitTimer.unref();
      }
    }
    if (!IS_TRAY_START || IS_SMOKE_TEST) {
      createMainWindow();
    }
    syncAutoRamWatcher();

    if (!IS_SMOKE_TEST && app.isPackaged && currentSettings.autostart) {
      const autostartSyncTimer = setTimeout(() => {
        (async () => {
          try {
            const winutil = getBackend('winutil');
            const admin = await winutil.isAdmin();
            if (admin) {
              const autostart = getBackend('autostart');
              if (typeof autostart.ensureAutostart === 'function') {
                await autostart.ensureAutostart({ exePath: process.execPath });
              }
            }
          } catch {
            // ignore autostart sync failures on startup
          }
        })();
      }, 2000);
      if (autostartSyncTimer.unref) autostartSyncTimer.unref();
    }
  });

  app.on('before-quit', (e) => {
    if (!quitCleanupDone && !IS_SMOKE_TEST) {
      e.preventDefault();
      quitCleanupDone = true;
      isQuitting = true;

      (async () => {
        try {
          globalShortcut.unregisterAll();
        } catch {
          // ignore shortcut cleanup errors
        }
        destroyClipToast();
        stopOverlayTelemetryTimer();
        if (overlayMoveSaveTimer) {
          clearTimeout(overlayMoveSaveTimer);
          overlayMoveSaveTimer = null;
        }
        if (overlayWindow && !overlayWindow.isDestroyed()) {
          try {
            overlayWindow.destroy();
          } catch {
            // ignore
          }
          overlayWindow = null;
        }
        if (ramWatcherTimer) {
          clearInterval(ramWatcherTimer);
          ramWatcherTimer = null;
        }
        for (const ctrl of activeTasks.values()) {
          try {
            ctrl.abort();
          } catch {
            // ignore
          }
        }
        activeTasks.clear();

        try {
          if (backendCache.has('rawmouse')) {
            const rm = backendCache.get('rawmouse');
            if (typeof rm.stopRawMouse === 'function') rm.stopRawMouse();
          }
        } catch {
          // ignore rawmouse cleanup errors
        }

        try {
          if (backendCache.has('network')) {
            const net = backendCache.get('network');
            if (typeof net.stopPacketLoss === 'function') net.stopPacketLoss();
          }
        } catch {
          // ignore network cleanup errors
        }

        shutdownMonitorSafe();

        const asyncCleanups = [];
        try {
          if (backendCache.has('clips')) {
            const cl = backendCache.get('clips');
            if (typeof cl.stopGameWatcher === 'function') {
              cl.stopGameWatcher();
            }
            if (typeof cl.shutdownClips === 'function') {
              asyncCleanups.push(Promise.resolve().then(() => cl.shutdownClips()));
            }
          }
        } catch {
          // ignore clips cleanup errors
        }
        try {
          if (
            backendCache.has('colors') &&
            typeof backendCache.get('colors').hasAppliedInSession === 'function' &&
            backendCache.get('colors').hasAppliedInSession()
          ) {
            const c = backendCache.get('colors');
            if (typeof c.resetColors === 'function') {
              asyncCleanups.push(Promise.resolve().then(() => c.resetColors({ persist: false })));
            }
          }
        } catch {
          // ignore color reset errors on exit
        }

        if (asyncCleanups.length > 0) {
          await Promise.race([
            Promise.allSettled(asyncCleanups),
            new Promise((resolve) => setTimeout(resolve, 4000)),
          ]);
        }

        if (tray) {
          try {
            tray.destroy();
          } catch {
            // ignore
          }
          tray = null;
        }

        app.quit();
      })();
      return;
    }
    isQuitting = true;
  });

  app.on('session-end', () => {
    isQuitting = true;
  });

  app.on('window-all-closed', () => {
    if (!currentSettings.minimizeToTray || isQuitting || IS_SMOKE_TEST) {
      app.quit();
    }
  });
}
