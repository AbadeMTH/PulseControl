'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const winutil = require('./winutil');

// --- Constantes e configurações padrão ---

const FFMPEG_DOWNLOAD_URLS = [
  {
    name: 'gyan.dev (Essentials)',
    url: 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
  },
  {
    name: 'GitHub BtbN (GPL)',
    url: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip',
  },
];

const ALLOWED_DURATIONS = [15, 30, 60, 120];
const ALLOWED_FPS = [30, 60];
const ALLOWED_RESOLUTIONS = ['native', '1080p', '720p'];
const ENCODER_PRIORITY = ['h264_amf', 'h264_nvenc', 'h264_qsv', 'h264_mf', 'libx264'];
const SEGMENT_TIME_SEC = 2;
const CLIP_EXTENSIONS = new Set(['.mp4', '.mkv', '.ts', '.mov', '.webm']);

const WASAPI_BINARY_NAME = 'pulse_wasapi_v1.exe';
const WASAPI_HASH_NAME = 'pulse_wasapi_v1.sha256';
const AUDIO_DEVICES_CACHE_TTL_MS = 15000;
const GAME_WATCHER_INTERVAL_MS = 10000;
const GAME_LIST_CACHE_TTL_MS = 5 * 60 * 1000;

const POPULAR_GAMES_MAP = Object.freeze({
  'cs2.exe': 'Counter-Strike 2',
  'valorant-win64-shipping.exe': 'VALORANT',
  'fortniteclient-win64-shipping.exe': 'Fortnite',
  'gta5.exe': 'Grand Theft Auto V',
  'r5apex.exe': 'Apex Legends',
  'league of legends.exe': 'League of Legends',
  'terraria.exe': 'Terraria',
  'ittakestwo.exe': 'It Takes Two',
  'eldenring.exe': 'Elden Ring',
  'cyberpunk2077.exe': 'Cyberpunk 2077',
  'cod.exe': 'Call of Duty',
  'overwatch.exe': 'Overwatch 2',
  'dota2.exe': 'Dota 2',
  'rocketleague.exe': 'Rocket League',
  'helldivers2.exe': 'Helldivers 2',
  'marvel-win64-shipping.exe': 'Marvel Rivals',
  'deadlock.exe': 'Deadlock',
  'tmodloader.exe': 'tModLoader',
  'bg3.exe': "Baldur's Gate 3",
  'bg3_dx11.exe': "Baldur's Gate 3",
  'minecraft.windows.exe': 'Minecraft',
});

function getDefaultOutputDir() {
  return path.join(os.homedir(), 'Videos', 'PulseControl Clips');
}

function getDefaultSettings() {
  return {
    durationSec: 30,
    fps: 60,
    resolution: 'native',
    saveShortcut: 'Alt+F10',
    recordShortcut: 'Alt+F9',
    outputDir: getDefaultOutputDir(),
    captureSystemAudio: true,
    captureMic: true,
    micDevice: 'auto',
    autoStartWithApp: false,
    autoGameMode: false,
  };
}

const DEFAULT_SETTINGS = Object.freeze(getDefaultSettings());

function getSettingsPath() {
  return path.join(winutil.getDataDir(), 'clips.json');
}

function getFfmpegDir() {
  return path.join(winutil.getDataDir(), 'ffmpeg');
}

function getLocalFfmpegExe() {
  return path.join(getFfmpegDir(), 'ffmpeg.exe');
}

function getBufferDir() {
  return path.join(winutil.getDataDir(), 'clips', '_buffer');
}

// --- Estado em memória ---

let cachedFfmpegPath = undefined; // undefined = não verificado, null = ausente, string = caminho
let cachedEncoder = null;         // { ffmpegPath, encoder }
let installPromise = null;

let cachedAudioDevices = null;    // { fetchedAt, devices }
let wasapiCompilePromise = null;

let bufferProc = null;
let bufferEncoder = null;
let bufferStopping = false;
let bufferGen = 0;
let bufferAudioProc = null;
let bufferAudioState = { system: false, mic: false };

let recordingProc = null;
let recordingStartedAt = null;
let recordingFilePath = null;
let recordingStopping = false;
let recordingGen = 0;
let recordingAudioProc = null;
let recordingAudioState = { system: false, mic: false };

let gameWatcherTimer = null;
let gameWatcherActive = false;
let gameWatcherBusy = false;
let autoStartedByGame = false;
let autoGameName = null;
let autoGameMissTicks = 0;
let cachedGamesExeMap = null;     // { fetchedAt, map: Map<exeLower, displayName> }

// --- Helpers utilitários ---

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatTimestamp(date = new Date()) {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const mm = pad2(date.getMinutes());
  const ss = pad2(date.getSeconds());
  return `${y}-${m}-${d}_${hh}-${mm}-${ss}`;
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
  return dirPath;
}

function isPathInsideDir(targetPath, baseDir) {
  if (!targetPath || !baseDir) return false;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isProcAlive(proc) {
  return Boolean(proc && !proc.killed && proc.exitCode === null);
}

function cleanBufferDirectory() {
  const dir = getBufferDir();
  if (!fs.existsSync(dir)) return;
  try {
    const entries = fs.readdirSync(dir);
    for (const name of entries) {
      if (name.endsWith('.ts') || name.endsWith('.txt')) {
        try {
          fs.unlinkSync(path.join(dir, name));
        } catch (_) {}
      }
    }
  } catch (_) {}
}

function execFileAsync(file, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { windowsHide: true, maxBuffer: 8 * 1024 * 1024, ...opts },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err && typeof err.code === 'number' ? err.code : err ? 1 : 0,
          err,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
        });
      }
    );
  });
}

// --- Configurações persistidas (%LOCALAPPDATA%\PulseControl\clips.json) ---

function sanitizeSettings(raw) {
  const defaults = getDefaultSettings();
  const src = raw && typeof raw === 'object' ? raw : {};

  const durationNum = Number(src.durationSec);
  const durationSec = ALLOWED_DURATIONS.includes(durationNum) ? durationNum : defaults.durationSec;

  const fpsNum = Number(src.fps);
  const fps = ALLOWED_FPS.includes(fpsNum) ? fpsNum : defaults.fps;

  const resolution = ALLOWED_RESOLUTIONS.includes(src.resolution)
    ? src.resolution
    : defaults.resolution;

  const rawSaveShortcut = src.saveShortcut ?? src.saveHotkey;
  const saveShortcut =
    typeof rawSaveShortcut === 'string' && rawSaveShortcut.trim().length > 0
      ? rawSaveShortcut.trim()
      : defaults.saveShortcut;

  const rawRecordShortcut = src.recordShortcut ?? src.recordHotkey;
  const recordShortcut =
    typeof rawRecordShortcut === 'string' && rawRecordShortcut.trim().length > 0
      ? rawRecordShortcut.trim()
      : defaults.recordShortcut;

  const outputDir =
    typeof src.outputDir === 'string' && src.outputDir.trim().length > 0
      ? path.resolve(winutil.expandEnv(src.outputDir.trim()))
      : defaults.outputDir;

  const captureSystemAudio =
    typeof src.captureSystemAudio === 'boolean'
      ? src.captureSystemAudio
      : defaults.captureSystemAudio;

  const captureMic =
    typeof src.captureMic === 'boolean'
      ? src.captureMic
      : defaults.captureMic;

  const micDevice =
    typeof src.micDevice === 'string' && src.micDevice.trim().length > 0
      ? src.micDevice.trim()
      : defaults.micDevice;

  const autoStartWithApp =
    typeof src.autoStartWithApp === 'boolean'
      ? src.autoStartWithApp
      : defaults.autoStartWithApp;

  const autoGameMode =
    typeof src.autoGameMode === 'boolean'
      ? src.autoGameMode
      : defaults.autoGameMode;

  return {
    durationSec,
    fps,
    resolution,
    saveShortcut,
    recordShortcut,
    outputDir,
    captureSystemAudio,
    captureMic,
    micDevice,
    autoStartWithApp,
    autoGameMode,
  };
}

/**
 * Carrega as configurações de clipes do disco (criando padrões caso não existam).
 */
function getSettings() {
  const cfgPath = getSettingsPath();
  try {
    if (fs.existsSync(cfgPath)) {
      const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      return sanitizeSettings(raw);
    }
  } catch (_) {
    // Fallback para padrões se JSON estiver corrompido
  }
  const defaults = getDefaultSettings();
  try {
    fs.writeFileSync(cfgPath, JSON.stringify(defaults, null, 2), 'utf8');
  } catch (_) {}
  return defaults;
}

/**
 * Atualiza e persiste parcialmente as configurações de clipes.
 * @param {object} partial
 */
function setSettings(partial) {
  const current = getSettings();
  const merged = sanitizeSettings({ ...current, ...(partial && typeof partial === 'object' ? partial : {}) });
  try {
    fs.writeFileSync(getSettingsPath(), JSON.stringify(merged, null, 2), 'utf8');
  } catch (err) {
    throw new Error(`Falha ao salvar configurações de clipes: ${err.message}`);
  }
  return merged;
}

// --- Localização e instalação sob demanda do FFmpeg ---

function findFfmpegInPath() {
  const pathEnv = process.env.PATH || process.env.Path || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, 'ffmpeg.exe');
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch (_) {}
  }
  return null;
}

/**
 * Localiza ffmpeg.exe em %LOCALAPPDATA%\PulseControl\ffmpeg\ffmpeg.exe ou no PATH do sistema.
 * @param {boolean} [forceRefresh=false]
 * @returns {string|null}
 */
function findFfmpeg(forceRefresh = false) {
  if (!forceRefresh && cachedFfmpegPath !== undefined) {
    if (cachedFfmpegPath && fs.existsSync(cachedFfmpegPath)) {
      return cachedFfmpegPath;
    }
    if (cachedFfmpegPath === null) {
      // Verifica rapidamente se o local foi instalado
      const localExe = getLocalFfmpegExe();
      if (fs.existsSync(localExe)) {
        cachedFfmpegPath = localExe;
        return localExe;
      }
      return null;
    }
  }

  const localExe = getLocalFfmpegExe();
  if (fs.existsSync(localExe)) {
    cachedFfmpegPath = localExe;
    return localExe;
  }

  const fromPath = findFfmpegInPath();
  cachedFfmpegPath = fromPath || null;
  return cachedFfmpegPath;
}

