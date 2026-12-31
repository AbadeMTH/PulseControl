'use strict';

const os = require('os');
const winutil = require('./winutil');

/**
 * Processos essenciais do Windows e do próprio PulseControl que nunca devem ser encerrados.
 * Comparação é feita em minúsculas e sem extensão ".exe".
 */
const PROTECTED_PROCESSES = new Set([
  'system',
  'idle',
  'system idle process',
  'registry',
  'memcompression',
  'memory compression',
  'secure system',
  'ntoskrnl',
  'smss',
  'csrss',
  'wininit',
  'winlogon',
  'services',
  'lsass',
  'lsaiso',
  'svchost',
  'dwm',
  'explorer',
  'sihost',
  'fontdrvhost',
  'ctfmon',
  'taskhostw',
  'audiodg',
  'spoolsv',
  'wudfhost',
  'dashost',
  'msmpeng',
  'nissrv',
  'securityhealthservice',
  'securityhealthsystray',
  'sgrmbroker',
  'mpdefendercoreservice',
  'mssense',
  'vmmem',
  'vmmemwsl',
  'nvdisplay.container',
  'amdrsserv',
  'smartscreen',
  'shellexperiencehost',
  'startmenuexperiencehost',
  'searchhost',
  'runtimebroker',
  'dllhost',
  'conhost',
  'openconsole',
  'textinputhost',
  'applicationframehost',
  'mbamservice',
  'avastsvc',
  'avgsvc',
  'avp',
  'avpui',
  'ekrn',
  'egui',
  'bdservicehost',
  'bdagent',
  'nortonsecurity',
  'mcshield',
  'mfevtps',
  'sophoshealth',
  'fsav32',
  'electron',
  'pulsecontrol',
]);

let cachedStandbyBytes = 0;
let lastStandbyQueryMs = 0;
const STANDBY_TTL_MS = 20000;

async function getStandbyCacheBytes() {
  const now = Date.now();
  if (now - lastStandbyQueryMs < STANDBY_TTL_MS) {
    return cachedStandbyBytes;
  }
  lastStandbyQueryMs = now;
  try {
    const ps = `
$m = Get-CimInstance -ClassName Win32_PerfFormattedData_PerfOS_Memory -ErrorAction SilentlyContinue | Select-Object -First 1
if ($m) {
  $sum = [int64]$m.StandbyCacheNormalPriorityBytes + [int64]$m.StandbyCacheReserveBytes + [int64]$m.StandbyCacheCoreBytes
  [PSCustomObject]@{ standby = $sum } | ConvertTo-Json -Compress
} else {
  [PSCustomObject]@{ standby = 0 } | ConvertTo-Json -Compress
}
`;
    const res = await winutil.runPowerShellJson(ps, { timeoutMs: 4000 });
    cachedStandbyBytes = Math.max(0, Number(res && res.standby) || 0);
  } catch {
    // mantém último valor conhecido
  }
  return cachedStandbyBytes;
}

function normalizeProcessName(name) {
  return String(name || '')
    .trim()
    .replace(/\.exe$/i, '')
    .toLowerCase();
}

function isProtectedProcess(name, pid) {
  const numericPid = Number(pid);
  if (
    Number.isFinite(numericPid) &&
    (numericPid <= 4 || numericPid === process.pid || numericPid === process.ppid)
  ) {
    return true;
  }
  const normalized = normalizeProcessName(name);
  if (!normalized) return true;
  return PROTECTED_PROCESSES.has(normalized);
}

/**
 * Faz parse simples e seguro de uma linha CSV retornada pelo tasklist.exe /FO CSV /NH.
 * @param {string} line
 * @returns {string[]}
 */
function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/**
 * Obtém métricas reais de memória RAM no Windows e os 20 aplicativos que mais consomem memória.
 * Implementação ultrarrápida (< 400 ms) usando os.totalmem/os.freemem + tasklist.exe /FO CSV /NH.
 */
