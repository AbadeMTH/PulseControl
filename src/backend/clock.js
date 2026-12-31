'use strict';

const dgram = require('dgram');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const winutil = require('./winutil');

// Epoch difference between NTP (1900-01-01) and Unix (1970-01-01) in seconds
const NTP_EPOCH_OFFSET_SEC = 2208988800;

const NTP_SERVERS = [
  { host: 'a.st1.ntp.br', label: 'NTP.br (Brasil Stratum 1)' },
  { host: 'time.cloudflare.com', label: 'Cloudflare NTP' },
  { host: 'time.google.com', label: 'Google NTP' },
  { host: 'pool.ntp.org', label: 'NTP Pool' },
  { host: 'time.windows.com', label: 'Windows Time' },
];

const HTTP_TIME_ENDPOINTS = [
  { url: 'http://connectivitycheck.gstatic.com/generate_204', label: 'Google HTTP Date' },
  { url: 'http://www.msftconnecttest.com/connecttest.txt', label: 'Microsoft HTTP Date' },
  { url: 'http://1.1.1.1/', label: 'Cloudflare HTTP Date' },
];

const CLOCK_HELPER_CS = `using System;
using System.Runtime.InteropServices;

public static class PulseClockHelper {
  [StructLayout(LayoutKind.Sequential)]
  public struct SYSTEMTIME {
    public ushort wYear;
    public ushort wMonth;
    public ushort wDayOfWeek;
    public ushort wDay;
    public ushort wHour;
    public ushort wMinute;
    public ushort wSecond;
    public ushort wMilliseconds;
  }

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool SetSystemTime(ref SYSTEMTIME st);

  public static int Main(string[] args) {
    try {
      if (args.Length < 1) {
        Console.Error.WriteLine("Usage: PulseClockHelper <utcEpochMs>");
        return 2;
      }
      long epochMs = long.Parse(args[0]);
      DateTime dt = DateTimeOffset.FromUnixTimeMilliseconds(epochMs).UtcDateTime;
      SYSTEMTIME st = new SYSTEMTIME {
        wYear = (ushort)dt.Year,
        wMonth = (ushort)dt.Month,
        wDayOfWeek = (ushort)dt.DayOfWeek,
        wDay = (ushort)dt.Day,
        wHour = (ushort)dt.Hour,
        wMinute = (ushort)dt.Minute,
        wSecond = (ushort)dt.Second,
        wMilliseconds = (ushort)dt.Millisecond
      };
      if (!SetSystemTime(ref st)) {
        int err = Marshal.GetLastWin32Error();
        Console.Error.WriteLine("SetSystemTime failed with Win32 error " + err);
        return err != 0 ? err : 1;
      }
      return 0;
    } catch (Exception ex) {
      Console.Error.WriteLine(ex.GetType().Name + ": " + ex.Message);
      return 1;
    }
  }
}
`;

let clockHelperPromise = null;

