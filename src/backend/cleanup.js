'use strict';

const fs = require('fs');
const path = require('path');
const winutil = require('./winutil');

/**
 * Resolve dinamicamente os caminhos de cache de navegadores (apenas pastas de cache,
 * nunca tocando senhas, cookies, histórico, favoritos ou sessões).
 */
function getBrowserCachePaths() {
  const localAppData = winutil.expandEnv('%LOCALAPPDATA%');
  const paths = [];

  const chromiumRoots = [
    path.join(localAppData, 'Google', 'Chrome', 'User Data'),
    path.join(localAppData, 'Microsoft', 'Edge', 'User Data'),
    path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'User Data'),
    path.join(localAppData, 'Opera Software', 'Opera Stable'),
    path.join(localAppData, 'Opera Software', 'Opera GX Stable'),
  ];

  const chromiumCacheSubdirs = [
    path.join('Cache', 'Cache_Data'),
    'Cache',
    'Code Cache',
    'GPUCache',
    'GrShaderCache',
    'ShaderCache',
  ];

  for (const root of chromiumRoots) {
    if (!root || !fs.existsSync(root)) continue;
    let stat;
    try {
      stat = fs.lstatSync(root);
      if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
    } catch {
      continue;
    }

    // Opera guarda o cache diretamente na raiz do perfil; Chrome/Edge/Brave usam Default / Profile N
    const isOpera = root.toLowerCase().includes('opera');
    const profileDirs = [];

    if (isOpera) {
      profileDirs.push(root);
    } else {
      try {
        const entries = fs.readdirSync(root);
        for (const entry of entries) {
          if (entry === 'Default' || /^Profile \d+$/i.test(entry) || entry === 'Guest Profile') {
            const p = path.join(root, entry);
            try {
              const st = fs.lstatSync(p);
              if (!st.isSymbolicLink() && st.isDirectory()) {
                profileDirs.push(p);
              }
            } catch {
              // ignora
            }
          }
        }
      } catch {
        // ignora
      }
    }

    for (const prof of profileDirs) {
      for (const sub of chromiumCacheSubdirs) {
        const candidate = path.join(prof, sub);
        if (fs.existsSync(candidate)) {
          // Evita duplicar Cache e Cache\Cache_Data simultaneamente
          if (sub === 'Cache' && fs.existsSync(path.join(prof, 'Cache', 'Cache_Data'))) {
            continue;
          }
          paths.push(candidate);
        }
      }
    }
  }

  // Firefox: %LOCALAPPDATA%\Mozilla\Firefox\Profiles\<perfil>\cache2
  const ffRoot = path.join(localAppData, 'Mozilla', 'Firefox', 'Profiles');
  if (fs.existsSync(ffRoot)) {
    try {
      const entries = fs.readdirSync(ffRoot);
      for (const entry of entries) {
        const cacheDir = path.join(ffRoot, entry, 'cache2');
        if (fs.existsSync(cacheDir)) {
          paths.push(cacheDir);
        }
      }
    } catch {
      // ignora
    }
  }

  return paths;
}