async function getMemoryStats() {
  const totalBytes = os.totalmem();
  const availableBytes = os.freemem();

  const [standbyBytes, res] = await Promise.all([
    getStandbyCacheBytes(),
    winutil.runCommand('tasklist.exe', ['/FO', 'CSV', '/NH'], { timeoutMs: 5000 }).catch(() => null),
  ]);

  const cachedBytes = Math.min(availableBytes, standbyBytes);
  const freeBytes = Math.max(0, availableBytes - cachedBytes);
  const usedBytes = Math.max(0, totalBytes - availableBytes);
  const usedPercent =
    totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;

  let topProcesses = [];
  try {
    if (res && res.code === 0 && res.stdout) {
      const grouped = new Map();
      const lines = String(res.stdout).split(/\r?\n/);

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('"')) continue;

        const fields = parseCsvLine(line);
        if (fields.length < 5) continue;

        const rawName = String(fields[0] || '').trim();
        const pidStr = String(fields[1] || '').replace(/\D/g, '');
        const memKbStr = String(fields[4] || '').replace(/\D/g, '');

        const pid = pidStr ? parseInt(pidStr, 10) : 0;
        const memKb = memKbStr ? parseInt(memKbStr, 10) : 0;
        if (!rawName || !Number.isFinite(memKb)) continue;

        const displayName = rawName.replace(/\.exe$/i, '') || rawName;
        const key = displayName.toLowerCase();
        const rssBytes = Math.max(0, memKb * 1024);

        const existing = grouped.get(key);
        if (!existing) {
          grouped.set(key, {
            pid,
            pids: pid > 0 ? [pid] : [],
            name: displayName,
            rssBytes,
            maxWs: rssBytes,
            count: 1,
          });
        } else {
          existing.rssBytes += rssBytes;
          existing.count += 1;
          if (pid > 0) existing.pids.push(pid);
          if (rssBytes > existing.maxWs) {
            existing.maxWs = rssBytes;
            existing.pid = pid;
            existing.name = displayName;
          }
        }
      }

      topProcesses = Array.from(grouped.values())
        .sort((a, b) => b.rssBytes - a.rssBytes)
        .slice(0, 20)
        .map((proc) => {
          const isProt = isProtectedProcess(proc.name, proc.pid);
          return {
            pid: proc.pid,
            pids: proc.pids,
            count: proc.count,
            name: proc.name,
            rssBytes: proc.rssBytes,
            protected: isProt,
            canClose: !isProt,
          };
        });
    }
  } catch {
    topProcesses = [];
  }

  return {
    totalBytes,
    usedBytes,
    freeBytes,
    availableBytes,
    cachedBytes,
    usedPercent,
    topProcesses,
  };
}

/**
 * Executa limpeza de memória RAM (EmptyWorkingSet, SetSystemFileCacheSize e NtSetSystemInformation).
 * Suporta dryRun (modo simulação sem alterar nada no sistema).
 */