function downloadFileWithRedirects(urlStr, destPath, onDownloadProgress, maxRedirects = 10) {
  return new Promise((resolve, reject) => {
    const attempt = (currentUrl, redirectsLeft) => {
      let parsed;
      try {
        parsed = new URL(currentUrl);
      } catch (err) {
        reject(new Error(`URL inválida para download: ${currentUrl}`));
        return;
      }

      const client = parsed.protocol === 'http:' ? http : https;
      const req = client.get(
        parsed,
        {
          headers: {
            'User-Agent': 'PulseControl/1.4 (Windows x64)',
            Accept: '*/*',
          },
          timeout: 30000,
        },
        (res) => {
          const status = res.statusCode || 0;

          if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
            res.resume();
            if (redirectsLeft <= 0) {
              reject(new Error('Muitos redirecionamentos durante o download do FFmpeg.'));
              return;
            }
            const nextUrl = new URL(res.headers.location, parsed).toString();
            attempt(nextUrl, redirectsLeft - 1);
            return;
          }

          if (status !== 200) {
            res.resume();
            reject(new Error(`Servidor retornou HTTP ${status} ao baixar FFmpeg.`));
            return;
          }

          const totalBytes = Number(res.headers['content-length']) || 0;
          let downloadedBytes = 0;
          let lastEmitAt = 0;

          const fileStream = fs.createWriteStream(destPath);
          fileStream.on('error', (err) => {
            res.destroy();
            reject(err);
          });

          res.on('data', (chunk) => {
            downloadedBytes += chunk.length;
            const now = Date.now();
            if (now - lastEmitAt >= 180 || (totalBytes > 0 && downloadedBytes >= totalBytes)) {
              lastEmitAt = now;
              if (typeof onDownloadProgress === 'function') {
                onDownloadProgress(downloadedBytes, totalBytes);
              }
            }
          });

          res.on('error', (err) => {
            fileStream.destroy();
            reject(err);
          });

          fileStream.on('finish', () => {
            fileStream.close(() => resolve({ downloadedBytes, totalBytes }));
          });

          res.pipe(fileStream);
        }
      );

      req.on('timeout', () => {
        req.destroy(new Error('Tempo limite excedido ao baixar o FFmpeg.'));
      });

      req.on('error', (err) => {
        reject(err);
      });
    };

    attempt(urlStr, maxRedirects);
  });
}

async function extractOnlyFfmpegExe(zipPath, targetExePath) {
  ensureDir(path.dirname(targetExePath));

  // Método 1 (mais rápido e econômico em disco): extrai somente ffmpeg.exe via .NET ZipFile
  const psScript = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    `$zip = [System.IO.Compression.ZipFile]::OpenRead(${winutil.psQuote(zipPath)})`,
    'try {',
    '  $entry = $zip.Entries | Where-Object { $_.Name -ieq "ffmpeg.exe" } | Select-Object -First 1',
    '  if (-not $entry) { throw "ffmpeg.exe nao encontrado dentro do arquivo ZIP." }',
    `  [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, ${winutil.psQuote(targetExePath)}, $true)`,
    '} finally {',
    '  $zip.Dispose()',
    '}',
  ].join('; ');

  const psRes = await winutil.runPowerShell(psScript, { timeoutMs: 120000 });

  if (psRes.code === 0 && fs.existsSync(targetExePath) && fs.statSync(targetExePath).size > 1024 * 1024) {
    return;
  }

  // Método 2 (fallback): tar.exe ou Expand-Archive em pasta temporária
  const tempExtractDir = path.join(path.dirname(targetExePath), '_extract_tmp');
  try {
    fs.rmSync(tempExtractDir, { recursive: true, force: true });
    ensureDir(tempExtractDir);

    const tarRes = await execFileAsync('tar.exe', ['-xf', zipPath, '-C', tempExtractDir], {
      timeout: 120000,
    });

    if (!tarRes.ok) {
      const expandScript = `Expand-Archive -LiteralPath ${winutil.psQuote(zipPath)} -DestinationPath ${winutil.psQuote(tempExtractDir)} -Force`;
      const expRes = await winutil.runPowerShell(expandScript, { timeoutMs: 180000 });
      if (expRes.code !== 0) {
        throw new Error(expRes.stderr.trim() || psRes.stderr.trim() || 'Falha ao extrair ffmpeg.exe.');
      }
    }

    // Localiza ffmpeg.exe recursivamente dentro de tempExtractDir
    const stack = [tempExtractDir];
    let foundExe = null;
    while (stack.length > 0 && !foundExe) {
      const curr = stack.pop();
      for (const entry of fs.readdirSync(curr, { withFileTypes: true })) {
        const full = path.join(curr, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.isFile() && entry.name.toLowerCase() === 'ffmpeg.exe') {
          foundExe = full;
          break;
        }
      }
    }

    if (!foundExe) {
      throw new Error('Executável ffmpeg.exe não foi encontrado no pacote baixado.');
    }

    fs.copyFileSync(foundExe, targetExePath);
  } finally {
    try {
      fs.rmSync(tempExtractDir, { recursive: true, force: true });
    } catch (_) {}
  }
}

/**
 * Baixa e instala sob demanda o FFmpeg oficial x64 (apenas ffmpeg.exe) em %LOCALAPPDATA%\PulseControl\ffmpeg\.
 * @param {(progress: { stage: string, percent: number, message: string }) => void} [onProgress]
 * @returns {Promise<{ ok: boolean, ffmpegPath?: string, encoder?: string, error?: string }>}
 */
function installFfmpeg(onProgress) {
  if (installPromise) return installPromise;

  const progressCb =
    typeof onProgress === 'function'
      ? onProgress
      : onProgress && typeof onProgress.onProgress === 'function'
        ? onProgress.onProgress
        : null;

  const emit = (stage, percent, message) => {
    if (typeof progressCb === 'function') {
      try {
        progressCb({ stage, percent: Math.max(0, Math.min(100, Math.round(percent))), message });
      } catch (_) {}
    }
  };

  installPromise = (async () => {
    const ffmpegDir = ensureDir(getFfmpegDir());
    const targetExe = getLocalFfmpegExe();
    const tempZip = path.join(ffmpegDir, '_ffmpeg_download.zip');

    try {
      let downloaded = false;
      let lastError = null;

      for (let i = 0; i < FFMPEG_DOWNLOAD_URLS.length; i++) {
        const mirror = FFMPEG_DOWNLOAD_URLS[i];
        emit('downloading', 2, `Conectando a ${mirror.name}...`);

        try {
          if (fs.existsSync(tempZip)) fs.unlinkSync(tempZip);

          await downloadFileWithRedirects(mirror.url, tempZip, (done, total) => {
            if (total > 0) {
              const pct = Math.min(82, Math.round((done / total) * 82));
              const mbDone = (done / (1024 * 1024)).toFixed(1);
              const mbTotal = (total / (1024 * 1024)).toFixed(1);
              emit('downloading', pct, `Baixando FFmpeg (${mbDone} MB / ${mbTotal} MB)...`);
            } else {
              const mbDone = (done / (1024 * 1024)).toFixed(1);
              emit('downloading', 40, `Baixando FFmpeg (${mbDone} MB)...`);
            }
          });

          downloaded = true;
          break;
        } catch (err) {
          lastError = err;
          if (i < FFMPEG_DOWNLOAD_URLS.length - 1) {
            emit('downloading', 5, `Espelho principal indisponível, tentando espelho alternativo...`);
          }
        }
      }

      if (!downloaded) {
        throw new Error(
          `Não foi possível baixar o FFmpeg: ${lastError ? lastError.message : 'erro de rede'}`
        );
      }

      emit('extracting', 85, 'Extraindo ffmpeg.exe...');
      await extractOnlyFfmpegExe(tempZip, targetExe);

      emit('verifying', 93, 'Verificando FFmpeg e detectando encoder de hardware...');
      const verRes = await execFileAsync(targetExe, ['-version'], { timeout: 8000 });
      if (!verRes.ok) {
        throw new Error('O ffmpeg.exe extraído não respondeu corretamente.');
      }

      cachedFfmpegPath = targetExe;
      cachedEncoder = null;
      const encoder = await detectEncoder(targetExe);

      emit('done', 100, `FFmpeg instalado com sucesso! Encoder selecionado: ${encoder}.`);
      return { ok: true, ffmpegPath: targetExe, encoder };
    } catch (err) {
      emit('error', 0, err.message);
      return { ok: false, error: err.message };
    } finally {
      try {
        if (fs.existsSync(tempZip)) fs.unlinkSync(tempZip);
      } catch (_) {}
      installPromise = null;
    }
  })();

  return installPromise;
}

// --- Detecção automática de encoder de hardware ---

async function probeEncoderUsable(ffmpegPath, encoderName) {
  const isHw = encoderName !== 'libx264';
  const encArgs = buildEncoderArgs(encoderName, 30);
  // Substitui yuv420p por nv12 no probe de encoders de hardware (AMF/NVENC/QSV/MF)
  const probeEncArgs = [];
  for (let i = 0; i < encArgs.length; i++) {
    if (encArgs[i] === '-pix_fmt' && i + 1 < encArgs.length) {
      probeEncArgs.push('-pix_fmt', isHw ? 'nv12' : encArgs[i + 1]);
      i += 1;
    } else {
      probeEncArgs.push(encArgs[i]);
    }
  }
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=256x256:r=30:d=0.1',
    '-frames:v',
    '1',
    ...probeEncArgs,
    '-f',
    'null',
    '-',
  ];
  const res = await execFileAsync(ffmpegPath, args, { timeout: 4500 });
  return res.ok;
}

/**
 * Detecta e coloca em cache o melhor encoder H.264 disponível (AMF -> NVENC -> QSV -> libx264).
 * @param {string} [ffmpegPath]
 * @returns {Promise<string>}
 */
function getEncoderCacheFile() {
  return path.join(winutil.getDataDir(), 'clips_encoder_cache.json');
}

function getFfmpegSignature(resolved) {
  try {
    const st = fs.statSync(resolved);
    return `${resolved}|${st.size}|${Math.round(st.mtimeMs)}`;
  } catch {
    return resolved;
  }
}

function readDiskEncoderCache(sig) {
  try {
    const p = getEncoderCacheFile();
    if (!fs.existsSync(p)) return null;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (raw && raw.sig === sig && ENCODER_PRIORITY.includes(raw.encoder)) {
      return raw.encoder;
    }
  } catch {}
  return null;
}

function writeDiskEncoderCache(sig, encoder) {
  try {
    const p = getEncoderCacheFile();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ sig, encoder, updatedAt: Date.now() }), 'utf8');
  } catch {}
}

async function detectEncoder(ffmpegPath) {
  const resolved = ffmpegPath || findFfmpeg();
  if (!resolved) return 'libx264';

  if (cachedEncoder && cachedEncoder.ffmpegPath === resolved) {
    return cachedEncoder.encoder;
  }

  const sig = getFfmpegSignature(resolved);
  const diskEnc = readDiskEncoderCache(sig);
  if (diskEnc) {
    cachedEncoder = { ffmpegPath: resolved, encoder: diskEnc };
    return diskEnc;
  }

  const listRes = await execFileAsync(resolved, ['-hide_banner', '-encoders'], { timeout: 6000 });
  const listOut = listRes.ok ? listRes.stdout : '';

  const listed = ENCODER_PRIORITY.filter((enc) => {
    const re = new RegExp(`\\b${enc}\\b`);
    return re.test(listOut);
  });

  // Testa encoders de hardware em ordem de prioridade para garantir suporte real da GPU
  for (const enc of listed) {
    if (enc === 'libx264') {
      cachedEncoder = { ffmpegPath: resolved, encoder: 'libx264' };
      writeDiskEncoderCache(sig, 'libx264');
      return 'libx264';
    }
    const works = await probeEncoderUsable(resolved, enc);
    if (works) {
      cachedEncoder = { ffmpegPath: resolved, encoder: enc };
      writeDiskEncoderCache(sig, enc);
      return enc;
    }
  }

  cachedEncoder = { ffmpegPath: resolved, encoder: 'libx264' };
  writeDiskEncoderCache(sig, 'libx264');
  return 'libx264';
}