const TARGETS = [
  {
    id: 'user_temp',
    title: 'Temporários do Usuário',
    description: 'Arquivos temporários em %TEMP% com mais de 2 horas de idade.',
    kind: 'paths',
    minAgeHours: 2,
    defaultChecked: true,
    requiresAdmin: false,
    caution: false,
    resolvePaths: () => [winutil.expandEnv('%TEMP%')],
  },
  {
    id: 'win_temp',
    title: 'Temporários do Windows',
    description: 'Arquivos temporários do sistema em %SystemRoot%\\Temp com mais de 2 horas.',
    kind: 'paths',
    minAgeHours: 2,
    defaultChecked: true,
    requiresAdmin: true,
    caution: false,
    resolvePaths: () => [winutil.expandEnv('%SystemRoot%\\Temp')],
  },
  {
    id: 'recycle',
    title: 'Lixeira do Windows',
    description: 'Esvazia todos os arquivos atualmente na Lixeira de todas as unidades.',
    kind: 'recycle',
    minAgeHours: 0,
    defaultChecked: true,
    requiresAdmin: false,
    caution: false,
  },
  {
    id: 'wu_cache',
    title: 'Cache do Windows Update',
    description:
      'Remove instaladores baixados em SoftwareDistribution\\Download (reinicia temporariamente os serviços wuauserv e BITS).',
    kind: 'wu_cache',
    minAgeHours: 0,
    defaultChecked: false,
    requiresAdmin: true,
    caution: false,
    resolvePaths: () => [winutil.expandEnv('%SystemRoot%\\SoftwareDistribution\\Download')],
  },
  {
    id: 'delivery',
    title: 'Otimização de Entrega (Delivery Optimization)',
    description: 'Limpa o cache P2P de atualizações do Windows e da Microsoft Store.',
    kind: 'delivery',
    minAgeHours: 0,
    defaultChecked: true,
    requiresAdmin: true,
    caution: false,
    resolvePaths: () => [
      winutil.expandEnv(
        '%SystemRoot%\\ServiceProfiles\\NetworkService\\AppData\\Local\\Microsoft\\Windows\\DeliveryOptimization\\Cache'
      ),
      winutil.expandEnv(
        '%SystemRoot%\\SoftwareDistribution\\DeliveryOptimization'
      ),
    ],
  },
  {
    id: 'wer',
    title: 'Relatórios de Erro do Windows (WER)',
    description: 'Remove relatórios antigos de falhas acumulados pelo Windows Error Reporting.',
    kind: 'paths',
    minAgeHours: 0,
    defaultChecked: true,
    requiresAdmin: false,
    caution: false,
    resolvePaths: () => [
      winutil.expandEnv('%ProgramData%\\Microsoft\\Windows\\WER\\ReportArchive'),
      winutil.expandEnv('%ProgramData%\\Microsoft\\Windows\\WER\\ReportQueue'),
      winutil.expandEnv('%LOCALAPPDATA%\\Microsoft\\Windows\\WER\\ReportArchive'),
      winutil.expandEnv('%LOCALAPPDATA%\\Microsoft\\Windows\\WER\\ReportQueue'),
    ],
  },
  {
    id: 'crashdumps',
    title: 'Despejos de Falha (Crash Dumps)',
    description: 'Remove arquivos .dmp gerados após travamentos de aplicativos ou tela azul.',
    kind: 'paths',
    minAgeHours: 0,
    defaultChecked: true,
    requiresAdmin: false,
    caution: false,
    resolvePaths: () => [
      winutil.expandEnv('%LOCALAPPDATA%\\CrashDumps'),
      winutil.expandEnv('%SystemRoot%\\Minidump'),
    ],
  },
  {
    id: 'shaders',
    title: 'Cache de Shaders (DirectX / NVIDIA / AMD)',
    description:
      'Limpa caches de shaders de GPU (D3DSCache, NVIDIA DX/GL e AMD Dx/GL). Jogos recompilarão shaders na próxima abertura.',
    kind: 'paths',
    minAgeHours: 0,
    defaultChecked: false,
    requiresAdmin: false,
    caution: false,
    resolvePaths: () => [
      winutil.expandEnv('%LOCALAPPDATA%\\D3DSCache'),
      winutil.expandEnv('%LOCALAPPDATA%\\NVIDIA\\DXCache'),
      winutil.expandEnv('%LOCALAPPDATA%\\NVIDIA\\GLCache'),
      winutil.expandEnv('%LOCALAPPDATA%\\AMD\\DxCache'),
      winutil.expandEnv('%LOCALAPPDATA%\\AMD\\GLCache'),
      winutil.expandEnv('%LOCALAPPDATA%\\AMD\\VkCache'),
    ],
  },
  {
    id: 'browsers',
    title: 'Cache de Navegadores',
    description:
      'Limpa apenas caches temporários de Chrome, Edge, Brave, Opera e Firefox. Nunca apaga senhas, histórico ou favoritos.',
    kind: 'paths',
    minAgeHours: 0,
    defaultChecked: true,
    requiresAdmin: false,
    caution: false,
    resolvePaths: () => getBrowserCachePaths(),
  },
  {
    id: 'thumbs',
    title: 'Cache de Miniaturas (Thumbnails)',
    description: 'Remove bancos thumbcache_*.db do Explorador de Arquivos (recriados automaticamente).',
    kind: 'paths',
    minAgeHours: 0,
    defaultChecked: true,
    requiresAdmin: false,
    caution: false,
    fileFilter: /^thumbcache_.*\.db$/i,
    flatOnly: true,
    resolvePaths: () => [winutil.expandEnv('%LOCALAPPDATA%\\Microsoft\\Windows\\Explorer')],
  },
  {
    id: 'prefetch',
    title: 'Cache Prefetch do Windows',
    description:
      'Remove arquivos .pf em %SystemRoot%\\Prefetch. Atenção: o Windows recriará o cache e os programas podem abrir ligeiramente mais lentos nos primeiros usos.',
    kind: 'paths',
    minAgeHours: 0,
    defaultChecked: false,
    requiresAdmin: true,
    caution: true,
    resolvePaths: () => [winutil.expandEnv('%SystemRoot%\\Prefetch')],
  },
  {
    id: 'dns',
    title: 'Cache DNS do Windows',
    description: 'Executa ipconfig /flushdns para renovar a resolução de nomes da rede.',
    kind: 'dns',
    minAgeHours: 0,
    defaultChecked: true,
    requiresAdmin: false,
    caution: false,
  },
];