function findCscExe() {
  const windir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
  const candidates = [
    path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

async function ensureClockHelper() {
  if (clockHelperPromise) return clockHelperPromise;
  clockHelperPromise = (async () => {
    const csc = findCscExe();
    if (!csc) return null;
    const baseDir = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'PulseControl');
    fs.mkdirSync(baseDir, { recursive: true });
    const exePath = path.join(baseDir, 'pulse_clock_helper_v1.exe');
    const hashPath = path.join(baseDir, 'pulse_clock_helper_v1.sha256');
    const wantedHash = crypto.createHash('sha256').update(CLOCK_HELPER_CS).digest('hex');

    try {
      if (
        fs.existsSync(exePath) &&
        fs.existsSync(hashPath) &&
        fs.readFileSync(hashPath, 'utf8').trim() === wantedHash
      ) {
        return exePath;
      }
    } catch {
      // rebuild
    }

    const stamp = `${process.pid}_${Date.now()}`;
    const srcPath = path.join(baseDir, `pulse_clock_helper_${stamp}.cs`);
    const tmpExePath = path.join(baseDir, `pulse_clock_helper_${stamp}.exe`);
    try {
      fs.writeFileSync(srcPath, '\uFEFF' + CLOCK_HELPER_CS, 'utf8');
      const res = await winutil.runCommand(
        csc,
        ['/nologo', '/optimize+', '/target:exe', `/out:${tmpExePath}`, srcPath],
        { timeoutMs: 25000 }
      );
      if (res.code !== 0 || !fs.existsSync(tmpExePath)) return null;
      try {
        fs.renameSync(tmpExePath, exePath);
      } catch {
        fs.copyFileSync(tmpExePath, exePath);
        try { fs.unlinkSync(tmpExePath); } catch {}
      }
      try {
        fs.writeFileSync(hashPath, wantedHash, 'utf8');
      } catch {}
      return exePath;
    } finally {
      try { if (fs.existsSync(srcPath)) fs.unlinkSync(srcPath); } catch {}
      try { if (fs.existsSync(tmpExePath)) fs.unlinkSync(tmpExePath); } catch {}
    }
  })()
    .then((exe) => {
      if (!exe) clockHelperPromise = null;
      return exe;
    })
    .catch(() => {
      clockHelperPromise = null;
      return null;
    });
  return clockHelperPromise;
}

function parseNtpTimestampMs(buf, offset) {
  const secs = buf.readUInt32BE(offset);
  const frac = buf.readUInt32BE(offset + 4);
  if (secs === 0) return null;
  const unixSec = secs - NTP_EPOCH_OFFSET_SEC;
  const ms = (frac / 0x100000000) * 1000;
  return unixSec * 1000 + ms;
}

function querySingleNtp(server, timeoutMs = 2400, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(new Error('Cancelado'));
      return;
    }

    const socket = dgram.createSocket('udp4');
    let settled = false;
    let t1 = 0;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      try { socket.close(); } catch {}
      if (err) reject(err);
      else resolve(val);
    };

    const onAbort = () => finish(new Error('Cancelado'));
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      finish(new Error(`Timeout NTP (${server.host})`));
    }, timeoutMs);
    if (timer.unref) timer.unref();

    socket.on('error', (err) => finish(err));

    socket.on('message', (msg) => {
      const t4 = Date.now();
      if (!msg || msg.length < 48) {
        return finish(new Error('Resposta NTP inválida'));
      }
      const mode = msg[0] & 0x07;
      const stratum = msg[1];
      if (mode !== 4 || stratum === 0 || stratum > 15) {
        return finish(new Error(`Resposta NTP não sincronizada (stratum=${stratum})`));
      }
      const t2 = parseNtpTimestampMs(msg, 32);
      const t3 = parseNtpTimestampMs(msg, 40);
      if (t2 == null || t3 == null) {
        return finish(new Error('Timestamp NTP vazio'));
      }
      const rttMs = Math.max(0, Math.round((t4 - t1) - (t3 - t2)));
      const offsetMs = Math.round(((t2 - t1) + (t3 - t4)) / 2);
      const serverUtcMs = Math.round(t4 + offsetMs);
      finish(null, {
        protocol: 'NTP',
        host: server.host,
        source: `${server.label} (${server.host})`,
        stratum,
        rttMs,
        localUtcMs: t4,
        serverUtcMs,
        offsetMs,
      });
    });

    const packet = Buffer.alloc(48);
    packet[0] = 0x23; // LI=0, VN=4, Mode=3 (client)
    t1 = Date.now();
    socket.send(packet, 0, 48, 123, server.host, (err) => {
      if (err) finish(err);
    });
  });
}

