'use strict';

const dgram = require('dgram');
const dns = require('dns');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const winutil = require('./winutil');

// Epoch offset between 1900-01-01 (NTP epoch) and 1970-01-01 (Unix epoch) in seconds
const NTP_EPOCH_OFFSET_SEC = 2208988800;

const NTP_SERVERS = [
  { host: 'a.st1.ntp.br', label: 'NTP.br (Oficial Brasil)' },
  { host: 'b.st1.ntp.br', label: 'NTP.br Secundário' },
  { host: 'time.cloudflare.com', label: 'Cloudflare NTP' },
  { host: 'time.google.com', label: 'Google NTP' },
  { host: 'time.windows.com', label: 'Windows Time' },
];

// Plain HTTP (port 80) fallback — works even when UDP 123 is blocked or system clock is years off
const HTTP_TIME_SOURCES = [
  { host: 'www.google.com', path: '/generate_204', label: 'Google HTTP Date' },
  { host: '1.1.1.1', path: '/cdn-cgi/trace', label: 'Cloudflare HTTP Date' },
  { host: 'www.msftconnecttest.com', path: '/connecttest.txt', label: 'Microsoft HTTP Date' },
];

// Compile-once Win32 SetSystemTime helper (v2):
// - Explicitly enables SE_SYSTEMTIME_NAME via AdjustTokenPrivileges (fixes Win32 error 1314)
// - Accepts --offset <ms> so UTC is computed at the exact microsecond of SetSystemTime (zero stale drift!)
// - Uses .NET 4.0-compatible DateTime math
const CLOCK_HELPER_CS = `using System;
using System.Globalization;
using System.Runtime.InteropServices;

internal static class PulseClockHelper
{
    [StructLayout(LayoutKind.Sequential)]
    private struct SYSTEMTIME
    {
        public ushort wYear;
        public ushort wMonth;
        public ushort wDayOfWeek;
        public ushort wDay;
        public ushort wHour;
        public ushort wMinute;
        public ushort wSecond;
        public ushort wMilliseconds;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct LUID
    {
        public uint LowPart;
        public int HighPart;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct TOKEN_PRIVILEGES
    {
        public uint PrivilegeCount;
        public LUID Luid;
        public uint Attributes;
    }

    private const uint TOKEN_ADJUST_PRIVILEGES = 0x0020;
    private const uint TOKEN_QUERY = 0x0008;
    private const uint SE_PRIVILEGE_ENABLED = 0x00000002;

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetSystemTime(ref SYSTEMTIME st);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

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
        IntPtr ReturnLength);

    private static void EnableSystemTimePrivilege()
    {
        IntPtr token = IntPtr.Zero;
        try
        {
            if (!OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, out token)) return;
            LUID luid;
            if (!LookupPrivilegeValue(null, "SeSystemtimePrivilege", out luid)) return;
            TOKEN_PRIVILEGES tp = new TOKEN_PRIVILEGES();
            tp.PrivilegeCount = 1;
            tp.Luid = luid;
            tp.Attributes = SE_PRIVILEGE_ENABLED;
            AdjustTokenPrivileges(token, false, ref tp, 0, IntPtr.Zero, IntPtr.Zero);
        }
        finally
        {
            if (token != IntPtr.Zero) CloseHandle(token);
        }
    }

    public static int Main(string[] args)
    {
        if (args == null || args.Length < 1)
        {
            Console.Error.WriteLine("Uso: pulse_clock_helper_v2.exe --offset <ms> | <utcEpochMs>");
            return 2;
        }

        DateTime utc;
        if (args.Length >= 2 && string.Equals(args[0], "--offset", StringComparison.OrdinalIgnoreCase))
        {
            double deltaMs;
            if (!double.TryParse(args[1], NumberStyles.Float, CultureInfo.InvariantCulture, out deltaMs))
            {
                Console.Error.WriteLine("Offset invalido: " + args[1]);
                return 2;
            }
            utc = DateTime.UtcNow.AddMilliseconds(deltaMs);
        }
        else
        {
            long epochMs;
            if (!long.TryParse(args[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out epochMs) || epochMs < 946684800000L)
            {
                Console.Error.WriteLine("Timestamp UTC invalido: " + args[0]);
                return 2;
            }
            utc = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(epochMs);
        }

        EnableSystemTimePrivilege();

        SYSTEMTIME st = new SYSTEMTIME
        {
            wYear = (ushort)utc.Year,
            wMonth = (ushort)utc.Month,
            wDayOfWeek = (ushort)utc.DayOfWeek,
            wDay = (ushort)utc.Day,
            wHour = (ushort)utc.Hour,
            wMinute = (ushort)utc.Minute,
            wSecond = (ushort)utc.Second,
            wMilliseconds = (ushort)utc.Millisecond
        };

        if (!SetSystemTime(ref st))
        {
            int err = Marshal.GetLastWin32Error();
            Console.Error.WriteLine("SetSystemTime falhou com codigo Win32 " + err);
            return err != 0 ? err : 1;
        }

        Console.Out.WriteLine("OK " + utc.ToString("o"));
        return 0;
    }
}
`;

