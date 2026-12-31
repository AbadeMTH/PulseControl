'use strict';

const { contextBridge, ipcRenderer } = require('electron');
const { IPC, EVENTS } = require('../shared/ipc-contract');

function subscribe(channel, handler) {
  if (typeof handler !== 'function') return () => {};
  const listener = (_event, payload) => {
    try {
      handler(payload);
    } catch {
      // keep listener errors isolated
    }
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const pulseApi = {
  // App / Janela / Configurações
  getAppInfo: () => ipcRenderer.invoke(IPC.APP_INFO),
  relaunchAsAdmin: () => ipcRenderer.invoke(IPC.APP_RELAUNCH_ADMIN),
  getSettings: () => ipcRenderer.invoke(IPC.APP_SETTINGS_GET),
  setSettings: (partial) => ipcRenderer.invoke(IPC.APP_SETTINGS_SET, partial),
  getAutostartStatus: () => ipcRenderer.invoke(IPC.AUTOSTART_STATUS),
  setAutostart: (enabled) => ipcRenderer.invoke(IPC.AUTOSTART_SET, { enabled: !!enabled }),
  minimizeWindow: () => ipcRenderer.invoke(IPC.WIN_MINIMIZE),
  maximizeWindow: () => ipcRenderer.invoke(IPC.WIN_MAXIMIZE),
  closeWindow: () => ipcRenderer.invoke(IPC.WIN_CLOSE),
  pickExeDialog: () => ipcRenderer.invoke(IPC.DIALOG_PICK_EXE),
  saveFileDialog: (opts) => ipcRenderer.invoke(IPC.DIALOG_SAVE_FILE, opts),
  openFileDialog: (opts) => ipcRenderer.invoke(IPC.DIALOG_OPEN_FILE, opts),

  // Tweaks & Perfis
  getTweaksCatalog: () => ipcRenderer.invoke(IPC.TWEAKS_CATALOG),
  getTweaksStates: (opts) => ipcRenderer.invoke(IPC.TWEAKS_STATES, opts),
  applyTweaks: (payload) => ipcRenderer.invoke(IPC.TWEAKS_APPLY, payload),
  revertTweaks: (payload) => ipcRenderer.invoke(IPC.TWEAKS_REVERT, payload),
  revertAllTweaks: (payload) => ipcRenderer.invoke(IPC.TWEAKS_REVERT_ALL, payload),

  listProfiles: () => ipcRenderer.invoke(IPC.PROFILES_LIST),
  saveProfile: (payload) => ipcRenderer.invoke(IPC.PROFILES_SAVE, payload),
  deleteProfile: (id) => ipcRenderer.invoke(IPC.PROFILES_DELETE, { id }),
  exportProfile: (id, filePath) => ipcRenderer.invoke(IPC.PROFILES_EXPORT, { id, filePath }),
  importProfile: (filePath) => ipcRenderer.invoke(IPC.PROFILES_IMPORT, { filePath }),
  applyProfile: (payload) => ipcRenderer.invoke(IPC.PROFILES_APPLY, payload),

  // Histórico & Restauração
  listHistory: () => ipcRenderer.invoke(IPC.HISTORY_LIST),
  undoHistory: (payload) => ipcRenderer.invoke(IPC.HISTORY_UNDO, typeof payload === 'string' ? { entryId: payload } : payload),
  clearHistory: () => ipcRenderer.invoke(IPC.HISTORY_CLEAR),
  createRestorePoint: (description) => ipcRenderer.invoke(IPC.RESTORE_POINT_CREATE, { description }),

  // Memória RAM
  getMemoryStats: () => ipcRenderer.invoke(IPC.MEMORY_STATS),
  cleanMemory: (payload) => ipcRenderer.invoke(IPC.MEMORY_CLEAN, payload),
  killProcess: (pid, force = false, pids = null) => ipcRenderer.invoke(IPC.MEMORY_KILL_PROCESS, { pid, force, pids }),

  // Limpeza de Disco
  getCleanupTargets: () => ipcRenderer.invoke(IPC.CLEANUP_TARGETS),
  measureCleanup: (ids) => ipcRenderer.invoke(IPC.CLEANUP_MEASURE, { ids }),
  runCleanup: (payload) => ipcRenderer.invoke(IPC.CLEANUP_RUN, payload),

  // Debloat Appx
  listDebloat: (opts) => ipcRenderer.invoke(IPC.DEBLOAT_LIST, opts),
  listInstalledBloat: (opts) => ipcRenderer.invoke(IPC.DEBLOAT_LIST, opts),
  removeDebloat: (payload) => ipcRenderer.invoke(IPC.DEBLOAT_REMOVE, payload),

  // Inicialização
  listStartup: (opts) => ipcRenderer.invoke(IPC.STARTUP_LIST, opts),
  listStartupItems: (opts) => ipcRenderer.invoke(IPC.STARTUP_LIST, opts),
  setStartupEnabled: (item, enabled, opts) => ipcRenderer.invoke(IPC.STARTUP_SET, { item, enabled, ...(opts && typeof opts === 'object' ? opts : {}) }),

  // Apps (winget)
  getAppsCatalog: () => ipcRenderer.invoke(IPC.APPS_CATALOG),
  getInstalledApps: (opts) => ipcRenderer.invoke(IPC.APPS_INSTALLED, opts),
  installApps: (payload) => ipcRenderer.invoke(IPC.APPS_INSTALL, payload),
  uninstallApps: (payload) => ipcRenderer.invoke(IPC.APPS_UNINSTALL, payload),
  upgradeAllApps: (payload) => ipcRenderer.invoke(IPC.APPS_UPGRADE_ALL, payload),

  // Desinstalador Completo (Registro + Resquícios)
  listInstalledSoftware: (opts) => ipcRenderer.invoke(IPC.UNINSTALLER_LIST, opts),
  uninstallSoftware: (payload) => ipcRenderer.invoke(IPC.UNINSTALLER_RUN, payload),
  scanSoftwareLeftovers: (payload) => ipcRenderer.invoke(IPC.UNINSTALLER_SCAN_LEFTOVERS, payload),
  cleanSoftwareLeftovers: (payload) => ipcRenderer.invoke(IPC.UNINSTALLER_CLEAN_LEFTOVERS, payload),
  getSoftwareIcons: (items) => ipcRenderer.invoke(IPC.UNINSTALLER_ICONS, { items }),

  // Reparo & Manutenção
  listRepairTasks: () => ipcRenderer.invoke(IPC.REPAIR_LIST),
  runRepairTask: (payload) => ipcRenderer.invoke(IPC.REPAIR_RUN, payload),

  // Relógio e Hora
  checkClock: () => ipcRenderer.invoke(IPC.CLOCK_CHECK),
  syncClock: (payload) => ipcRenderer.invoke(IPC.CLOCK_SYNC, payload),

  // Drivers
  listDrivers: (opts) => ipcRenderer.invoke(IPC.DRIVERS_LIST, opts),
  checkDriverUpdates: () => ipcRenderer.invoke(IPC.DRIVERS_CHECK_UPDATES),
  installDriverUpdates: (payload) => ipcRenderer.invoke(IPC.DRIVERS_INSTALL_UPDATES, payload),
  backupDrivers: (payload) => ipcRenderer.invoke(IPC.DRIVERS_BACKUP, payload),

  // Atualizações do PulseControl (GitHub Releases público + SHA-256)
  getUpdaterConfig: () => ipcRenderer.invoke(IPC.UPDATER_CONFIG),
  checkAppUpdates: () => ipcRenderer.invoke(IPC.UPDATER_CHECK),
  downloadAppUpdate: (payload) => ipcRenderer.invoke(IPC.UPDATER_DOWNLOAD, payload),
  applySilentAppUpdate: (payload) => ipcRenderer.invoke(IPC.UPDATER_APPLY_SILENT, payload),
  consumePendingPatchNotes: () => ipcRenderer.invoke(IPC.UPDATER_CONSUME_PATCH_NOTES),
  installAppUpdate: (payload) => ipcRenderer.invoke(IPC.UPDATER_INSTALL, payload),

  // Hardware, Check-up, Monitor & Display
  getSystemInfoQuick: () => ipcRenderer.invoke(IPC.SYSINFO_QUICK),
  getSystemInfo: (opts) => ipcRenderer.invoke(IPC.SYSINFO_GET, opts),
  runCheckup: (opts) => ipcRenderer.invoke(IPC.CHECKUP_RUN, opts),
  sampleTelemetry: () => ipcRenderer.invoke(IPC.MONITOR_SAMPLE),
  listDisplays: (opts) => ipcRenderer.invoke(IPC.DISPLAY_LIST, opts),
  setMaxRefreshRates: (payload) => ipcRenderer.invoke(IPC.DISPLAY_SET_MAX_HZ, payload),

  // Cores da tela
  getColors: () => ipcRenderer.invoke(IPC.COLORS_GET),
  applyColors: (payload) => ipcRenderer.invoke(IPC.COLORS_APPLY, payload),
  resetColors: () => ipcRenderer.invoke(IPC.COLORS_RESET),

  // Windows Defender & Dispositivos de Entrada
  getDefenderStatus: (opts) => ipcRenderer.invoke(IPC.DEFENDER_STATUS, opts),
  allowAppInDefender: (payload) => ipcRenderer.invoke(IPC.DEFENDER_ALLOW, payload),
  removeDefenderExclusion: (payload) => ipcRenderer.invoke(IPC.DEFENDER_REMOVE, payload),
  getInputDevices: (payload) => ipcRenderer.invoke(IPC.DEVICES_INPUT, payload),

  // Jogos
  listGames: (opts) => ipcRenderer.invoke(IPC.GAMES_LIST, opts),
  addCustomGame: (exePath, name) => ipcRenderer.invoke(IPC.GAMES_ADD_CUSTOM, { exePath, name }),
  removeCustomGame: (key) => ipcRenderer.invoke(IPC.GAMES_REMOVE_CUSTOM, { key }),
  setGameSettings: (key, config) => ipcRenderer.invoke(IPC.GAMES_SETTINGS_SET, { key, config }),
  launchGame: (key, options, taskId) => ipcRenderer.invoke(IPC.GAMES_LAUNCH, { key, options, taskId }),

  // Rede
  runSpeedtest: (payload) => ipcRenderer.invoke(IPC.NETWORK_SPEEDTEST, payload),
  startPacketLoss: (payload) => ipcRenderer.invoke(IPC.NETWORK_PACKETLOSS_START, payload),
  stopPacketLoss: () => ipcRenderer.invoke(IPC.NETWORK_PACKETLOSS_STOP),
  runTraceroute: (host, taskId) => ipcRenderer.invoke(IPC.NETWORK_TRACEROUTE, { host, taskId }),

  // Mouse Raw Input (Polling Rate nativo)
  startRawMouse: (payload) => ipcRenderer.invoke(IPC.MOUSE_RAW_START, payload),
  stopRawMouse: () => ipcRenderer.invoke(IPC.MOUSE_RAW_STOP),

  // Clipes & Replay Instantâneo
  getClipsStatus: () => ipcRenderer.invoke(IPC.CLIPS_STATUS),
  installClipsFfmpeg: (payload) => ipcRenderer.invoke(IPC.CLIPS_INSTALL_FFMPEG, payload),
  getClipsSettings: () => ipcRenderer.invoke(IPC.CLIPS_SETTINGS_GET),
  setClipsSettings: (partial) => ipcRenderer.invoke(IPC.CLIPS_SETTINGS_SET, partial),
  listClipsAudioDevices: (payload) => ipcRenderer.invoke(IPC.CLIPS_AUDIO_DEVICES, payload),
  startClipsBuffer: (payload) => ipcRenderer.invoke(IPC.CLIPS_BUFFER_START, payload),
  stopClipsBuffer: () => ipcRenderer.invoke(IPC.CLIPS_BUFFER_STOP),
  saveClip: (payload) => ipcRenderer.invoke(IPC.CLIPS_SAVE, payload),
  startClipsRecording: (payload) => ipcRenderer.invoke(IPC.CLIPS_RECORD_START, payload),
  stopClipsRecording: () => ipcRenderer.invoke(IPC.CLIPS_RECORD_STOP),
  listClips: () => ipcRenderer.invoke(IPC.CLIPS_LIST),
  openClipsFolder: () => ipcRenderer.invoke(IPC.CLIPS_OPEN_FOLDER),
  openClipFile: (filePath) => ipcRenderer.invoke(IPC.CLIPS_OPEN_FILE, typeof filePath === 'string' ? { filePath } : filePath),
  deleteClip: (filePath) => ipcRenderer.invoke(IPC.CLIPS_DELETE, typeof filePath === 'string' ? { filePath } : filePath),

  // Overlay de Jogo
  getOverlayConfig: () => ipcRenderer.invoke(IPC.OVERLAY_CONFIG_GET),
  setOverlayConfig: (partial) => ipcRenderer.invoke(IPC.OVERLAY_CONFIG_SET, partial),
  toggleOverlay: (visible) => ipcRenderer.invoke(IPC.OVERLAY_TOGGLE, typeof visible === 'boolean' ? { visible } : (visible || {})),
  setOverlayDragMode: (dragMode) => ipcRenderer.invoke(IPC.OVERLAY_DRAG_MODE, typeof dragMode === 'boolean' ? { dragMode } : (dragMode || {})),

  // Cancelar tarefa em execução
  cancelTask: (taskId) => ipcRenderer.invoke(IPC.TASK_CANCEL, { taskId }),

  // Eventos em tempo real (retornam função de unsubscribe)
  onTaskLog: (cb) => subscribe(EVENTS.TASK_LOG, cb),
  onTaskDone: (cb) => subscribe(EVENTS.TASK_DONE, cb),
  onSpeedProgress: (cb) => subscribe(EVENTS.SPEED_PROGRESS, cb),
  onPacketLossTick: (cb) => subscribe(EVENTS.PACKETLOSS_TICK, cb),
  onPacketLossDone: (cb) => subscribe(EVENTS.PACKETLOSS_DONE, cb),
  onRawMouseTick: (cb) => subscribe(EVENTS.MOUSE_RAW_TICK, cb),
  onClipsState: (cb) => subscribe(EVENTS.CLIPS_STATE, cb),
  onClipsInstallProgress: (cb) => subscribe(EVENTS.CLIPS_INSTALL_PROGRESS, cb),
  onOverlayState: (cb) => subscribe(EVENTS.OVERLAY_STATE, cb),
  onOverlayMetrics: (cb) => subscribe(EVENTS.OVERLAY_METRICS, cb),
};

contextBridge.exposeInMainWorld('pulse', Object.freeze(pulseApi));