function querySingleHttpDate(endpoint, timeoutMs = 3000, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(new Error('Cancelado'));
      return;
    }

    let settled = false;
    const t1 = Date.now();

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(val);
    };

    const req = http.request(endpoint.url, { method: 'HEAD', timeout: timeoutMs }, (res) => {
      const t4 = Date.now();
      res.resume();
      const dateHeader = res.headers && res.headers.date;
      if (!dateHeader) {
        return finish(new Error(`Sem cabeçalho Date (${endpoint.url})`));
      }
      const parsed = Date.parse(dateHeader);
      if (!Number.isFinite(parsed)) {
        return finish(new Error(`Cabeçalho Date inválido (${dateHeader})`));
      }
      const rttMs = Math.max(0, t4 - t1);
      // HTTP Date has 1-second resolution; add half-second + half-RTT estimate
      const serverUtcMs = Math.round(parsed + 500 + rttMs / 2);
      const offsetMs = Math.round(serverUtcMs - t4);
      finish(null, {
        protocol: 'HTTP',
        host: new URL(endpoint.url).hostname,
        source: `${endpoint.label} (HTTP — fallback sem UDP 123)`,
        stratum: null,
        rttMs,
        localUtcMs: t4,
        serverUtcMs,
        offsetMs,
      });
    });

    const onAbort = () => {
      try { req.destroy(); } catch {}
      finish(new Error('Cancelado'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      try { req.destroy(); } catch {}
      finish(new Error(`Timeout HTTP (${endpoint.url})`));
    }, timeoutMs);
    if (timer.unref) timer.unref();

    req.on('error', (err) => finish(err));
    req.end();
  });
}

async function fetchNetworkUtcTime() {
  // 1) Try multiple NTP servers in parallel — fastest valid Stratum 1–15 wins
  const ntpAc = new AbortController();
  try {
    return await Promise.any(NTP_SERVERS.map((s) => querySingleNtp(s, 2400, ntpAc.signal)));
  } catch {
    // UDP 123 may be blocked by ISP/router/firewall — fall back to plain HTTP Date header
    // (Plain HTTP avoids TLS certificate date catch-22 when the PC clock is off by years!)
  } finally {
    ntpAc.abort();
  }

  const httpAc = new AbortController();
  try {
    return await Promise.any(HTTP_TIME_ENDPOINTS.map((ep) => querySingleHttpDate(ep, 3200, httpAc.signal)));
  } catch {
    throw new Error(
      'Não foi possível consultar nenhum servidor de horário (NTP UDP 123 nem HTTP). Verifique sua conexão com a internet.'
    );
  } finally {
    httpAc.abort();
  }
}

async function queryW32TimeStatus() {
  const [qRes, qcRes] = await Promise.all([
    winutil.runCommand('sc.exe', ['query', 'w32time'], { timeoutMs: 5000 }).catch(() => ({ stdout: '' })),
    winutil.runCommand('sc.exe', ['qc', 'w32time'], { timeoutMs: 5000 }).catch(() => ({ stdout: '' })),
  ]);
  const qOut = String(qRes.stdout || '');
  const qcOut = String(qcRes.stdout || '');
  const running = /:\s*4\b|RUNNING/i.test(qOut);
  let startType = 'unknown';
  if (/:\s*2\b|AUTO_START/i.test(qcOut)) startType = 'auto';
  else if (/:\s*3\b|DEMAND_START/i.test(qcOut)) startType = 'manual';
  else if (/:\s*4\b|DISABLED/i.test(qcOut)) startType = 'disabled';

  const statusText = running
    ? 'Em execução'
    : startType === 'disabled'
      ? 'Desativado'
      : 'Parado';

  return { running, startType, statusText };
}