function buildVideoFilterArgs(resolution, displayBounds) {
  const srcH = displayBounds && Number(displayBounds.height) > 0 ? Math.round(Number(displayBounds.height)) : 0;
  const srcW = displayBounds && Number(displayBounds.width) > 0 ? Math.round(Number(displayBounds.width)) : 0;

  // Pula filtro CPU scale quando a tela já está na resolução exata (economiza CPU durante jogos!)
  if (resolution === '1080p') {
    if (srcH === 1080 && srcW > 0 && srcW % 2 === 0) return [];
    return ['-vf', 'scale=-2:1080'];
  }
  if (resolution === '720p') {
    if (srcH === 720 && srcW > 0 && srcW % 2 === 0) return [];
    return ['-vf', 'scale=-2:720'];
  }
  if (srcW > 0 && srcH > 0 && srcW % 2 === 0 && srcH % 2 === 0) {
    return [];
  }
  // Garante dimensões pares na resolução nativa para compatibilidade H.264
  return ['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2'];
}

function setBelowNormalPrioritySafe(proc) {
  try {
    if (proc && proc.pid && typeof os.setPriority === 'function' && os.constants && os.constants.priority) {
      os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    }
  } catch (_) {
    // ignora se o SO não permitir ajustar prioridade
  }
}

function buildEncoderArgs(encoder, fps) {
  const gop = String(Math.max(30, fps * SEGMENT_TIME_SEC));

  switch (encoder) {
    case 'h264_amf':
      // Nota: -usage transcoding (NÃO ultralowlatency/lowlatency, que forçam GOP infinito na AMD e quebram -f segment!)
      return [
        '-c:v', 'h264_amf',
        '-usage', 'transcoding',
        '-quality', 'speed',
        '-rc', 'vbr_peak',
        '-b:v', '8M',
        '-maxrate', '12M',
        '-bf', '0',
        '-pix_fmt', 'yuv420p',
        '-g', gop,
      ];
    case 'h264_nvenc':
      return [
        '-c:v', 'h264_nvenc',
        '-preset', 'p3',
        '-tune', 'll',
        '-rc', 'vbr',
        '-cq', '22',
        '-pix_fmt', 'yuv420p',
        '-g', gop,
      ];
    case 'h264_qsv':
      return [
        '-c:v', 'h264_qsv',
        '-preset', 'veryfast',
        '-global_quality', '22',
        '-pix_fmt', 'nv12',
        '-g', gop,
      ];
    case 'h264_mf':
      return [
        '-c:v', 'h264_mf',
        '-rate_control', 'cbr',
        '-b:v', '8M',
        '-pix_fmt', 'nv12',
        '-g', gop,
      ];
    default:
      return [
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-tune', 'zerolatency',
        '-crf', '23',
        '-pix_fmt', 'yuv420p',
        '-g', gop,
      ];
  }
}

function gracefullyStopFfmpeg(proc, timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (!isProcAlive(proc)) {
      resolve();
      return;
    }

    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      clearTimeout(killTimer);
      resolve();
    };

    proc.once('exit', done);

    try {
      if (proc.stdin && !proc.stdin.destroyed && proc.stdin.writable) {
        proc.stdin.write('q\n');
        proc.stdin.end();
      }
    } catch (_) {}

    const killTimer = setTimeout(() => {
      if (isProcAlive(proc)) {
        try {
          proc.kill();
        } catch (_) {}
      }
      done();
    }, timeoutMs);
    if (killTimer.unref) killTimer.unref();
  });
}

function buildGdigrabInputArgs(fps, displayBounds) {
  const args = [
    '-f', 'gdigrab',
    '-framerate', String(fps),
    '-draw_mouse', '1',
  ];

  if (displayBounds && typeof displayBounds === 'object') {
    const bx = Math.round(Number(displayBounds.x));
    const by = Math.round(Number(displayBounds.y));
    const bw = Math.round(Number(displayBounds.width));
    const bh = Math.round(Number(displayBounds.height));
    if (
      Number.isFinite(bx) &&
      Number.isFinite(by) &&
      Number.isFinite(bw) &&
      Number.isFinite(bh) &&
      bw > 0 &&
      bh > 0
    ) {
      args.push(
        '-offset_x', String(bx),
        '-offset_y', String(by),
        '-video_size', `${bw}x${bh}`
      );
    }
  }

  args.push('-i', 'desktop');
  return args;
}

function notifyUnexpectedStateChange(onState) {
  if (typeof onState !== 'function') return;
  Promise.resolve()
    .then(() => getStatus())
    .then((status) => {
      try {
        onState(status);
      } catch (_) {}
    })
    .catch(() => {});
}

// --- Descoberta de dispositivos de áudio (DirectShow) ---

/**
 * Lista dispositivos de entrada de áudio DirectShow via FFmpeg (cache de 15s).
 * @param {{ force?: boolean }} [opts]
 * @returns {Promise<{ ok: boolean, devices: Array<{ name: string, altName: string|null }>, error?: string }>}
 */
async function listAudioDevices(opts = {}) {
  const force = Boolean(opts && opts.force);
  if (
    !force &&
    cachedAudioDevices &&
    Date.now() - cachedAudioDevices.fetchedAt < AUDIO_DEVICES_CACHE_TTL_MS
  ) {
    return {
      ok: true,
      devices: cachedAudioDevices.devices.map((d) => ({ ...d })),
    };
  }

  const ffmpegPath = findFfmpeg();
  if (!ffmpegPath) {
    return { ok: false, devices: [], error: 'FFmpeg não encontrado.' };
  }

  // FFmpeg imprime a lista de dispositivos no stderr e retorna código diferente de 0 por causa do input "dummy"
  const res = await execFileAsync(
    ffmpegPath,
    ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'],
    { timeout: 8000 }
  );

  const output = `${res.stderr || ''}\n${res.stdout || ''}`;
  const lines = output.split(/\r?\n/);
  const devices = [];
  let pendingDevice = null;

  for (const line of lines) {
    const devMatch = line.match(/"([^"]+)"\s*\(audio\)/i);
    if (devMatch) {
      pendingDevice = { name: devMatch[1], altName: null };
      devices.push(pendingDevice);
      continue;
    }

    if (pendingDevice) {
      const altMatch = line.match(/Alternative name\s+"([^"]+)"/i);
      if (altMatch) {
        pendingDevice.altName = altMatch[1];
      }
      pendingDevice = null;
    }
  }

  cachedAudioDevices = {
    fetchedAt: Date.now(),
    devices,
  };

  return {
    ok: true,
    devices: devices.map((d) => ({ ...d })),
  };
}

// --- Helper nativo Win32 WASAPI Loopback (pulse_wasapi_v1.exe) ---