let clockHelperPromise = null;

function checkAborted(signal) {
  if (signal && signal.aborted) {
    throw new Error('Sincronização de horário cancelada pelo usuário.');
  }
}

function getHelperPaths() {
  const dir = winutil.getDataDir();
  return {
    dir,
    csPath: path.join(dir, 'pulse_clock_helper_v2.cs'),
    exePath: path.join(dir, 'pulse_clock_helper_v2.exe'),
    shaPath: path.join(dir, 'pulse_clock_helper_v2.sha256'),
  };
}

function findCscExe() {
  const windir = process.env.SystemRoot || 'C:\\Windows';
  const candidates = [
    path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function ensureClockHelper() {
  const { dir, csPath, exePath, shaPath } = getHelperPaths();
  const desiredHash = crypto.createHash('sha256').update(CLOCK_HELPER_CS, 'utf8').digest('hex');

  // Always verify exePath still exists on disk (in case AV quarantined it)
  try {
    if (fs.existsSync(exePath) && fs.existsSync(shaPath)) {
      const saved = fs.readFileSync(shaPath, 'utf8').trim();
      if (saved === desiredHash) return exePath;
    }
  } catch {
    // recompile below
  }

  if (clockHelperPromise) {
    const cached = await clockHelperPromise;
    if (cached && fs.existsSync(cached)) return cached;
    clockHelperPromise = null;
  }

  clockHelperPromise = (async () => {
    try {
      const csc = findCscExe();
      if (!csc) return null;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(csPath, CLOCK_HELPER_CS, 'utf8');
      await new Promise((resolve, reject) => {
        execFile(
          csc,
          ['/nologo', '/optimize+', '/target:exe', `/out:${exePath}`, csPath],
          { windowsHide: true, timeout: 25000 },
          (err, _stdout, stderr) => {
            if (err) return reject(new Error(stderr || err.message));
            resolve();
          }
        );
      });
      try { fs.unlinkSync(csPath); } catch {}
      fs.writeFileSync(shaPath, desiredHash, 'utf8');
      return fs.existsSync(exePath) ? exePath : null;
    } catch {
      clockHelperPromise = null;
      return null;
    }
  })();

  return clockHelperPromise;
}

function parseNtpTimestampMs(buf, offset) {
  const secs = buf.readUInt32BE(offset);
  const frac = buf.readUInt32BE(offset + 4);
  const unixSec = secs - NTP_EPOCH_OFFSET_SEC;
  const ms = Math.round((frac / 0x100000000) * 1000);
  return unixSec * 1000 + ms;
}

async function querySingleNtp(server, timeoutMs = 2600, signal = null) {
  checkAborted(signal);

  // Resolve IPv4 BEFORE capturing t1 so DNS lookup latency never skews offsetMs!
  let ip = server.host;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(server.host)) {
    const lookup = await dns.promises.lookup(server.host, { family: 4 });
    ip = lookup.address;
  }
  checkAborted(signal);

  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    let settled = false;
    let t1 = 0;

    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      try { socket.close(); } catch {}
    };

    const finish = (err, res) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve(res);
    };

    const onAbort = () => finish(new Error('Consulta NTP cancelada.'));
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      finish(new Error(`Timeout NTP (${server.host})`));
    }, timeoutMs);

    socket.on('error', (err) => finish(err));

    socket.on('message', (msg) => {
      const t4 = Date.now();
      if (!msg || msg.length < 48) {
        return finish(new Error(`Pacote NTP inválido de ${server.host}`));
      }
      const li = (msg[0] >> 6) & 0x03;
      const mode = msg[0] & 0x07;
      const stratum = msg[1];
      if (li === 3 || mode !== 4 || stratum === 0 || stratum > 15) {
        return finish(new Error(`Resposta NTP não sincronizada (${server.host}, LI=${li}, stratum=${stratum})`));
      }
      const t2 = parseNtpTimestampMs(msg, 32);
      const t3 = parseNtpTimestampMs(msg, 40);
      if (!Number.isFinite(t2) || !Number.isFinite(t3) || t3 < 946684800000) {
        return finish(new Error(`Timestamp NTP inválido de ${server.host}`));
      }

      const rttMs = Math.max(0, (t4 - t1) - (t3 - t2));
      const offsetMs = Math.round(((t2 - t1) + (t3 - t4)) / 2);
      const serverUtcMs = t4 + offsetMs;

      finish(null, {
        protocol: 'NTP',
        source: `${server.label} (${server.host})`,
        host: server.host,
        stratum,
        rttMs: Math.round(rttMs),
        localUtcMs: t4,
        serverUtcMs,
        offsetMs,
      });
    });

    const packet = Buffer.alloc(48);
    packet[0] = 0x23; // LI=0, VN=4, Mode=3 (client)
    t1 = Date.now();
    socket.send(packet, 0, 48, 123, ip, (err) => {
      if (err) finish(err);
    });
  });
}