async function readClockEnvironment() {
  const [w32time, utcSnap, isAdmin, tzRes] = await Promise.all([
    queryW32TimeStatus(),
    winutil
      .regSnapshot('HKLM', 'SYSTEM\\CurrentControlSet\\Control\\TimeZoneInformation', 'RealTimeIsUniversal')
      .catch(() => ({ exists: false, value: null })),
    winutil.isAdmin().catch(() => false),
    winutil
      .runCommand('tzutil.exe', ['/g'], { timeoutMs: 4000 })
      .catch(() => ({ code: 1, stdout: '' })),
  ]);

  const iana = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
    } catch {
      return 'Local';
    }
  })();
  const offsetMin = -new Date().getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(offsetMin);
  const hh = String(Math.floor(absMin / 60)).padStart(2, '0');
  const mm = String(absMin % 60).padStart(2, '0');
  const windowsName = tzRes && tzRes.code === 0 ? String(tzRes.stdout || '').trim() : '';

  return {
    w32time,
    utcBiosClock: Boolean(utcSnap && utcSnap.exists && Number(utcSnap.value) === 1),
    isAdmin,
    timezone: {
      iana,
      windowsName,
      utcOffsetMinutes: offsetMin,
      label: `${windowsName || iana} (UTC${sign}${hh}:${mm})`,
    },
  };
}

function classifyOffset(absOffsetMs) {
  if (absOffsetMs <= 2000) return 'ok';
  if (absOffsetMs <= 60000) return 'warn';
  return 'error';
}

/**
 * Verifica o horário do computador comparando com servidores oficiais (NTP.br / Cloudflare / Google / HTTP Date).
 */
async function checkClock() {
  const [netTime, env] = await Promise.all([fetchNetworkUtcTime(), readClockEnvironment()]);
  const absOffsetMs = Math.abs(netTime.offsetMs);
  const status = classifyOffset(absOffsetMs);

  return {
    ok: true,
    checkedAt: Date.now(),
    localUtcMs: netTime.localUtcMs,
    serverUtcMs: netTime.serverUtcMs,
    offsetMs: netTime.offsetMs,
    absOffsetMs,
    status,
    source: netTime.source,
    protocol: netTime.protocol,
    host: netTime.host,
    rttMs: netTime.rttMs,
    stratum: netTime.stratum,
    timezone: env.timezone,
    w32time: env.w32time,
    utcBiosClock: env.utcBiosClock,
    isAdmin: env.isAdmin,
  };
}