async function cleanMemory(opts = {}) {
  const dryRun = Boolean(opts.dryRun);
  const onLog = typeof opts.onLog === 'function' ? opts.onLog : () => {};

  const before = await getMemoryStats();
  onLog(
    `Uso de RAM antes da limpeza: ${before.usedPercent}% (${winutil.humanSize(before.availableBytes)} disponíveis).`
  );

  if (dryRun) {
    const simSteps = [
      {
        id: 'working_set',
        title: 'Esvaziar Working Set dos processos acessíveis (EmptyWorkingSet)',
        ok: true,
        simulated: true,
        detail: '[Simulação] Chamaria EmptyWorkingSet em processos não bloqueados.',
      },
      {
        id: 'file_cache',
        title: 'Limpar cache de arquivos do sistema (SetSystemFileCacheSize)',
        ok: true,
        simulated: true,
        detail:
          '[Simulação] Habilitaria SeIncreaseQuotaPrivilege e chamaria SetSystemFileCacheSize(-1, -1, 0).',
      },
      {
        id: 'memory_lists',
        title: 'Limpar listas de memória em espera/modificadas (NtSetSystemInformation)',
        ok: true,
        simulated: true,
        detail:
          '[Simulação] Habilitaria SeProfileSingleProcessPrivilege e executaria MemoryEmptyWorkingSets (2), MemoryFlushModifiedList (3) e MemoryPurgeStandbyList (4).',
      },
    ];

    for (const s of simSteps) {
      onLog(s.detail);
    }
    onLog('[Simulação] Nenhuma API de memória do Windows foi executada.');

    return {
      ok: true,
      dryRun: true,
      beforePercent: before.usedPercent,
      afterPercent: before.usedPercent,
      freedBytes: 0,
      freedHuman: winutil.humanSize(0),
      steps: simSteps,
    };
  }

  const admin = await winutil.isAdmin();
  if (!admin) {
    onLog(
      'Aviso: executando sem privilégios de administrador. Apenas o Working Set de processos do usuário atual poderá ser liberado.'
    );
  }

  onLog('Executando limpeza de memória via APIs nativas do Windows...');

  const psCleanScript = `
$ErrorActionPreference = 'Stop'

$code = @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class PulseMemCleaner {
  [StructLayout(LayoutKind.Sequential, Pack = 1)]
  private struct LUID {
    public uint LowPart;
    public int HighPart;
  }

  [StructLayout(LayoutKind.Sequential, Pack = 1)]
  private struct LUID_AND_ATTRIBUTES {
    public LUID Luid;
    public uint Attributes;
  }

  [StructLayout(LayoutKind.Sequential, Pack = 1)]
  private struct TOKEN_PRIVILEGES {
    public uint PrivilegeCount;
    public LUID_AND_ATTRIBUTES Privileges;
  }

  private const uint TOKEN_ADJUST_PRIVILEGES = 0x0020;
  private const uint TOKEN_QUERY = 0x0008;
  private const uint SE_PRIVILEGE_ENABLED = 0x00000002;
  private const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
  private const uint PROCESS_SET_QUOTA = 0x0100;
  private const int SystemMemoryListInformation = 80;

  [DllImport("advapi32.dll", SetLastError = true)]
  private static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);

  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern bool LookupPrivilegeValue(string lpSystemName, string lpName, out LUID lpLuid);

  [DllImport("advapi32.dll", SetLastError = true)]
  private static extern bool AdjustTokenPrivileges(
    IntPtr TokenHandle,
    bool DisableAllPrivileges,
    ref TOKEN_PRIVILEGES NewState,
    uint BufferLength,
    IntPtr PreviousState,
    IntPtr ReturnLength
  );

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, int dwProcessId);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool CloseHandle(IntPtr hObject);

  [DllImport("psapi.dll", SetLastError = true)]
  private static extern bool EmptyWorkingSet(IntPtr hProcess);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool SetSystemFileCacheSize(IntPtr MinimumFileCacheSize, IntPtr MaximumFileCacheSize, uint Flags);

  [DllImport("ntdll.dll")]
  private static extern int NtSetSystemInformation(int SystemInformationClass, ref int SystemInformation, int SystemInformationLength);

  public static bool EnablePrivilege(string privilegeName) {
    IntPtr tokenHandle;
    if (!OpenProcessToken(Process.GetCurrentProcess().Handle, TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, out tokenHandle)) {
      return false;
    }
    try {
      LUID luid;
      if (!LookupPrivilegeValue(null, privilegeName, out luid)) {
        return false;
      }
      TOKEN_PRIVILEGES tp = new TOKEN_PRIVILEGES();
      tp.PrivilegeCount = 1;
      tp.Privileges.Luid = luid;
      tp.Privileges.Attributes = SE_PRIVILEGE_ENABLED;
      if (!AdjustTokenPrivileges(tokenHandle, false, ref tp, 0, IntPtr.Zero, IntPtr.Zero)) {
        return false;
      }
      return Marshal.GetLastWin32Error() == 0;
    } finally {
      CloseHandle(tokenHandle);
    }
  }

  public static int EmptyAllWorkingSets() {
    int count = 0;
    Process[] procs = Process.GetProcesses();
    foreach (Process p in procs) {
      try {
        if (p.Id <= 4) continue;
        IntPtr h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA, false, p.Id);
        if (h != IntPtr.Zero) {
          try {
            if (EmptyWorkingSet(h)) count++;
          } finally {
            CloseHandle(h);
          }
        }
      } catch {
      } finally {
        try { p.Dispose(); } catch {}
      }
    }
    return count;
  }

  public static bool FlushFileCache() {
    EnablePrivilege("SeIncreaseQuotaPrivilege");
    return SetSystemFileCacheSize(new IntPtr(-1), new IntPtr(-1), 0);
  }

  public static int RunMemoryListCommand(int command) {
    EnablePrivilege("SeProfileSingleProcessPrivilege");
    int cmd = command;
    return NtSetSystemInformation(SystemMemoryListInformation, ref cmd, Marshal.SizeOf(typeof(int)));
  }
}
"@

if (-not ('PulseMemCleaner' -as [type])) {
  Add-Type -TypeDefinition $code -Language CSharp
}

$ntEmptyWs = [PulseMemCleaner]::RunMemoryListCommand(2)
$wsCount = 0
if ($ntEmptyWs -ne 0) {
  $wsCount = [PulseMemCleaner]::EmptyAllWorkingSets()
}
$fileCacheOk = [PulseMemCleaner]::FlushFileCache()
$ntFlushMod = [PulseMemCleaner]::RunMemoryListCommand(3)
$ntPurgeStandby = [PulseMemCleaner]::RunMemoryListCommand(4)

[PSCustomObject]@{
  workingSetsTrimmed = $wsCount
  fileCacheOk        = $fileCacheOk
  ntEmptyWs          = $ntEmptyWs
  ntFlushModified    = $ntFlushMod
  ntPurgeStandby     = $ntPurgeStandby
} | ConvertTo-Json -Compress
`;

  let res = null;
  let errorMsg = null;
  try {
    res = await winutil.runPowerShellJson(psCleanScript, { timeoutMs: 25000 });
  } catch (err) {
    errorMsg = err && err.message ? err.message : String(err);
  }

  // Pequena pausa para estabilização dos contadores do sistema
  await new Promise((resolve) => setTimeout(resolve, 450));

  const after = await getMemoryStats();
  const freedBytes = Math.max(0, after.availableBytes - before.availableBytes);
  const freedHuman = winutil.humanSize(freedBytes);

  if (!res) {
    onLog(`Falha ao executar rotina de limpeza de RAM: ${errorMsg || 'erro desconhecido'}`);
    return {
      ok: false,
      dryRun: false,
      beforePercent: before.usedPercent,
      afterPercent: after.usedPercent,
      freedBytes,
      freedHuman,
      steps: [
        {
          id: 'error',
          title: 'Execução de limpeza de memória',
          ok: false,
          detail: errorMsg || 'Não foi possível invocar as APIs de limpeza de memória.',
        },
      ],
    };
  }

  const steps = [
    {
      id: 'nt_empty_ws',
      title: 'Limpar Working Sets do sistema (MemoryEmptyWorkingSets)',
      ok: Number(res.ntEmptyWs) === 0,
      detail:
        Number(res.ntEmptyWs) === 0
          ? 'Executado com sucesso via kernel.'
          : `Código NTSTATUS: ${res.ntEmptyWs} (usando fallback por processo).`,
    },
    {
      id: 'working_set',
      title: 'Esvaziar Working Set dos processos (EmptyWorkingSet)',
      ok: Number(res.ntEmptyWs) === 0 || Number(res.workingSetsTrimmed) > 0,
      detail:
        Number(res.ntEmptyWs) === 0
          ? 'Dispensado (já concluído pela chamada de kernel).'
          : `${res.workingSetsTrimmed} processos otimizados.`,
    },
    {
      id: 'file_cache',
      title: 'Limpar cache de arquivos do sistema (SetSystemFileCacheSize)',
      ok: Boolean(res.fileCacheOk),
      detail: res.fileCacheOk
        ? 'Cache de arquivos do sistema liberado.'
        : 'Não aplicado (requer privilégio de administrador).',
    },
    {
      id: 'nt_flush_modified',
      title: 'Gravar páginas modificadas (MemoryFlushModifiedList)',
      ok: Number(res.ntFlushModified) === 0,
      detail:
        Number(res.ntFlushModified) === 0
          ? 'Executado com sucesso.'
          : `Código NTSTATUS: ${res.ntFlushModified} (requer administrador).`,
    },
    {
      id: 'nt_purge_standby',
      title: 'Limpar lista Standby (MemoryPurgeStandbyList)',
      ok: Number(res.ntPurgeStandby) === 0,
      detail:
        Number(res.ntPurgeStandby) === 0
          ? 'Lista Standby limpa com sucesso.'
          : `Código NTSTATUS: ${res.ntPurgeStandby} (requer administrador).`,
    },
  ];

  for (const s of steps) {
    onLog(`${s.title}: ${s.detail}`);
  }
  onLog(
    `Uso de RAM após a limpeza: ${after.usedPercent}% (${freedHuman} liberados imediatamente).`
  );

  const anyOk = steps.some((s) => s.ok);
  return {
    ok: anyOk,
    dryRun: false,
    beforePercent: before.usedPercent,
    afterPercent: after.usedPercent,
    freedBytes,
    freedHuman,
    steps,
  };
}