const WASAPI_CSHARP_SOURCE = `using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Threading;

namespace PulseWasapiLoopback
{
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    internal class MMDeviceEnumeratorComObject { }

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDeviceEnumerator
    {
        [PreserveSig]
        int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);

        [PreserveSig]
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IMMDevice
    {
        [PreserveSig]
        int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    }

    [Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioClient
    {
        [PreserveSig]
        int Initialize(int shareMode, uint streamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr audioSessionGuid);

        [PreserveSig]
        int GetBufferSize(out uint pNumBufferFrames);

        [PreserveSig]
        int GetStreamLatency(out long phnsLatency);

        [PreserveSig]
        int GetCurrentPadding(out uint pNumPaddingFrames);

        [PreserveSig]
        int IsFormatSupported(int shareMode, IntPtr pFormat, out IntPtr ppClosestMatch);

        [PreserveSig]
        int GetMixFormat(out IntPtr ppDeviceFormat);

        [PreserveSig]
        int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);

        [PreserveSig]
        int Start();

        [PreserveSig]
        int Stop();

        [PreserveSig]
        int Reset();

        [PreserveSig]
        int SetEventHandle(IntPtr eventHandle);

        [PreserveSig]
        int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
    }

    [Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IAudioCaptureClient
    {
        [PreserveSig]
        int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);

        [PreserveSig]
        int ReleaseBuffer(uint numFramesRead);

        [PreserveSig]
        int GetNextPacketSize(out uint pNumFramesInNextPacket);
    }

    public static class Program
    {
        private const int eRender = 0;
        private const int eConsole = 0;
        private const int CLSCTX_ALL = 23;
        private const int AUDCLNT_SHAREMODE_SHARED = 0;
        private const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
        private const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x00000002;
        private const ushort WAVE_FORMAT_IEEE_FLOAT = 3;
        private const ushort WAVE_FORMAT_EXTENSIBLE = 0xFFFE;

        private static readonly Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
        private static readonly Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
        private static readonly Guid KSDATAFORMAT_SUBTYPE_IEEE_FLOAT = new Guid("00000003-0000-0010-8000-00aa00389b71");

        private static volatile bool stopRequested = false;

        [MTAThread]
        public static int Main(string[] args)
        {
            if (args == null || args.Length < 1 || string.IsNullOrWhiteSpace(args[0]))
            {
                Console.Error.WriteLine("Uso: pulse_wasapi_v1.exe <pipeName>");
                return 2;
            }

            string pipeName = args[0].Trim();

            try
            {
                Process.GetCurrentProcess().PriorityClass = ProcessPriorityClass.BelowNormal;
            }
            catch
            {
            }

            Thread stdinThread = new Thread(() =>
            {
                try
                {
                    string line;
                    while ((line = Console.In.ReadLine()) != null)
                    {
                        if (line.Trim().Equals("quit", StringComparison.OrdinalIgnoreCase))
                        {
                            stopRequested = true;
                            break;
                        }
                    }
                    stopRequested = true;
                }
                catch
                {
                    stopRequested = true;
                }
            });
            stdinThread.IsBackground = true;
            stdinThread.Start();

            IMMDeviceEnumerator enumerator = null;
            IMMDevice device = null;
            IAudioClient audioClient = null;
            IAudioCaptureClient captureClient = null;
            IntPtr pMixFormat = IntPtr.Zero;
            NamedPipeServerStream pipe = null;
            bool audioStarted = false;

            try
            {
                enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
                int hr = enumerator.GetDefaultAudioEndpoint(eRender, eConsole, out device);
                if (hr != 0 || device == null)
                {
                    Console.Error.WriteLine("GetDefaultAudioEndpoint failed: 0x" + hr.ToString("X8"));
                    return 3;
                }

                Guid iidAudioClient = IID_IAudioClient;
                object audioClientObj;
                hr = device.Activate(ref iidAudioClient, CLSCTX_ALL, IntPtr.Zero, out audioClientObj);
                if (hr != 0 || audioClientObj == null)
                {
                    Console.Error.WriteLine("IMMDevice.Activate failed: 0x" + hr.ToString("X8"));
                    return 4;
                }
                audioClient = (IAudioClient)audioClientObj;

                hr = audioClient.GetMixFormat(out pMixFormat);
                if (hr != 0 || pMixFormat == IntPtr.Zero)
                {
                    Console.Error.WriteLine("GetMixFormat failed: 0x" + hr.ToString("X8"));
                    return 5;
                }

                ushort wFormatTag = (ushort)Marshal.ReadInt16(pMixFormat, 0);
                ushort nChannels = (ushort)Marshal.ReadInt16(pMixFormat, 2);
                uint nSamplesPerSec = (uint)Marshal.ReadInt32(pMixFormat, 4);
                ushort nBlockAlign = (ushort)Marshal.ReadInt16(pMixFormat, 12);
                ushort wBitsPerSample = (ushort)Marshal.ReadInt16(pMixFormat, 14);

                bool isFloat = (wFormatTag == WAVE_FORMAT_IEEE_FLOAT);
                if (wFormatTag == WAVE_FORMAT_EXTENSIBLE)
                {
                    byte[] subFormatBytes = new byte[16];
                    Marshal.Copy(IntPtr.Add(pMixFormat, 24), subFormatBytes, 0, 16);
                    Guid subFormat = new Guid(subFormatBytes);
                    if (subFormat == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT)
                    {
                        isFloat = true;
                    }
                }

                string ffmpegFmt;
                if (isFloat && wBitsPerSample == 32)
                {
                    ffmpegFmt = "f32le";
                }
                else if (!isFloat && wBitsPerSample == 16)
                {
                    ffmpegFmt = "s16le";
                }
                else if (!isFloat && wBitsPerSample == 24)
                {
                    ffmpegFmt = "s24le";
                }
                else if (!isFloat && wBitsPerSample == 32)
                {
                    ffmpegFmt = "s32le";
                }
                else
                {
                    ffmpegFmt = (wBitsPerSample == 32) ? "f32le" : "s16le";
                }

                long hnsBufferDuration = 1000000; // 100ms
                hr = audioClient.Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    AUDCLNT_STREAMFLAGS_LOOPBACK,
                    hnsBufferDuration,
                    0,
                    pMixFormat,
                    IntPtr.Zero
                );
                if (hr != 0)
                {
                    Console.Error.WriteLine("IAudioClient.Initialize failed: 0x" + hr.ToString("X8"));
                    return 6;
                }

                Guid iidCapture = IID_IAudioCaptureClient;
                object captureObj;
                hr = audioClient.GetService(ref iidCapture, out captureObj);
                if (hr != 0 || captureObj == null)
                {
                    Console.Error.WriteLine("IAudioClient.GetService failed: 0x" + hr.ToString("X8"));
                    return 7;
                }
                captureClient = (IAudioCaptureClient)captureObj;

                pipe = new NamedPipeServerStream(
                    pipeName,
                    PipeDirection.Out,
                    1,
                    PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous,
                    65536,
                    65536
                );

                Console.WriteLine("READY " + nSamplesPerSec + " " + nChannels + " " + ffmpegFmt);
                Console.Out.Flush();

                IAsyncResult waitAr = pipe.BeginWaitForConnection(null, null);
                Stopwatch connectWait = Stopwatch.StartNew();
                while (!waitAr.IsCompleted)
                {
                    if (stopRequested || connectWait.ElapsedMilliseconds > 15000)
                    {
                        return 0;
                    }
                    Thread.Sleep(20);
                }
                pipe.EndWaitForConnection(waitAr);

                hr = audioClient.Start();
                if (hr != 0)
                {
                    Console.Error.WriteLine("IAudioClient.Start failed: 0x" + hr.ToString("X8"));
                    return 8;
                }
                audioStarted = true;

                int frames10ms = Math.Max(1, (int)(nSamplesPerSec / 100));
                int maxSilenceChunkFrames = Math.Max(frames10ms, (int)(nSamplesPerSec / 50)); // max 20ms per tick
                byte[] copyBuf = new byte[Math.Max(65536, maxSilenceChunkFrames * nBlockAlign)];
                byte[] silenceBuf = new byte[maxSilenceChunkFrames * nBlockAlign];

                Stopwatch wallClock = Stopwatch.StartNew();
                long totalFramesWritten = 0;

                while (!stopRequested && pipe.IsConnected)
                {
                    bool gotPackets = false;

                    while (!stopRequested)
                    {
                        uint packetFrames = 0;
                        hr = captureClient.GetNextPacketSize(out packetFrames);
                        if (hr != 0 || packetFrames == 0)
                        {
                            break;
                        }

                        IntPtr dataPtr;
                        uint framesToRead;
                        uint flags;
                        ulong devPos;
                        ulong qpcPos;

                        hr = captureClient.GetBuffer(out dataPtr, out framesToRead, out flags, out devPos, out qpcPos);
                        if (hr != 0)
                        {
                            break;
                        }

                        try
                        {
                            int byteCount = (int)(framesToRead * nBlockAlign);
                            if (byteCount > 0)
                            {
                                if (copyBuf.Length < byteCount)
                                {
                                    copyBuf = new byte[byteCount];
                                }

                                if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) != 0)
                                {
                                    Array.Clear(copyBuf, 0, byteCount);
                                }
                                else
                                {
                                    Marshal.Copy(dataPtr, copyBuf, 0, byteCount);
                                }

                                pipe.Write(copyBuf, 0, byteCount);
                                totalFramesWritten += framesToRead;
                                gotPackets = true;
                            }
                        }
                        finally
                        {
                            captureClient.ReleaseBuffer(framesToRead);
                        }
                    }

                    // Quando o motor de áudio está em silêncio completo (sem pacotes), envia silêncio no ritmo real para o FFmpeg não travar
                    if (!gotPackets && !stopRequested)
                    {
                        long expectedFrames = (long)(wallClock.Elapsed.TotalSeconds * nSamplesPerSec);
                        long deficit = expectedFrames - totalFramesWritten;
                        if (deficit >= frames10ms)
                        {
                            int toWriteFrames = (int)Math.Min(deficit, maxSilenceChunkFrames);
                            int byteCount = toWriteFrames * nBlockAlign;
                            if (byteCount > 0)
                            {
                                pipe.Write(silenceBuf, 0, byteCount);
                                totalFramesWritten += toWriteFrames;
                            }
                        }
                    }

                    Thread.Sleep(10);
                }

                return 0;
            }
            catch (IOException)
            {
                // Pipe fechado pelo FFmpeg ao encerrar — saída limpa esperada
                return 0;
            }
            catch (ObjectDisposedException)
            {
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("WASAPI error: " + ex.Message);
                return 1;
            }
            finally
            {
                if (audioStarted && audioClient != null)
                {
                    try { audioClient.Stop(); } catch { }
                }
                if (pipe != null)
                {
                    try { pipe.Dispose(); } catch { }
                }
                if (pMixFormat != IntPtr.Zero)
                {
                    try { Marshal.FreeCoTaskMem(pMixFormat); } catch { }
                }
                if (captureClient != null)
                {
                    try { Marshal.ReleaseComObject(captureClient); } catch { }
                }
                if (audioClient != null)
                {
                    try { Marshal.ReleaseComObject(audioClient); } catch { }
                }
                if (device != null)
                {
                    try { Marshal.ReleaseComObject(device); } catch { }
                }
                if (enumerator != null)
                {
                    try { Marshal.ReleaseComObject(enumerator); } catch { }
                }
            }
        }
    }
}
`;

const WASAPI_SOURCE_HASH = crypto
  .createHash('sha256')
  .update(WASAPI_CSHARP_SOURCE, 'utf8')
  .digest('hex');

function getWasapiBinPath() {
  return path.join(winutil.getDataDir(), WASAPI_BINARY_NAME);
}

function getWasapiHashPath() {
  return path.join(winutil.getDataDir(), WASAPI_HASH_NAME);
}

function findCscExe() {
  const winDir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

/**
 * Compila uma única vez (com verificação SHA-256) o executável nativo pulse_wasapi_v1.exe.
 * @returns {Promise<string|null>}
 */
async function ensureWasapiHelper() {
  const binPath = getWasapiBinPath();
  const hashPath = getWasapiHashPath();

  try {
    if (fs.existsSync(binPath) && fs.existsSync(hashPath)) {
      const savedHash = fs.readFileSync(hashPath, 'utf8').trim();
      if (savedHash === WASAPI_SOURCE_HASH && fs.statSync(binPath).size > 4096) {
        return binPath;
      }
    }
  } catch (_) {}

  if (wasapiCompilePromise) return wasapiCompilePromise;

  wasapiCompilePromise = (async () => {
    try {
      const cscPath = findCscExe();
      if (!cscPath) return null;

      const dataDir = ensureDir(winutil.getDataDir());
      const srcPath = path.join(dataDir, `_pulse_wasapi_${process.pid}_${Date.now()}.cs`);
      const tmpExePath = path.join(dataDir, `_pulse_wasapi_${process.pid}_${Date.now()}.exe`);

      try {
        fs.writeFileSync(srcPath, '\uFEFF' + WASAPI_CSHARP_SOURCE, 'utf8');
        const compileRes = await execFileAsync(
          cscPath,
          [
            '/nologo',
            '/optimize+',
            '/target:exe',
            '/r:System.dll',
            '/r:System.Core.dll',
            `/out:${tmpExePath}`,
            srcPath,
          ],
          { timeout: 30000 }
        );

        if (!compileRes.ok || !fs.existsSync(tmpExePath)) {
          return null;
        }

        try {
          if (fs.existsSync(binPath)) fs.unlinkSync(binPath);
          fs.renameSync(tmpExePath, binPath);
        } catch (_) {
          fs.copyFileSync(tmpExePath, binPath);
          try { fs.unlinkSync(tmpExePath); } catch (_) {}
        }

        try {
          fs.writeFileSync(hashPath, WASAPI_SOURCE_HASH, 'utf8');
        } catch (_) {}

        return binPath;
      } finally {
        try { if (fs.existsSync(srcPath)) fs.unlinkSync(srcPath); } catch (_) {}
        try { if (fs.existsSync(tmpExePath)) fs.unlinkSync(tmpExePath); } catch (_) {}
      }
    } finally {
      wasapiCompilePromise = null;
    }
  })();

  return wasapiCompilePromise;
}

function stopAudioHelperProc(proc) {
  if (!isProcAlive(proc)) return;
  try {
    if (proc.stdin && !proc.stdin.destroyed && proc.stdin.writable) {
      proc.stdin.write('quit\n');
      proc.stdin.end();
    }
  } catch (_) {}

  const timer = setTimeout(() => {
    if (isProcAlive(proc)) {
      try {
        proc.kill();
      } catch (_) {}
    }
  }, 500);
  if (timer.unref) timer.unref();
}

function startWasapiHelper(exePath, pipeName, timeoutMs = 2500) {
  return new Promise((resolve) => {
    let proc;
    try {
      proc = spawn(exePath, [pipeName], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      setBelowNormalPrioritySafe(proc);
    } catch (err) {
      resolve({ ok: false, error: err.message });
      return;
    }

    let settled = false;
    let stdoutBuf = '';
    let stderrBuf = '';

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!result.ok) {
        stopAudioHelperProc(proc);
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, error: 'Tempo limite aguardando WASAPI Loopback.' });
    }, timeoutMs);
    if (timer.unref) timer.unref();

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      if (settled) return;
      stdoutBuf += chunk;
      const lines = stdoutBuf.split(/\r?\n/);
      for (const line of lines) {
        const m = line.trim().match(/^READY\s+(\d+)\s+(\d+)\s+([a-z0-9_]+)$/i);
        if (m) {
          finish({
            ok: true,
            proc,
            pipeName,
            sampleRate: Number(m[1]),
            channels: Number(m[2]),
            fmt: m[3].toLowerCase(),
          });
          return;
        }
      }
    });

    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      if (stderrBuf.length < 1024) stderrBuf += chunk;
    });

    proc.on('error', (err) => {
      finish({ ok: false, error: err.message });
    });

    proc.on('exit', (code) => {
      finish({ ok: false, error: stderrBuf.trim() || `WASAPI encerrou (código ${code}).` });
    });
  });
}

