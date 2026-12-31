'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const winutil = require('./winutil');

// Strict HTTPS domain allowlist — prevents open redirects to untrusted third-party servers
const ALLOWED_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

const PLACEHOLDER_OWNERS = new Set(['', 'SEU-USUARIO-GITHUB', 'YOUR-GITHUB-USER', 'CHANGE-ME']);
const SAFE_SETUP_NAME_RE = /^PulseControl-Setup-[\d.]+-x64\.exe$/i;

function getUpdaterConfig() {
  try {
    const pkgPath = path.resolve(__dirname, '..', '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const cfg = pkg.pulseUpdater || {};
    const owner = String(cfg.owner || '').trim();
    const repo = String(cfg.repo || 'PulseControl').trim();
    const configured = Boolean(owner && repo && !PLACEHOLDER_OWNERS.has(owner.toUpperCase()));
    return {
      provider: 'github',
      owner,
      repo,
      configured,
      currentVersion: String(pkg.version || '0.0.0').trim(),
      releasesUrl: configured ? `https://github.com/${owner}/${repo}/releases` : '',
    };
  } catch {
    return {
      provider: 'github',
      owner: '',
      repo: 'PulseControl-Releases',
      configured: false,
      currentVersion: '0.0.0',
      releasesUrl: '',
    };
  }
}

function parseSemver(ver) {
  const clean = String(ver || '')
    .trim()
    .replace(/^v/i, '')
    .split('-')[0];
  const parts = clean.split('.').map((n) => parseInt(n, 10) || 0);
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

function assertAllowedHttpsUrl(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new Error('URL de atualização inválida.');
  }
  if (u.protocol !== 'https:') {
    throw new Error(`Protocolo inseguro bloqueado (${u.protocol}). Apenas HTTPS é permitido.`);
  }
  const host = u.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) {
    throw new Error(`Domínio não autorizado bloqueado (${host}). Apenas domínios oficiais do GitHub são permitidos.`);
  }
  return u;
}

function httpsGetJson(url, userAgent, timeoutMs = 12000, redirectsLeft = 4) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = assertAllowedHttpsUrl(url);
    } catch (err) {
      return reject(err);
    }

    const req = https.get(
      {
        hostname: parsed.hostname,
        path: parsed.pathname + parsed.search,
        headers: {
          'User-Agent': userAgent,
          Accept: 'application/vnd.github+json',
        },
        timeout: timeoutMs,
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsed).toString();
          return httpsGetJson(nextUrl, userAgent, timeoutMs, redirectsLeft - 1).then(resolve, reject);
        }
        const chunks = [];
        let total = 0;
        res.on('data', (c) => {
          total += c.length;
          if (total > 2 * 1024 * 1024) {
            req.destroy(new Error('Resposta da API de atualização excedeu 2 MB.'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode === 404) {
            return reject(new Error('Nenhuma release publicada encontrada neste repositório ainda.'));
          }
          if (res.statusCode !== 200) {
            return reject(new Error(`GitHub Releases retornou HTTP ${res.statusCode}.`));
          }
          try {
            resolve(JSON.parse(body));
          } catch {
            reject(new Error('JSON inválido retornado pela API do GitHub.'));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Tempo esgotado ao consultar atualizações.'));
    });
    req.on('error', reject);
  });
}

function extractSha256FromText(text) {
  if (!text || typeof text !== 'string') return '';
  const m = text.match(/SHA-?256\s*[:=]\s*`?([0-9a-fA-F]{64})`?/i) || text.match(/\b([0-9a-fA-F]{64})\b/);
  return m ? m[1].toUpperCase() : '';
}

function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toUpperCase()));
  });
}

