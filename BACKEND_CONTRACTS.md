# PulseControl — Backend Module Export Contracts (CommonJS)

Every backend module uses `'use strict';` and CommonJS (`module.exports`).

## 1. `src/backend/winutil.js`
- `getDataDir(): string` — returns `%LOCALAPPDATA%\PulseControl` (creates if missing).
- `isAdmin(): Promise<boolean>` — checks Windows Administrator privilege (cached).
- `relaunchAsAdmin(exePath?: string, args?: string[]): Promise<{ ok: boolean, error?: string }>`
- `runCommand(exe: string, args?: string[], opts?: { timeoutMs?: number, onLine?: (line: string) => void, signal?: AbortSignal, cwd?: string }): Promise<{ code: number, stdout: string, stderr: string }>`
- `runPowerShell(script: string, opts?: { timeoutMs?: number, onLine?: (line: string) => void, signal?: AbortSignal }): Promise<{ code: number, stdout: string, stderr: string }>`
- `runPowerShellJson(script: string, opts?: { timeoutMs?: number }): Promise<any>`
- `regGet(hive: 'HKLM'|'HKCU'|'HKU', subkey: string, name: string): Promise<{ exists: boolean, type: string|null, value: any }>`
- `regSet(hive: 'HKLM'|'HKCU'|'HKU', subkey: string, name: string, type: 'REG_DWORD'|'REG_QWORD'|'REG_SZ'|'REG_EXPAND_SZ'|'REG_BINARY', value: any): Promise<void>`
- `regDelete(hive: 'HKLM'|'HKCU'|'HKU', subkey: string, name: string): Promise<void>`
- `regDeleteKey(hive: 'HKLM'|'HKCU'|'HKU', subkey: string): Promise<void>`
- `regKeyExists(hive: 'HKLM'|'HKCU'|'HKU', subkey: string): Promise<boolean>`
- `regSnapshot(hive: 'HKLM'|'HKCU'|'HKU', subkey: string, name: string): Promise<{ hive, subkey, name, exists, type, value }>`
- `regRestore(snapshot: { hive, subkey, name, exists, type, value }): Promise<void>`
- `createRestorePoint(description?: string): Promise<{ ok: boolean, output: string }>`
- `humanSize(bytes: number): string`
- `expandEnv(str: string): string`

## 2. `src/backend/history.js`
- `getHistoryPath(customPath?: string): string`
- `loadHistory(customPath?: string): Array<HistoryEntry>` (newest first)
- `recordChange(entry: { kind, title, category, tweakId?, ops, reversible? }, customPath?: string): HistoryEntry`
- `markUndone(entryId: string, customPath?: string): boolean`
- `getLatestEntryForTweak(tweakId: string, customPath?: string): HistoryEntry | null`
- `undoEntry(entryId: string, undoRunner: (ops, opts) => Promise<void>, opts?: { dryRun?, onLog?, customPath? }): Promise<{ ok: boolean, title?: string, error?: string }>`
- `clearHistory(customPath?: string): void`

## 3. `src/backend/tweaks-catalog.js`
- `CATEGORIES: Array<{ id, label, description, icon }>`
- `TWEAKS: Array<TweakDef>` (~75+ tweaks across desempenho, jogos, privacidade, ia, rede, aparencia, geral)
- `DEBLOAT_LEVELS: { essencial: string[], recomendado: string[], agressivo: string[] }`
- `getTweakById(id: string): TweakDef | null`

## 4. `src/backend/tweaks-engine.js`
- `getMachineInfo(): Promise<{ isLaptop, build, win11, ramGb, isSsd }>`
- `readAllStates(): Promise<{ states: Record<string, boolean|null>, score: { applied, recommended, percent }, machine }>`
- `applyTweaks(ids: string[], opts?: { dryRun?: boolean, createRestorePoint?: boolean, onLog?: fn, signal?: AbortSignal }): Promise<{ ok, applied, skipped, failed, rebootNeeded, explorerRestarted }>`
- `revertTweaks(ids: string[], opts?: { dryRun?: boolean, onLog?: fn, signal?: AbortSignal }): Promise<{ ok, reverted, failed, rebootNeeded }>`
- `revertAll(opts?: { dryRun?: boolean, onLog?: fn, signal?: AbortSignal }): Promise<{ ok, reverted, failed, rebootNeeded }>`
- `runUndoOps(ops: Array<object>, opts?: { dryRun?: boolean, onLog?: fn }): Promise<void>`

## 5. `src/backend/profiles.js`
- `BUILTIN_PROFILES: Array<Profile>`
- `listProfiles(customPath?: string): Array<Profile>`
- `getProfileById(id: string, customPath?: string): Profile | null`
- `saveUserProfile(input: { id?, name, description?, tweakIds }, customPath?: string): Profile`
- `deleteUserProfile(id: string, customPath?: string): boolean`
- `exportProfile(id: string, filePath: string, customPath?: string): { ok: boolean, path: string }`
- `importProfile(filePath: string, customPath?: string): { profile: Profile, unknownIds: string[] }`