/**
 * Prepara entradas de áudio (WASAPI Loopback do sistema + microfone DirectShow) conforme configurações.
 */
async function prepareAudioInputs(ffmpegPath, settings) {
  let system = null;
  let mic = null;

  if (settings && settings.captureSystemAudio) {
    try {
      const helperExe = await ensureWasapiHelper();
      if (helperExe) {
        const pipeName = `pulsecontrol_wasapi_${process.pid}_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
        const started = await startWasapiHelper(helperExe, pipeName, 2500);
        if (started.ok) {
          system = {
            proc: started.proc,
            pipeName: started.pipeName,
            sampleRate: started.sampleRate,
            channels: started.channels,
            fmt: started.fmt,
          };
        }
      }
    } catch (_) {
      system = null;
    }
  }

  if (settings && settings.captureMic) {
    try {
      const devRes = await listAudioDevices();
      if (devRes.ok && Array.isArray(devRes.devices) && devRes.devices.length > 0) {
        const desired = settings.micDevice && settings.micDevice !== 'auto' ? settings.micDevice : null;
        let chosen = null;
        if (desired) {
          chosen = devRes.devices.find((d) => d.altName === desired || d.name === desired) || null;
        }
        if (!chosen) {
          chosen = devRes.devices[0];
        }
        if (chosen) {
          mic = {
            deviceName: chosen.altName || chosen.name,
            displayName: chosen.name,
          };
        }
      }
    } catch (_) {
      mic = null;
    }
  }

  return {
    system,
    mic,
    hasSystem: Boolean(system),
    hasMic: Boolean(mic),
    cleanup() {
      if (system && system.proc) {
        stopAudioHelperProc(system.proc);
      }
    },
  };
}

function buildAudioFfmpegArgs(audioPrep) {
  if (!audioPrep || (!audioPrep.system && !audioPrep.mic)) {
    return { inputArgs: [], filterAndCodecArgs: [], hasSystem: false, hasMic: false };
  }

  const sys = audioPrep.system;
  const mic = audioPrep.mic;

  if (sys && mic) {
    return {
      hasSystem: true,
      hasMic: true,
      inputArgs: [
        '-f', sys.fmt,
        '-ar', String(sys.sampleRate),
        '-ac', String(sys.channels),
        '-i', `\\\\.\\pipe\\${sys.pipeName}`,
        '-f', 'dshow',
        '-audio_buffer_size', '40',
        '-i', `audio=${mic.deviceName}`,
      ],
      filterAndCodecArgs: [
        '-filter_complex',
        '[1:a]asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0[a1];[2:a]asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0[a2];[a1][a2]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0[aout]',
        '-map', '0:v',
        '-map', '[aout]',
        '-c:a', 'aac',
        '-b:a', '160k',
        '-ac', '2',
        '-ar', '48000',
      ],
    };
  }

  if (sys) {
    return {
      hasSystem: true,
      hasMic: false,
      inputArgs: [
        '-f', sys.fmt,
        '-ar', String(sys.sampleRate),
        '-ac', String(sys.channels),
        '-i', `\\\\.\\pipe\\${sys.pipeName}`,
      ],
      filterAndCodecArgs: [
        '-map', '0:v',
        '-map', '1:a',
        '-af', 'asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0',
        '-c:a', 'aac',
        '-b:a', '160k',
        '-ac', '2',
        '-ar', '48000',
      ],
    };
  }

  return {
    hasSystem: false,
    hasMic: true,
    inputArgs: [
      '-f', 'dshow',
      '-audio_buffer_size', '40',
      '-i', `audio=${mic.deviceName}`,
    ],
    filterAndCodecArgs: [
      '-map', '0:v',
      '-map', '1:a',
      '-af', 'aresample=async=1:first_pts=0',
      '-c:a', 'aac',
      '-b:a', '160k',
      '-ac', '2',
      '-ar', '48000',
    ],
  };
}

function buildDdaScalePart(resolution, displayBounds) {
  const srcW = displayBounds && Number(displayBounds.width) > 0 ? Math.round(Number(displayBounds.width)) : 0;
  const srcH = displayBounds && Number(displayBounds.height) > 0 ? Math.round(Number(displayBounds.height)) : 0;
  if (resolution === '720p' && srcH !== 720) return ',scale=-2:720';
  if (resolution === '1080p' && srcH > 0 && srcH !== 1080) return ',scale=-2:1080';
  if (srcW > 0 && srcH > 0 && srcW % 2 === 0 && srcH % 2 === 0) return '';
  return ',scale=trunc(iw/2)*2:trunc(ih/2)*2';
}

function buildDdaPipelineArgs(settings, displayBounds, audioPrep) {
  const sys = audioPrep && audioPrep.system ? audioPrep.system : null;
  const mic = audioPrep && audioPrep.mic ? audioPrep.mic : null;
  const scalePart = buildDdaScalePart(settings.resolution, displayBounds);
  const videoChain = `ddagrab=output_idx=0:framerate=${settings.fps}:draw_mouse=1,hwdownload,format=bgra${scalePart},format=nv12[v]`;

  if (sys && mic) {
    return {
      hasSystem: true,
      hasMic: true,
      inputArgs: [
        '-f', sys.fmt,
        '-ar', String(sys.sampleRate),
        '-ac', String(sys.channels),
        '-i', `\\\\.\\pipe\\${sys.pipeName}`,
        '-f', 'dshow',
        '-audio_buffer_size', '40',
        '-i', `audio=${mic.deviceName}`,
      ],
      filterAndMapArgs: [
        '-filter_complex',
        `${videoChain};[0:a]asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0[a1];[1:a]asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0[a2];[a1][a2]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0[aout]`,
        '-map', '[v]',
        '-map', '[aout]',
      ],
      audioCodecArgs: ['-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '48000'],
    };
  }

  if (sys) {
    return {
      hasSystem: true,
      hasMic: false,
      inputArgs: [
        '-f', sys.fmt,
        '-ar', String(sys.sampleRate),
        '-ac', String(sys.channels),
        '-i', `\\\\.\\pipe\\${sys.pipeName}`,
      ],
      filterAndMapArgs: [
        '-filter_complex',
        `${videoChain};[0:a]asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0[aout]`,
        '-map', '[v]',
        '-map', '[aout]',
      ],
      audioCodecArgs: ['-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '48000'],
    };
  }

  if (mic) {
    return {
      hasSystem: false,
      hasMic: true,
      inputArgs: [
        '-f', 'dshow',
        '-audio_buffer_size', '40',
        '-i', `audio=${mic.deviceName}`,
      ],
      filterAndMapArgs: [
        '-filter_complex',
        `${videoChain};[0:a]asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0[aout]`,
        '-map', '[v]',
        '-map', '[aout]',
      ],
      audioCodecArgs: ['-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '48000'],
    };
  }

  return {
    hasSystem: false,
    hasMic: false,
    inputArgs: [],
    filterAndMapArgs: ['-filter_complex', videoChain, '-map', '[v]'],
    audioCodecArgs: [],
  };
}

// --- Modo Replay Buffer ---

function spawnBufferWithEncoder(ffmpegPath, settings, encoder, opts = {}, audioPrep = null, useDdaGrab = true) {
  const onState = opts && typeof opts.onState === 'function' ? opts.onState : null;
  const displayBounds = opts && opts.displayBounds ? opts.displayBounds : null;
  const ddaArgs = useDdaGrab ? buildDdaPipelineArgs(settings, displayBounds, audioPrep) : null;
  const audioArgs = useDdaGrab ? ddaArgs : buildAudioFfmpegArgs(audioPrep);
  const helperProc = audioPrep && audioPrep.system ? audioPrep.system.proc : null;

  return new Promise((resolve) => {
    const bufferDir = ensureDir(getBufferDir());
    cleanBufferDirectory();

    const segmentWrap = Math.ceil(settings.durationSec / SEGMENT_TIME_SEC) + 4;
    const segPattern = path.join(bufferDir, 'seg_%03d.ts');

    const args = useDdaGrab
      ? [
          '-hide_banner',
          '-loglevel', 'warning',
          ...ddaArgs.inputArgs,
          ...ddaArgs.filterAndMapArgs,
          '-fps_mode', 'cfr',
          '-r', String(settings.fps),
          ...buildEncoderArgs(encoder, settings.fps),
          '-force_key_frames', `expr:gte(t,n_forced*${SEGMENT_TIME_SEC})`,
          ...ddaArgs.audioCodecArgs,
          '-f', 'segment',
          '-segment_time', String(SEGMENT_TIME_SEC),
          '-segment_wrap', String(segmentWrap),
          '-reset_timestamps', '1',
          '-segment_format', 'mpegts',
          segPattern,
        ]
      : [
          '-hide_banner',
          '-loglevel', 'warning',
          ...buildGdigrabInputArgs(settings.fps, displayBounds),
          ...audioArgs.inputArgs,
          ...buildVideoFilterArgs(settings.resolution, displayBounds),
          '-fps_mode', 'cfr',
          '-r', String(settings.fps),
          ...buildEncoderArgs(encoder, settings.fps),
          '-force_key_frames', `expr:gte(t,n_forced*${SEGMENT_TIME_SEC})`,
          ...audioArgs.filterAndCodecArgs,
          '-f', 'segment',
          '-segment_time', String(SEGMENT_TIME_SEC),
          '-segment_wrap', String(segmentWrap),
          '-reset_timestamps', '1',
          '-segment_format', 'mpegts',
          segPattern,
        ];

    let proc;
    try {
      proc = spawn(ffmpegPath, args, {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true,
      });
      setBelowNormalPrioritySafe(proc);
    } catch (err) {
      if (helperProc) stopAudioHelperProc(helperProc);
      resolve({ ok: false, error: err.message });
      return;
    }

    let stderrText = '';
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      if (stderrText.length < 2048) stderrText += chunk;
    });

    let settled = false;

    const cleanupHelperIfActive = () => {
      if (helperProc) stopAudioHelperProc(helperProc);
      if (bufferAudioProc === helperProc) {
        bufferAudioProc = null;
      }
      bufferAudioState = { system: false, mic: false };
    };

    proc.on('error', (err) => {
      const wasActive = bufferProc === proc;
      if (wasActive) {
        bufferProc = null;
        bufferEncoder = null;
        cleanupHelperIfActive();
      } else if (helperProc) {
        stopAudioHelperProc(helperProc);
      }
      if (!settled) {
        settled = true;
        resolve({ ok: false, error: err.message });
      } else if (wasActive && !bufferStopping) {
        notifyUnexpectedStateChange(onState);
      }
    });

    proc.on('exit', (code) => {
      const wasActive = bufferProc === proc;
      if (wasActive) {
        bufferProc = null;
        bufferEncoder = null;
        cleanupHelperIfActive();
      } else if (helperProc) {
        stopAudioHelperProc(helperProc);
      }
      if (!settled) {
        settled = true;
        const msg = stderrText.trim() || `FFmpeg encerrou imediatamente (código ${code}).`;
        resolve({ ok: false, error: msg });
      } else if (wasActive && !bufferStopping) {
        notifyUnexpectedStateChange(onState);
      }
    });

    bufferProc = proc;
    bufferEncoder = encoder;
    bufferAudioProc = helperProc;
    bufferAudioState = { system: audioArgs.hasSystem, mic: audioArgs.hasMic };

    const stableTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({
          ok: true,
          encoder,
          audioActive: { system: audioArgs.hasSystem, mic: audioArgs.hasMic },
        });
      }
    }, 800);
    if (stableTimer.unref) stableTimer.unref();
  });
}

/**
 * Inicia o buffer circular de replay em disco usando segmentos TS de 2 segundos.
 * @param {{ onState?: (status: object) => void, displayBounds?: { x: number, y: number, width: number, height: number } }} [opts]
 */
async function startBuffer(opts = {}) {
  if (isProcAlive(bufferProc)) {
    return {
      ok: true,
      bufferActive: true,
      encoder: bufferEncoder,
      audioActive: { ...bufferAudioState },
    };
  }

  const ffmpegPath = findFfmpeg();
  if (!ffmpegPath) {
    return {
      ok: false,
      bufferActive: false,
      error: 'FFmpeg não encontrado. Instale o FFmpeg primeiro para ativar o Replay Buffer.',
    };
  }

  const gen = ++bufferGen;
  const settings = getSettings();
  ensureDir(settings.outputDir);

  const abortIfStale = async (ap) => {
    if (gen === bufferGen) return false;
    if (ap) ap.cleanup();
    if (isProcAlive(bufferProc)) {
      const p = bufferProc;
      const apProc = bufferAudioProc;
      bufferProc = null;
      bufferEncoder = null;
      bufferAudioProc = null;
      bufferAudioState = { system: false, mic: false };
      await gracefullyStopFfmpeg(p, 2000);
      if (apProc) stopAudioHelperProc(apProc);
    }
    return true;
  };

  const tryBufferWithEncoder = async (enc) => {
    const wantSys = Boolean(settings.captureSystemAudio);
    const wantMic = Boolean(settings.captureMic);

    const attempt = async (audioSettings) => {
      if (gen !== bufferGen) return { ok: false, cancelled: true };
      const wantA = Boolean(audioSettings && (audioSettings.captureSystemAudio || audioSettings.captureMic));
      let ap = wantA ? await prepareAudioInputs(ffmpegPath, audioSettings) : null;
      if (await abortIfStale(ap)) return { ok: false, cancelled: true };
      let r = await spawnBufferWithEncoder(ffmpegPath, settings, enc, opts, ap, true);
      if (await abortIfStale(r.ok ? null : ap)) return { ok: false, cancelled: true };
      if (!r.ok) {
        if (ap) { ap.cleanup(); ap = null; }
        ap = wantA ? await prepareAudioInputs(ffmpegPath, audioSettings) : null;
        if (await abortIfStale(ap)) return { ok: false, cancelled: true };
        r = await spawnBufferWithEncoder(ffmpegPath, settings, enc, opts, ap, false);
        if (await abortIfStale(r.ok ? null : ap)) return { ok: false, cancelled: true };
      }
      if (!r.ok && ap) {
        ap.cleanup();
      }
      return r;
    };

    let r = await attempt(settings);
    if (r.cancelled) return r;
    // Se sys + mic falhou, tenta somente áudio do sistema antes de cair para vídeo puro
    if (!r.ok && wantSys && wantMic) {
      r = await attempt({ ...settings, captureMic: false });
      if (r.cancelled) return r;
    }
    if (!r.ok && (wantSys || wantMic)) {
      r = await attempt(null);
    }
    return r;
  };

  let encoder = await detectEncoder(ffmpegPath);
  if (await abortIfStale(null)) {
    return { ok: false, bufferActive: false, cancelled: true };
  }
  let res = await tryBufferWithEncoder(encoder);
  if (res.cancelled || (await abortIfStale(null))) {
    return { ok: false, bufferActive: false, cancelled: true };
  }

  // Fallback automático para libx264 se o encoder de hardware falhar em tempo de execução
  if (!res.ok && encoder !== 'libx264') {
    encoder = 'libx264';
    cachedEncoder = { ffmpegPath, encoder: 'libx264' };
    res = await tryBufferWithEncoder('libx264');
    if (res.cancelled || (await abortIfStale(null))) {
      return { ok: false, bufferActive: false, cancelled: true };
    }
  }

  if (!res.ok) {
    return { ok: false, bufferActive: false, error: res.error };
  }

  return {
    ok: true,
    bufferActive: true,
    encoder: res.encoder,
    audioActive: res.audioActive || { system: false, mic: false },
  };
}

/**
 * Para o buffer circular de replay e remove segmentos temporários.
 */
async function stopBuffer() {
  bufferGen += 1;
  if (bufferStopping) return { ok: true, bufferActive: false };
  bufferStopping = true;
  try {
    const proc = bufferProc;
    const audioProc = bufferAudioProc;
    bufferProc = null;
    bufferEncoder = null;
    bufferAudioProc = null;
    bufferAudioState = { system: false, mic: false };
    if (proc) {
      await gracefullyStopFfmpeg(proc, 3000);
    }
    if (audioProc) {
      stopAudioHelperProc(audioProc);
    }
    cleanBufferDirectory();
    return { ok: true, bufferActive: false };
  } finally {
    bufferStopping = false;
  }
}

/**
 * Salva instantaneamente o conteúdo atual do Replay Buffer em um arquivo MP4 (sem re-encode).
 */
async function saveClip() {
  const ffmpegPath = findFfmpeg();
  if (!ffmpegPath) {
    return { ok: false, error: 'FFmpeg não encontrado.' };
  }

  const bufferDir = getBufferDir();
  if (!fs.existsSync(bufferDir)) {
    return { ok: false, error: 'O Replay Buffer ainda não possui segmentos gravados.' };
  }

  const settings = getSettings();
  ensureDir(settings.outputDir);

  const segments = fs
    .readdirSync(bufferDir)
    .filter((name) => name.endsWith('.ts'))
    .map((name) => {
      const fullPath = path.join(bufferDir, name);
      try {
        const st = fs.statSync(fullPath);
        return { name, fullPath, size: st.size, mtimeMs: st.mtimeMs };
      } catch (_) {
        return null;
      }
    })
    .filter((s) => s && s.size > 0)
    .sort((a, b) => a.mtimeMs - b.mtimeMs);

  if (segments.length === 0) {
    return {
      ok: false,
      error: 'Aguarde alguns segundos para o Replay Buffer acumular vídeo antes de salvar.',
    };
  }

  // Sempre exclui o segmento .ts mais recente quando há >= 2 segmentos, pois ele ainda está aberto pelo muxer do FFmpeg
  let selected = segments.length >= 2 ? segments.slice(0, -1) : segments;

  // Seleciona pela janela real de relógio (mtimeMs) para não acumular minutos caso segmentos tenham mais de 2s
  const targetSec = Math.max(5, Number(settings.durationSec) || 30);
  const latestMtime = selected[selected.length - 1].mtimeMs;
  const windowCutoffMs = latestMtime - (targetSec + SEGMENT_TIME_SEC * 2) * 1000;
  const byTime = selected.filter((s) => s.mtimeMs >= windowCutoffMs);
  if (byTime.length > 0) {
    selected = byTime;
  } else {
    selected = selected.slice(-1);
  }

  // Trava secundária por contagem máxima razoável
  const maxSegments = Math.ceil(targetSec / SEGMENT_TIME_SEC) + 2;
  if (selected.length > maxSegments) {
    selected = selected.slice(selected.length - maxSegments);
  }

  const listPath = path.join(bufferDir, `concat_${Date.now()}.txt`);
  const listContent = selected
    .map((s) => `file '${s.fullPath.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
    .join('\n');

  const outName = `PulseControl_Clip_${formatTimestamp(new Date())}.mp4`;
  const outPath = path.join(settings.outputDir, outName);
  const tmpMergedPath = path.join(bufferDir, `merged_${Date.now()}.mp4`);

  async function probeDurationSec(filePath) {
    const probe = await execFileAsync(
      ffmpegPath,
      ['-hide_banner', '-i', filePath],
      { timeout: 10000 }
    );
    const out = `${probe.stderr || ''}\n${probe.stdout || ''}`;
    const m = out.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (!m) return null;
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }

  try {
    fs.writeFileSync(listPath, listContent, 'utf8');

    const res = await execFileAsync(
      ffmpegPath,
      [
        '-hide_banner',
        '-loglevel', 'error',
        '-y',
        '-f', 'concat',
        '-safe', '0',
        '-i', listPath,
        '-c', 'copy',
        '-movflags', '+faststart',
        tmpMergedPath,
      ],
      { timeout: 30000 }
    );

    if (!res.ok || !fs.existsSync(tmpMergedPath)) {
      return {
        ok: false,
        error: `Falha ao salvar clipe: ${res.stderr.trim() || 'erro no FFmpeg'}`,
      };
    }

    let finalDurationSec = await probeDurationSec(tmpMergedPath);

    // Se a duração real exceder durationSec + 1.5s, apara exatamente os últimos durationSec segundos sem re-encode
    if (typeof finalDurationSec === 'number' && finalDurationSec > targetSec + 1.5) {
      const trimRes = await execFileAsync(
        ffmpegPath,
        [
          '-hide_banner',
          '-loglevel', 'error',
          '-y',
          '-sseof', `-${targetSec}`,
          '-i', tmpMergedPath,
          '-c', 'copy',
          '-avoid_negative_ts', 'make_zero',
          '-movflags', '+faststart',
          outPath,
        ],
        { timeout: 20000 }
      );
      if (trimRes.ok && fs.existsSync(outPath) && fs.statSync(outPath).size > 0) {
        const trimmedDur = await probeDurationSec(outPath);
        if (typeof trimmedDur === 'number' && trimmedDur > 0) {
          finalDurationSec = trimmedDur;
        }
      } else {
        fs.copyFileSync(tmpMergedPath, outPath);
      }
    } else {
      fs.copyFileSync(tmpMergedPath, outPath);
    }

    const st = fs.statSync(outPath);
    return {
      ok: true,
      name: outName,
      filePath: outPath,
      sizeBytes: st.size,
      durationSec: typeof finalDurationSec === 'number' ? Math.round(finalDurationSec) : targetSec,
      createdAt: st.birthtime ? st.birthtime.toISOString() : new Date().toISOString(),
    };
  } catch (err) {
    return { ok: false, error: `Falha ao salvar clipe: ${err.message}` };
  } finally {
    try {
      if (fs.existsSync(listPath)) fs.unlinkSync(listPath);
    } catch (_) {}
    try {
      if (fs.existsSync(tmpMergedPath)) fs.unlinkSync(tmpMergedPath);
    } catch (_) {}
  }
}

// --- Modo Gravação Contínua ---

function spawnRecordingWithEncoder(ffmpegPath, settings, encoder, outPath, opts = {}, audioPrep = null, useDdaGrab = true) {
  const onState = opts && typeof opts.onState === 'function' ? opts.onState : null;
  const displayBounds = opts && opts.displayBounds ? opts.displayBounds : null;
  const ddaArgs = useDdaGrab ? buildDdaPipelineArgs(settings, displayBounds, audioPrep) : null;
  const audioArgs = useDdaGrab ? ddaArgs : buildAudioFfmpegArgs(audioPrep);
  const helperProc = audioPrep && audioPrep.system ? audioPrep.system.proc : null;

  return new Promise((resolve) => {
    const args = useDdaGrab
      ? [
          '-hide_banner',
          '-loglevel', 'warning',
          '-y',
          ...ddaArgs.inputArgs,
          ...ddaArgs.filterAndMapArgs,
          '-fps_mode', 'cfr',
          '-r', String(settings.fps),
          ...buildEncoderArgs(encoder, settings.fps),
          ...ddaArgs.audioCodecArgs,
          '-movflags', '+frag_keyframe+empty_moov',
          outPath,
        ]
      : [
          '-hide_banner',
          '-loglevel', 'warning',
          '-y',
          ...buildGdigrabInputArgs(settings.fps, displayBounds),
          ...audioArgs.inputArgs,
          ...buildVideoFilterArgs(settings.resolution, displayBounds),
          ...buildEncoderArgs(encoder, settings.fps),
          ...audioArgs.filterAndCodecArgs,
          '-movflags', '+frag_keyframe+empty_moov',
          outPath,
        ];

    let proc;
    try {
      proc = spawn(ffmpegPath, args, {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true,
      });
      setBelowNormalPrioritySafe(proc);
    } catch (err) {
      if (helperProc) stopAudioHelperProc(helperProc);
      resolve({ ok: false, error: err.message });
      return;
    }

    let stderrText = '';
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      if (stderrText.length < 2048) stderrText += chunk;
    });

    let settled = false;

    const cleanupHelperIfActive = () => {
      if (helperProc) stopAudioHelperProc(helperProc);
      if (recordingAudioProc === helperProc) {
        recordingAudioProc = null;
      }
      recordingAudioState = { system: false, mic: false };
    };

    proc.on('error', (err) => {
      const wasActive = recordingProc === proc;
      if (wasActive) {
        recordingProc = null;
        recordingStartedAt = null;
        recordingFilePath = null;
        cleanupHelperIfActive();
      } else if (helperProc) {
        stopAudioHelperProc(helperProc);
      }
      if (!settled) {
        settled = true;
        resolve({ ok: false, error: err.message });
      } else if (wasActive && !recordingStopping) {
        notifyUnexpectedStateChange(onState);
      }
    });

    proc.on('exit', (code) => {
      const wasActive = recordingProc === proc;
      if (wasActive) {
        recordingProc = null;
        recordingStartedAt = null;
        recordingFilePath = null;
        cleanupHelperIfActive();
      } else if (helperProc) {
        stopAudioHelperProc(helperProc);
      }
      if (!settled) {
        settled = true;
        const msg = stderrText.trim() || `FFmpeg encerrou imediatamente (código ${code}).`;
        resolve({ ok: false, error: msg });
      } else if (wasActive && !recordingStopping) {
        notifyUnexpectedStateChange(onState);
      }
    });

    recordingProc = proc;
    recordingStartedAt = Date.now();
    recordingFilePath = outPath;
    recordingAudioProc = helperProc;
    recordingAudioState = { system: audioArgs.hasSystem, mic: audioArgs.hasMic };

    const stableTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({
          ok: true,
          encoder,
          filePath: outPath,
          startedAt: recordingStartedAt,
          audioActive: { system: audioArgs.hasSystem, mic: audioArgs.hasMic },
        });
      }
    }, 800);
    if (stableTimer.unref) stableTimer.unref();
  });
}

