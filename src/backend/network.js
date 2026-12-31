'use strict';

const https = require('https');
const { execFile } = require('child_process');
const winutil = require('./winutil');

const CLOUDFLARE_HOST = 'speed.cloudflare.com';

const HOSTNAME_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
const IPV6_RE = /^[0-9a-fA-F:]{2,45}$/;

/**
 * Valida rigorosamente um host (IPv4, IPv6 ou nome de domínio) para impedir injeção de comandos.
 * @param {string} rawHost
 * @returns {string}
 */
function validateHost(rawHost) {
  if (typeof rawHost !== 'string') {
    throw new Error('Host inválido. Informe um domínio ou endereço IP válido.');
  }
  const host = rawHost.trim();
  if (!host || host.length > 253 || host.startsWith('-')) {
    throw new Error('Host inválido. Informe um domínio ou endereço IP válido.');
  }
  // IPv4
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    const octets = host.split('.').map(Number);
    if (octets.every((o) => o >= 0 && o <= 255)) return host;
    throw new Error('Endereço IPv4 inválido.');
  }
  // IPv6
  if (host.includes(':') && IPV6_RE.test(host) && !host.includes(':::')) {
    return host;
  }
  // Hostname RFC
  if (HOSTNAME_RE.test(host)) {
    return host;
  }
  throw new Error('Host inválido. Use apenas letras, números, pontos ou hífens (ex.: 1.1.1.1 ou google.com).');
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function checkAbort(signal) {
  if (signal && signal.aborted) {
    const err = new Error('Operação cancelada pelo usuário.');
    err.name = 'AbortError';
    throw err;
  }
}

// --- 1. Speedtest via Cloudflare (HTTPS nativo) ---

function httpsRequest(agent, { method = 'GET', path, timeoutMs = 20000, signal, onChunk, uploadBytes = 0, onUploadProgress }) {
  return new Promise((resolve, reject) => {
    try {
      checkAbort(signal);
    } catch (e) {
      reject(e);
      return;
    }

    let settled = false;
    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      if (signal && onAbort) {
        try { signal.removeEventListener('abort', onAbort); } catch {}
      }
      if (err) reject(err);
      else resolve(result);
    };

    const headers = {
      'User-Agent': 'PulseControl/1.0',
      'Cache-Control': 'no-cache',
    };
    if (method === 'POST' && uploadBytes > 0) {
      headers['Content-Type'] = 'application/octet-stream';
      headers['Content-Length'] = String(uploadBytes);
    }

    const startNs = process.hrtime.bigint();
    let firstByteNs = null;
    let bytesReceived = 0;
    const textChunks = [];
    const collectText = !onChunk && method === 'GET' && (path.includes('trace') || path.includes('/meta'));

    const req = https.request(
      {
        hostname: CLOUDFLARE_HOST,
        port: 443,
        path,
        method,
        headers,
        agent,
        timeout: timeoutMs,
      },
      (res) => {
        res.on('data', (chunk) => {
          if (firstByteNs === null) firstByteNs = process.hrtime.bigint();
          bytesReceived += chunk.length;
          if (collectText) textChunks.push(chunk);
          if (typeof onChunk === 'function') {
            const elapsedSec = Number(process.hrtime.bigint() - startNs) / 1e9;
            onChunk(bytesReceived, elapsedSec, chunk.length);
          }
        });
        res.on('end', () => {
          const endNs = process.hrtime.bigint();
          const elapsedMs = Number(endNs - startNs) / 1e6;
          let ttfbMs = firstByteNs ? Number(firstByteNs - startNs) / 1e6 : elapsedMs;
          // Subtrai tempo interno do servidor reportado em Server-Timing (cfRequestDuration;dur=X)
          const stHeader = String((res.headers && res.headers['server-timing']) || '');
          const durMatch = stHeader.match(/cfRequestDuration;dur=([0-9.]+)/i);
          if (durMatch) {
            const serverDur = Number(durMatch[1]);
            if (Number.isFinite(serverDur) && serverDur >= 0 && ttfbMs > serverDur) {
              ttfbMs = Math.max(0.5, ttfbMs - serverDur);
            }
          }
          if (res.statusCode && res.statusCode >= 400) {
            finish(new Error(`Servidor Cloudflare retornou HTTP ${res.statusCode}.`));
            return;
          }
          finish(null, {
            statusCode: res.statusCode || 200,
            elapsedMs,
            ttfbMs,
            bytesReceived,
            text: collectText ? Buffer.concat(textChunks).toString('utf8') : '',
          });
        });
        res.on('error', (err) => finish(err));
      }
    );

    const onAbort = () => {
      try { req.destroy(); } catch {}
      const err = new Error('Teste de velocidade cancelado.');
      err.name = 'AbortError';
      finish(err);
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    req.on('timeout', () => {
      req.destroy(new Error('Tempo limite excedido ao conectar ao speed.cloudflare.com.'));
    });
    req.on('error', (err) => finish(err));

    if (method === 'POST' && uploadBytes > 0) {
      const chunkSize = 64 * 1024;
      const chunkBuf = Buffer.alloc(chunkSize, 0x61);
      let sent = 0;

      const writeMore = () => {
        if (settled) return;
        if (signal && signal.aborted) {
          onAbort();
          return;
        }
        let ok = true;
        while (ok && sent < uploadBytes) {
          const remaining = uploadBytes - sent;
          const toSend = remaining >= chunkSize ? chunkBuf : chunkBuf.subarray(0, remaining);
          sent += toSend.length;
          ok = req.write(toSend);
          if (typeof onUploadProgress === 'function') {
            const elapsedSec = Number(process.hrtime.bigint() - startNs) / 1e9;
            onUploadProgress(sent, elapsedSec, toSend.length);
          }
        }
        if (sent >= uploadBytes) {
          req.end();
        } else {
          req.once('drain', writeMore);
        }
      };
      writeMore();
    } else {
      req.end();
    }
  });
}