function downloadFileHttps(url, destPath, { userAgent, onProgress, signal, timeoutMs = 300000, redirectsLeft = 5 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      return reject(new Error('Download cancelado pelo usuário.'));
    }

    let parsed;
    try {
      parsed = assertAllowedHttpsUrl(url);
    } catch (err) {
      return reject(err);
    }

    const req = https.get(
      {
        hostname: parsed.hostname,
        path: parsed.pathname + parsed.search,
        headers: {
          'User-Agent': userAgent || 'PulseControl-Updater',
          Accept: 'application/octet-stream',
        },
        timeout: timeoutMs,
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsed).toString();
          return downloadFileHttps(nextUrl, destPath, {
            userAgent,
            onProgress,
            signal,
            timeoutMs,
            redirectsLeft: redirectsLeft - 1,
          }).then(resolve, reject);
        }

        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`Falha no download (HTTP ${res.statusCode}).`));
        }

        const totalBytes = Number(res.headers['content-length']) || 0;
        let downloaded = 0;
        let lastPct = -1;

        const tmpPath = `${destPath}.part`;
        const file = fs.createWriteStream(tmpPath);

        const cleanupTmp = () => {
          try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
        };

        const onAbort = () => {
          req.destroy(new Error('Download cancelado pelo usuário.'));
          file.destroy();
          cleanupTmp();
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        res.on('data', (chunk) => {
          downloaded += chunk.length;
          if (totalBytes > 0 && typeof onProgress === 'function') {
            const pct = Math.min(99, Math.floor((downloaded / totalBytes) * 100));
            if (pct !== lastPct && (pct % 5 === 0 || pct >= 98)) {
              lastPct = pct;
              onProgress(pct, downloaded, totalBytes);
            }
          }
        });

        res.pipe(file);

        file.on('finish', () => {
          if (signal) signal.removeEventListener('abort', onAbort);
          file.close(() => {
            try {
              if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
              fs.renameSync(tmpPath, destPath);
              resolve({ filePath: destPath, sizeBytes: downloaded });
            } catch (err) {
              cleanupTmp();
              reject(err);
            }
          });
        });

        file.on('error', (err) => {
          if (signal) signal.removeEventListener('abort', onAbort);
          cleanupTmp();
          reject(err);
        });
      }
    );

    req.on('timeout', () => req.destroy(new Error('Tempo esgotado durante o download da atualização.')));
    req.on('error', reject);
  });
}

/**
 * Consulta a última release pública no GitHub Releases (zero credenciais / zero tokens).
 */