/**
 * Inicia gravação contínua da tela diretamente para MP4 fragmentado (à prova de corrupção).
 * @param {{ onState?: (status: object) => void, displayBounds?: { x: number, y: number, width: number, height: number } }} [opts]
 */
async function startRecording(opts = {}) {
  if (isProcAlive(recordingProc)) {
    return {
      ok: true,
      recordingActive: true,
      filePath: recordingFilePath,
      recordingStartedAt,
      audioActive: { ...recordingAudioState },
    };
  }

  const ffmpegPath = findFfmpeg();
  if (!ffmpegPath) {
    return {
      ok: false,
      recordingActive: false,
      error: 'FFmpeg não encontrado. Instale o FFmpeg primeiro para iniciar a gravação.',
    };
  }

  const gen = ++recordingGen;
  const settings = getSettings();
  ensureDir(settings.outputDir);

  const outName = `PulseControl_Rec_${formatTimestamp(new Date())}.mp4`;
  const outPath = path.join(settings.outputDir, outName);

  const abortIfStale = async (ap) => {
    if (gen === recordingGen) return false;
    if (ap) ap.cleanup();
    if (isProcAlive(recordingProc)) {
      const p = recordingProc;
      const apProc = recordingAudioProc;
      recordingProc = null;
      recordingStartedAt = null;
      recordingFilePath = null;
      recordingAudioProc = null;
      recordingAudioState = { system: false, mic: false };
      await gracefullyStopFfmpeg(p, 3000);
      if (apProc) stopAudioHelperProc(apProc);
    }
    return true;
  };

  const tryRecordingWithEncoder = async (enc) => {
    const wantSys = Boolean(settings.captureSystemAudio);
    const wantMic = Boolean(settings.captureMic);

    const attempt = async (audioSettings) => {
      if (gen !== recordingGen) return { ok: false, cancelled: true };
      const wantA = Boolean(audioSettings && (audioSettings.captureSystemAudio || audioSettings.captureMic));
      let ap = wantA ? await prepareAudioInputs(ffmpegPath, audioSettings) : null;
      if (await abortIfStale(ap)) return { ok: false, cancelled: true };
      let r = await spawnRecordingWithEncoder(ffmpegPath, settings, enc, outPath, opts, ap, true);
      if (await abortIfStale(r.ok ? null : ap)) return { ok: false, cancelled: true };
      if (!r.ok) {
        if (ap) { ap.cleanup(); ap = null; }
        ap = wantA ? await prepareAudioInputs(ffmpegPath, audioSettings) : null;
        if (await abortIfStale(ap)) return { ok: false, cancelled: true };
        r = await spawnRecordingWithEncoder(ffmpegPath, settings, enc, outPath, opts, ap, false);
        if (await abortIfStale(r.ok ? null : ap)) return { ok: false, cancelled: true };
      }
      if (!r.ok && ap) {
        ap.cleanup();
      }
      return r;
    };

    let r = await attempt(settings);
    if (r.cancelled) return r;
    // Se sys + mic falhou, tenta somente áudio do sistema antes de cair para vídeo puro
    if (!r.ok && wantSys && wantMic) {
      r = await attempt({ ...settings, captureMic: false });
      if (r.cancelled) return r;
    }
    if (!r.ok && (wantSys || wantMic)) {
      r = await attempt(null);
    }
    return r;
  };

  let encoder = await detectEncoder(ffmpegPath);
  if (await abortIfStale(null)) {
    return { ok: false, recordingActive: false, cancelled: true };
  }
  let res = await tryRecordingWithEncoder(encoder);
  if (res.cancelled || (await abortIfStale(null))) {
    return { ok: false, recordingActive: false, cancelled: true };
  }

  if (!res.ok && encoder !== 'libx264') {
    encoder = 'libx264';
    cachedEncoder = { ffmpegPath, encoder: 'libx264' };
    res = await tryRecordingWithEncoder('libx264');
    if (res.cancelled || (await abortIfStale(null))) {
      return { ok: false, recordingActive: false, cancelled: true };
    }
  }

  if (!res.ok) {
    return { ok: false, recordingActive: false, error: res.error };
  }

  return {
    ok: true,
    recordingActive: true,
    encoder: res.encoder,
    filePath: res.filePath,
    recordingStartedAt: res.startedAt,
    audioActive: res.audioActive || { system: false, mic: false },
  };
}