function querySingleHttpDate(src, timeoutMs = 3200, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new Error('Consulta HTTP cancelada.'));
    let settled = false;
    let t1 = Date.now();

    const finish = (err, res) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(res);
    };

    const sep = src.path.includes('?') ? '&' : '?';
    const req = http.request(
      {
        host: src.host,
        port: 80,
        path: `${src.path}${sep}_t=${Date.now()}`,
        method: 'HEAD',
        headers: {
          'Cache-Control': 'no-cache, no-store',
          Pragma: 'no-cache',
          'User-Agent': 'PulseControl-ClockSync/2.7',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const t4 = Date.now();
        res.resume();
        const dateHeader = res.headers && res.headers.date;
        if (!dateHeader) {
          return finish(new Error(`Cabeçalho Date ausente em ${src.host}`));
        }
        const parsedMs = Date.parse(dateHeader);
        if (!Number.isFinite(parsedMs) || parsedMs < 946684800000) {
          return finish(new Error(`Data HTTP inválida de ${src.host}`));
        }
        const rttMs = Math.max(0, t4 - t1);
        const serverUtcMs = parsedMs + 500 + Math.round(rttMs / 2);
        const offsetMs = Math.round(serverUtcMs - t4);

        finish(null, {
          protocol: 'HTTP',
          source: `${src.label} (${src.host})`,
          host: src.host,
          stratum: null,
          rttMs: Math.round(rttMs),
          localUtcMs: t4,
          serverUtcMs,
          offsetMs,
        });
      }
    );

    const onAbort = () => {
      req.destroy(new Error('Consulta HTTP cancelada.'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    req.on('socket', (sock) => {
      sock.once('connect', () => {
        t1 = Date.now();
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error(`Timeout HTTP (${src.host})`));
    });
    req.on('error', (err) => finish(err));
    req.end();
  });
}

/**
 * Consulta servidores NTP em paralelo e escolhe a amostra de menor latência (RTT)
 * para máxima precisão; se UDP 123 estiver bloqueado, cai automaticamente para HTTP Date.
 */
async function fetchNetworkUtcTime(signal = null) {
  checkAborted(signal);
  const ntpResults = await Promise.allSettled(
    NTP_SERVERS.map((s) => querySingleNtp(s, 2500, signal))
  );
  const validNtp = ntpResults
    .filter((r) => r.status === 'fulfilled' && r.value)
    .map((r) => r.value)
    .sort((a, b) => a.rttMs - b.rttMs);

  if (validNtp.length > 0) {
    return validNtp[0];
  }

  checkAborted(signal);
  const httpResults = await Promise.allSettled(
    HTTP_TIME_SOURCES.map((s) => querySingleHttpDate(s, 3200, signal))
  );
  const validHttp = httpResults
    .filter((r) => r.status === 'fulfilled' && r.value)
    .map((r) => r.value)
    .sort((a, b) => a.rttMs - b.rttMs);

  if (validHttp.length > 0) {
    return validHttp[0];
  }

  throw new Error(
    'Não foi possível consultar nenhum servidor de horário (NTP.br, Cloudflare, Google ou HTTP). Verifique sua conexão com a internet.'
  );
}

async function queryW32TimeStatus() {
  try {
    const [qRes, cRes] = await Promise.all([
      winutil.runCommand('sc.exe', ['query', 'w32time'], { timeoutMs: 4000 }),
      winutil.runCommand('sc.exe', ['qc', 'w32time'], { timeoutMs: 4000 }),
    ]);
    const qOut = `${qRes.stdout || ''}\n${qRes.stderr || ''}`;
    const cOut = `${cRes.stdout || ''}\n${cRes.stderr || ''}`;

    const running = /(?:STATE|ESTADO)\s*:\s*4\b|RUNNING/i.test(qOut);
    let startType = 'unknown';
    if (/(?:START_TYPE|TIPO_IN[IÍ]CIO)\s*:\s*2\b|AUTO_START/i.test(cOut)) startType = 'auto';
    else if (/(?:START_TYPE|TIPO_IN[IÍ]CIO)\s*:\s*3\b|DEMAND_START/i.test(cOut)) startType = 'manual';
    else if (/(?:START_TYPE|TIPO_IN[IÍ]CIO)\s*:\s*4\b|DISABLED/i.test(cOut)) startType = 'disabled';

    return {
      running,
      startType,
      statusText: running ? 'Em execução' : startType === 'disabled' ? 'Desativado' : 'Parado',
    };
  } catch {
    return { running: false, startType: 'unknown', statusText: 'Indisponível' };
  }
}

async function queryWindowsTimezone() {
  let windowsTzName = '';
  try {
    const res = await winutil.runCommand('tzutil.exe', ['/g'], { timeoutMs: 3000 });
    if (res.ok && res.stdout) windowsTzName = res.stdout.trim();
  } catch {
    // ignore
  }
  const iana = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch {
      return '';
    }
  })();
  const offsetMin = -new Date().getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const hh = String(Math.floor(absMin / 60)).padStart(2, '0');
  const mm = String(absMin % 60).padStart(2, '0');
  const utcLabel = `UTC${sign}${hh}:${mm}`;

  return {
    iana,
    windowsName: windowsTzName,
    utcOffsetMinutes: offsetMin,
    label: windowsTzName ? `${windowsTzName} (${utcLabel})` : `${iana || 'Local'} (${utcLabel})`,
  };
}