function getTargets() {
  return TARGETS.map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description,
    defaultChecked: Boolean(t.defaultChecked),
    requiresAdmin: Boolean(t.requiresAdmin),
    caution: Boolean(t.caution),
    minAgeHours: t.minAgeHours || 0,
  }));
}

/**
 * Percorre diretórios de forma assíncrona e segura sem nunca seguir symlinks ou junctions (via fs.promises).
 * Nunca congela o event loop do Electron e responde imediatamente ao AbortSignal.
 */
async function walkAndCleanPath(rootDir, opts = {}) {
  const {
    deleteFiles = false,
    dryRun = false,
    minAgeHours = 0,
    fileFilter = null,
    flatOnly = false,
    signal = null,
  } = opts;

  const stats = { bytes: 0, files: 0, skipped: 0 };
  if (!rootDir || typeof rootDir !== 'string') return stats;
  if (signal && signal.aborted) return stats;

  const fsp = fs.promises;
  let rootStat;
  try {
    rootStat = await fsp.lstat(rootDir);
  } catch {
    return stats;
  }

  // Nunca entra em symlink ou junction
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    return stats;
  }

  const now = Date.now();
  const minAgeMs = Math.max(0, Number(minAgeHours) || 0) * 3600 * 1000;

  async function recurse(currentDir, depth) {
    if (signal && signal.aborted) return;

    let entries;
    try {
      entries = await fsp.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const ent of entries) {
      if (signal && signal.aborted) return;
      const entryName = ent.name;
      const fullPath = path.join(currentDir, entryName);

      // Nunca seguir symlinks nem junctions
      if (ent.isSymbolicLink()) {
        stats.skipped++;
        continue;
      }

      if (ent.isDirectory()) {
        if (flatOnly) continue;
        // Dupla verificação para junctions do Windows que às vezes aparecem como directory em readdir
        let dirStat = null;
        try {
          dirStat = await fsp.lstat(fullPath);
        } catch {
          continue;
        }
        if (dirStat.isSymbolicLink()) {
          stats.skipped++;
          continue;
        }

        await recurse(fullPath, depth + 1);
        if (signal && signal.aborted) return;
        if (deleteFiles && !dryRun) {
          const ageOk = minAgeMs === 0 || now - dirStat.mtimeMs >= minAgeMs;
          if (ageOk) {
            try {
              await fsp.rmdir(fullPath);
            } catch {
              // diretório ainda tem arquivos protegidos ou em uso
            }
          }
        }
        continue;
      }

      if (!ent.isFile()) continue;

      if (fileFilter && !fileFilter.test(entryName)) {
        continue;
      }

      let st;
      try {
        st = await fsp.lstat(fullPath);
      } catch {
        continue;
      }

      if (st.isSymbolicLink() || !st.isFile()) {
        stats.skipped++;
        continue;
      }

      if (minAgeMs > 0 && now - st.mtimeMs < minAgeMs) {
        stats.skipped++;
        continue;
      }

      if (deleteFiles) {
        if (dryRun) {
          stats.bytes += st.size;
          stats.files += 1;
        } else {
          try {
            await fsp.unlink(fullPath);
            stats.bytes += st.size;
            stats.files += 1;
          } catch (err) {
            if (err && (err.code === 'EPERM' || err.code === 'EACCES')) {
              try {
                await fsp.chmod(fullPath, 0o666);
                await fsp.unlink(fullPath);
                stats.bytes += st.size;
                stats.files += 1;
                continue;
              } catch {
                // arquivo ainda em uso ou protegido
              }
            }
            // arquivo em uso ou sem permissão
            stats.skipped++;
          }
        }
      } else {
        stats.bytes += st.size;
        stats.files += 1;
      }
    }
  }

  await recurse(rootDir, 0);
  return stats;
}