/**
 * Para a gravação contínua enviando 'q' ao FFmpeg para finalizar o átomo moov do MP4 corretamente.
 */
async function stopRecording() {
  recordingGen += 1;
  if (recordingStopping) {
    return { ok: true, recordingActive: false };
  }
  if (!recordingProc) {
    return { ok: true, recordingActive: false };
  }

  recordingStopping = true;
  const proc = recordingProc;
  const audioProc = recordingAudioProc;
  const outPath = recordingFilePath;
  const startedAt = recordingStartedAt;

  recordingProc = null;
  recordingStartedAt = null;
  recordingFilePath = null;
  recordingAudioProc = null;
  recordingAudioState = { system: false, mic: false };

  try {
    await gracefullyStopFfmpeg(proc, 6000);
    if (audioProc) {
      stopAudioHelperProc(audioProc);
    }

    let sizeBytes = 0;
    if (outPath && fs.existsSync(outPath)) {
      try {
        sizeBytes = fs.statSync(outPath).size;
      } catch (_) {}
    }

    return {
      ok: true,
      recordingActive: false,
      filePath: outPath,
      name: outPath ? path.basename(outPath) : null,
      sizeBytes,
      durationMs: startedAt ? Math.max(0, Date.now() - startedAt) : 0,
    };
  } finally {
    recordingStopping = false;
  }
}

// --- Auto Game Mode Watcher (tasklist leve, zero PowerShell/WMI) ---