function parseTraceInfo(traceText) {
  const map = {};
  for (const line of String(traceText || '').split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0) {
      map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }
  const colo = map.colo || 'Desconhecido';
  const loc = map.loc || '';
  const ip = map.ip || '';
  return {
    provider: 'Cloudflare',
    colo,
    loc,
    ip,
    label: loc ? `Cloudflare (${colo} - ${loc})` : `Cloudflare (${colo})`,
  };
}

/**
 * Executa teste real de latência, jitter, download e upload via speed.cloudflare.com.
 * @param {{ onProgress?: (p: object) => void, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ pingMs: number, jitterMs: number, downloadMbps: number, uploadMbps: number, serverInfo: object }>}
 */
async function runSpeedtest(opts = {}) {
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
  const signal = opts.signal;

  const emit = (payload) => {
    try { onProgress(payload); } catch {}
  };

  const agent = new https.Agent({ keepAlive: true, maxSockets: 6 });

  try {
    checkAbort(signal);

    // 1. Informações do servidor (cdn-cgi/trace + /meta para ISP)
    emit({ phase: 'server', progress: 5, message: 'Conectando ao servidor Cloudflare...' });
    let serverInfo = { provider: 'Cloudflare', colo: 'Desconhecido', loc: '', ip: '', isp: '', label: 'Cloudflare' };
    try {
      const [traceRes, metaRes] = await Promise.allSettled([
        httpsRequest(agent, { path: '/cdn-cgi/trace', timeoutMs: 10000, signal }),
        httpsRequest(agent, { path: '/meta', timeoutMs: 8000, signal }),
      ]);
      if (traceRes.status === 'fulfilled') {
        serverInfo = { ...serverInfo, ...parseTraceInfo(traceRes.value.text) };
      }
      if (metaRes.status === 'fulfilled' && metaRes.value.text) {
        try {
          const meta = JSON.parse(metaRes.value.text);
          if (meta && meta.asOrganization) serverInfo.isp = String(meta.asOrganization);
          if (meta && meta.city && !serverInfo.loc) serverInfo.loc = String(meta.city);
          if (meta && meta.clientIp && !serverInfo.ip) serverInfo.ip = String(meta.clientIp);
        } catch {}
      }
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
    }

    // 2. Ping & Jitter (1 warmup + 8 medições)
    emit({ phase: 'ping', progress: 12, serverInfo, message: `Medindo latência em ${serverInfo.label}...` });
    await httpsRequest(agent, { path: '/__down?bytes=0', timeoutMs: 8000, signal }); // warmup TLS

    const rtts = [];
    const pingCount = 8;
    for (let i = 0; i < pingCount; i++) {
      checkAbort(signal);
      const r = await httpsRequest(agent, { path: `/__down?bytes=0&r=${i}_${Date.now()}`, timeoutMs: 8000, signal });
      rtts.push(r.ttfbMs);
      const avgSoFar = rtts.reduce((a, b) => a + b, 0) / rtts.length;
      emit({
        phase: 'ping',
        progress: 12 + Math.round(((i + 1) / pingCount) * 18),
        pingMs: round1(avgSoFar),
        serverInfo,
        message: `Medindo ping (${i + 1}/${pingCount})...`,
      });
    }

    // Mediana para estabilidade contra picos isolados
    const sortedRtts = [...rtts].sort((a, b) => a - b);
    const mid = Math.floor(sortedRtts.length / 2);
    const pingMs = round1(
      sortedRtts.length % 2 === 0
        ? (sortedRtts[mid - 1] + sortedRtts[mid]) / 2
        : sortedRtts[mid]
    );

    let jitterSum = 0;
    for (let i = 1; i < rtts.length; i++) {
      jitterSum += Math.abs(rtts[i] - rtts[i - 1]);
    }
    const jitterMs = rtts.length > 1 ? round1(jitterSum / (rtts.length - 1)) : 0;

    // 3. Download (4 streams paralelos HTTPS com descarte de 1s de warmup)
    emit({
      phase: 'download',
      progress: 32,
      pingMs,
      jitterMs,
      serverInfo,
      message: 'Testando velocidade de download (4 conexões)...',
    });

    const STREAMS = 4;
    const WARMUP_SEC = 1.0;
    const dlPerStream = 12_500_000;
    const dlTotalTarget = dlPerStream * STREAMS;
    const dlStartNs = process.hrtime.bigint();
    let dlAllBytes = 0;
    let dlMeasuredBytes = 0;
    let dlMeasureStartNs = null;
    let lastEmitAt = 0;

    await Promise.all(
      Array.from({ length: STREAMS }, (_, idx) =>
        httpsRequest(agent, {
          path: `/__down?bytes=${dlPerStream}&s=${idx}_${Date.now()}`,
          timeoutMs: 30000,
          signal,
          onChunk: (_streamBytes, _streamSec, deltaBytes) => {
            const nowNs = process.hrtime.bigint();
            const totalElapsedSec = Number(nowNs - dlStartNs) / 1e9;
            dlAllBytes += deltaBytes;
            if (totalElapsedSec >= WARMUP_SEC) {
              if (dlMeasureStartNs === null) dlMeasureStartNs = nowNs;
              dlMeasuredBytes += deltaBytes;
            }
            const now = Date.now();
            if (totalElapsedSec > 0.15 && now - lastEmitAt >= 150) {
              lastEmitAt = now;
              const mbps =
                dlMeasureStartNs !== null && Number(nowNs - dlMeasureStartNs) > 1e8
                  ? round2((dlMeasuredBytes * 8) / ((Number(nowNs - dlMeasureStartNs) / 1e9) * 1_000_000))
                  : round2((dlAllBytes * 8) / (totalElapsedSec * 1_000_000));
              const pct = Math.min(66, 32 + Math.round((dlAllBytes / dlTotalTarget) * 34));
              emit({ phase: 'download', progress: pct, pingMs, jitterMs, downloadMbps: mbps, serverInfo });
            }
          },
        })
      )
    );

    const dlEndNs = process.hrtime.bigint();
    const dlTotalSec = Number(dlEndNs - dlStartNs) / 1e9;
    const dlMeasureSec = dlMeasureStartNs !== null ? Number(dlEndNs - dlMeasureStartNs) / 1e9 : 0;
    const downloadMbps =
      dlMeasureSec >= 0.3 && dlMeasuredBytes > 0
        ? round2((dlMeasuredBytes * 8) / (dlMeasureSec * 1_000_000))
        : dlTotalSec > 0
          ? round2((dlAllBytes * 8) / (dlTotalSec * 1_000_000))
          : 0;

    // 4. Upload (4 streams paralelos HTTPS com descarte de 1s de warmup)
    checkAbort(signal);
    const ulPerStream = downloadMbps >= 100 ? 4_000_000 : 2_000_000;
    const ulTotalTarget = ulPerStream * STREAMS;
    emit({
      phase: 'upload',
      progress: 68,
      pingMs,
      jitterMs,
      downloadMbps,
      serverInfo,
      message: 'Testando velocidade de upload (4 conexões)...',
    });

    const ulStartNs = process.hrtime.bigint();
    let ulAllBytes = 0;
    let ulMeasuredBytes = 0;
    let ulMeasureStartNs = null;
    lastEmitAt = 0;

    await Promise.all(
      Array.from({ length: STREAMS }, () =>
        httpsRequest(agent, {
          method: 'POST',
          path: '/__up',
          uploadBytes: ulPerStream,
          timeoutMs: 30000,
          signal,
          onUploadProgress: (_sent, _sec, deltaBytes) => {
            const nowNs = process.hrtime.bigint();
            const totalElapsedSec = Number(nowNs - ulStartNs) / 1e9;
            ulAllBytes += deltaBytes;
            if (totalElapsedSec >= WARMUP_SEC) {
              if (ulMeasureStartNs === null) ulMeasureStartNs = nowNs;
              ulMeasuredBytes += deltaBytes;
            }
            const now = Date.now();
            if (totalElapsedSec > 0.15 && now - lastEmitAt >= 150) {
              lastEmitAt = now;
              const mbps =
                ulMeasureStartNs !== null && Number(nowNs - ulMeasureStartNs) > 1e8
                  ? round2((ulMeasuredBytes * 8) / ((Number(nowNs - ulMeasureStartNs) / 1e9) * 1_000_000))
                  : round2((ulAllBytes * 8) / (totalElapsedSec * 1_000_000));
              const pct = Math.min(96, 68 + Math.round((ulAllBytes / ulTotalTarget) * 28));
              emit({ phase: 'upload', progress: pct, pingMs, jitterMs, downloadMbps, uploadMbps: mbps, serverInfo });
            }
          },
        })
      )
    );

    const ulEndNs = process.hrtime.bigint();
    const ulTotalSec = Number(ulEndNs - ulStartNs) / 1e9;
    const ulMeasureSec = ulMeasureStartNs !== null ? Number(ulEndNs - ulMeasureStartNs) / 1e9 : 0;
    const uploadMbps =
      ulMeasureSec >= 0.3 && ulMeasuredBytes > 0
        ? round2((ulMeasuredBytes * 8) / (ulMeasureSec * 1_000_000))
        : ulTotalSec > 0
          ? round2((ulAllBytes * 8) / (ulTotalSec * 1_000_000))
          : 0;

    const result = { pingMs, jitterMs, downloadMbps, uploadMbps, serverInfo };
    emit({ phase: 'done', progress: 100, ...result, message: 'Teste de velocidade concluído.' });
    return result;
  } finally {
    try { agent.destroy(); } catch {}
  }
}