/**
 * Consulta o tamanho e quantidade de itens na Lixeira do Windows via SHQueryRecycleBinW.
 */
async function queryRecycleBin() {
  const psScript = `
$code = @"
using System;
using System.Runtime.InteropServices;
public static class PulseRecycleQuery {
  [StructLayout(LayoutKind.Sequential)]
  public struct SHQUERYRBINFO {
    public int cbSize;
    public long i64Size;
    public long i64NumItems;
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  public static extern int SHQueryRecycleBinW(string pszRootPath, ref SHQUERYRBINFO pSHQueryRBInfo);

  public static long[] Query() {
    SHQUERYRBINFO info = new SHQUERYRBINFO();
    info.cbSize = Marshal.SizeOf(typeof(SHQUERYRBINFO));
    int hr = SHQueryRecycleBinW(null, ref info);
    if (hr != 0) return new long[] { 0, 0, 0 };
    return new long[] { 1, info.i64Size, info.i64NumItems };
  }
}
"@
if (-not ('PulseRecycleQuery' -as [type])) {
  Add-Type -TypeDefinition $code -Language CSharp
}
$r = [PulseRecycleQuery]::Query()
[PSCustomObject]@{ ok = ([int64]$r[0] -eq 1); bytes = [int64]$r[1]; files = [int64]$r[2] } | ConvertTo-Json -Compress
`;
  try {
    const res = await winutil.runPowerShellJson(psScript, { timeoutMs: 10000 });
    return {
      ok: Boolean(res && res.ok),
      bytes: Math.max(0, Number(res && res.bytes) || 0),
      files: Math.max(0, Number(res && res.files) || 0),
    };
  } catch {
    return { ok: false, bytes: 0, files: 0 };
  }
}

/**
 * Esvazia a Lixeira do Windows via SHEmptyRecycleBinW.
 */
