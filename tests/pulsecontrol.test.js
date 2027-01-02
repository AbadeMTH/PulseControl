'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const BACKEND = path.join(SRC, 'backend');

function makeTempDir(prefix = 'pulsecontrol-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function collectFiles(dir, exts = ['.js', '.html', '.css', '.json']) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.includes(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

// ============================================================================
// 1. Backend Module Loading & Export Contracts
// ============================================================================

test('All 22 backend modules load cleanly and export their contracted APIs', () => {
  const contracts = {
    autostart: [
      'TASK_NAME',
      'escapeXml',
      'buildTaskXml',
      'getAutostartStatus',
      'enableAutostart',
      'disableAutostart',
      'ensureAutostart',
    ],
    winutil: [
      'getDataDir',
      'isAdmin',
      'relaunchAsAdmin',
      'runCommand',
      'runPowerShell',
      'runPowerShellJson',
      'regGet',
      'regSet',
      'regDelete',
      'regDeleteKey',
      'regKeyExists',
      'regSnapshot',
      'regRestore',
      'createRestorePoint',
      'humanSize',
      'expandEnv',
    ],
    history: [
      'getHistoryPath',
      'loadHistory',
      'recordChange',
      'markUndone',
      'getLatestEntryForTweak',
      'undoEntry',
      'clearHistory',
    ],
    'tweaks-catalog': ['CATEGORIES', 'TWEAKS', 'DEBLOAT_LEVELS', 'getTweakById'],
    'tweaks-engine': [
      'getMachineInfo',
      'readAllStates',
      'applyTweaks',
      'revertTweaks',
      'revertAll',
      'runUndoOps',
    ],
    profiles: [
      'BUILTIN_PROFILES',
      'listProfiles',
      'getProfileById',
      'saveUserProfile',
      'deleteUserProfile',
      'exportProfile',
      'importProfile',
    ],
    memory: ['getMemoryStats', 'cleanMemory', 'killProcess'],
    cleanup: ['TARGETS', 'getTargets', 'measureTargets', 'runCleanup'],
    debloat: ['CATALOG', 'listInstalledBloat', 'removeBloatApps'],
    startup: ['listStartupItems', 'setStartupEnabled'],
    repair: ['TASKS', 'listRepairTasks', 'runRepairTask'],
    apps: ['getCatalog', 'getInstalledWingetIds', 'installApps', 'uninstallApps', 'upgradeAllApps'],
    sysinfo: ['getSystemInfo'],
    checkup: ['runCheckup'],
    games: ['listGames', 'addCustomGame', 'removeCustomGame', 'setGameSettings', 'launchGame'],
    monitor: ['sampleTelemetry', 'pauseMonitoring', 'resumeMonitoring', 'shutdownMonitor'],
    display: ['listDisplays', 'setMaxRefreshRates'],
    network: ['runSpeedtest', 'startPacketLoss', 'stopPacketLoss', 'runTraceroute'],
    colors: ['PRESETS', 'getColors', 'applyColors', 'resetColors'],
    defender: ['getDefenderStatus', 'allowAppInDefender', 'removeAppExclusion', 'getInputDevices'],
    rawmouse: ['startRawMouse', 'stopRawMouse', 'isRunning', 'resetRawMouseStats', 'ensureCompiled', 'getExePath'],
    clips: [
      'findFfmpeg',
      'installFfmpeg',
      'detectEncoder',
      'getSettings',
      'setSettings',
      'getStatus',
      'startBuffer',
      'stopBuffer',
      'saveClip',
      'startRecording',
      'stopRecording',
      'listClips',
      'openClipsFolder',
      'openClipFile',
      'deleteClip',
      'shutdownClips',
    ],
  };

  for (const [modName, expectedKeys] of Object.entries(contracts)) {
    const mod = require(path.join(BACKEND, `${modName}.js`));
    assert.ok(mod && typeof mod === 'object', `${modName}.js must export an object`);
    for (const key of expectedKeys) {
      assert.ok(key in mod, `${modName}.js missing contracted export "${key}"`);
    }
  }
});

// ============================================================================
// 2. IPC & EVENTS Wiring Audit (Contract <-> Preload <-> Main <-> Renderer)
// ============================================================================

test('All IPC and EVENTS channels are wired in both preload.js and main.js, and all renderer calls exist in preload.js', () => {
  const { IPC, EVENTS } = require(path.join(SRC, 'shared', 'ipc-contract.js'));
  const preloadSrc = fs.readFileSync(path.join(SRC, 'main', 'preload.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(SRC, 'main', 'main.js'), 'utf8');

  const ipcKeys = Object.keys(IPC);
  const eventKeys = Object.keys(EVENTS);
  assert.ok(ipcKeys.length >= 40, 'Expected at least 40 IPC channels');
  assert.ok(eventKeys.length >= 5, 'Expected at least 5 EVENTS channels');

  // Verify unique string channel names
  assert.equal(new Set(Object.values(IPC)).size, ipcKeys.length, 'Duplicate IPC channel values detected');
  assert.equal(new Set(Object.values(EVENTS)).size, eventKeys.length, 'Duplicate EVENTS channel values detected');

  for (const key of ipcKeys) {
    assert.ok(preloadSrc.includes(`IPC.${key}`), `preload.js does not wire IPC.${key}`);
    assert.ok(mainSrc.includes(`IPC.${key}`), `main.js does not handle IPC.${key}`);
  }

  for (const key of eventKeys) {
    assert.ok(preloadSrc.includes(`EVENTS.${key}`), `preload.js does not subscribe to EVENTS.${key}`);
    assert.ok(mainSrc.includes(`EVENTS.${key}`), `main.js does not emit EVENTS.${key}`);
  }

  // Extract exposed method names from preload.js pulseApi object
  const preloadMethods = new Set();
  const methodRe = /^\s+([a-zA-Z0-9_]+)\s*:\s*\(/gm;
  let m;
  while ((m = methodRe.exec(preloadSrc)) !== null) {
    preloadMethods.add(m[1]);
  }
  assert.ok(preloadMethods.size >= 40, 'Expected >= 40 methods exposed on window.pulse');

  // Verify every window.pulse.<method> call across renderer exists in preload.js
  const rendererFiles = collectFiles(path.join(SRC, 'renderer'), ['.js']);
  const callRe = /window\.pulse\.([a-zA-Z0-9_]+)/g;
  for (const file of rendererFiles) {
    const content = fs.readFileSync(file, 'utf8');
    let cm;
    while ((cm = callRe.exec(content)) !== null) {
      const methodName = cm[1];
      assert.ok(
        preloadMethods.has(methodName),
        `${path.relative(ROOT, file)} calls window.pulse.${methodName}, which is NOT exposed by preload.js`
      );
    }
  }
});

// ============================================================================
// 3. Tweaks Catalog Integrity
// ============================================================================

test('tweaks-catalog.js has unique IDs, valid categories, non-empty metadata/actions, and safe DEBLOAT_LEVELS', () => {
  const { CATEGORIES, TWEAKS, DEBLOAT_LEVELS, getTweakById } = require(
    path.join(BACKEND, 'tweaks-catalog.js')
  );

  assert.ok(Array.isArray(CATEGORIES) && CATEGORIES.length >= 6);
  assert.ok(Array.isArray(TWEAKS) && TWEAKS.length >= 106, `Expected >= 106 tweaks, got ${TWEAKS.length}`);

  const validCategories = new Set(CATEGORIES.map((c) => c.id));
  const validDeviceGroups = new Set(['windows', 'mouse', 'keyboard', 'gpu', 'ai', 'privacy']);
  const seenIds = new Set();

  for (const tweak of TWEAKS) {
    assert.ok(typeof tweak.id === 'string' && tweak.id.trim().length > 0, 'Tweak missing id');
    assert.ok(!seenIds.has(tweak.id), `Duplicate tweak id: ${tweak.id}`);
    seenIds.add(tweak.id);

    assert.ok(typeof tweak.title === 'string' && tweak.title.trim().length > 0, `Tweak ${tweak.id} missing title`);
    assert.ok(
      typeof tweak.description === 'string' && tweak.description.trim().length > 0,
      `Tweak ${tweak.id} missing description`
    );
    assert.ok(validCategories.has(tweak.category), `Tweak ${tweak.id} has invalid category "${tweak.category}"`);
    assert.ok(
      validDeviceGroups.has(tweak.deviceGroup),
      `Tweak ${tweak.id} has invalid or missing deviceGroup "${tweak.deviceGroup}"`
    );
    assert.ok(
      typeof tweak.subGroup === 'string' && tweak.subGroup.trim().length > 0,
      `Tweak ${tweak.id} missing subGroup`
    );
    assert.ok(
      typeof tweak.icon === 'string' && tweak.icon.trim().length > 0,
      `Tweak ${tweak.id} missing icon`
    );
    assert.ok(Array.isArray(tweak.actions) && tweak.actions.length > 0, `Tweak ${tweak.id} missing actions`);
    assert.equal(getTweakById(tweak.id), tweak, `getTweakById failed for ${tweak.id}`);
  }

  assert.equal(getTweakById('non_existent_tweak_xyz'), null);

  // Verify DEBLOAT_LEVELS structure and safety (never removes Store/Winget/Calculator/Terminal)
  assert.ok(DEBLOAT_LEVELS && typeof DEBLOAT_LEVELS === 'object');
  const levels = ['essencial', 'recomendado', 'agressivo'];
  const forbiddenCriticalApps = new Set([
    'Microsoft.WindowsStore',
    'Microsoft.DesktopAppInstaller',
    'Microsoft.WindowsCalculator',
    'Microsoft.WindowsTerminal',
  ]);

  for (const lvl of levels) {
    const arr = DEBLOAT_LEVELS[lvl];
    assert.ok(Array.isArray(arr) && arr.length > 0, `DEBLOAT_LEVELS.${lvl} must be a non-empty array`);
    assert.equal(new Set(arr).size, arr.length, `Duplicate entries in DEBLOAT_LEVELS.${lvl}`);
    for (const pkg of arr) {
      assert.ok(typeof pkg === 'string' && pkg.trim().length > 0);
      assert.ok(!forbiddenCriticalApps.has(pkg), `Critical app ${pkg} must NEVER be in DEBLOAT_LEVELS.${lvl}`);
    }
  }

  // Progressive nesting: essencial ⊂ recomendado ⊂ agressivo
  const recSet = new Set(DEBLOAT_LEVELS.recomendado);
  const agrSet = new Set(DEBLOAT_LEVELS.agressivo);
  for (const pkg of DEBLOAT_LEVELS.essencial) {
    assert.ok(recSet.has(pkg), `essencial app "${pkg}" missing from recomendado`);
  }
  for (const pkg of DEBLOAT_LEVELS.recomendado) {
    assert.ok(agrSet.has(pkg), `recomendado app "${pkg}" missing from agressivo`);
  }
});

// ============================================================================
// 4. Profiles Integrity + Isolated Temp-File CRUD & Export/Import Round-Trip
// ============================================================================

test('profiles.js: BUILTIN_PROFILES reference valid TWEAKS IDs and isolated CRUD + export/import work', () => {
  const profiles = require(path.join(BACKEND, 'profiles.js'));
  const { getTweakById } = require(path.join(BACKEND, 'tweaks-catalog.js'));

  assert.ok(Array.isArray(profiles.BUILTIN_PROFILES) && profiles.BUILTIN_PROFILES.length >= 5);

  const seenBuiltinIds = new Set();
  for (const prof of profiles.BUILTIN_PROFILES) {
    assert.ok(prof.id && !seenBuiltinIds.has(prof.id), `Invalid or duplicate builtin profile id: ${prof.id}`);
    seenBuiltinIds.add(prof.id);
    assert.ok(prof.name && prof.description);
    assert.equal(prof.builtin, true);
    assert.ok(Array.isArray(prof.tweakIds));
    for (const tid of prof.tweakIds) {
      assert.ok(getTweakById(tid) !== null, `Builtin profile "${prof.id}" references unknown tweakId "${tid}"`);
    }
  }

  const winDefault = profiles.getProfileById('windows_default');
  assert.ok(winDefault && winDefault.action === 'revert_all');

  const tmpDir = makeTempDir('pulse-profiles-');
  const profilesPath = path.join(tmpDir, 'profiles.json');
  const exportPath = path.join(tmpDir, 'exported-profile.json');

  try {
    // Save custom profile (filters invalid IDs and deduplicates)
    const created = profiles.saveUserProfile(
      {
        name: 'Meu Perfil QA',
        description: 'Perfil de teste isolado',
        tweakIds: ['enable_game_mode', 'disable_telemetry', 'enable_game_mode', 'unknown_fake_id'],
      },
      profilesPath
    );
    assert.ok(created.id.startsWith('user_'));
    assert.equal(created.builtin, false);
    assert.deepEqual(created.tweakIds, ['enable_game_mode', 'disable_telemetry']);

    // List & Get
    const all = profiles.listProfiles(profilesPath);
    assert.equal(all.length, profiles.BUILTIN_PROFILES.length + 1);
    const fetched = profiles.getProfileById(created.id, profilesPath);
    assert.equal(fetched.name, 'Meu Perfil QA');

    // Update existing user profile
    const updated = profiles.saveUserProfile(
      {
        id: created.id,
        name: 'Meu Perfil QA Atualizado',
        description: 'Nova descrição',
        tweakIds: ['enable_game_mode', 'show_file_extensions'],
      },
      profilesPath
    );
    assert.equal(updated.id, created.id);
    assert.equal(updated.name, 'Meu Perfil QA Atualizado');
    assert.deepEqual(updated.tweakIds, ['enable_game_mode', 'show_file_extensions']);

    // Refuse overwriting or deleting built-in profile
    assert.throws(() => {
      profiles.saveUserProfile({ id: 'pulse_basic', name: 'Hack', tweakIds: [] }, profilesPath);
    });
    assert.equal(profiles.deleteUserProfile('pulse_basic', profilesPath), false);

    // Export -> inject an unknown ID -> Import round-trip
    const exp = profiles.exportProfile(created.id, exportPath, profilesPath);
    assert.equal(exp.ok, true);
    assert.ok(fs.existsSync(exportPath));

    const exportedJson = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
    exportedJson.profile.tweakIds.push('nonexistent_future_tweak_999');
    fs.writeFileSync(exportPath, JSON.stringify(exportedJson, null, 2), 'utf8');

    const imp = profiles.importProfile(exportPath, profilesPath);
    assert.ok(imp.profile && imp.profile.id !== created.id);
    assert.deepEqual(imp.profile.tweakIds, ['enable_game_mode', 'show_file_extensions']);
    assert.deepEqual(imp.unknownIds, ['nonexistent_future_tweak_999']);

    // Delete custom profiles
    assert.equal(profiles.deleteUserProfile(created.id, profilesPath), true);
    assert.equal(profiles.deleteUserProfile(imp.profile.id, profilesPath), true);
    assert.equal(profiles.listProfiles(profilesPath).length, profiles.BUILTIN_PROFILES.length);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 5. History Isolated Temp-File Lifecycle
// ============================================================================

test('history.js: isolated recordChange, loadHistory, getLatestEntryForTweak, undoEntry, and clearHistory', async () => {
  const history = require(path.join(BACKEND, 'history.js'));
  const tmpDir = makeTempDir('pulse-history-');
  const histPath = path.join(tmpDir, 'changes.json');

  try {
    assert.deepEqual(history.loadHistory(histPath), []);

    const e1 = history.recordChange(
      {
        kind: 'tweak',
        title: 'Primeiro ajuste',
        category: 'jogos',
        tweakId: 'enable_game_mode',
        ops: [{ type: 'regRestore', snapshot: { hive: 'HKCU', subkey: 'Test', name: 'A', exists: false, type: null, value: null } }],
        reversible: true,
      },
      histPath
    );

    const e2 = history.recordChange(
      {
        kind: 'tweak',
        title: 'Segundo ajuste',
        category: 'privacidade',
        tweakId: 'disable_telemetry',
        ops: [{ type: 'regRestore', snapshot: { hive: 'HKLM', subkey: 'Test', name: 'B', exists: true, type: 'REG_DWORD', value: 1 } }],
        reversible: true,
      },
      histPath
    );

    const loaded = history.loadHistory(histPath);
    assert.equal(loaded.length, 2);
    assert.equal(loaded[0].id, e2.id, 'History must be newest-first');
    assert.equal(loaded[1].id, e1.id);

    const latest = history.getLatestEntryForTweak('enable_game_mode', histPath);
    assert.ok(latest && latest.id === e1.id);

    // Dry-run undo should call runner with dryRun=true and NOT mark undone
    let runnerCalled = 0;
    const dryUndo = await history.undoEntry(
      e1.id,
      async (ops, opts) => {
        runnerCalled++;
        assert.equal(opts.dryRun, true);
        assert.equal(ops.length, 1);
      },
      { dryRun: true, customPath: histPath }
    );
    assert.equal(dryUndo.ok, true);
    assert.equal(runnerCalled, 1);
    assert.ok(history.getLatestEntryForTweak('enable_game_mode', histPath) !== null);

    // Real undo against mock runner marks undone
    const realUndo = await history.undoEntry(
      e1.id,
      async (ops, opts) => {
        runnerCalled++;
        assert.equal(opts.dryRun, false);
        assert.equal(ops[0].type, 'regRestore');
      },
      { dryRun: false, customPath: histPath }
    );
    assert.equal(realUndo.ok, true);
    assert.equal(runnerCalled, 2);
    assert.equal(history.getLatestEntryForTweak('enable_game_mode', histPath), null);

    // Double-undo rejected
    const secondUndo = await history.undoEntry(e1.id, async () => {}, { customPath: histPath });
    assert.equal(secondUndo.ok, false);

    // Clear history
    history.clearHistory(histPath);
    assert.deepEqual(history.loadHistory(histPath), []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 6. Safe Dry-Run Execution Paths (Zero Real System Mutation)
// ============================================================================

test('tweaks-engine: dryRun applyTweaks, revertTweaks, and runUndoOps execute cleanly without system changes', async () => {
  const engine = require(path.join(BACKEND, 'tweaks-engine.js'));

  const logs = [];
  const applyRes = await engine.applyTweaks(
    ['enable_game_mode', 'disable_telemetry', 'power_plan_pulsecontrol', 'unknown_id_test'],
    {
      dryRun: true,
      createRestorePoint: true,
      onLog: (line) => logs.push(line),
    }
  );

  assert.equal(applyRes.ok, true);
  assert.deepEqual(applyRes.applied, ['enable_game_mode', 'disable_telemetry', 'power_plan_pulsecontrol']);
  assert.deepEqual(applyRes.skipped, ['unknown_id_test']);
  assert.deepEqual(applyRes.failed, []);
  assert.equal(applyRes.explorerRestarted, false);
  assert.ok(logs.length > 0);

  const revertLogs = [];
  const revertRes = await engine.revertTweaks(['enable_game_mode', 'disable_telemetry'], {
    dryRun: true,
    onLog: (line) => revertLogs.push(line),
  });
  assert.equal(revertRes.ok, true);
  assert.deepEqual(revertRes.reverted, ['enable_game_mode', 'disable_telemetry']);
  assert.deepEqual(revertRes.failed, []);
  assert.ok(revertLogs.length > 0);

  // Verify runUndoOps handles both 'regRestore' and legacy 'reg' ops cleanly in dryRun
  const undoLogs = [];
  await engine.runUndoOps(
    [
      { type: 'regRestore', snapshot: { hive: 'HKCU', subkey: 'Software\\PulseTest', name: 'Val1', exists: false, type: null, value: null } },
      { type: 'reg', snapshot: { hive: 'HKCU', subkey: 'Software\\PulseTest', name: 'Val2', exists: true, type: 'REG_DWORD', value: 1 } },
    ],
    { dryRun: true, onLog: (line) => undoLogs.push(line) }
  );
  assert.equal(undoLogs.length, 2);
  assert.ok(undoLogs.every((l) => l.includes('[SIMULAÇÃO]')));
});

test('memory.cleanMemory, cleanup.runCleanup, debloat.removeBloatApps, repair.runRepairTask, apps.installApps, display.setMaxRefreshRates all succeed in dryRun mode', async () => {
  const memory = require(path.join(BACKEND, 'memory.js'));
  const cleanup = require(path.join(BACKEND, 'cleanup.js'));
  const debloat = require(path.join(BACKEND, 'debloat.js'));
  const repair = require(path.join(BACKEND, 'repair.js'));
  const apps = require(path.join(BACKEND, 'apps.js'));
  const display = require(path.join(BACKEND, 'display.js'));

  // Memory dryRun
  const memRes = await memory.cleanMemory({ dryRun: true });
  assert.equal(memRes.ok, true);
  assert.equal(memRes.dryRun, true);
  assert.equal(memRes.freedBytes, 0);
  assert.ok(Array.isArray(memRes.steps) && memRes.steps.length >= 3);

  // Cleanup dryRun
  const cleanRes = await cleanup.runCleanup(['dns', 'recycle'], { dryRun: true });
  assert.equal(cleanRes.ok, true);
  assert.equal(cleanRes.dryRun, true);
  assert.equal(cleanRes.results.length, 2);
  assert.ok(typeof cleanRes.totalFreedHuman === 'string');

  // Debloat dryRun + injection rejection
  const debloatRes = await debloat.removeBloatApps(['Microsoft.BingNews', 'Microsoft.Copilot'], { dryRun: true });
  assert.equal(debloatRes.ok, true);
  assert.equal(debloatRes.dryRun, true);
  assert.deepEqual(debloatRes.removed, ['Microsoft.BingNews', 'Microsoft.Copilot']);

  const debloatInject = await debloat.removeBloatApps(['Microsoft.BingNews; calc.exe'], { dryRun: true });
  assert.equal(debloatInject.ok, false);
  assert.equal(debloatInject.failed.length, 1);

  // Repair dryRun
  for (const tid of ['weekly', 'dns', 'gpu', 'reset_wu', 'restore_point']) {
    const repRes = await repair.runRepairTask(tid, { dryRun: true });
    assert.equal(repRes.ok, true, `repair.runRepairTask(${tid}) dryRun failed`);
    assert.equal(repRes.dryRun, true);
    assert.equal(repRes.taskId, tid);
  }

  // Apps dryRun
  const instRes = await apps.installApps(['7zip', 'vscode'], { dryRun: true });
  assert.equal(instRes.ok, true);
  assert.equal(instRes.results.length, 2);

  const uninstRes = await apps.uninstallApps(['7zip'], { dryRun: true });
  assert.equal(uninstRes.ok, true);

  const upgRes = await apps.upgradeAllApps({ dryRun: true });
  assert.equal(upgRes.ok, true);
  assert.ok(upgRes.output.includes('winget upgrade --all'));

  // Display dryRun
  const dispRes = await display.setMaxRefreshRates({ dryRun: true });
  assert.ok(dispRes && typeof dispRes.ok === 'boolean' && Array.isArray(dispRes.changed));
});

// ============================================================================
// 7. Read-Only Smoke Tests & Network Command-Injection Rejection
// ============================================================================

test('Read-only smoke tests: memory, cleanup, debloat, repair, apps, display, monitor', async () => {
  const memory = require(path.join(BACKEND, 'memory.js'));
  const cleanup = require(path.join(BACKEND, 'cleanup.js'));
  const debloat = require(path.join(BACKEND, 'debloat.js'));
  const repair = require(path.join(BACKEND, 'repair.js'));
  const apps = require(path.join(BACKEND, 'apps.js'));
  const display = require(path.join(BACKEND, 'display.js'));
  const monitor = require(path.join(BACKEND, 'monitor.js'));

  const memStats = await memory.getMemoryStats();
  assert.ok(memStats.totalBytes > 0);
  assert.ok(memStats.usedPercent >= 0 && memStats.usedPercent <= 100);
  assert.ok(Array.isArray(memStats.topProcesses));
  assert.equal(memory.isProtectedProcess('explorer.exe', 1234), true);
  assert.equal(memory.isProtectedProcess('lsass', 500), true);
  assert.equal(memory.isProtectedProcess('notepad', 99999), false);

  const targets = cleanup.getTargets();
  assert.ok(Array.isArray(targets) && targets.length >= 10);
  const prefetch = targets.find((t) => t.id === 'prefetch');
  assert.ok(prefetch && prefetch.caution === true);

  assert.ok(Array.isArray(debloat.CATALOG) && debloat.CATALOG.length >= 30);
  const gameBar = debloat.CATALOG.find((c) => c.pattern === 'Microsoft.XboxGamingOverlay');
  assert.ok(gameBar && gameBar.caution === true);

  const repairTasks = repair.listRepairTasks();
  assert.ok(Array.isArray(repairTasks) && repairTasks.length >= 15);
  for (const t of repairTasks) {
    assert.ok(t.id && t.title && t.description && t.group);
  }

  const catalog = apps.getCatalog();
  assert.ok(Array.isArray(catalog) && catalog.length >= 25);
  for (const a of catalog) {
    assert.ok(a.id && a.name && a.wingetId && a.category);
  }

  const displays = await display.listDisplays();
  assert.ok(Array.isArray(displays));
  for (const d of displays) {
    assert.ok(typeof d.device === 'string' && typeof d.currentHz === 'number' && typeof d.maxHz === 'number');
  }

  const sample = await monitor.sampleTelemetry();
  assert.ok(typeof sample.timestamp === 'number' && sample.timestamp > 0);
  assert.ok(typeof sample.cpuPercent === 'number' && sample.cpuPercent >= 0 && sample.cpuPercent <= 100);
  assert.ok(typeof sample.ramUsedPercent === 'number' && sample.ramUsedPercent >= 0 && sample.ramUsedPercent <= 100);
  assert.ok(sample.ramTotalBytes > 0);
  assert.ok(sample.uptimeSeconds >= 0);
});

test('network.js host validation accepts valid hosts and rejects command injection', async () => {
  const network = require(path.join(BACKEND, 'network.js'));

  // Valid hosts
  assert.equal(network.validateHost('1.1.1.1'), '1.1.1.1');
  assert.equal(network.validateHost('8.8.8.8'), '8.8.8.8');
  assert.equal(network.validateHost('cloudflare.com'), 'cloudflare.com');
  assert.equal(network.validateHost('2606:4700:4700::1111'), '2606:4700:4700::1111');

  // Command injection & invalid hosts must throw
  const maliciousInputs = [
    '',
    '   ',
    '1.1.1.1 & calc.exe',
    '1.1.1.1; whoami',
    '1.1.1.1 | dir',
    '$(calc)',
    '`whoami`',
    'google.com\nwhoami',
    '-t 1.1.1.1',
    '999.999.999.999',
    'host with spaces',
  ];

  for (const bad of maliciousInputs) {
    assert.throws(() => network.validateHost(bad), `validateHost should reject "${bad}"`);
    await assert.rejects(() => network.runTraceroute(bad), `runTraceroute should reject "${bad}"`);
    await assert.rejects(() => network.startPacketLoss({ host: bad, count: 1 }), `startPacketLoss should reject "${bad}"`);
  }
});

// ============================================================================
// 8. Anti-Cheat Detection & Protection Safety (games.js)
// ============================================================================

test('games.js recognizes EAC, BattlEye, Vanguard, Ricochet, Warden and locks process-level tweaks', () => {
  const games = require(path.join(BACKEND, 'games.js'));

  // Direct exe detection
  assert.equal(games.detectAntiCheat(null, 'C:\\Games\\Valorant\\VALORANT-Win64-Shipping.exe'), 'Vanguard');
  assert.equal(games.detectAntiCheat(null, 'C:\\Games\\COD\\cod.exe'), 'Ricochet');
  assert.equal(games.detectAntiCheat(null, 'C:\\Games\\Overwatch\\Overwatch.exe'), 'Warden');
  assert.equal(games.detectAntiCheat(null, 'C:\\Games\\Apex\\start_protected_game.exe'), 'Easy Anti-Cheat');
  assert.equal(games.detectAntiCheat(null, 'C:\\Games\\R6\\RainbowSix_BE.exe'), 'BattlEye');
  assert.equal(games.detectAntiCheat(null, 'C:\\Games\\DF\\DeltaForceClient.exe'), 'AntiCheatExpert');

  // Folder marker detection in isolated temp dirs
  const tmpDir = makeTempDir('pulse-ac-');
  try {
    const eacDir = path.join(tmpDir, 'GameEAC');
    fs.mkdirSync(path.join(eacDir, 'EasyAntiCheat'), { recursive: true });
    assert.equal(games.detectAntiCheat(eacDir, path.join(eacDir, 'game.exe')), 'Easy Anti-Cheat');

    const beDir = path.join(tmpDir, 'GameBE');
    fs.mkdirSync(path.join(beDir, 'BattlEye'), { recursive: true });
    assert.equal(games.detectAntiCheat(beDir, path.join(beDir, 'game.exe')), 'BattlEye');

    const cleanDir = path.join(tmpDir, 'SinglePlayer');
    fs.mkdirSync(cleanDir, { recursive: true });
    assert.equal(games.detectAntiCheat(cleanDir, path.join(cleanDir, 'sp.exe')), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Protection enforcement: anti-cheat games MUST have highPriority=false and pCoresOnly=false
  const protectedCfg = games.normalizeSettings(
    { highPerfGpu: true, classicFullscreen: true, highPriority: true, pCoresOnly: true, freeRam: true },
    'Vanguard'
  );
  assert.equal(protectedCfg.highPriority, false, 'highPriority must be forced false when anti-cheat is present');
  assert.equal(protectedCfg.pCoresOnly, false, 'pCoresOnly must be forced false when anti-cheat is present');
  assert.equal(protectedCfg.highPerfGpu, true);
  assert.equal(protectedCfg.freeRam, true);

  // Non-anti-cheat game allows highPriority & pCoresOnly
  const openCfg = games.normalizeSettings({ highPriority: true, pCoresOnly: true }, null);
  assert.equal(openCfg.highPriority, true);
  assert.equal(openCfg.pCoresOnly, true);
});

// ============================================================================
// 9. Static Audit: Zero Account / Login / Paywall / HWID-Lock Code in src/
// ============================================================================

test('Static audit: zero account, login, Supabase, Hotmart, paywall, license, or HWID-lock code in src/', () => {
  const files = collectFiles(SRC, ['.js', '.html', '.json']);
  const forbiddenPatterns = [
    { name: 'Supabase', re: /supabase/i },
    { name: 'Hotmart', re: /hotmart/i },
    { name: 'Stripe', re: /\bstripe\b/i },
    { name: 'Paywall', re: /paywall/i },
    { name: 'License key gate', re: /license[_-]?key|validateLicense|checkLicense|activateLicense/i },
    { name: 'HWID lock function', re: /getHwid|checkHwid|verifyHwid|hwid[_-]?lock|machine[_-]?fingerprint/i },
    { name: 'Auth login flow', re: /signInWithPassword|auth\/login|oauth|bearer\s+token/i },
  ];

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    for (const { name, re } of forbiddenPatterns) {
      assert.ok(
        !re.test(content),
        `Forbidden pattern "${name}" found in ${path.relative(ROOT, file)}`
      );
    }
  }
});

// ============================================================================
// 10. v1.1.0 Autostart, Native Admin Elevation, NSIS Hook & Tray Behavior
// ============================================================================

test('autostart.js: TASK_NAME, escapeXml, buildTaskXml, and safe dryRun paths', async () => {
  const autostart = require(path.join(BACKEND, 'autostart.js'));

  assert.equal(autostart.TASK_NAME, 'PulseControlAutostart');

  // XML escaping
  assert.equal(
    autostart.escapeXml(`C:\\Program Files\\Pulse & "Control" <v1.1>'s`),
    'C:\\Program Files\\Pulse &amp; &quot;Control&quot; &lt;v1.1&gt;&apos;s'
  );
  assert.equal(autostart.escapeXml(null), '');
  assert.equal(autostart.escapeXml(undefined), '');

  // Task XML contract
  const sampleExe = 'C:\\Program Files\\PulseControl\\PulseControl.exe';
  const xml = autostart.buildTaskXml({
    exePath: sampleExe,
    workDir: 'C:\\Program Files\\PulseControl',
    userId: 'PC\\Gamer',
  });
  assert.ok(xml.includes('encoding="UTF-16"'), 'XML must declare UTF-16 encoding');
  assert.ok(xml.includes('<LogonTrigger>'), 'XML must include LogonTrigger');
  assert.ok(xml.includes('<Delay>PT15S</Delay>'), 'XML must include PT15S logon delay');
  assert.ok(xml.includes('<RunLevel>HighestAvailable</RunLevel>'), 'XML must include HighestAvailable RunLevel');
  assert.ok(xml.includes('<Arguments>--tray</Arguments>'), 'XML must pass --tray argument');
  assert.ok(xml.includes('<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>'), 'XML must set ExecutionTimeLimit PT0S');
  assert.ok(
    xml.includes('<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>'),
    'XML must allow start on batteries'
  );
  assert.ok(
    xml.includes('<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>'),
    'XML must not stop when going on batteries'
  );
  assert.ok(
    xml.includes(`<Command>&quot;${sampleExe}&quot;</Command>`),
    'XML must embed quoted executable path when path contains spaces'
  );

  // Safe dryRun paths (never invoke schtasks /Create or /Delete)
  const enableDry = await autostart.enableAutostart({ exePath: sampleExe, dryRun: true });
  assert.equal(enableDry.ok, true);
  assert.equal(enableDry.dryRun, true);
  assert.equal(enableDry.enabled, true);
  assert.equal(enableDry.taskName, 'PulseControlAutostart');
  assert.ok(typeof enableDry.xml === 'string' && enableDry.xml.includes('HighestAvailable'));

  const disableDry = await autostart.disableAutostart({ dryRun: true });
  assert.equal(disableDry.ok, true);
  assert.equal(disableDry.dryRun, true);
  assert.equal(disableDry.enabled, false);
  assert.equal(disableDry.taskName, 'PulseControlAutostart');

  const ensureDry = await autostart.ensureAutostart({ exePath: sampleExe, dryRun: true });
  assert.equal(ensureDry.ok, true);
  assert.ok(ensureDry.status && typeof ensureDry.status === 'object');
  if (ensureDry.repaired) {
    assert.equal(ensureDry.dryRun, true);
    assert.ok(typeof ensureDry.xml === 'string' && ensureDry.xml.includes('--tray'));
  }
});

test('package.json: v2.7.12 version, requireAdministrator manifest, asarUnpack PawnIO, pulseUpdater, and NSIS custom installer include', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  assert.equal(pkg.version, '2.7.12');
  assert.ok(Array.isArray(pkg.build?.asarUnpack) && pkg.build.asarUnpack.includes('src/backend/pawnio/**'));
  assert.equal(pkg.build?.win?.requestedExecutionLevel, 'requireAdministrator');
  assert.equal(pkg.build?.nsis?.include, 'build/installer.nsh');
  assert.equal(pkg.pulseUpdater?.provider, 'github');
  assert.ok(typeof pkg.pulseUpdater?.repo === 'string' && pkg.pulseUpdater.repo.length > 0);
});

test('build/installer.nsh: clean customInstall (no .ps1/PowerShell drop) and customUnInstall stops app + removes task', () => {
  const nshPath = path.join(ROOT, 'build', 'installer.nsh');
  assert.ok(fs.existsSync(nshPath), 'build/installer.nsh must exist');
  const nsh = fs.readFileSync(nshPath, 'utf8');

  assert.ok(nsh.includes('customInstall'), 'installer.nsh must define customInstall');
  assert.ok(nsh.includes('customUnInstall'), 'installer.nsh must define customUnInstall');
  assert.ok(nsh.includes('PulseControlAutostart'), 'installer.nsh must reference PulseControlAutostart');
  const nshCodeOnly = nsh.replace(/^\s*;.*$/gm, '');
  assert.ok(!/\.ps1\b/i.test(nshCodeOnly), 'installer.nsh must NOT drop .ps1 scripts');
  assert.ok(!/powershell\.exe.*-ExecutionPolicy\s+Bypass/i.test(nshCodeOnly), 'installer.nsh must NOT invoke powershell.exe -ExecutionPolicy Bypass');
  assert.ok(/taskkill\s+\/F\s+\/IM\s+PulseControl\.exe/i.test(nsh), 'customUnInstall must stop PulseControl.exe');
  assert.ok(/schtasks\.exe.*\/Delete\s+\/TN\s+"PulseControlAutostart"/i.test(nsh), 'customUnInstall must delete PulseControlAutostart task');
});

test('main.js: handles --tray startup, defaults minimizeToTray & autostart to true, and click-to-maximize tray behavior', () => {
  const mainSrc = fs.readFileSync(path.join(SRC, 'main', 'main.js'), 'utf8');

  assert.ok(mainSrc.includes('--tray'), 'main.js must handle --tray CLI flag');
  assert.ok(/minimizeToTray\s*:\s*true/.test(mainSrc), 'main.js must default minimizeToTray: true');
  assert.ok(/autostart\s*:\s*true/.test(mainSrc), 'main.js must default autostart: true');
  assert.ok(mainSrc.includes("tray.on('click'"), "main.js must register tray.on('click') handler");
  assert.ok(mainSrc.includes('maximize()'), 'main.js must call maximize() when opening/restoring the window');
});

// ============================================================================
// 11. v1.2.0 Hardware Telemetry, Anti-AI-Slop Compliance & Dark/Light Themes
// ============================================================================

test('v1.2.0 monitor.sampleTelemetry(): exposes GPU/Disk telemetry fields with valid types and non-blocking latency', async () => {
  const monitor = require(path.join(BACKEND, 'monitor.js'));

  const t0 = Date.now();
  const sample = await monitor.sampleTelemetry();
  const elapsedMs = Date.now() - t0;

  assert.ok(elapsedMs < 1500, `sampleTelemetry() should be non-blocking (<1500ms), took ${elapsedMs}ms`);

  const requiredKeys = [
    'gpuTempC',
    'gpuTempSource',
    'gpuPercent',
    'gpuVramUsedBytes',
    'gpuVramTotalBytes',
    'gpuFanRpm',
    'gpuPowerW',
    'diskPercent',
    'cpuTempC',
    'cpuTempSource',
  ];
  for (const key of requiredKeys) {
    assert.ok(key in sample, `sampleTelemetry() missing v1.2.0 key "${key}"`);
  }

  assert.ok(sample.gpuTempC === null || typeof sample.gpuTempC === 'number', 'gpuTempC must be number|null');
  assert.ok(sample.gpuTempSource === null || typeof sample.gpuTempSource === 'string', 'gpuTempSource must be string|null');
  assert.ok(
    sample.gpuPercent === null || (typeof sample.gpuPercent === 'number' && sample.gpuPercent >= 0 && sample.gpuPercent <= 100),
    'gpuPercent must be 0..100 or null'
  );
  assert.ok(
    sample.diskPercent === null || (typeof sample.diskPercent === 'number' && sample.diskPercent >= 0 && sample.diskPercent <= 100),
    'diskPercent must be 0..100 or null'
  );
});

test('v1.2.0 Anti-AI-Slop compliance: zero ambient-orb, ambient-bg, or backdrop-filter in styles.css and index.html', () => {
  const css = fs.readFileSync(path.join(SRC, 'renderer', 'styles.css'), 'utf8');
  const html = fs.readFileSync(path.join(SRC, 'renderer', 'index.html'), 'utf8');

  for (const forbidden of ['ambient-orb', 'ambient-bg', 'backdrop-filter']) {
    assert.ok(!css.includes(forbidden), `styles.css must not contain "${forbidden}"`);
    assert.ok(!html.includes(forbidden), `index.html must not contain "${forbidden}"`);
  }
});

test('v1.2.0 Dark & Light themes: both themes defined in styles.css and wired in main.js defaults', () => {
  const css = fs.readFileSync(path.join(SRC, 'renderer', 'styles.css'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(SRC, 'main', 'main.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(SRC, 'renderer', 'app.js'), 'utf8');

  assert.ok(/data-theme=['"]dark['"]/.test(css), 'styles.css must define data-theme="dark"');
  assert.ok(/data-theme=['"]light['"]/.test(css), 'styles.css must define data-theme="light"');
  assert.ok(/theme\s*:\s*['"]dark['"]/.test(mainSrc), 'main.js must default theme to dark');
  assert.ok(/['"]dark['"]\s*,\s*['"]light['"]/.test(mainSrc), 'main.js must validate both dark and light themes');
  assert.ok(appSrc.includes("setAttribute('data-theme'"), 'app.js must apply data-theme attribute to documentElement');
});

// ============================================================================
// 12. v1.2.1 Zero-Stutter Performance Overhaul Regression Tests
// ============================================================================

test('v1.2.1 monitor.js: zero PowerShell/WMI calls and exports pauseMonitoring/resumeMonitoring/shutdownMonitor', () => {
  const monitorSrc = fs.readFileSync(path.join(BACKEND, 'monitor.js'), 'utf8');
  const monitor = require(path.join(BACKEND, 'monitor.js'));

  for (const forbidden of ['runPowerShell', 'Get-CimInstance', 'Get-Counter', 'Get-NetAdapterStatistics']) {
    assert.ok(
      !monitorSrc.includes(forbidden),
      `monitor.js must not contain legacy PowerShell/WMI call "${forbidden}"`
    );
  }

  assert.equal(typeof monitor.pauseMonitoring, 'function', 'monitor.js must export pauseMonitoring()');
  assert.equal(typeof monitor.resumeMonitoring, 'function', 'monitor.js must export resumeMonitoring()');
  assert.equal(typeof monitor.shutdownMonitor, 'function', 'monitor.js must export shutdownMonitor()');

  // Lifecycle controls must execute cleanly without throwing
  monitor.pauseMonitoring();
  monitor.resumeMonitoring();
  monitor.shutdownMonitor();
});

test('v1.2.1 main.js: disables GPU hardware acceleration before whenReady and wires monitor lifecycle', () => {
  const mainSrc = fs.readFileSync(path.join(SRC, 'main', 'main.js'), 'utf8');

  const disableGpuIdx = mainSrc.indexOf('app.disableHardwareAcceleration()');
  const whenReadyIdx = mainSrc.indexOf('app.whenReady()');

  assert.ok(disableGpuIdx !== -1, 'main.js must call app.disableHardwareAcceleration()');
  assert.ok(whenReadyIdx !== -1, 'main.js must call app.whenReady()');
  assert.ok(
    disableGpuIdx < whenReadyIdx,
    'app.disableHardwareAcceleration() must be called BEFORE app.whenReady()'
  );

  assert.ok(mainSrc.includes('pauseMonitoring'), 'main.js must wire monitor.pauseMonitoring');
  assert.ok(mainSrc.includes('resumeMonitoring'), 'main.js must wire monitor.resumeMonitoring');
  assert.ok(mainSrc.includes('shutdownMonitor'), 'main.js must wire monitor.shutdownMonitor');

  for (const evt of ["'hide'", "'minimize'", "'blur'", "'show'", "'restore'", "'focus'", "'before-quit'"]) {
    assert.ok(mainSrc.includes(evt), `main.js must handle ${evt} event for idle hibernation`);
  }
});

test('v1.2.1+ renderer pages: dashboard.js, mypc.js, and memory.js gate polling with document.hidden and document.hasFocus(), and checkup.js has zero timers', () => {
  const pages = ['dashboard.js', 'mypc.js', 'memory.js'];
  for (const page of pages) {
    const src = fs.readFileSync(path.join(SRC, 'renderer', 'pages', page), 'utf8');
    assert.ok(src.includes('document.hidden'), `${page} must check document.hidden before polling`);
    assert.ok(src.includes('document.hasFocus()'), `${page} must check document.hasFocus() before polling`);
  }
  const checkupSrc = fs.readFileSync(path.join(SRC, 'renderer', 'pages', 'checkup.js'), 'utf8');
  assert.ok(!checkupSrc.includes('setInterval'), 'checkup.js must not leak setInterval timers');
});

// ============================================================================
// 13. v1.3.0 Feature, Seam & Performance Regression Tests
// ============================================================================

test('v2.6.0 sidebar: all 27 data-page entries in index.html map to registered window.PulsePages modules', () => {
  const html = fs.readFileSync(path.join(SRC, 'renderer', 'index.html'), 'utf8');
  const dataPages = [...html.matchAll(/data-page="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(dataPages.length, 27, `Expected 27 sidebar tabs, found ${dataPages.length}`);
  assert.equal(new Set(dataPages).size, 27, 'Duplicate data-page attributes found in index.html');
  assert.ok(dataPages.includes('overlay'), 'Sidebar must include data-page="overlay"');
  assert.ok(dataPages.includes('clips'), 'Sidebar must include data-page="clips"');
  assert.ok(dataPages.includes('clock'), 'Sidebar must include data-page="clock"');
  assert.ok(dataPages.includes('uninstaller'), 'Sidebar must include data-page="uninstaller"');
  assert.ok(dataPages.includes('drivers'), 'Sidebar must include data-page="drivers"');

  const registered = new Set();
  const pageFiles = collectFiles(path.join(SRC, 'renderer', 'pages'), ['.js']);
  for (const file of pageFiles) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/PulsePages(?:\.([a-zA-Z0-9_]+)|\[['"]([a-zA-Z0-9_]+)['"]\])\s*=/g)) {
      registered.add(m[1] || m[2]);
    }
  }

  for (const pageId of dataPages) {
    assert.ok(registered.has(pageId), `Sidebar tab data-page="${pageId}" is not registered on window.PulsePages`);
  }
});

test('v1.3.0 colors.js & defender.js: safe dryRun paths and read-only contracts', async () => {
  const colors = require(path.join(BACKEND, 'colors.js'));
  const defender = require(path.join(BACKEND, 'defender.js'));

  // colors.getColors()
  const cur = colors.getColors();
  assert.ok(typeof cur.brightness === 'number');
  assert.ok(typeof cur.contrast === 'number');
  assert.ok(typeof cur.gamma === 'number');
  assert.ok(typeof cur.warmth === 'number');
  assert.ok(typeof cur.preset === 'string');
  assert.ok(typeof cur.active === 'boolean');
  assert.ok(Array.isArray(cur.presets) && cur.presets.length >= 5);

  // colors dryRun apply & reset
  const dryApply = await colors.applyColors({ preset: 'gamer', dryRun: true });
  assert.equal(dryApply.ok, true);
  assert.equal(dryApply.dryRun, true);
  assert.equal(dryApply.preset, 'gamer');

  const dryReset = await colors.resetColors({ dryRun: true });
  assert.equal(dryReset.ok, true);
  assert.equal(dryReset.dryRun, true);
  assert.equal(dryReset.preset, 'default');
  assert.equal(dryReset.active, false);

  // defender dryRun allow & remove
  const defAllow = await defender.allowAppInDefender({ dryRun: true });
  assert.equal(defAllow.ok, true);
  assert.equal(defAllow.dryRun, true);
  assert.ok(Array.isArray(defAllow.paths) && defAllow.paths.length >= 1);

  const defRemove = await defender.removeAppExclusion({ dryRun: true });
  assert.equal(defRemove.ok, true);
  assert.equal(defRemove.dryRun, true);

  // defender.getInputDevices() read-only probe
  const inputDevs = await defender.getInputDevices();
  assert.ok(inputDevs && Array.isArray(inputDevs.mice) && inputDevs.mice.length >= 1);
  assert.ok(Array.isArray(inputDevs.keyboards) && inputDevs.keyboards.length >= 1);
  assert.ok(typeof inputDevs.mice[0].name === 'string' && inputDevs.mice[0].name.length > 0);
  assert.ok(typeof inputDevs.keyboards[0].name === 'string' && inputDevs.keyboards[0].name.length > 0);
});

test('v1.3.0 memory.getMemoryStats(): fast (<1500ms) execution via tasklist with valid RAM stats and topProcesses', async () => {
  const memory = require(path.join(BACKEND, 'memory.js'));
  const t0 = Date.now();
  const stats = await memory.getMemoryStats();
  const elapsed = Date.now() - t0;

  assert.ok(elapsed < 1500, `memory.getMemoryStats() took ${elapsed}ms, expected < 1500ms`);
  assert.ok(stats.totalBytes > 0);
  assert.ok(stats.usedPercent >= 0 && stats.usedPercent <= 100);
  assert.ok(Array.isArray(stats.topProcesses) && stats.topProcesses.length > 0);
});

test('v1.3.0 main.js & dashboard.js seams: TTL cache, resetColors on quit, and defender_ai routing', () => {
  const mainSrc = fs.readFileSync(path.join(SRC, 'main', 'main.js'), 'utf8');
  assert.ok(mainSrc.includes('cachedFetch'), 'main.js must implement cachedFetch');
  assert.ok(mainSrc.includes('invalidateCache'), 'main.js must implement invalidateCache');
  assert.ok(mainSrc.includes('resetColors({ persist: false })'), 'main.js must call resetColors({ persist: false }) on before-quit');
  assert.ok(mainSrc.includes('removeAppExclusion'), 'main.js must wire DEFENDER_REMOVE to removeAppExclusion');

  const dashSrc = fs.readFileSync(path.join(SRC, 'renderer', 'pages', 'dashboard.js'), 'utf8');
  assert.ok(dashSrc.includes("'defender_ai'"), 'dashboard.js must route privacidade/ia area clicks to defender_ai');
});

// ============================================================================
// 14. v1.4.0 Raw Input Mouse, Clips (FFmpeg) & Game Overlay Regression Tests
// ============================================================================

test('v1.4.0 rawmouse.js: exports startRawMouse, stopRawMouse, isRunning and stopRawMouse leaves isRunning() === false', () => {
  const rawmouse = require(path.join(BACKEND, 'rawmouse.js'));

  assert.equal(typeof rawmouse.startRawMouse, 'function');
  assert.equal(typeof rawmouse.stopRawMouse, 'function');
  assert.equal(typeof rawmouse.isRunning, 'function');
  assert.equal(typeof rawmouse.resetRawMouseStats, 'function');

  rawmouse.stopRawMouse();
  assert.equal(rawmouse.isRunning(), false, 'stopRawMouse() must leave isRunning() === false');
});

test('v1.4.0 clips.js: exports full contract, returns safe status, and blocks path traversal on deleteClip/openClipFile', async () => {
  const clips = require(path.join(BACKEND, 'clips.js'));

  const expectedFns = [
    'findFfmpeg',
    'installFfmpeg',
    'detectEncoder',
    'getSettings',
    'setSettings',
    'getStatus',
    'startBuffer',
    'stopBuffer',
    'saveClip',
    'startRecording',
    'stopRecording',
    'listClips',
    'openClipsFolder',
    'openClipFile',
    'deleteClip',
    'shutdownClips',
  ];
  for (const fn of expectedFns) {
    assert.equal(typeof clips[fn], 'function', `clips.js must export ${fn}()`);
  }

  // Path traversal & out-of-directory rejection
  const delBlocked = clips.deleteClip('C:\\Windows\\win.ini');
  assert.equal(delBlocked.ok, false, 'deleteClip must block files outside outputDir');
  assert.ok(typeof delBlocked.error === 'string' && delBlocked.error.length > 0);

  const openBlocked = await clips.openClipFile('C:\\Windows\\win.ini');
  assert.equal(openBlocked.ok, false, 'openClipFile must block files outside outputDir');

  const status = await clips.getStatus();
  assert.equal(typeof status.ffmpegInstalled, 'boolean');
  assert.equal(status.bufferActive, false);
  assert.equal(status.recordingActive, false);
  assert.ok(typeof status.outputDir === 'string' && status.outputDir.length > 0);
  assert.ok(status.settings && typeof status.settings.durationSec === 'number');
  assert.ok(Array.isArray(clips.listClips()));
});

test('v1.4.0 overlay.html, overlay.js & main.js: valid overlay files, globalShortcut, Zero-Stutter monitor coordination, and clean before-quit', () => {
  const overlayHtmlPath = path.join(SRC, 'renderer', 'overlay.html');
  const overlayJsPath = path.join(SRC, 'renderer', 'overlay.js');
  const overlayPagePath = path.join(SRC, 'renderer', 'pages', 'overlay.js');
  const mainSrc = fs.readFileSync(path.join(SRC, 'main', 'main.js'), 'utf8');

  assert.ok(fs.existsSync(overlayHtmlPath), 'src/renderer/overlay.html must exist');
  assert.ok(fs.existsSync(overlayJsPath), 'src/renderer/overlay.js must exist');
  assert.ok(fs.existsSync(overlayPagePath), 'src/renderer/pages/overlay.js must exist');

  const overlayHtml = fs.readFileSync(overlayHtmlPath, 'utf8');
  const overlayJs = fs.readFileSync(overlayJsPath, 'utf8');
  const overlayPage = fs.readFileSync(overlayPagePath, 'utf8');

  assert.ok(!overlayHtml.includes('backdrop-filter'), 'overlay.html must not use backdrop-filter');
  assert.ok(overlayJs.includes('onOverlayState'), 'overlay.js must subscribe to onOverlayState');
  assert.ok(overlayJs.includes('onOverlayMetrics'), 'overlay.js must subscribe to onOverlayMetrics');

  // Verify overlay config page uses canonical metric keys and shortcut key
  for (const key of ["key: 'cpu'", "key: 'gpu'", "key: 'net'", 'out.shortcut = out.hotkey']) {
    assert.ok(overlayPage.includes(key), `pages/overlay.js must align with main.js key (${key})`);
  }

  // Verify main.js wiring
  assert.ok(mainSrc.includes('globalShortcut'), 'main.js must wire globalShortcut');
  assert.ok(mainSrc.includes('overlayWindow'), 'main.js must manage overlayWindow');
  assert.ok(mainSrc.includes('isOverlayVisible()'), 'main.js pauseMonitorSafe must coordinate with isOverlayVisible()');
  assert.ok(mainSrc.includes('rm.stopRawMouse()'), 'main.js must call rawmouse.stopRawMouse() on before-quit');
  assert.ok(mainSrc.includes('cl.shutdownClips()'), 'main.js must call clips.shutdownClips() on before-quit');
  assert.ok(
    mainSrc.includes('rawmouse.startRawMouse({') && mainSrc.includes('dipToScreenRect'),
    'main.js must pass physical { bounds, onTick } to rawmouse.startRawMouse'
  );
});

test('v1.4.0 mouse-test.js: uses Raw Input IPC APIs and preserves pointermove fallback', () => {
  const mtSrc = fs.readFileSync(path.join(SRC, 'renderer', 'pages', 'mouse-test.js'), 'utf8');

  assert.ok(mtSrc.includes('startRawMouse'), 'mouse-test.js must call startRawMouse');
  assert.ok(mtSrc.includes('stopRawMouse'), 'mouse-test.js must call stopRawMouse on unmount');
  assert.ok(mtSrc.includes('onRawMouseTick'), 'mouse-test.js must subscribe to onRawMouseTick');
  assert.ok(mtSrc.includes('pointermove'), 'mouse-test.js must preserve pointermove fallback');
});

// ============================================================================
// 15. v1.5.0 Stability, Foreground Raw Input & UI Polish Regression Tests
// ============================================================================

test('v1.5.0+ rawmouse.js & preload.js: foreground dwFlags = 0 primary (pulse_rawmouse_v2.exe), RIDEV_INPUTSINK fallback, and payload forwarded in preload', () => {
  const rawmouseSrc = fs.readFileSync(path.join(BACKEND, 'rawmouse.js'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(SRC, 'main', 'preload.js'), 'utf8');
  const mtSrc = fs.readFileSync(path.join(SRC, 'renderer', 'pages', 'mouse-test.js'), 'utf8');

  assert.ok(rawmouseSrc.includes('pulse_rawmouse_v2.exe'), 'rawmouse.js must build pulse_rawmouse_v2.exe');
  assert.ok(/dwFlags\s*=\s*0\s*;/.test(rawmouseSrc), 'rawmouse.js must register foreground Raw Input with dwFlags = 0 first');
  assert.ok(rawmouseSrc.includes('RIDEV_INPUTSINK'), 'rawmouse.js must provide RIDEV_INPUTSINK fallback if foreground registration fails');
  assert.ok(
    /startRawMouse\s*:\s*\(\s*payload\s*\)\s*=>\s*ipcRenderer\.invoke\(\s*IPC\.MOUSE_RAW_START\s*,\s*payload\s*\)/.test(preloadSrc),
    'preload.js must forward payload in startRawMouse'
  );
  assert.ok(mtSrc.includes('startRawMouse({ bounds, boundsIsDip: true })'), 'mouse-test.js must pass { bounds, boundsIsDip: true } to startRawMouse');
});

test('v1.5.0 clips.js: uses +frag_keyframe+empty_moov, AMD transcoding GOP (not ultralowlatency), and supports displayBounds & onState', () => {
  const clipsSrc = fs.readFileSync(path.join(BACKEND, 'clips.js'), 'utf8');

  assert.ok(clipsSrc.includes('+frag_keyframe+empty_moov'), 'clips.js must pass +frag_keyframe+empty_moov for resilient MP4 recording');
  assert.ok(clipsSrc.includes("'-usage', 'transcoding'"), 'h264_amf must use transcoding usage so periodic keyframes emit for -f segment');
  assert.ok(!clipsSrc.includes("'-usage', 'ultralowlatency'"), 'h264_amf must not use ultralowlatency (infinite GOP breaks replay duration)');
  assert.ok(clipsSrc.includes('-sseof'), 'saveClip must trim to exact durationSec with -sseof');
  assert.ok(clipsSrc.includes('displayBounds'), 'clips.js must support displayBounds primary monitor capture');
  assert.ok(clipsSrc.includes('onState'), 'clips.js must support onState callback for unexpected process exit notifications');
});

test('v1.5.0 colors.js: supports persist: false and ±0.49 gamma clamp', async () => {
  const colorsSrc = fs.readFileSync(path.join(BACKEND, 'colors.js'), 'utf8');
  const colors = require(path.join(BACKEND, 'colors.js'));

  assert.ok(colorsSrc.includes('0.49'), 'colors.js must guard gamma ramp within ±0.49 of identity');
  assert.ok(colorsSrc.includes('persist'), 'colors.js must support persist option');

  const dryApplyNoPersist = await colors.applyColors({ preset: 'gamer', dryRun: true, persist: false });
  assert.equal(dryApplyNoPersist.ok, true);
  assert.equal(dryApplyNoPersist.dryRun, true);

  const dryResetNoPersist = await colors.resetColors({ dryRun: true, persist: false });
  assert.equal(dryResetNoPersist.ok, true);
  assert.equal(dryResetNoPersist.dryRun, true);
  assert.equal(dryResetNoPersist.active, false);
});

test('v1.5.0 tweaks-engine.js: supports boot/system in NUM_TO_SC_START and matchValues', () => {
  const engineSrc = fs.readFileSync(path.join(BACKEND, 'tweaks-engine.js'), 'utf8');

  assert.ok(/NUM_TO_SC_START[\s\S]*?0\s*:\s*['"]boot['"]/.test(engineSrc), 'NUM_TO_SC_START must include 0: "boot"');
  assert.ok(/NUM_TO_SC_START[\s\S]*?1\s*:\s*['"]system['"]/.test(engineSrc), 'NUM_TO_SC_START must include 1: "system"');
  assert.ok(engineSrc.includes('matchValues'), 'tweaks-engine.js must support action.matchValues');
});

test('v1.5.0 styles.css & monitor-test.js: defines .badge-accent, 3-col .quick-cards-grid, and requestFullscreen', () => {
  const css = fs.readFileSync(path.join(SRC, 'renderer', 'styles.css'), 'utf8');
  const monTestSrc = fs.readFileSync(path.join(SRC, 'renderer', 'pages', 'monitor-test.js'), 'utf8');

  assert.ok(/\.badge-accent\s*\{/.test(css), 'styles.css must define .badge-accent');
  assert.ok(
    /\.quick-cards-grid\s*\{[^}]*repeat\(\s*3\s*,/.test(css),
    'styles.css must define 3-column .quick-cards-grid'
  );
  assert.ok(monTestSrc.includes('requestFullscreen'), 'monitor-test.js must call requestFullscreen');
});

test('v1.5.0 main.js: async quitCleanupDone guard in before-quit', () => {
  const mainSrc = fs.readFileSync(path.join(SRC, 'main', 'main.js'), 'utf8');

  assert.ok(mainSrc.includes('quitCleanupDone'), 'main.js must use quitCleanupDone guard for async before-quit cleanup');
  assert.ok(
    /app\.on\(\s*['"]before-quit['"][\s\S]*?quitCleanupDone[\s\S]*?e\.preventDefault\(\)/.test(mainSrc),
    'before-quit must preventDefault on first invocation until async cleanup completes'
  );
});

test('v1.5.0+ overnight cycles: fast checkup, hidden power probe, per-game colors, Ctrl+K quick search & clickable dashboard cards', () => {
  const checkupSrc = fs.readFileSync(path.join(BACKEND, 'checkup.js'), 'utf8');
  const engineSrc = fs.readFileSync(path.join(BACKEND, 'tweaks-engine.js'), 'utf8');
  const games = require(path.join(BACKEND, 'games.js'));
  const appSrc = fs.readFileSync(path.join(SRC, 'renderer', 'app.js'), 'utf8');
  const dashSrc = fs.readFileSync(path.join(SRC, 'renderer', 'pages', 'dashboard.js'), 'utf8');
  const colorsUiSrc = fs.readFileSync(path.join(SRC, 'renderer', 'pages', 'colors.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(SRC, 'main', 'main.js'), 'utf8');

  assert.ok(!checkupSrc.includes('Add-Type -TypeDefinition'), 'checkup.js must not compile C# via Add-Type on every run');
  assert.ok(checkupSrc.includes('sysinfoData'), 'checkup.js must accept pre-cached sysinfoData');
  assert.ok(engineSrc.includes('powerAliasToGuid') && engineSrc.includes('psr.exe'), 'tweaks-engine.js must probe hidden power settings and psr.exe');

  const normGame = games.normalizeSettings({ colorPreset: 'gamer', pCoresOnly: true }, null);
  assert.equal(normGame.colorPreset, 'gamer');
  assert.equal(normGame.pCoresOnly, true);
  const normAcGame = games.normalizeSettings({ colorPreset: 'gamer', pCoresOnly: true }, 'Vanguard');
  assert.equal(normAcGame.colorPreset, 'gamer', 'per-game display colors remain safe with anti-cheat');
  assert.equal(normAcGame.pCoresOnly, false, 'pCoresOnly must stay locked with anti-cheat');

  assert.ok(appSrc.includes('openQuickSearch') && appSrc.includes('QUICK_NAV_ITEMS'), 'app.js must provide Ctrl+K quick search');
  assert.ok(dashSrc.includes('data-nav-page="tweaks_gpu"'), 'dashboard.js hardware cards must be clickable shortcuts');
  assert.ok(colorsUiSrc.includes('colGoGamesBtn'), 'colors.js must surface per-game colors link');
  assert.ok(mainSrc.includes('disable-gpu-shader-disk-cache'), 'main.js must disable gpu-shader-disk-cache');
  assert.ok(mainSrc.includes('showClipToast') && fs.existsSync(path.join(SRC, 'renderer', 'clip-toast.html')), 'floating Clip Saved OSD overlay must exist and be wired');
  assert.ok(mainSrc.includes('syncClipsAutomation'), 'main.js must wire syncClipsAutomation for autoStartWithApp and autoGameMode');

  const clips = require(path.join(BACKEND, 'clips.js'));
  assert.equal(typeof clips.listAudioDevices, 'function');
  assert.equal(typeof clips.startGameWatcher, 'function');
  assert.equal(typeof clips.stopGameWatcher, 'function');
  const clipSettings = clips.getSettings();
  assert.equal(typeof clipSettings.captureSystemAudio, 'boolean');
  assert.equal(typeof clipSettings.captureMic, 'boolean');
  assert.equal(typeof clipSettings.autoStartWithApp, 'boolean');
  assert.equal(typeof clipSettings.autoGameMode, 'boolean');

  // v2.0.0 Midnight Cobalt visual overhaul & 60 FPS dshow audio buffer fix
  const clipsSrc = fs.readFileSync(path.join(BACKEND, 'clips.js'), 'utf8');
  const gamesSrc = fs.readFileSync(path.join(BACKEND, 'games.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(SRC, 'renderer', 'styles.css'), 'utf8');
  assert.ok(clipsSrc.includes("'-audio_buffer_size', '40'"), 'clips.js must set -audio_buffer_size 40 on dshow mic to prevent 1 FPS stalls');
  assert.ok(clipsSrc.includes('ddagrab=output_idx=0'), 'clips.js must use DirectX 11 ddagrab for true 60 FPS capture');
  assert.ok(gamesSrc.includes('findSteamLocalCover'), 'games.js must detect local Steam cover posters');
  assert.ok(fs.existsSync(path.join(SRC, 'renderer', 'hw-art.js')), 'hw-art.js hardware SVG art library must exist');
  assert.ok(cssSrc.includes('#060d18') && cssSrc.includes('.pick-tiles-grid') && cssSrc.includes('.game-poster-grid'), 'styles.css must define Midnight Cobalt v2.0.0 classes');
});

// ============================================================================
// 16. v2.1.0 Stability, Registry Fallback, Fast Sysinfo, HW Art & Installer Tests
// ============================================================================

test('v2.1.2 disable_widgets (UCPD-safe Dsh + IsPrelaunchEnabled), disable_windows_recall (no hanging DISM), pulse_reg_helper_v1.exe, and Defender popup', () => {
  const { getTweakById } = require(path.join(BACKEND, 'tweaks-catalog.js'));
  const engineSrc = fs.readFileSync(path.join(BACKEND, 'tweaks-engine.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(SRC, 'renderer', 'app.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(SRC, 'main', 'main.js'), 'utf8');

  const widgets = getTweakById('disable_widgets');
  assert.ok(widgets, 'disable_widgets tweak must exist');
  const dshAction = widgets.actions.find(
    (a) => a.type === 'reg' && a.hive === 'HKLM' && /\\Dsh$/i.test(String(a.subkey || ''))
  );
  assert.ok(dshAction && dshAction.optionalIfDenied === true, 'disable_widgets HKLM\\...\\Dsh must have optionalIfDenied: true');
  const prelaunchAction = widgets.actions.find(
    (a) => a.type === 'reg' && a.hive === 'HKCU' && a.name === 'IsPrelaunchEnabled'
  );
  assert.ok(prelaunchAction, 'disable_widgets must include UCPD-safe HKCU\\...\\Dsh\\IsPrelaunchEnabled = 0');
  const taskbarDaAction = widgets.actions.find(
    (a) => a.type === 'reg' && String(a.name || '').toLowerCase() === 'taskbarda'
  );
  assert.equal(taskbarDaAction, undefined, 'disable_widgets must NOT write UCPD-locked TaskbarDa');

  const recall = getTweakById('disable_windows_recall');
  assert.ok(recall, 'disable_windows_recall tweak must exist');
  assert.equal(
    recall.actions.some((a) => a.type === 'feature'),
    false,
    'disable_windows_recall must use instant Group Policy keys without hanging DISM feature action'
  );

  assert.ok(engineSrc.includes('pulse_reg_helper_v1.exe'), 'tweaks-engine.js must use native pulse_reg_helper_v1.exe');
  assert.ok(engineSrc.includes('function regDotNetFallback('), 'tweaks-engine.js must define regDotNetFallback');
  assert.ok(engineSrc.includes('function blockedHint('), 'tweaks-engine.js must define blockedHint');
  assert.ok(appSrc.includes('maybeShowDefenderWelcomeModal'), 'app.js must show first-launch Windows Defender welcome modal');
  assert.ok(
    appSrc.includes('onMount: ({ bodyEl, footerEl, close }) =>'),
    'maybeShowDefenderWelcomeModal must destructure { bodyEl, footerEl, close } matching openInfoModal'
  );
  assert.ok(mainSrc.includes('defenderPromptDismissed'), 'main.js DEFAULT_SETTINGS must persist defenderPromptDismissed');
});

test('v2.1.0 cleanup.js: SHQUERYRBINFO struct does NOT use Pack = 4', () => {
  const cleanupSrc = fs.readFileSync(path.join(BACKEND, 'cleanup.js'), 'utf8');
  assert.ok(cleanupSrc.includes('struct SHQUERYRBINFO'), 'cleanup.js must define SHQUERYRBINFO');
  assert.ok(!/Pack\s*=\s*4/.test(cleanupSrc), 'cleanup.js must NOT use Pack = 4 on SHQUERYRBINFO (breaks x64 alignment)');
});

test('v2.1.0 sysinfo.getQuickSystemInfo(): returns fast valid data (quick: true) in < 200ms', () => {
  const sysinfo = require(path.join(BACKEND, 'sysinfo.js'));
  assert.equal(typeof sysinfo.getQuickSystemInfo, 'function', 'sysinfo must export getQuickSystemInfo');

  const t0 = Date.now();
  const quick = sysinfo.getQuickSystemInfo();
  const elapsedMs = Date.now() - t0;

  assert.ok(elapsedMs < 200, `getQuickSystemInfo() took ${elapsedMs}ms, expected < 200ms`);
  assert.equal(quick.quick, true, 'getQuickSystemInfo() must return quick: true');
  assert.ok(quick.cpu && typeof quick.cpu.name === 'string' && quick.cpu.name.length > 0, 'quick.cpu.name must be non-empty');
  assert.ok(quick.memory && quick.memory.totalBytes > 0, 'quick.memory.totalBytes must be > 0');
  assert.ok(quick.os && typeof quick.os.hostname === 'string', 'quick.os.hostname must be a string');
});

test('v2.1.0 hw-art.js: exports igpuChip, hddDrive, usbDrive, and storageArt', () => {
  const hwArtSrc = fs.readFileSync(path.join(SRC, 'renderer', 'hw-art.js'), 'utf8');
  for (const fn of ['igpuChip', 'hddDrive', 'usbDrive', 'storageArt']) {
    assert.ok(
      new RegExp(`function\\s+${fn}\\s*\\(`).test(hwArtSrc),
      `hw-art.js must define function ${fn}()`
    );
    assert.ok(
      new RegExp(`window\\.PulseArt\\s*=\\s*\\{[\\s\\S]*?\\b${fn}\\b`).test(hwArtSrc),
      `hw-art.js must export ${fn} on window.PulseArt`
    );
  }
});

test('v2.1.0 installer.nsh: customInstall has no .ps1 drop or Bypass PowerShell, customUnInstall stops PulseControl.exe', () => {
  const nsh = fs.readFileSync(path.join(ROOT, 'build', 'installer.nsh'), 'utf8');
  const installBlock = (nsh.match(/!macro\s+customInstall([\s\S]*?)!macroend/i) || [])[1] || '';
  const uninstallBlock = (nsh.match(/!macro\s+customUnInstall([\s\S]*?)!macroend/i) || [])[1] || '';

  assert.ok(!/\.ps1\b/i.test(installBlock), 'customInstall must NOT drop any .ps1 file');
  assert.ok(
    !/powershell\.exe.*-ExecutionPolicy\s+Bypass/i.test(installBlock),
    'customInstall must NOT run powershell.exe -ExecutionPolicy Bypass'
  );
  assert.ok(
    /PulseControl\.exe/i.test(uninstallBlock) && /taskkill/i.test(uninstallBlock),
    'customUnInstall must stop PulseControl.exe'
  );
});

test('v2.2.0 PawnIO CPU temp, dual GPU/CPU gauges on Meu PC, safeColor var fallback, Overlay cpuTemp default, and Dark select color-scheme', () => {
  assert.ok(fs.existsSync(path.join(BACKEND, 'pawnio', 'AMDFamily17.bin')), 'AMDFamily17.bin must be bundled');
  assert.ok(fs.existsSync(path.join(BACKEND, 'pawnio', 'IntelMSR.bin')), 'IntelMSR.bin must be bundled');
  const monSrc = fs.readFileSync(path.join(BACKEND, 'monitor.js'), 'utf8');
  assert.ok(monSrc.includes('PawnIOLib.dll') && monSrc.includes('ioctl_read_smn') && monSrc.includes('ioctl_read_msr'), 'monitor.js must integrate PawnIO AMD + Intel CPU temp');
  const mypcSrc = fs.readFileSync(path.join(SRC, 'renderer', 'pages', 'mypc.js'), 'utf8');
  assert.ok(mypcSrc.includes('ramUsedPercent') && mypcSrc.includes('mypcLiveCpuTemp'), 'mypc.js must read ramUsedPercent and show live CPU temp');
  const mainSrc = fs.readFileSync(path.join(SRC, 'main', 'main.js'), 'utf8');
  assert.ok(/cpuTemp:\s*true/.test(mainSrc), 'Overlay DEFAULT_OVERLAY_CONFIG must enable cpuTemp by default');
  const cssSrc = fs.readFileSync(path.join(SRC, 'renderer', 'styles.css'), 'utf8');
  assert.ok(cssSrc.includes('color-scheme: dark;') && cssSrc.includes('color-scheme: light;'), 'styles.css must set color-scheme for native selects');
});

test('v2.3.0 clock.js: NTP/HTTP checkClock(), safe dryRun syncClock(), and Relógio e Hora UI page', async () => {
  const clock = require(path.join(BACKEND, 'clock.js'));
  assert.equal(typeof clock.checkClock, 'function');
  assert.equal(typeof clock.syncClock, 'function');
  assert.ok(Array.isArray(clock.NTP_SERVERS) && clock.NTP_SERVERS.length >= 3);

  const check = await clock.checkClock();
  assert.equal(check.ok, true);
  assert.ok(Number.isFinite(check.offsetMs), 'checkClock must return numeric offsetMs');
  assert.ok(['NTP', 'HTTP'].includes(check.protocol), 'checkClock protocol must be NTP or HTTP');
  assert.ok(check.timezone && typeof check.timezone.label === 'string');

  const sim = await clock.syncClock({ dryRun: true });
  assert.equal(sim.ok, true);
  assert.equal(sim.dryRun, true);

  const pageSrc = fs.readFileSync(path.join(SRC, 'renderer', 'pages', 'clock.js'), 'utf8');
  assert.ok(pageSrc.includes('window.PulsePages.clock'), 'clock.js page must register window.PulsePages.clock');
  assert.ok(pageSrc.includes('document.hidden') && pageSrc.includes('A.runTask'), 'clock.js timer must be visibility-gated and runSync must use A.runTask (background mode)');
  const clockBackendSrc = fs.readFileSync(path.join(BACKEND, 'clock.js'), 'utf8');
  assert.ok(clockBackendSrc.includes('SeSystemtimePrivilege') && clockBackendSrc.includes('--offset') && clockBackendSrc.includes('tryPowerShellSetDate') && clockBackendSrc.includes('MaxPosPhaseCorrection'), 'clock.js backend must support SeSystemtimePrivilege + live --offset + PowerShell Set-Date + w32time multi-fallback');

  const repairSrc = fs.readFileSync(path.join(BACKEND, 'repair.js'), 'utf8');
  assert.ok(repairSrc.includes('runOnlineDiskScan') && repairSrc.includes('Repair-Volume') && repairSrc.includes('chcp 65001'), 'repair.js must use UTF-8 console + Repair-Volume fallback for online disk scan');

  // v2.4.0 Background task mode & Clipes encoder disk cache
  const html = fs.readFileSync(path.join(SRC, 'renderer', 'index.html'), 'utf8');
  const appSrc = fs.readFileSync(path.join(SRC, 'renderer', 'app.js'), 'utf8');
  const clipsSrc = fs.readFileSync(path.join(BACKEND, 'clips.js'), 'utf8');
  assert.ok(html.includes('id="taskBgBtn"') && html.includes('id="bgTaskPill"'), 'index.html must include taskBgBtn and bgTaskPill for background task mode');
  assert.ok(appSrc.includes('reopenActiveTaskModal') && appSrc.includes('updateBgTaskPill'), 'app.js must wire background task minimize/reopen flow');
  assert.ok(clipsSrc.includes('clips_encoder_cache.json'), 'clips.js must disk-cache detected FFmpeg encoder');

  // v2.4.1 Peripheral safety: mouclass/kbdclass queues must NOT be recommended, SearchOrderConfig removed, USB Selective Suspend added
  const { getTweakById } = require(path.join(BACKEND, 'tweaks-catalog.js'));
  const mq = getTweakById('mouse_input_queue');
  const kq = getTweakById('keyboard_input_queue');
  const co = getTweakById('block_peripheral_coinstallers');
  const usbSus = getTweakById('disable_usb_selective_suspend');
  assert.equal(mq.recommended, false, 'mouse_input_queue must NOT be recommended (causes lock/unlock freeze)');
  assert.equal(mq.caution, true, 'mouse_input_queue must carry caution warning');
  assert.equal(kq.recommended, false, 'keyboard_input_queue must NOT be recommended');
  assert.equal(kq.caution, true, 'keyboard_input_queue must carry caution warning');
  assert.equal(
    co.actions.some((a) => a.name === 'SearchOrderConfig'),
    false,
    'block_peripheral_coinstallers must NOT disable SearchOrderConfig'
  );
  assert.ok(usbSus && usbSus.recommended === true && usbSus.deviceGroup === 'mouse', 'disable_usb_selective_suspend must be recommended under mouse');
  const repair = require(path.join(BACKEND, 'repair.js'));
  assert.ok(repair.listRepairTasks().some((t) => t.id === 'reset_peripherals'), 'repair.js must provide 1-click reset_peripherals task');
});

test('v2.5.0 Complete Uninstaller safety denylist & 5-agent performance optimizations', async () => {
  const uninst = require(path.join(BACKEND, 'uninstaller.js'));
  assert.equal(typeof uninst.listInstalledApps, 'function');
  assert.equal(typeof uninst.scanLeftovers, 'function');
  assert.equal(typeof uninst.uninstallApp, 'function');
  assert.equal(typeof uninst.cleanLeftovers, 'function');
  assert.equal(typeof uninst.isProtectedPath, 'function');

  for (const p of ['C:\\', 'C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)', process.env.APPDATA || 'C:\\Users\\x\\AppData\\Roaming']) {
    assert.equal(uninst.isProtectedPath(p), true, `Protected path must be blocked: ${p}`);
  }
  const simClean = await uninst.cleanLeftovers([], { dryRun: true });
  assert.equal(simClean.ok, true);

  const clipsSrc = fs.readFileSync(path.join(BACKEND, 'clips.js'), 'utf8');
  assert.ok(clipsSrc.includes('winutil.getDataDir()'), 'clips.js encoder cache must use winutil.getDataDir()');
  assert.ok(clipsSrc.includes('asetpts=PTS-STARTPTS') && clipsSrc.includes('normalize=0'), 'clips.js must reset audio PTS with asetpts=PTS-STARTPTS before amix so WASAPI system audio and dshow mic stay synced');
  const mainSrc = fs.readFileSync(path.join(SRC, 'main', 'main.js'), 'utf8');
  assert.ok(mainSrc.includes('!IS_TRAY_START || IS_SMOKE_TEST'), 'main.js must skip eager window creation in --tray mode');
  const appSrc = fs.readFileSync(path.join(SRC, 'renderer', 'app.js'), 'utf8');
  assert.ok(appSrc.includes('logBox.childElementCount > 500'), 'app.js must cap #taskLogBox at 500 nodes');

  // v2.5.1 Instalar apps & Desinstalador in Ferramentas + native app icons
  const html = fs.readFileSync(path.join(SRC, 'renderer', 'index.html'), 'utf8');
  const ferramentasBlock = (html.match(/Ferramentas<\/div>([\s\S]*?)Sistema<\/div>/) || [])[1] || '';
  assert.ok(ferramentasBlock.includes('data-page="apps"'), 'Instalar apps must be in Ferramentas section');
  assert.ok(ferramentasBlock.includes('data-page="uninstaller"'), 'Desinstalador must be in Ferramentas section');
  assert.ok(mainSrc.includes('UNINSTALLER_ICONS') && mainSrc.includes('app.getFileIcon'), 'main.js must extract native app icons via app.getFileIcon');

  // v2.6.0 Drivers tab in Sistema + fast listDrivers + safe dryRun install/backup
  const sistemaBlock = (html.match(/Sistema<\/div>([\s\S]*?)<\/nav>/) || [])[1] || '';
  assert.ok(sistemaBlock.includes('data-page="drivers"'), 'Drivers tab must be in Sistema section');
  const drivers = require(path.join(BACKEND, 'drivers.js'));
  assert.equal(typeof drivers.listDrivers, 'function');
  assert.equal(typeof drivers.checkDriverUpdates, 'function');
  assert.equal(typeof drivers.installDriverUpdates, 'function');
  assert.equal(typeof drivers.backupDrivers, 'function');
  const drvList = await drivers.listDrivers();
  assert.equal(drvList.ok, true);
  assert.ok(drvList.drivers.length > 0, 'listDrivers must detect installed hardware drivers');
  const simInstall = await drivers.installDriverUpdates(['test-id'], { dryRun: true });
  assert.equal(simInstall.ok, true);
  assert.equal(simInstall.dryRun, true);
  const simBackup = await drivers.backupDrivers({ dryRun: true });
  assert.equal(simBackup.ok, true);
  assert.equal(simBackup.dryRun, true);
});

test('v2.7.0 updater.js: HTTPS domain allowlist, semver comparison, filename validation, and zero-secret audit', () => {
  const updater = require(path.join(BACKEND, 'updater.js'));

  // Config contract
  const cfg = updater.getUpdaterConfig();
  assert.equal(cfg.provider, 'github');
  assert.equal(cfg.currentVersion, '2.7.12');
  assert.equal(typeof cfg.configured, 'boolean');

  // Auto-popup + silent update + formatted post-update Patch Notes (v2.7.12)
  assert.equal(typeof updater.downloadUpdate, 'function');
  assert.equal(typeof updater.applyDownloadedUpdate, 'function');
  assert.equal(typeof updater.consumePendingPatchNotes, 'function');
  const dryApply = updater.applyDownloadedUpdate({ dryRun: true, latestVersion: '2.8.0' });
  assert.equal(dryApply.ok, true);
  assert.equal(dryApply.dryRun, true);
  assert.equal(dryApply.shouldQuit, false);

  const html = fs.readFileSync(path.join(SRC, 'renderer', 'index.html'), 'utf8');
  const appSrc = fs.readFileSync(path.join(SRC, 'renderer', 'app.js'), 'utf8');
  const updaterSrc = fs.readFileSync(path.join(BACKEND, 'updater.js'), 'utf8');
  assert.ok(updaterSrc.includes('pulse_updater_v1.exe') && updaterSrc.includes('/target:winexe'), 'updater.js must use native winexe helper (zero CMD/PowerShell windows) for silent updates');
  const mainSrc = fs.readFileSync(path.join(SRC, 'main', 'main.js'), 'utf8');
  assert.ok(mainSrc.includes('partial.defenderPromptDismissed') && mainSrc.includes('partial.defenderPromptVersion'), 'main.js saveSettings must persist defenderPromptDismissed and defenderPromptVersion');
  assert.equal(html.includes('id="updateAvailPill"'), false, 'index.html must NOT show topbar updateAvailPill icon');
  assert.ok(appSrc.includes('showUpdatePopupWhenIdle') && appSrc.includes('Você quer atualizar'), 'app.js must open automatic center-screen update popup');
  assert.ok(appSrc.includes('openRestartToUpdateModal') && appSrc.includes('Será necessário reiniciar o aplicativo'), 'app.js must prompt before restarting to apply silent update');
  assert.ok(appSrc.includes('maybeShowPostUpdatePatchNotes') && appSrc.includes('formatPatchNotesHtml'), 'app.js must display formatted scrollable patch notes after auto-update');

  // Semver comparison
  assert.equal(updater.compareSemver('2.8.0', '2.7.0'), 1);
  assert.equal(updater.compareSemver('v2.7.2', '2.7.0'), 1);
  assert.equal(updater.compareSemver('2.7.0', '2.7.0'), 0);
  assert.equal(updater.compareSemver('2.6.9', '2.7.0'), -1);
  assert.equal(updater.compareSemver('3.0.0', '2.99.99'), 1);

  // Strict HTTPS host allowlist
  assert.doesNotThrow(() => updater.assertAllowedHttpsUrl('https://api.github.com/repos/user/repo/releases/latest'));
  assert.doesNotThrow(() => updater.assertAllowedHttpsUrl('https://github.com/user/repo/releases/download/v2.8.0/PulseControl-Setup-2.8.0-x64.exe'));
  assert.doesNotThrow(() => updater.assertAllowedHttpsUrl('https://objects.githubusercontent.com/some-asset'));
  assert.throws(() => updater.assertAllowedHttpsUrl('http://github.com/user/repo'), /Protocolo inseguro/);
  assert.throws(() => updater.assertAllowedHttpsUrl('https://evil.example.com/setup.exe'), /Domínio não autorizado/);
  assert.throws(() => updater.assertAllowedHttpsUrl('https://github.com.evil.com/setup.exe'), /Domínio não autorizado/);
  assert.throws(() => updater.assertAllowedHttpsUrl('not-a-url'), /URL de atualização inválida/);

  // Strict installer filename validation
  assert.equal(updater.SAFE_SETUP_NAME_RE.test('PulseControl-Setup-2.8.0-x64.exe'), true);
  assert.equal(updater.SAFE_SETUP_NAME_RE.test('..\\evil.exe'), false);
  assert.equal(updater.SAFE_SETUP_NAME_RE.test('malware.exe'), false);
  assert.equal(updater.SAFE_SETUP_NAME_RE.test('PulseControl-Setup-2.8.0-x64.exe.bat'), false);

  // Zero leaked credentials / GitHub tokens / private keys across src/ & scripts/
  const auditFiles = [
    ...collectFiles(SRC, ['.js', '.html', '.css', '.json']),
    ...collectFiles(path.join(ROOT, 'scripts'), ['.ps1', '.js', '.json']),
  ];
  const secretPatterns = [
    { name: 'GitHub PAT (ghp_)', re: /\bghp_[A-Za-z0-9]{20,}\b/ },
    { name: 'GitHub Fine-grained PAT', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
    { name: 'GitHub OAuth token', re: /\bgho_[A-Za-z0-9]{20,}\b/ },
    { name: 'Private Key PEM', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
    { name: 'Hardcoded personal path', re: new RegExp(`C:\\\\Users\\\\${os.userInfo().username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i') },
  ];
  for (const file of auditFiles) {
    const content = fs.readFileSync(file, 'utf8');
    for (const { name, re } of secretPatterns) {
      assert.ok(!re.test(content), `Security audit failed: ${name} found in ${path.relative(ROOT, file)}`);
    }
  }
});

test.after(() => {
  const monitor = require(path.join(BACKEND, 'monitor.js'));
  if (typeof monitor.shutdownMonitor === 'function') {
    monitor.shutdownMonitor();
  }
});
