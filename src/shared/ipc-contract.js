'use strict';

/**
 * Contrato IPC compartilhado entre Main, Preload e Renderer.
 * Todas as chamadas seguem o padrão ipcRenderer.invoke(channel, payload) -> { ok, data?, error? }
 * e eventos de progresso/log usam webContents.send(EVENT_CHANNEL, payload).
 */

const IPC = {
  // App / Janela / Configurações
  APP_INFO: 'app:info',
  APP_RELAUNCH_ADMIN: 'app:relaunch-admin',
  APP_SETTINGS_GET: 'app:settings-get',
  APP_SETTINGS_SET: 'app:settings-set',
  WIN_MINIMIZE: 'win:minimize',
  WIN_MAXIMIZE: 'win:maximize',
  WIN_CLOSE: 'win:close',
  DIALOG_PICK_EXE: 'dialog:pick-exe',
  DIALOG_SAVE_FILE: 'dialog:save-file',
  DIALOG_OPEN_FILE: 'dialog:open-file',

  // Tweaks & Perfis
  TWEAKS_CATALOG: 'tweaks:catalog',
  TWEAKS_STATES: 'tweaks:states',
  TWEAKS_APPLY: 'tweaks:apply',        // { ids: string[], dryRun?: boolean, createRestorePoint?: boolean }
  TWEAKS_REVERT: 'tweaks:revert',      // { ids: string[], dryRun?: boolean }
  TWEAKS_REVERT_ALL: 'tweaks:revert-all', // { dryRun?: boolean }
  PROFILES_LIST: 'profiles:list',
  PROFILES_SAVE: 'profiles:save',      // { id?, name, description, tweakIds }
  PROFILES_DELETE: 'profiles:delete',  // { id }
  PROFILES_EXPORT: 'profiles:export',  // { id, filePath }
  PROFILES_IMPORT: 'profiles:import',  // { filePath }
  PROFILES_APPLY: 'profiles:apply',    // { id, dryRun?: boolean, createRestorePoint?: boolean }

  // Histórico & Restauração
  HISTORY_LIST: 'history:list',
  HISTORY_UNDO: 'history:undo',        // { entryId }
  HISTORY_CLEAR: 'history:clear',
  RESTORE_POINT_CREATE: 'restore:create-point', // { description? }

  // Memória RAM
  MEMORY_STATS: 'memory:stats',
  MEMORY_CLEAN: 'memory:clean',        // { dryRun?: boolean }
  MEMORY_KILL_PROCESS: 'memory:kill-process', // { pid, force?: boolean }

  // Limpeza de Disco
  CLEANUP_TARGETS: 'cleanup:targets',
  CLEANUP_MEASURE: 'cleanup:measure',  // { ids?: string[] }
  CLEANUP_RUN: 'cleanup:run',          // { ids: string[], dryRun?: boolean }

  // Debloat Appx
  DEBLOAT_LIST: 'debloat:list',
  DEBLOAT_REMOVE: 'debloat:remove',    // { names: string[], dryRun?: boolean }

  // Inicialização (Startup)
  STARTUP_LIST: 'startup:list',
  STARTUP_SET: 'startup:set',          // { item, enabled: boolean }
  AUTOSTART_STATUS: 'autostart:status',
  AUTOSTART_SET: 'autostart:set',      // { enabled: boolean, dryRun?: boolean }

  // Apps (winget)
  APPS_CATALOG: 'apps:catalog',
  APPS_INSTALLED: 'apps:installed',
  APPS_INSTALL: 'apps:install',        // { ids: string[], dryRun?: boolean }
  APPS_UNINSTALL: 'apps:uninstall',    // { ids: string[], dryRun?: boolean }
  APPS_UPGRADE_ALL: 'apps:upgrade-all', // { dryRun?: boolean }

  // Desinstalador Completo (Registro + Resquícios)
  UNINSTALLER_LIST: 'uninstaller:list',
  UNINSTALLER_RUN: 'uninstaller:run',
  UNINSTALLER_SCAN_LEFTOVERS: 'uninstaller:scan-leftovers',
  UNINSTALLER_CLEAN_LEFTOVERS: 'uninstaller:clean-leftovers',
  UNINSTALLER_ICONS: 'uninstaller:icons',

  // Reparo & Manutenção
  REPAIR_LIST: 'repair:list',
  REPAIR_RUN: 'repair:run',            // { taskId: string, dryRun?: boolean }

  // Relógio & Sincronização de Hora (NTP / HTTP Date / Win32 SetSystemTime)
  CLOCK_CHECK: 'clock:check',
  CLOCK_SYNC: 'clock:sync',            // { dryRun?: boolean, configureNtp?: boolean, taskId?: string }

  // Drivers (Inventário rápido Control\Class + Windows Update WHQL + Backup pnputil)
  DRIVERS_LIST: 'drivers:list',
  DRIVERS_CHECK_UPDATES: 'drivers:check-updates',
  DRIVERS_INSTALL_UPDATES: 'drivers:install-updates',
  DRIVERS_BACKUP: 'drivers:backup',

  // Atualizações do PulseControl (GitHub Releases público, zero credenciais, SHA-256)
  UPDATER_CONFIG: 'updater:config',
  UPDATER_CHECK: 'updater:check',
  UPDATER_DOWNLOAD: 'updater:download',
  UPDATER_APPLY_SILENT: 'updater:apply-silent',
  UPDATER_CONSUME_PATCH_NOTES: 'updater:consume-patch-notes',
  UPDATER_INSTALL: 'updater:install',

  // Hardware, Check-up, Monitor & Display
  SYSINFO_QUICK: 'sysinfo:quick',
  SYSINFO_GET: 'sysinfo:get',
  CHECKUP_RUN: 'checkup:run',
  MONITOR_SAMPLE: 'monitor:sample',
  DISPLAY_LIST: 'display:list',
  DISPLAY_SET_MAX_HZ: 'display:set-max-hz',

  // Cores da tela (Display Gamma / Brilho / Contraste / Temperatura)
  COLORS_GET: 'colors:get',
  COLORS_APPLY: 'colors:apply',
  COLORS_RESET: 'colors:reset',

  // Windows Defender & Dispositivos de Entrada
  DEFENDER_STATUS: 'defender:status',
  DEFENDER_ALLOW: 'defender:allow',
  DEFENDER_REMOVE: 'defender:remove',
  DEVICES_INPUT: 'devices:input',

  // Jogos ("Preparar e jogar")
  GAMES_LIST: 'games:list',
  GAMES_ADD_CUSTOM: 'games:add-custom',     // { exePath, name? }
  GAMES_REMOVE_CUSTOM: 'games:remove-custom', // { key }
  GAMES_SETTINGS_SET: 'games:settings-set', // { key, config }
  GAMES_LAUNCH: 'games:launch',             // { key, options }

  // Rede
  NETWORK_SPEEDTEST: 'network:speedtest',
  NETWORK_PACKETLOSS_START: 'network:packetloss-start', // { host, count?, intervalMs? }
  NETWORK_PACKETLOSS_STOP: 'network:packetloss-stop',
  NETWORK_TRACEROUTE: 'network:traceroute',             // { host }

  // Mouse Raw Input (Polling Rate nativo 1000–8000 Hz)
  MOUSE_RAW_START: 'mouse:rawStart',
  MOUSE_RAW_STOP: 'mouse:rawStop',

  // Clipes & Replay Instantâneo (FFmpeg local)
  CLIPS_STATUS: 'clips:status',
  CLIPS_INSTALL_FFMPEG: 'clips:installFfmpeg',
  CLIPS_SETTINGS_GET: 'clips:settingsGet',
  CLIPS_SETTINGS_SET: 'clips:settingsSet',
  CLIPS_AUDIO_DEVICES: 'clips:audioDevices',
  CLIPS_BUFFER_START: 'clips:bufferStart',
  CLIPS_BUFFER_STOP: 'clips:bufferStop',
  CLIPS_SAVE: 'clips:save',
  CLIPS_RECORD_START: 'clips:recordStart',
  CLIPS_RECORD_STOP: 'clips:recordStop',
  CLIPS_LIST: 'clips:list',
  CLIPS_OPEN_FOLDER: 'clips:openFolder',
  CLIPS_OPEN_FILE: 'clips:openFile',
  CLIPS_DELETE: 'clips:delete',

  // Overlay de Jogo flutuante (always-on-top, click-through)
  OVERLAY_CONFIG_GET: 'overlay:configGet',
  OVERLAY_CONFIG_SET: 'overlay:configSet',
  OVERLAY_TOGGLE: 'overlay:toggle',
  OVERLAY_DRAG_MODE: 'overlay:dragMode',

  // Cancelar tarefa longa em execução
  TASK_CANCEL: 'task:cancel',
};

const EVENTS = {
  TASK_LOG: 'task:log',           // { taskId, line, level?, progress? }
  TASK_DONE: 'task:done',         // { taskId, ok, summary }
  SPEED_PROGRESS: 'network:speed-progress',
  PACKETLOSS_TICK: 'network:packetloss-tick',
  PACKETLOSS_DONE: 'network:packetloss-done',
  MOUSE_RAW_TICK: 'mouse:rawTick',
  CLIPS_STATE: 'clips:state',
  CLIPS_INSTALL_PROGRESS: 'clips:installProgress',
  OVERLAY_STATE: 'overlay:state',
  OVERLAY_METRICS: 'overlay:metrics',
};

module.exports = { IPC, EVENTS };