async function emptyRecycleBin() {
  const psScript = `
$code = @"
using System;
using System.Runtime.InteropServices;
public static class PulseRecycleEmpty {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  public static extern int SHEmptyRecycleBinW(IntPtr hwnd, string pszRootPath, uint dwFlags);
  public static int Empty() {
    // SHERB_NOCONFIRMATION (1) | SHERB_NOPROGRESSUI (2) | SHERB_NOSOUND (4) = 7
    return SHEmptyRecycleBinW(IntPtr.Zero, null, 7);
  }
}
"@
if (-not ('PulseRecycleEmpty' -as [type])) {
  Add-Type -TypeDefinition $code -Language CSharp
}
$hr = [PulseRecycleEmpty]::Empty()
[PSCustomObject]@{ hr = $hr } | ConvertTo-Json -Compress
`;
  const res = await winutil.runPowerShellJson(psScript, { timeoutMs: 20000 });
  const hr = res ? Number(res.hr) : -1;
  // 0 = S_OK, -2147418113 (0x8000FFFF) = lixeira já estava vazia em algumas builds
  return hr === 0 || hr === -2147418113;
}

async function isServiceRunning(serviceName) {
  const res = await winutil.runCommand('sc.exe', ['query', serviceName], { timeoutMs: 8000 });
  return /:\s*4\b/.test(res.stdout || '');
}

async function stopServiceSafe(serviceName, onLog) {
  onLog(`Parando serviço ${serviceName}...`);
  await winutil.runCommand('net.exe', ['stop', serviceName, '/y'], { timeoutMs: 30000 });
}

async function startServiceSafe(serviceName, onLog) {
  onLog(`Iniciando serviço ${serviceName}...`);
  await winutil.runCommand('net.exe', ['start', serviceName], { timeoutMs: 30000 });
}

/**
 * Mede o espaço recuperável de cada alvo (ou de uma lista filtrada de IDs) em paralelo.
 */
async function measureTargets(ids) {
  const selected =
    Array.isArray(ids) && ids.length > 0
      ? TARGETS.filter((t) => ids.includes(t.id))
      : TARGETS;

  return Promise.all(
    selected.map(async (target) => {
      let bytes = 0;
      let files = 0;

      if (target.kind === 'recycle') {
        const rb = await queryRecycleBin();
        bytes = rb.bytes;
        files = rb.files;
      } else if (target.kind === 'dns') {
        bytes = 0;
        files = 0;
      } else if (typeof target.resolvePaths === 'function') {
        const paths = target.resolvePaths();
        const measurements = await Promise.all(
          paths.map((p) =>
            walkAndCleanPath(p, {
              deleteFiles: false,
              minAgeHours: target.minAgeHours || 0,
              fileFilter: target.fileFilter || null,
              flatOnly: Boolean(target.flatOnly),
            })
          )
        );
        for (const s of measurements) {
          bytes += s.bytes;
          files += s.files;
        }
      }

      return {
        id: target.id,
        title: target.title,
        description: target.description,
        bytes,
        files,
        humanSize: winutil.humanSize(bytes),
        defaultChecked: Boolean(target.defaultChecked),
        requiresAdmin: Boolean(target.requiresAdmin),
        caution: Boolean(target.caution),
      };
    })
  );
}

/**
 * Executa a limpeza dos alvos selecionados. Suporta dryRun (simulação) e AbortSignal.
 */