// --- 2. Teste contínuo de perda de pacotes ICMP ---

let activePacketLoss = null;

function parseSinglePingOutput(stdout) {
  const lines = String(stdout || '').split(/\r?\n/);
  // Independente de idioma: procura linhas de resposta ICMP que contenham TTL= e extrai (=|<) N ms
  for (const line of lines) {
    if (!/\bTTL=/i.test(line)) continue;
    const match = line.match(/([=<])\s*(\d+)\s*ms/i);
    if (match) {
      const val = Number(match[2]);
      const rttMs = match[1] === '<' ? 0.5 : val;
      return { lost: false, rttMs };
    }
  }
  return { lost: true, rttMs: null };
}

function buildPacketLossVerdict(lossPercent, jitterMs, avgMs) {
  if (lossPercent === 0 && jitterMs <= 5) {
    return 'Excelente — zero perda de pacotes e jitter muito baixo (ideal para jogos competitivos).';
  }
  if (lossPercent === 0 && jitterMs <= 15) {
    return 'Boa — sem perda de pacotes, com pequena variação de latência.';
  }
  if (lossPercent > 0 && lossPercent < 2) {
    return `Atenção — perda leve de pacotes (${lossPercent}%). Pode causar micro-travamentos em jogos online.`;
  }
  if (lossPercent >= 2 && lossPercent < 5) {
    return `Instável — perda moderada (${lossPercent}%) com latência média de ${avgMs !== null ? `${avgMs} ms` : 'N/D'}. Verifique cabo de rede/Wi-Fi ou provedor.`;
  }
  if (lossPercent >= 5) {
    return `Crítica — perda elevada de pacotes (${lossPercent}%). Forte impacto em jogos, chamadas e streaming.`;
  }
  return `Conexão com jitter elevado (${jitterMs} ms) — sem perda de pacotes, mas latência oscilante.`;
}