async function getTrackedGamesMap(force = false) {
  if (
    !force &&
    cachedGamesExeMap &&
    Date.now() - cachedGamesExeMap.fetchedAt < GAME_LIST_CACHE_TTL_MS
  ) {
    return cachedGamesExeMap.map;
  }

  const map = new Map(Object.entries(POPULAR_GAMES_MAP));

  try {
    const gamesMod = require('./games');
    if (gamesMod && typeof gamesMod.listGames === 'function') {
      const installed = await gamesMod.listGames();
      if (Array.isArray(installed)) {
        for (const g of installed) {
          if (g && typeof g.exePath === 'string' && g.exePath.trim()) {
            const exeLower = path.basename(g.exePath.trim()).toLowerCase();
            if (exeLower.endsWith('.exe')) {
              map.set(exeLower, g.name || path.basename(exeLower, '.exe'));
            }
          }
        }
      }
    }
  } catch (_) {
    // Fallback silencioso para lista de jogos populares
  }

  cachedGamesExeMap = {
    fetchedAt: Date.now(),
    map,
  };
  return map;
}

async function detectRunningGame(gamesMap) {
  const res = await execFileAsync('tasklist.exe', ['/FO', 'CSV', '/NH'], { timeout: 3000 });
  if (!res.ok || !res.stdout) return null;

  const lines = res.stdout.split(/\r?\n/);
  for (const line of lines) {
    const m = line.trim().match(/^"([^"]+)"/);
    if (!m) continue;
    const exeLower = m[1].toLowerCase();
    if (gamesMap.has(exeLower)) {
      return { exe: exeLower, gameName: gamesMap.get(exeLower) };
    }
  }
  return null;
}

/**
 * Inicia o monitor leve de jogos em execução (tasklist.exe a cada 6s).
 * Liga o Replay Buffer automaticamente ao abrir um jogo e desliga após 2 ticks sem jogo (~12s).
 * @param {{ onAutoEvent?: (ev: { type: 'game-started'|'game-stopped', gameName: string }) => void, onState?: (status: object) => void, displayBounds?: { x: number, y: number, width: number, height: number } }} [opts]
 */
function startGameWatcher(opts = {}) {
  const watcherOpts = opts && typeof opts === 'object' ? opts : {};

  if (gameWatcherTimer) {
    clearInterval(gameWatcherTimer);
    gameWatcherTimer = null;
  }

  gameWatcherActive = true;
  autoGameMissTicks = 0;

  // Pré-aquece cache da lista de jogos sem forçar re-scan de disco
  getTrackedGamesMap(false).catch(() => {});

  const tick = async () => {
    if (!gameWatcherActive || gameWatcherBusy) return;
    // Se o usuário já ativou o Replay Buffer manualmente, não há necessidade de fazer polling de processos
    if (!autoStartedByGame && isProcAlive(bufferProc)) return;
    gameWatcherBusy = true;
    try {
      const gamesMap = await getTrackedGamesMap(false);
      const detected = await detectRunningGame(gamesMap);

      if (detected) {
        autoGameMissTicks = 0;
        autoGameName = detected.gameName;

        if (!isProcAlive(bufferProc) && !bufferStopping) {
          const started = await startBuffer({
            onState: watcherOpts.onState,
            displayBounds: watcherOpts.displayBounds,
          });
          if (started && started.ok) {
            autoStartedByGame = true;
            if (typeof watcherOpts.onAutoEvent === 'function') {
              try {
                watcherOpts.onAutoEvent({ type: 'game-started', gameName: detected.gameName });
              } catch (_) {}
            }
            notifyUnexpectedStateChange(watcherOpts.onState);
          }
        }
      } else if (autoStartedByGame) {
        autoGameMissTicks += 1;
        if (autoGameMissTicks >= 2) {
          const stoppedName = autoGameName || 'Jogo';
          autoStartedByGame = false;
          autoGameName = null;
          autoGameMissTicks = 0;

          if (isProcAlive(bufferProc)) {
            await stopBuffer();
          }
          if (typeof watcherOpts.onAutoEvent === 'function') {
            try {
              watcherOpts.onAutoEvent({ type: 'game-stopped', gameName: stoppedName });
            } catch (_) {}
          }
          notifyUnexpectedStateChange(watcherOpts.onState);
        }
      } else {
        autoGameName = null;
        autoGameMissTicks = 0;
      }
    } catch (_) {
      // ignora erro transitório de polling
    } finally {
      gameWatcherBusy = false;
    }
  };

  gameWatcherTimer = setInterval(tick, GAME_WATCHER_INTERVAL_MS);
  if (gameWatcherTimer.unref) gameWatcherTimer.unref();

  return { ok: true, running: true };
}

/**
 * Para o monitor automático de jogos.
 */
function stopGameWatcher() {
  if (gameWatcherTimer) {
    clearInterval(gameWatcherTimer);
    gameWatcherTimer = null;
  }
  gameWatcherActive = false;
  autoGameMissTicks = 0;
  return { ok: true, running: false };
}

// --- Biblioteca de clipes e status ---

/**
 * Lista os clipes e gravações existentes na pasta configurada, ordenados do mais recente ao mais antigo.
 */
function listClips() {
  const settings = getSettings();
  const dir = settings.outputDir;

  if (!fs.existsSync(dir)) {
    return [];
  }

  const items = [];
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!CLIP_EXTENSIONS.has(ext)) continue;

      const filePath = path.join(dir, entry.name);
      try {
        const st = fs.statSync(filePath);
        const createdMs = st.birthtimeMs || st.mtimeMs || Date.now();
        items.push({
          name: entry.name,
          filePath,
          sizeBytes: st.size,
          createdAt: new Date(createdMs).toISOString(),
          _sortMs: st.mtimeMs || createdMs,
        });
      } catch (_) {}
    }
  } catch (_) {
    return [];
  }

  items.sort((a, b) => b._sortMs - a._sortMs);
  return items.map(({ _sortMs, ...rest }) => rest);
}

function countClipsFast(dir) {
  if (!dir || !fs.existsSync(dir)) return 0;
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    let count = 0;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (CLIP_EXTENSIONS.has(ext)) count += 1;
    }
    return count;
  } catch (_) {
    return 0;
  }
}

/**
 * Retorna o estado completo do módulo de clipes.
 */
async function getStatus() {
  const settings = getSettings();
  const ffmpegPath = findFfmpeg();
  const ffmpegInstalled = Boolean(ffmpegPath);
  const encoder = ffmpegInstalled ? await detectEncoder(ffmpegPath) : null;
  const clipsCount = countClipsFast(settings.outputDir);
  const bufAlive = isProcAlive(bufferProc);
  const recAlive = isProcAlive(recordingProc);

  return {
    ffmpegInstalled,
    ffmpegPath,
    encoder,
    bufferActive: bufAlive,
    recordingActive: recAlive,
    recordingStartedAt: recAlive ? recordingStartedAt : null,
    audioActive: {
      system: Boolean((bufAlive && bufferAudioState.system) || (recAlive && recordingAudioState.system)),
      mic: Boolean((bufAlive && bufferAudioState.mic) || (recAlive && recordingAudioState.mic)),
    },
    autoGameRunning: Boolean(gameWatcherActive),
    outputDir: settings.outputDir,
    settings,
    clipsCount,
  };
}

function openWithShellOrExplorer(targetPath) {
  try {
    const electron = require('electron');
    if (electron && electron.shell && typeof electron.shell.openPath === 'function') {
      return electron.shell.openPath(targetPath).then((errStr) => {
        if (errStr) return { ok: false, error: errStr };
        return { ok: true };
      });
    }
  } catch (_) {
    // Fora do Electron (ex: teste via Node CLI)
  }

  return new Promise((resolve) => {
    try {
      const child = spawn('explorer.exe', [targetPath], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.unref();
      resolve({ ok: true });
    } catch (err) {
      resolve({ ok: false, error: err.message });
    }
  });
}

/**
 * Abre a pasta de clipes no Windows Explorer.
 */
async function openClipsFolder() {
  const settings = getSettings();
  try {
    ensureDir(settings.outputDir);
  } catch (err) {
    return { ok: false, error: `Não foi possível criar a pasta de clipes: ${err.message}` };
  }
  return openWithShellOrExplorer(settings.outputDir);
}

/**
 * Abre um arquivo de clipe específico (validando que pertence à pasta de clipes).
 * @param {string} filePath
 */
async function openClipFile(filePath) {
  const settings = getSettings();
  if (!isPathInsideDir(filePath, settings.outputDir)) {
    return { ok: false, error: 'Acesso negado: o arquivo não pertence à pasta de clipes.' };
  }
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    return { ok: false, error: 'Arquivo de clipe não encontrado.' };
  }
  return openWithShellOrExplorer(resolved);
}

/**
 * Exclui um clipe validando estritamente que o caminho está contido em outputDir.
 * @param {string} filePath
 */
function deleteClip(filePath) {
  const settings = getSettings();
  if (!isPathInsideDir(filePath, settings.outputDir)) {
    return { ok: false, error: 'Acesso negado: o arquivo está fora da pasta de clipes.' };
  }

  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    return { ok: false, error: 'Arquivo não encontrado.' };
  }

  try {
    const st = fs.statSync(resolved);
    if (!st.isFile()) {
      return { ok: false, error: 'O caminho informado não é um arquivo válido.' };
    }
    fs.unlinkSync(resolved);
    return { ok: true, deleted: resolved };
  } catch (err) {
    return { ok: false, error: `Falha ao excluir clipe: ${err.message}` };
  }
}

/**
 * Encerra buffer, gravação, helpers de áudio e monitor de jogos de forma limpa.
 */
async function shutdownClips() {
  stopGameWatcher();
  await Promise.all([
    stopBuffer().catch(() => {}),
    stopRecording().catch(() => {}),
  ]);
  for (const helper of [bufferAudioProc, recordingAudioProc]) {
    if (isProcAlive(helper)) {
      stopAudioHelperProc(helper);
    }
  }
  bufferAudioProc = null;
  recordingAudioProc = null;
  bufferAudioState = { system: false, mic: false };
  recordingAudioState = { system: false, mic: false };
  cleanBufferDirectory();
}

process.on('exit', () => {
  if (gameWatcherTimer) {
    clearInterval(gameWatcherTimer);
    gameWatcherTimer = null;
  }
  for (const proc of [bufferProc, recordingProc, bufferAudioProc, recordingAudioProc]) {
    if (isProcAlive(proc)) {
      try {
        proc.kill();
      } catch (_) {}
    }
  }
  bufferProc = null;
  recordingProc = null;
  bufferAudioProc = null;
  recordingAudioProc = null;
  cleanBufferDirectory();
});

module.exports = {
  DEFAULT_SETTINGS,
  findFfmpeg,
  installFfmpeg,
  detectEncoder,
  listAudioDevices,
  getSettings,
  setSettings,
  getStatus,
  startBuffer,
  stopBuffer,
  saveClip,
  startRecording,
  stopRecording,
  startGameWatcher,
  stopGameWatcher,
  listClips,
  openClipsFolder,
  openClipFile,
  deleteClip,
  shutdownClips,
};