## 6. `src/backend/memory.js`
- `getMemoryStats(): Promise<{ totalBytes, usedBytes, freeBytes, availableBytes, cachedBytes, usedPercent, topProcesses: Array<{ pid, name, rssBytes, protected, canClose }> }>`
- `cleanMemory(opts?: { dryRun?: boolean, onLog?: fn }): Promise<{ ok, dryRun, beforePercent, afterPercent, freedBytes, freedHuman, steps }>`
- `killProcess(pid: number, opts?: { force?: boolean }): Promise<{ ok, message }>`

## 7. `src/backend/cleanup.js`
- `TARGETS: Array<CleanupTarget>`
- `getTargets(): Array<CleanupTarget>`
- `measureTargets(ids?: string[]): Promise<Array<{ id, title, description, bytes, files, humanSize, caution? }>>`
- `runCleanup(ids: string[], opts?: { dryRun?: boolean, onLog?: fn, signal?: AbortSignal }): Promise<{ ok, dryRun, totalFreedBytes, totalFreedHuman, totalFiles, results }>`

## 8. `src/backend/debloat.js`
- `CATALOG: Array<BloatDef>`
- `listInstalledBloat(): Promise<Array<{ pattern, name, packageFullName, title, description, note?, caution: boolean, removable: boolean }>>`
- `removeBloatApps(names: string[], opts?: { dryRun?: boolean, onLog?: fn, signal?: AbortSignal }): Promise<{ ok, dryRun, removed, failed }>`

## 9. `src/backend/startup.js`
- `listStartupItems(): Promise<Array<{ id, name, command, source, hive, regPath, approvedHive, approvedPath, enabled, isFolder }>>`
- `setStartupEnabled(item: object, enabled: boolean): Promise<{ ok, enabled, message }>`

## 10. `src/backend/repair.js`
- `TASKS: Array<RepairTask>`
- `listRepairTasks(): Array<RepairTask>`
- `runRepairTask(taskId: string, opts?: { dryRun?: boolean, onLog?: fn, signal?: AbortSignal }): Promise<{ ok, dryRun, taskId, rebootHint? }>`

## 11. `src/backend/apps.js` & `src/backend/apps-catalog.json`
- `getCatalog(): Array<{ id, name, wingetId, category, categoryLabel, description, link, favorite? }>`
- `getInstalledWingetIds(): Promise<string[]>`
- `installApps(ids: string[], opts?: { dryRun?: boolean, onLog?: fn, signal?: AbortSignal }): Promise<{ ok, results }>`
- `uninstallApps(ids: string[], opts?: { dryRun?: boolean, onLog?: fn, signal?: AbortSignal }): Promise<{ ok, results }>`
- `upgradeAllApps(opts?: { dryRun?: boolean, onLog?: fn, signal?: AbortSignal }): Promise<{ ok, output }>`

## 12. `src/backend/sysinfo.js`
- `getSystemInfo(): Promise<{ cpu, gpu, memory, motherboard, disks, os, displays, uptimeSeconds }>`

## 13. `src/backend/checkup.js`
- `runCheckup(opts?: { onProgress?: fn }): Promise<{ score: { ok, warn, fail, total }, items: Array<{ id, group, title, status: 'ok'|'warn'|'fail'|'info', headline, detail, actionPage? }> }>`

## 14. `src/backend/games.js`
- `listGames(): Promise<Array<{ key, name, store, exePath, installDir, launchUri, antiCheat: string|null, settings }>>`
- `addCustomGame(exePath: string, name?: string): Promise<object>`
- `removeCustomGame(key: string): Promise<boolean>`
- `setGameSettings(key: string, config: { highPerfGpu?, classicFullscreen?, highPriority?, pCoresOnly?, freeRam?, profileId? }): Promise<object>`
- `launchGame(key: string, options?: object, opts?: { onLog?: fn }): Promise<{ ok, message, antiCheatProtected }>`

## 15. `src/backend/monitor.js`
- `sampleTelemetry(): Promise<{ timestamp, cpuPercent, ramUsedPercent, ramUsedBytes, ramTotalBytes, uptimeSeconds, netRxBps, netTxBps, cpuTempC: number|null, gpuTempC: number|null }>`

## 16. `src/backend/display.js`
- `listDisplays(): Promise<Array<{ device, adapter, width, height, currentHz, maxHz, needsUpgrade }>>`
- `setMaxRefreshRates(opts?: { dryRun?: boolean, onLog?: fn }): Promise<{ ok, changed: Array<{ device, fromHz, toHz }> }>`

## 17. `src/backend/network.js`
- `runSpeedtest(opts?: { onProgress?: fn, signal?: AbortSignal }): Promise<{ pingMs, jitterMs, downloadMbps, uploadMbps, serverInfo }>`
- `startPacketLoss(opts: { host, count?, intervalMs?, onTick?: fn, onDone?: fn }): Promise<{ started: boolean }>`
- `stopPacketLoss(): { stopped: boolean }`
- `runTraceroute(host: string, opts?: { onProgress?: fn, signal?: AbortSignal }): Promise<{ host, hops: Array<{ hop, ip, avgMs, lossPercent }>, verdict }>`