async function queryUtcBiosMode() {
  try {
    const snap = await winutil.regSnapshot(
      'HKLM',
      'SYSTEM\\CurrentControlSet\\Control\\TimeZoneInformation',
      'RealTimeIsUniversal'
    );
    return !!(snap && snap.exists && Number(snap.value) === 1);
  } catch {
    return false;
  }
}

async function checkClock(signal = null) {
  const [net, w32time, timezone, utcBiosClock, admin] = await Promise.all([
    fetchNetworkUtcTime(signal),
    queryW32TimeStatus(),
    queryWindowsTimezone(),
    queryUtcBiosMode(),
    winutil.isAdmin().catch(() => false),
  ]);

  const absOffsetMs = Math.abs(net.offsetMs);
  let status = 'ok';
  if (absOffsetMs > 10000) status = 'error';
  else if (absOffsetMs > 2000) status = 'warn';

  return {
    ok: true,
    checkedAt: Date.now(),
    localUtcMs: net.localUtcMs,
    serverUtcMs: net.serverUtcMs,
    offsetMs: net.offsetMs,
    absOffsetMs,
    status,
    source: net.source,
    protocol: net.protocol,
    host: net.host,
    rttMs: net.rttMs,
    stratum: net.stratum,
    timezone,
    w32time,
    utcBiosClock,
    isAdmin: admin,
  };
}