/**
 * Inicia monitoramento contínuo de perda de pacotes ICMP contra o host informado.
 * @param {{ host: string, count?: number, intervalMs?: number, onTick?: fn, onDone?: fn }} opts
 * @returns {Promise<{ started: boolean }>}
 */
async function startPacketLoss(opts = {}) {
  const host = validateHost(opts.host !== undefined ? opts.host : '1.1.1.1');
  const count = Math.max(1, Math.min(3600, Math.floor(Number(opts.count) || 60)));
  const intervalMs = Math.max(200, Math.min(10000, Math.floor(Number(opts.intervalMs) || 500)));
  const onTick = typeof opts.onTick === 'function' ? opts.onTick : () => {};
  const onDone = typeof opts.onDone === 'function' ? opts.onDone : () => {};

  // Encerra qualquer sessão anterior ativa
  if (activePacketLoss) {
    stopPacketLoss();
  }

  const session = {
    host,
    count,
    intervalMs,
    stopped: false,
    finished: false,
    timer: null,
    children: new Set(),
    nextSeq: 0,
    completed: 0,
    received: 0,
    lostCount: 0,
    outOfOrder: 0,
    highestSeqDone: 0,
    rtts: [],
    jitterDiffs: [],
    lastRtt: null,
    onDone,
  };
  activePacketLoss = session;

  const finalize = (stoppedEarly) => {
    if (session.finished) return;
    session.finished = true;
    session.stopped = true;
    if (session.timer) {
      clearTimeout(session.timer);
      session.timer = null;
    }
    for (const child of session.children) {
      try { child.kill(); } catch {}
    }
    session.children.clear();
    if (activePacketLoss === session) {
      activePacketLoss = null;
    }

    const sent = session.completed;
    const lossPercent = sent > 0 ? round2((session.lostCount / sent) * 100) : 0;
    const avgMs = session.rtts.length > 0
      ? round1(session.rtts.reduce((a, b) => a + b, 0) / session.rtts.length)
      : null;
    const minMs = session.rtts.length > 0 ? round1(Math.min(...session.rtts)) : null;
    const maxMs = session.rtts.length > 0 ? round1(Math.max(...session.rtts)) : null;
    const jitterMs = session.jitterDiffs.length > 0
      ? round1(session.jitterDiffs.reduce((a, b) => a + b, 0) / session.jitterDiffs.length)
      : 0;
    const verdict = sent > 0
      ? buildPacketLossVerdict(lossPercent, jitterMs, avgMs)
      : 'Teste interrompido antes da primeira medição.';

    try {
      session.onDone({
        host,
        sent,
        received: session.received,
        lostCount: session.lostCount,
        lossPercent,
        avgMs,
        minMs,
        maxMs,
        jitterMs,
        outOfOrder: session.outOfOrder,
        stoppedEarly: Boolean(stoppedEarly),
        verdict,
      });
    } catch {
      // ignora
    }
  };

  session.finalize = finalize;

  const sendNext = () => {
    if (session.stopped || session.nextSeq >= session.count) return;
    const seq = ++session.nextSeq;

    const child = execFile(
      'ping.exe',
      ['-n', '1', '-w', '1000', host],
      { timeout: 2500, windowsHide: true },
      (err, stdout) => {
        session.children.delete(child);
        if (session.finished) return;

        const parsed = (!err || stdout) ? parseSinglePingOutput(stdout) : { lost: true, rttMs: null };
        session.completed++;

        if (parsed.lost) {
          session.lostCount++;
        } else {
          if (seq < session.highestSeqDone) {
            session.outOfOrder++;
          } else {
            session.highestSeqDone = seq;
          }
          session.received++;
          session.rtts.push(parsed.rttMs);
          if (session.lastRtt !== null) {
            session.jitterDiffs.push(Math.abs(parsed.rttMs - session.lastRtt));
          }
          session.lastRtt = parsed.rttMs;
        }

        const sent = session.completed;
        const lossPercent = sent > 0 ? round2((session.lostCount / sent) * 100) : 0;
        const avgMs = session.rtts.length > 0
          ? round1(session.rtts.reduce((a, b) => a + b, 0) / session.rtts.length)
          : null;
        const minMs = session.rtts.length > 0 ? round1(Math.min(...session.rtts)) : null;
        const maxMs = session.rtts.length > 0 ? round1(Math.max(...session.rtts)) : null;
        const jitterMs = session.jitterDiffs.length > 0
          ? round1(session.jitterDiffs.reduce((a, b) => a + b, 0) / session.jitterDiffs.length)
          : 0;

        try {
          onTick({
            seq,
            total: session.count,
            host,
            rttMs: parsed.rttMs,
            lost: parsed.lost,
            sent,
            received: session.received,
            lostCount: session.lostCount,
            lossPercent,
            avgMs,
            minMs,
            maxMs,
            jitterMs,
            outOfOrder: session.outOfOrder,
          });
        } catch {
          // ignora
        }

        if (session.completed >= session.count) {
          finalize(false);
        }
      }
    );
    session.children.add(child);

    if (session.nextSeq < session.count && !session.stopped) {
      session.timer = setTimeout(sendNext, session.intervalMs);
    }
  };

  sendNext();
  return { started: true };
}