async function checkForUpdates() {
  const cfg = getUpdaterConfig();
  if (!cfg.configured) {
    return {
      ok: true,
      configured: false,
      updateAvailable: false,
      currentVersion: cfg.currentVersion,
      latestVersion: cfg.currentVersion,
      channel: `${cfg.owner || 'não-configurado'}/${cfg.repo}`,
      message: 'Canal de atualização ainda não vinculado a um repositório GitHub público de releases.',
    };
  }

  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/releases/latest`;
  const userAgent = `PulseControl/${cfg.currentVersion}`;
  const rel = await httpsGetJson(apiUrl, userAgent, 12000);

  const tag = String(rel.tag_name || rel.name || '').trim();
  const latestVersion = tag.replace(/^v/i, '');
  const assets = Array.isArray(rel.assets) ? rel.assets : [];

  const setupAsset = assets.find((a) => SAFE_SETUP_NAME_RE.test(String(a.name || '')));
  const updateAvailable = Boolean(setupAsset && compareSemver(latestVersion, cfg.currentVersion) > 0);
  const expectedSha256 = extractSha256FromText(rel.body || '');

  return {
    ok: true,
    configured: true,
    updateAvailable,
    currentVersion: cfg.currentVersion,
    latestVersion: latestVersion || cfg.currentVersion,
    releaseName: String(rel.name || `PulseControl v${latestVersion}`),
    releaseNotes: String(rel.body || '').trim(),
    publishedAt: String(rel.published_at || ''),
    releaseUrl: String(rel.html_url || cfg.releasesUrl),
    channel: `${cfg.owner}/${cfg.repo}`,
    assetName: setupAsset ? String(setupAsset.name) : '',
    assetSizeBytes: setupAsset ? Number(setupAsset.size) || 0 : 0,
    downloadUrl: setupAsset ? String(setupAsset.browser_download_url || '') : '',
    expectedSha256,
  };
}

/**
 * Baixa o instalador oficial do GitHub Releases, valida integridade SHA-256 (se publicado)
 * e inicia a atualização segura.
 */
async function downloadAndInstallUpdate(opts = {}) {
  const dryRun = Boolean(opts.dryRun);
  const onLog = typeof opts.onLog === 'function' ? opts.onLog : () => {};
  const signal = opts.signal || null;

  onLog('Consultando metadados da última versão oficial no GitHub Releases...', 'info', 5);
  const info = await checkForUpdates();
  if (!info.configured) {
    throw new Error('Canal de atualização não configurado no package.json (pulseUpdater.owner).');
  }
  if (!info.updateAvailable || !info.downloadUrl || !SAFE_SETUP_NAME_RE.test(info.assetName)) {
    onLog(`PulseControl já está na versão mais recente (v${info.currentVersion}).`, 'success', 100);
    return { ok: true, updated: false, currentVersion: info.currentVersion, latestVersion: info.latestVersion };
  }

  assertAllowedHttpsUrl(info.downloadUrl);

  const updatesDir = path.join(winutil.getDataDir(), 'updates');
  const destPath = path.join(updatesDir, path.basename(info.assetName));

  if (dryRun) {
    onLog(`[Simulação] Baixaria ${info.assetName} de ${info.channel} para ${destPath}`, 'info', 60);
    if (info.expectedSha256) {
      onLog(`[Simulação] Validaria SHA-256: ${info.expectedSha256}`, 'info', 85);
    }
    onLog('[Simulação] Executaria o instalador oficial para atualizar o PulseControl.', 'success', 100);
    return { ok: true, dryRun: true, updated: false, latestVersion: info.latestVersion, destPath };
  }

  fs.mkdirSync(updatesDir, { recursive: true });
  onLog(`Baixando ${info.assetName} (${winutil.humanSize(info.assetSizeBytes)})...`, 'info', 10);

  await downloadFileHttps(info.downloadUrl, destPath, {
    userAgent: `PulseControl/${info.currentVersion}`,
    signal,
    onProgress: (pct, dl, total) => {
      const barPct = 10 + Math.round((pct / 100) * 75);
      onLog(`Download: ${pct}% (${winutil.humanSize(dl)} / ${winutil.humanSize(total)})`, 'info', barPct);
    },
  });

  onLog('Verificando integridade SHA-256 do instalador...', 'info', 88);
  const actualSha256 = await computeFileSha256(destPath);
  onLog(`SHA-256 calculado: ${actualSha256}`, 'info', 92);

  if (info.expectedSha256 && actualSha256 !== info.expectedSha256) {
    try { fs.unlinkSync(destPath); } catch {}
    throw new Error(
      `Falha de segurança: SHA-256 do arquivo baixado (${actualSha256}) não corresponde ao esperado (${info.expectedSha256}). Arquivo descartado.`
    );
  }
  if (info.expectedSha256) {
    onLog('Assinatura de integridade SHA-256 verificada com sucesso!', 'success', 95);
  }

  onLog('Iniciando instalador oficial da nova versão...', 'success', 98);
  const child = spawn(destPath, [], { detached: true, stdio: 'ignore' });
  child.unref();

  return {
    ok: true,
    dryRun: false,
    updated: true,
    shouldQuit: true,
    latestVersion: info.latestVersion,
    destPath,
    sha256: actualSha256,
  };
}

module.exports = {
  getUpdaterConfig,
  compareSemver,
  assertAllowedHttpsUrl,
  checkForUpdates,
  downloadAndInstallUpdate,
  SAFE_SETUP_NAME_RE,
};