// Method 1: Native Win32 SetSystemTime via pulse_clock_helper_v2.exe with SeSystemtimePrivilege & live --offset
async function tryWin32HelperOffset(offsetMs, signal) {
  checkAborted(signal);
  const helperExe = await ensureClockHelper();
  if (!helperExe || !fs.existsSync(helperExe)) {
    throw new Error('Helper nativo pulse_clock_helper_v2.exe indisponível.');
  }
  const res = await winutil.runCommand(helperExe, ['--offset', String(Math.round(offsetMs))], {
    timeoutMs: 12000,
    signal,
  });
  if (!res.ok) {
    throw new Error((res.stderr || res.stdout || `código ${res.code}`).trim());
  }
  return { method: 'Win32 SetSystemTime (nativo)', detail: (res.stdout || '').trim() };
}

// Method 2: PowerShell native Set-Date (zero-compile, AV-safe, acquires SeSystemtimePrivilege automatically)
async function tryPowerShellSetDate(offsetMs, signal) {
  checkAborted(signal);
  const delta = Math.round(offsetMs);
  const ps = [
    '$ErrorActionPreference = "Stop"',
    `$target = [DateTime]::UtcNow.AddMilliseconds(${delta}).ToLocalTime()`,
    'Set-Date -Date $target | Out-Null',
    'Write-Output ("OK " + $target.ToUniversalTime().ToString("o"))',
  ].join('\n');
  const res = await winutil.runPowerShell(ps, { timeoutMs: 15000, signal });
  if (!res.ok) {
    throw new Error((res.stderr || res.stdout || `código ${res.code}`).trim());
  }
  return { method: 'PowerShell Set-Date (fallback)', detail: (res.stdout || '').trim() };
}

// Method 3: Repair w32time service (Auto + Unlimited Phase Correction + NTP.br/Cloudflare/Google + Force Resync)
async function configureAndForceW32Time(log, signal, forceResync = false) {
  checkAborted(signal);
  const ps = [
    '$ErrorActionPreference = "Continue"',
    'sc.exe config w32time start= auto | Out-Null',
    '$cfgKey = "HKLM:\\SYSTEM\\CurrentControlSet\\Services\\W32Time\\Config"',
    'if (Test-Path $cfgKey) {',
    '  Set-ItemProperty -Path $cfgKey -Name "MaxPosPhaseCorrection" -Value 0xFFFFFFFF -Type DWord -ErrorAction SilentlyContinue',
    '  Set-ItemProperty -Path $cfgKey -Name "MaxNegPhaseCorrection" -Value 0xFFFFFFFF -Type DWord -ErrorAction SilentlyContinue',
    '}',
    '$svc = Get-Service -Name w32time -ErrorAction SilentlyContinue',
    'if ($svc -and $svc.Status -ne "Running") {',
    '  Start-Service -Name w32time -ErrorAction SilentlyContinue',
    '  $svc.WaitForStatus("Running", [TimeSpan]::FromSeconds(8))',
    '}',
    '& w32tm.exe /config /manualpeerlist:"a.st1.ntp.br,0x9 time.cloudflare.com,0x9 time.google.com,0x9 time.windows.com,0x9" /syncfromflags:manual /reliable:YES /update | Out-Null',
    forceResync ? '& w32tm.exe /resync /force 2>&1 | Out-String' : 'Write-Output "CONFIGURED_OK"',
  ].join('\n');

  const res = await winutil.runPowerShell(ps, { timeoutMs: 22000, signal });
  if (!res.ok) {
    const errText = (res.stderr || res.stdout || '').trim();
    log(`Aviso ao configurar serviço w32time: ${errText || 'falha não crítica'}`, 'warn');
    return { ok: false, error: errText || 'Falha ao configurar w32time' };
  }
  return { ok: true, output: (res.stdout || '').trim() };
}