/**
 * Interrompe o teste contínuo de perda de pacotes em andamento.
 * @returns {{ stopped: boolean }}
 */
function stopPacketLoss() {
  if (!activePacketLoss) {
    return { stopped: false };
  }
  const session = activePacketLoss;
  session.finalize(true);
  return { stopped: true };
}

// --- 3. Traceroute (tracert) ---

function parseTracerouteLine(line) {
  const trimmed = String(line || '').trim();
  const hopMatch = trimmed.match(/^(\d+)\s+(.+)$/);
  if (!hopMatch) return null;

  const hop = Number(hopMatch[1]);
  if (!Number.isFinite(hop) || hop < 1 || hop > 64) return null;

  const rest = hopMatch[2];
  // Extrai os 3 tempos (<1 ms, 12 ms ou *)
  const probeRe = /(<1|\d+)\s*ms|\*/gi;
  const times = [];
  let timeouts = 0;
  let probesFound = 0;
  let m;
  while ((m = probeRe.exec(rest)) !== null && probesFound < 3) {
    probesFound++;
    if (m[0] === '*') {
      timeouts++;
    } else if (m[1] === '<1') {
      times.push(0.5);
    } else {
      times.push(Number(m[1]));
    }
  }
  if (probesFound === 0) return null;

  const ipMatch = rest.match(/((?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{0,4}){2,7})/);
  const ip = ipMatch ? ipMatch[1] : '*';
  const avgMs = times.length > 0
    ? round1(times.reduce((a, b) => a + b, 0) / times.length)
    : null;
  const lossPercent = Math.round((timeouts / probesFound) * 100);

  return { hop, ip, avgMs, lossPercent };
}