async function runCleanup(ids, opts = {}) {
  const dryRun = Boolean(opts.dryRun);
  const onLog = typeof opts.onLog === 'function' ? opts.onLog : () => {};
  const signal = opts.signal || null;

  const targetIds = Array.isArray(ids) ? ids : [];
  const selected = TARGETS.filter((t) => targetIds.includes(t.id));

  let totalFreedBytes = 0;
  let totalFiles = 0;
  const results = [];

  for (const target of selected) {
    if (signal && signal.aborted) {
      onLog('Limpeza cancelada pelo usuário.');
      break;
    }

    onLog(`${dryRun ? '[Simulação] ' : ''}Processando: ${target.title}...`);

    try {
      if (target.kind === 'recycle') {
        const rb = await queryRecycleBin();
        if (dryRun) {
          onLog(
            `[Simulação] Esvaziaria a Lixeira (${rb.files} itens, ${winutil.humanSize(rb.bytes)}).`
          );
          totalFreedBytes += rb.bytes;
          totalFiles += rb.files;
          results.push({
            id: target.id,
            title: target.title,
            ok: true,
            bytes: rb.bytes,
            files: rb.files,
            humanSize: winutil.humanSize(rb.bytes),
          });
        } else {
          const emptied = rb.ok && rb.files === 0 ? true : await emptyRecycleBin();
          if (emptied) {
            totalFreedBytes += rb.bytes;
            totalFiles += rb.files;
            onLog(`Lixeira esvaziada (${winutil.humanSize(rb.bytes)} liberados).`);
          } else {
            onLog('Não foi possível esvaziar completamente a Lixeira.');
          }
          results.push({
            id: target.id,
            title: target.title,
            ok: emptied,
            bytes: emptied ? rb.bytes : 0,
            files: emptied ? rb.files : 0,
            humanSize: winutil.humanSize(emptied ? rb.bytes : 0),
          });
        }
        continue;
      }

      if (target.kind === 'dns') {
        if (dryRun) {
          onLog('[Simulação] Executaria: ipconfig /flushdns');
          results.push({
            id: target.id,
            title: target.title,
            ok: true,
            bytes: 0,
            files: 0,
            humanSize: winutil.humanSize(0),
          });
        } else {
          const res = await winutil.runCommand('ipconfig.exe', ['/flushdns'], {
            timeoutMs: 10000,
            signal,
          });
          const ok = res.code === 0;
          onLog(ok ? 'Cache DNS limpo com sucesso.' : 'Falha ao limpar o cache DNS.');
          results.push({
            id: target.id,
            title: target.title,
            ok,
            bytes: 0,
            files: 0,
            humanSize: winutil.humanSize(0),
          });
        }
        continue;
      }

      if (target.kind === 'delivery') {
        const beforePaths = target.resolvePaths();
        let estBytes = 0;
        let estFiles = 0;
        for (const p of beforePaths) {
          const m = await walkAndCleanPath(p, { deleteFiles: false, signal });
          estBytes += m.bytes;
          estFiles += m.files;
        }

        if (dryRun) {
          onLog(
            `[Simulação] Executaria Delete-DeliveryOptimizationCache -Force (${estFiles} arquivos, ${winutil.humanSize(estBytes)}).`
          );
          totalFreedBytes += estBytes;
          totalFiles += estFiles;
          results.push({
            id: target.id,
            title: target.title,
            ok: true,
            bytes: estBytes,
            files: estFiles,
            humanSize: winutil.humanSize(estBytes),
          });
        } else {
          const psRes = await winutil.runPowerShell(
            'Delete-DeliveryOptimizationCache -Force -ErrorAction Stop',
            { timeoutMs: 30000, signal }
          );
          let afterBytes = 0;
          let afterFiles = 0;
          for (const p of beforePaths) {
            const m = await walkAndCleanPath(p, { deleteFiles: false, signal });
            afterBytes += m.bytes;
            afterFiles += m.files;
          }
          const freed = Math.max(0, estBytes - afterBytes);
          const freedFiles = Math.max(0, estFiles - afterFiles);
          const ok = psRes.code === 0;
          totalFreedBytes += freed;
          totalFiles += ok ? freedFiles : 0;
          onLog(
            ok
              ? `Cache de Otimização de Entrega limpo (${freedFiles} arquivos, ${winutil.humanSize(freed)} liberados).`
              : 'Falha ao limpar Cache de Otimização de Entrega (pode requerer administrador).'
          );
          results.push({
            id: target.id,
            title: target.title,
            ok,
            bytes: freed,
            files: ok ? freedFiles : 0,
            humanSize: winutil.humanSize(freed),
          });
        }
        continue;
      }

      if (target.kind === 'wu_cache') {
        const paths = target.resolvePaths();
        if (dryRun) {
          let bytes = 0;
          let files = 0;
          for (const p of paths) {
            const s = await walkAndCleanPath(p, { deleteFiles: true, dryRun: true, signal });
            bytes += s.bytes;
            files += s.files;
          }
          onLog(
            `[Simulação] Pararia wuauserv e bits, removeria ${files} arquivos (${winutil.humanSize(bytes)}) e reiniciaria os serviços.`
          );
          totalFreedBytes += bytes;
          totalFiles += files;
          results.push({
            id: target.id,
            title: target.title,
            ok: true,
            bytes,
            files,
            humanSize: winutil.humanSize(bytes),
          });
        } else {
          const admin = await winutil.isAdmin();
          if (!admin) {
            onLog('Cache do Windows Update requer privilégios de Administrador.');
            results.push({
              id: target.id,
              title: target.title,
              ok: false,
              bytes: 0,
              files: 0,
              humanSize: winutil.humanSize(0),
              error: 'Requer privilégios de Administrador.',
            });
            continue;
          }
          const wuaWasRunning = await isServiceRunning('wuauserv');
          const bitsWasRunning = await isServiceRunning('bits');
          let bytes = 0;
          let files = 0;
          try {
            if (wuaWasRunning) await stopServiceSafe('wuauserv', onLog);
            if (bitsWasRunning) await stopServiceSafe('bits', onLog);

            for (const p of paths) {
              const s = await walkAndCleanPath(p, { deleteFiles: true, dryRun: false, signal });
              bytes += s.bytes;
              files += s.files;
            }
          } finally {
            if (bitsWasRunning) await startServiceSafe('bits', onLog);
            if (wuaWasRunning) await startServiceSafe('wuauserv', onLog);
          }

          totalFreedBytes += bytes;
          totalFiles += files;
          onLog(
            `Cache do Windows Update limpo: ${files} arquivos (${winutil.humanSize(bytes)} liberados).`
          );
          results.push({
            id: target.id,
            title: target.title,
            ok: true,
            bytes,
            files,
            humanSize: winutil.humanSize(bytes),
          });
        }
        continue;
      }

      // Alvo padrão baseado em pastas (paths)
      const paths = typeof target.resolvePaths === 'function' ? target.resolvePaths() : [];
      let bytes = 0;
      let files = 0;
      for (const p of paths) {
        if (signal && signal.aborted) break;
        const s = await walkAndCleanPath(p, {
          deleteFiles: true,
          dryRun,
          minAgeHours: target.minAgeHours || 0,
          fileFilter: target.fileFilter || null,
          flatOnly: Boolean(target.flatOnly),
          signal,
        });
        bytes += s.bytes;
        files += s.files;
      }

      totalFreedBytes += bytes;
      totalFiles += files;
      onLog(
        dryRun
          ? `[Simulação] ${target.title}: removeria ${files} arquivos (${winutil.humanSize(bytes)}).`
          : `${target.title}: ${files} arquivos removidos (${winutil.humanSize(bytes)} liberados).`
      );
      results.push({
        id: target.id,
        title: target.title,
        ok: true,
        bytes,
        files,
        humanSize: winutil.humanSize(bytes),
      });
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      onLog(`Erro ao limpar ${target.title}: ${msg}`);
      results.push({
        id: target.id,
        title: target.title,
        ok: false,
        bytes: 0,
        files: 0,
        humanSize: winutil.humanSize(0),
        error: msg,
      });
    }
  }

  return {
    ok: !(signal && signal.aborted) && results.every((r) => r.ok),
    dryRun,
    totalFreedBytes,
    totalFreedHuman: winutil.humanSize(totalFreedBytes),
    totalFiles,
    results,
  };
}

module.exports = {
  TARGETS,
  getTargets,
  measureTargets,
  runCleanup,
};