/**
 * Corrige o horário do Windows com pipeline multi-fallback verificado:
 *   1) Win32 SetSystemTime com SeSystemtimePrivilege e --offset ao vivo
 *   2) PowerShell Set-Date nativo (sem csc.exe / imune a bloqueio de .exe)
 *   3) Reparo completo do w32time (Auto + MaxPhaseCorrection ilimitado + w32tm /resync /force)
 *   4) Re-consulta oficial e segunda tentativa com nova amostra caso o desvio persista > 2s
 */
async function syncClock(opts = {}) {
  const dryRun = Boolean(opts.dryRun);
  const configureNtp = opts.configureNtp !== false;
  const signal = opts.signal || null;
  const log = (msg, level = 'info', progress = null) => {
    if (typeof opts.onLog === 'function') opts.onLog(msg, level, progress);
  };

  checkAborted(signal);
  log('Consultando servidores oficiais (NTP.br, Cloudflare, Google e HTTP)...', 'info', 10);
  const before = await checkClock(signal);
  const beforeOffsetMs = before.offsetMs;

  if (before.protocol === 'HTTP') {
    log('Porta UDP 123 (NTP) indisponível — usando fallback HTTP Date.', 'warn', 20);
  }
  log(
    `Horário oficial obtido via ${before.source} (${before.protocol}, latência ${before.rttMs} ms). Diferença atual: ${beforeOffsetMs >= 0 ? '+' : ''}${(beforeOffsetMs / 1000).toFixed(2)} s.`,
    'info',
    25
  );

  if (dryRun) {
    log('[Simulação] Aplicaria correção de horário via Win32 SetSystemTime / PowerShell Set-Date.', 'info', 70);
    if (configureNtp) {
      log('[Simulação] Configuraria serviço w32time em modo Automático com NTP.br + Cloudflare.', 'info', 90);
    }
    log('[Simulação] Concluído sem alterar o relógio do Windows.', 'success', 100);
    return {
      ok: true,
      dryRun: true,
      beforeOffsetMs,
      afterOffsetMs: beforeOffsetMs,
      method: 'Simulação (Dry-Run)',
      source: before.source,
      protocol: before.protocol,
      usedHttpFallback: before.protocol === 'HTTP',
      w32timeConfigured: false,
      attempts: [],
      check: before,
    };
  }

  const admin = await winutil.isAdmin().catch(() => false);
  if (!admin) {
    throw new Error('Ajustar o relógio do Windows exige privilégios de Administrador.');
  }

  const attempts = [];
  let appliedMethod = '';
  let after = before;
  let currentOffsetMs = beforeOffsetMs;

  // Step 1: Try Win32 native helper (live --offset)
  checkAborted(signal);
  log('Etapa 1/3: Aplicando ajuste preciso via API nativa Win32 (SetSystemTime + SeSystemtimePrivilege)...', 'info', 40);
  try {
    const r1 = await tryWin32HelperOffset(currentOffsetMs, signal);
    appliedMethod = r1.method;
    attempts.push({ method: r1.method, ok: true });
    log(`Ajuste aplicado via ${r1.method}. Verificando precisão...`, 'info', 52);
    after = await checkClock(signal);
    currentOffsetMs = after.offsetMs;
  } catch (err1) {
    attempts.push({ method: 'Win32 SetSystemTime', ok: false, error: err1.message });
    log(`Fallback 1 (Win32) falhou: ${err1.message}. Tentando PowerShell Set-Date...`, 'warn', 50);
  }

  // Step 2: Fallback to native PowerShell Set-Date if still > 1.5s off or Method 1 failed
  if (!appliedMethod || Math.abs(currentOffsetMs) > 1500) {
    checkAborted(signal);
    log('Etapa 2/3: Aplicando ajuste via PowerShell nativo (Set-Date)...', 'info', 62);
    try {
      // Fresh network sample right before Set-Date so delta is 100% live
      const fresh = await fetchNetworkUtcTime(signal);
      const r2 = await tryPowerShellSetDate(fresh.offsetMs, signal);
      appliedMethod = r2.method;
      attempts.push({ method: r2.method, ok: true });
      log(`Ajuste aplicado via ${r2.method}. Verificando precisão...`, 'info', 72);
      after = await checkClock(signal);
      currentOffsetMs = after.offsetMs;
    } catch (err2) {
      attempts.push({ method: 'PowerShell Set-Date', ok: false, error: err2.message });
      log(`Fallback 2 (PowerShell Set-Date) falhou: ${err2.message}.`, 'warn', 72);
    }
  }

  // Step 3: Configure w32time (Auto + unlimited phase correction) and force resync if still > 2s off
  let w32timeConfigured = false;
  let w32timeError = null;
  const needForceResync = !appliedMethod || Math.abs(currentOffsetMs) > 2000;

  if (configureNtp || needForceResync) {
    checkAborted(signal);
    log(
      needForceResync
        ? 'Etapa 3/3: Reparando serviço w32time e forçando sincronização oficial (w32tm /resync /force)...'
        : 'Etapa 3/3: Configurando serviço w32time em modo Automático com NTP.br + Cloudflare...',
      'info',
      82
    );
    const w32Res = await configureAndForceW32Time(log, signal, needForceResync);
    w32timeConfigured = w32Res.ok;
    w32timeError = w32Res.ok ? null : w32Res.error;
    if (needForceResync) {
      attempts.push({ method: 'w32tm /resync /force', ok: w32Res.ok, error: w32Res.error });
      if (w32Res.ok && !appliedMethod) appliedMethod = 'Serviço Windows Time (w32tm /resync /force)';
      await new Promise((r) => setTimeout(r, 900));
    }
  }

  // Final authoritative verification
  checkAborted(signal);
  log('Reverificando precisão final com servidores oficiais...', 'info', 93);
  after = await checkClock(signal);
  const afterOffsetMs = after.offsetMs;
  const syncedOk = Math.abs(afterOffsetMs) <= 2000;

  if (!syncedOk) {
    const errSummary = `O relógio ainda apresenta desvio de ${(afterOffsetMs / 1000).toFixed(2)} s após todos os fallbacks. Verifique se há política de domínio (GPO), VM/Hyper-V sincronizando o host ou bloqueio de antivírus.`;
    log(errSummary, 'error', 100);
    return {
      ok: false,
      dryRun: false,
      error: errSummary,
      beforeOffsetMs,
      afterOffsetMs,
      method: appliedMethod || 'Nenhum método conseguiu reduzir o desvio',
      source: after.source,
      protocol: after.protocol,
      usedHttpFallback: before.protocol === 'HTTP' || after.protocol === 'HTTP',
      w32timeConfigured,
      w32timeError,
      attempts,
      check: after,
    };
  }

  log(
    `Horário corrigido com sucesso via ${appliedMethod || 'NTP'}! Antes: ${beforeOffsetMs >= 0 ? '+' : ''}${(beforeOffsetMs / 1000).toFixed(2)} s → Agora: ${afterOffsetMs >= 0 ? '+' : ''}${(afterOffsetMs / 1000).toFixed(2)} s.`,
    'success',
    100
  );

  return {
    ok: true,
    dryRun: false,
    beforeOffsetMs,
    afterOffsetMs,
    method: appliedMethod || 'Win32 SetSystemTime',
    source: after.source,
    protocol: after.protocol,
    usedHttpFallback: before.protocol === 'HTTP' || after.protocol === 'HTTP',
    w32timeConfigured,
    w32timeError,
    attempts,
    check: after,
  };
}

module.exports = {
  NTP_SERVERS,
  HTTP_TIME_SOURCES,
  fetchNetworkUtcTime,
  checkClock,
  syncClock,
};