function diagnoseTraceroute(hops) {
  if (!hops.length) {
    return 'Não foi possível obter saltos da rota. Verifique sua conexão ou se ICMP está bloqueado.';
  }

  const first = hops[0];
  const last = hops[hops.length - 1];
  const lastResponsive = [...hops].reverse().find((h) => h.avgMs !== null);

  if (first && (first.lossPercent >= 33 || (first.avgMs !== null && first.avgMs > 15))) {
    return `Latência ou perda já no 1º salto (${first.ip}, ${first.avgMs !== null ? `${first.avgMs} ms` : 'sem resposta'}): indício de problema na rede local (Wi-Fi fraco, cabo ou roteador).`;
  }

  // Procura primeiro salto onde a latência salta significativamente ou perda se mantém até o final
  const finalLoss = last && last.lossPercent > 0;
  if (finalLoss && last.ip === '*') {
    return 'O destino final não respondeu ao ICMP (pode estar filtrando ping ou há bloqueio/perda nos últimos saltos da rota).';
  }

  let prevAvg = first && first.avgMs !== null ? first.avgMs : 0;
  for (let i = 1; i < hops.length; i++) {
    const h = hops[i];
    if (h.avgMs !== null) {
      const jump = h.avgMs - prevAvg;
      if (jump >= 50 && i <= 4) {
        return `Aumento brusco de latência (+${round1(jump)} ms) logo no salto ${h.hop} (${h.ip}): possível congestionamento ou roteamento subótimo no provedor (ISP).`;
      }
      prevAvg = h.avgMs;
    }
  }

  const midTimeouts = hops.slice(0, -1).some((h) => h.lossPercent === 100);
  if (lastResponsive && lastResponsive.lossPercent === 0) {
    if (lastResponsive.avgMs > 120) {
      return `Rota completa sem perda até ${lastResponsive.ip}, mas com latência elevada (${lastResponsive.avgMs} ms) — típico de servidor distante/internacional.`;
    }
    if (midTimeouts) {
      return `Rota saudável até ${lastResponsive.ip} (${lastResponsive.avgMs} ms, 0% perda no destino). Saltos intermediários com "*" apenas não respondem ICMP (comportamento normal).`;
    }
    return `Rota saudável e estável até ${lastResponsive.ip} (${hops.length} saltos, ${lastResponsive.avgMs} ms no destino).`;
  }

  return `Rota concluída em ${hops.length} saltos com ${last ? last.lossPercent : 0}% de perda no destino.`;
}

/**
 * Executa rastreamento de rota (tracert) com diagnóstico automático do ponto de latência/perda.
 * @param {string} rawHost
 * @param {{ onProgress?: (hopObj: object) => void, signal?: AbortSignal }} [opts]
 * @returns {Promise<{ host: string, hops: Array<{ hop: number, ip: string, avgMs: number|null, lossPercent: number }>, verdict: string }>}
 */
async function runTraceroute(rawHost, opts = {}) {
  const host = validateHost(rawHost);
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
  const signal = opts.signal;

  const hops = [];

  await winutil.runCommand('tracert.exe', ['-d', '-h', '20', '-w', '800', host], {
    timeoutMs: 65000,
    signal,
    onLine: (line) => {
      const parsed = parseTracerouteLine(line);
      if (parsed) {
        hops.push(parsed);
        try {
          onProgress({ ...parsed, host });
        } catch {
          // ignora
        }
      }
    },
  });

  const verdict = diagnoseTraceroute(hops);
  return { host, hops, verdict };
}

module.exports = {
  validateHost,
  runSpeedtest,
  startPacketLoss,
  stopPacketLoss,
  runTraceroute,
};