async function setSystemUtcTime(targetUtcMs) {
  const helperExe = await ensureClockHelper();
  if (helperExe) {
    const res = await winutil.runCommand(helperExe, [String(Math.round(targetUtcMs))], { timeoutMs: 12000 });
    if (res.code === 0) return { method: 'SetSystemTime (Win32)' };
    throw new Error(`Falha ao definir horário do sistema: ${(res.stderr || res.stdout || `código ${res.code}`).trim()}`);
  }

  // Fallback via PowerShell P/Invoke SetSystemTime if csc.exe is absent
  const dt = new Date(Math.round(targetUtcMs));
  const ps = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class PulseSetSysTimePs {
  [StructLayout(LayoutKind.Sequential)]
  public struct SYSTEMTIME {
    public ushort wYear, wMonth, wDayOfWeek, wDay, wHour, wMinute, wSecond, wMilliseconds;
  }
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool SetSystemTime(ref SYSTEMTIME st);
}
"@
$st = New-Object PulseSetSysTimePs+SYSTEMTIME
$st.wYear = ${dt.getUTCFullYear()}; $st.wMonth = ${dt.getUTCMonth() + 1}; $st.wDay = ${dt.getUTCDate()}
$st.wHour = ${dt.getUTCHours()}; $st.wMinute = ${dt.getUTCMinutes()}; $st.wSecond = ${dt.getUTCSeconds()}; $st.wMilliseconds = ${dt.getUTCMilliseconds()}
if (-not [PulseSetSysTimePs]::SetSystemTime([ref]$st)) { throw "SetSystemTime falhou (Win32 error $([Runtime.InteropServices.Marshal]::GetLastWin32Error()))" }
`;
  const res = await winutil.runPowerShell(ps, { timeoutMs: 20000 });
  if (res.code !== 0) {
    throw new Error(`Falha ao definir horário do sistema: ${(res.stderr || res.stdout).trim()}`);
  }
  return { method: 'SetSystemTime (PowerShell)' };
}

/**
 * Corrige o horário do sistema diretamente via Win32 SetSystemTime (funciona mesmo com desvios de anos
 * ou porta UDP 123 bloqueada) e configura o serviço w32time com NTP.br + Cloudflare.
 * @param {{ dryRun?: boolean, configureNtp?: boolean, onLog?: Function }} [opts]
 */
async function syncClock(opts = {}) {
  const dryRun = Boolean(opts.dryRun);
  const configureNtp = opts.configureNtp !== false;
  const log = (msg, level = 'info') => {
    if (typeof opts.onLog === 'function') opts.onLog(msg, level);
  };

  log('Consultando horário oficial em servidores NTP.br / Cloudflare / Google...');
  const before = await checkClock();
  const beforeOffsetMs = before.offsetMs;
  log(`Fonte: ${before.source} (RTT ${before.rttMs} ms) — diferença atual: ${(beforeOffsetMs / 1000).toFixed(2)}s`);

  if (dryRun) {
    log('[SIMULAÇÃO] Ajustaria o relógio do Windows via SetSystemTime (UTC) e configuraria w32time com NTP.br.', 'info');
    return {
      ok: true,
      dryRun: true,
      beforeOffsetMs,
      afterOffsetMs: 0,
      source: before.source,
      protocol: before.protocol,
      method: 'Simulação',
      w32timeConfigured: false,
      check: before,
    };
  }

  if (!before.isAdmin) {
    throw new Error('Ajustar o relógio do Windows exige privilégios de Administrador.');
  }

  // Compute exact live UTC right before calling SetSystemTime
  const targetUtcMs = Date.now() + beforeOffsetMs;
  log('Aplicando horário UTC exato via Win32 SetSystemTime...');
  const setInfo = await setSystemUtcTime(targetUtcMs);
  log(`Horário do sistema atualizado via ${setInfo.method}.`, 'success');

  let w32timeConfigured = false;
  if (configureNtp) {
    try {
      if (before.w32time.startType === 'disabled') {
        log('Reativando serviço Horário do Windows (w32time)...');
        await winutil.runCommand('sc.exe', ['config', 'w32time', 'start=', 'demand'], { timeoutMs: 8000 });
      }
      if (!before.w32time.running) {
        await winutil.runCommand('sc.exe', ['start', 'w32time'], { timeoutMs: 8000 });
      }
      log('Configurando servidores NTP confiáveis (NTP.br + Cloudflare + Windows)...');
      const cfg = await winutil.runCommand(
        'w32tm.exe',
        [
          '/config',
          '/manualpeerlist:a.st1.ntp.br,0x8 time.cloudflare.com,0x8 time.windows.com,0x8',
          '/syncfromflags:manual',
          '/reliable:YES',
          '/update',
        ],
        { timeoutMs: 10000 }
      );
      w32timeConfigured = cfg.code === 0;
      await winutil.runCommand('w32tm.exe', ['/resync', '/nowait'], { timeoutMs: 8000 }).catch(() => {});
    } catch {
      // Non-fatal: system clock was already set directly via SetSystemTime
    }
  }

  log('Reverificando precisão do horário...');
  const after = await checkClock();
  log(`Sincronização concluída! Diferença atual: ${(after.offsetMs / 1000).toFixed(2)}s.`, 'success');

  return {
    ok: true,
    dryRun: false,
    beforeOffsetMs,
    afterOffsetMs: after.offsetMs,
    source: after.source,
    protocol: after.protocol,
    method: setInfo.method,
    w32timeConfigured,
    check: after,
  };
}

module.exports = {
  checkClock,
  syncClock,
  NTP_SERVERS,
};