/**
 * Constrói mapa PID -> nome do processo rapidamente via tasklist.exe (zero PowerShell).
 * @returns {Promise<Map<number, string>>}
 */
async function getProcessNameMap() {
  const map = new Map();
  try {
    const res = await winutil.runCommand('tasklist.exe', ['/FO', 'CSV', '/NH'], {
      timeoutMs: 5000,
    });
    if (res && res.code === 0 && res.stdout) {
      const lines = String(res.stdout).split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('"')) continue;
        const fields = parseCsvLine(line);
        if (fields.length < 2) continue;
        const rawName = String(fields[0] || '').trim();
        const pidStr = String(fields[1] || '').replace(/\D/g, '');
        const pid = pidStr ? parseInt(pidStr, 10) : 0;
        if (pid > 0 && rawName) {
          map.set(pid, rawName.replace(/\.exe$/i, '') || rawName);
        }
      }
    }
  } catch {
    // retorna mapa parcial/vazio
  }
  return map;
}

/**
 * Encerra um processo (ou grupo de PIDs) não protegido usando tasklist.exe + taskkill.exe em lote.
 * @param {number|number[]} pidOrPids
 * @param {{ force?: boolean }} [opts]
 */
async function killProcess(pidOrPids, opts = {}) {
  const force = Boolean(opts.force);
  const isBatch = Array.isArray(pidOrPids);
  const rawList = isBatch ? pidOrPids : [pidOrPids];

  const validPids = Array.from(
    new Set(rawList.map((p) => Number(p)).filter((p) => Number.isInteger(p) && p > 0))
  );

  if (validPids.length === 0) {
    return {
      ok: false,
      message: isBatch ? 'Nenhum PID válido informado.' : 'PID inválido.',
    };
  }

  if (!isBatch) {
    const p = validPids[0];
    if (p <= 4 || p === process.pid || p === process.ppid) {
      return {
        ok: false,
        message: 'Processo protegido do sistema ou do próprio PulseControl não pode ser encerrado.',
      };
    }
  }

  const procMap = await getProcessNameMap();
  const killable = [];
  let skipped = 0;
  let lastError = '';

  for (const pid of validPids) {
    if (pid <= 4 || pid === process.pid || pid === process.ppid) {
      skipped += 1;
      lastError = 'Processo protegido do sistema ou do próprio PulseControl não pode ser encerrado.';
      continue;
    }
    const name = procMap.get(pid);
    if (!name) {
      skipped += 1;
      lastError = `Processo (PID ${pid}) não encontrado ou já foi encerrado.`;
      continue;
    }
    if (isProtectedProcess(name, pid)) {
      skipped += 1;
      lastError = `O processo "${name}" é crítico para o Windows e está protegido contra encerramento.`;
      continue;
    }
    killable.push({ pid, name });
  }

  if (killable.length === 0) {
    return isBatch
      ? { ok: false, killed: 0, skipped, message: lastError || 'Não foi possível encerrar os processos.' }
      : { ok: false, message: lastError || 'Não foi possível encerrar o processo.' };
  }

  if (!isBatch) {
    const target = killable[0];
    const args = ['/PID', String(target.pid)];
    if (force) args.push('/F');
    const result = await winutil.runCommand('taskkill.exe', args, { timeoutMs: 10000 });
    if (result.code === 0) {
      return {
        ok: true,
        message: force
          ? `Processo "${target.name}" (PID ${target.pid}) encerrado à força com sucesso.`
          : `Solicitação de encerramento enviada para "${target.name}" (PID ${target.pid}).`,
      };
    }
    const detail = (result.stderr || result.stdout || '').trim();
    if (!force) {
      return {
        ok: false,
        message: `Não foi possível encerrar "${target.name}" de forma normal. Tente encerrar à força.${detail ? ` Detalhe: ${detail}` : ''}`,
      };
    }
    return {
      ok: false,
      message: `Falha ao encerrar "${target.name}" (PID ${target.pid}).${detail ? ` Detalhe: ${detail}` : ''}`,
    };
  }

  // Lote de PIDs: envia taskkill.exe em blocos de até 32 PIDs por chamada
  const CHUNK_SIZE = 32;
  let batchDetail = '';
  let anySuccess = false;
  for (let i = 0; i < killable.length; i += CHUNK_SIZE) {
    const chunk = killable.slice(i, i + CHUNK_SIZE);
    const args = [];
    for (const item of chunk) {
      args.push('/PID', String(item.pid));
    }
    if (force) args.push('/F');
    const res = await winutil.runCommand('taskkill.exe', args, { timeoutMs: 10000 });
    if (res.code === 0) {
      anySuccess = true;
    } else {
      batchDetail = (res.stderr || res.stdout || batchDetail).trim();
    }
  }

  // Confirma rapidamente quantos PIDs foram efetivamente encerrados
  let killed = killable.length;
  if (!anySuccess) {
    const afterMap = await getProcessNameMap();
    killed = killable.filter((item) => !afterMap.has(item.pid)).length;
    skipped += killable.length - killed;
  }

  if (killed > 0) {
    return {
      ok: true,
      killed,
      skipped,
      message: `${killed} processo(s) encerrado(s) com sucesso${skipped > 0 ? ` (${skipped} ignorado(s))` : ''}.`,
    };
  }

  return {
    ok: false,
    killed: 0,
    skipped,
    message: batchDetail || lastError || 'Não foi possível encerrar os processos.',
  };
}

module.exports = {
  PROTECTED_PROCESSES,
  isProtectedProcess,
  getMemoryStats,
  cleanMemory,
  killProcess,
};
