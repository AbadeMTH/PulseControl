'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const winutil = require('./winutil');

const BINARY_NAME = 'pulse_gamma_v1.exe';
const BINARY_HASH_NAME = 'pulse_gamma_v1.sha256';
const STATE_FILE_NAME = 'colors.json';

const PRESETS = [
  {
    id: 'default',
    label: 'Padrão (Original)',
    description: 'Restaura a rampa de cores original do monitor (identidade linear).',
    brightness: 0,
    contrast: 0,
    gamma: 1.0,
    warmth: 0,
  },
  {
    id: 'gamer',
    label: 'Gamer',
    description: 'Mais contraste e gama elevada para melhor visibilidade em áreas escuras.',
    brightness: 6,
    contrast: 18,
    gamma: 1.12,
    warmth: -4,
  },
  {
    id: 'sharp',
    label: 'Nítido',
    description: 'Contraste equilibrado e clareza aprimorada para foco e leitura.',
    brightness: 2,
    contrast: 14,
    gamma: 1.05,
    warmth: 0,
  },
  {
    id: 'night',
    label: 'Noturno',
    description: 'Reduz luz azul e suaviza o brilho para conforto visual à noite.',
    brightness: -6,
    contrast: 4,
    gamma: 0.96,
    warmth: 22,
  },
  {
    id: 'cinema',
    label: 'Cinema',
    description: 'Contraste profundo com tom levemente aquecido para filmes e vídeos.',
    brightness: -2,
    contrast: 12,
    gamma: 0.95,
    warmth: 8,
  },
];

const PRESET_MAP = new Map(PRESETS.map((p) => [p.id, p]));

const CSHARP_SOURCE = `using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;

namespace PulseGammaTool
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
    public struct RAMP
    {
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 256)]
        public ushort[] Red;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 256)]
        public ushort[] Green;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 256)]
        public ushort[] Blue;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct MONITORINFOEX
    {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string szDevice;
    }

    public static class Program
    {
        private delegate bool MonitorEnumDelegate(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData);

        [DllImport("user32.dll")]
        private static extern IntPtr GetDC(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

        [DllImport("user32.dll")]
        private static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumDelegate lpfnEnum, IntPtr dwData);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFOEX lpmi);

        [DllImport("gdi32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateDC(string lpszDriver, string lpszDevice, string lpszOutput, IntPtr lpInitData);

        [DllImport("gdi32.dll")]
        private static extern bool DeleteDC(IntPtr hdc);

        [DllImport("gdi32.dll")]
        private static extern bool SetDeviceGammaRamp(IntPtr hDC, ref RAMP lpRamp);

        private static double Clamp01(double v)
        {
            if (v < 0.0) return 0.0;
            if (v > 1.0) return 1.0;
            return v;
        }

        private static double ClampGammaSafe(double val, double identity)
        {
            double clamped = Clamp01(val);
            double lo = Math.Max(0.0, identity - 0.49);
            double hi = Math.Min(1.0, identity + 0.49);
            if (clamped < lo) return lo;
            if (clamped > hi) return hi;
            return clamped;
        }

        private static RAMP BuildIdentityRamp()
        {
            RAMP ramp = new RAMP();
            ramp.Red = new ushort[256];
            ramp.Green = new ushort[256];
            ramp.Blue = new ushort[256];
            for (int i = 0; i < 256; i++)
            {
                ushort v = (ushort)(i * 257);
                ramp.Red[i] = v;
                ramp.Green[i] = v;
                ramp.Blue[i] = v;
            }
            return ramp;
        }

        private static RAMP BuildRamp(double brightness, double contrast, double gamma, double warmth)
        {
            if (Math.Abs(brightness) < 0.0001 &&
                Math.Abs(contrast) < 0.0001 &&
                Math.Abs(gamma - 1.0) < 0.0001 &&
                Math.Abs(warmth) < 0.0001)
            {
                return BuildIdentityRamp();
            }

            RAMP ramp = new RAMP();
            ramp.Red = new ushort[256];
            ramp.Green = new ushort[256];
            ramp.Blue = new ushort[256];

            double cFactor = 1.0 + (contrast / 100.0);
            double bOffset = brightness / 200.0;
            double invGamma = 1.0 / gamma;

            double w = warmth / 30.0;
            double rMult = 1.0;
            double gMult = 1.0;
            double bMult = 1.0;
            if (w >= 0.0)
            {
                rMult = 1.0 + 0.06 * w;
                gMult = 1.0 - 0.04 * w;
                bMult = 1.0 - 0.24 * w;
            }
            else
            {
                rMult = 1.0 + 0.18 * w;
                gMult = 1.0 + 0.03 * w;
                bMult = 1.0 - 0.08 * w;
            }

            for (int i = 0; i < 256; i++)
            {
                double norm = i / 255.0;
                double baseVal = Math.Pow(norm, invGamma);
                baseVal = (baseVal - 0.5) * cFactor + 0.5;
                baseVal = baseVal + bOffset;

                double r = ClampGammaSafe(baseVal * rMult, norm);
                double g = ClampGammaSafe(baseVal * gMult, norm);
                double b = ClampGammaSafe(baseVal * bMult, norm);

                ramp.Red[i] = (ushort)Math.Round(r * 65535.0);
                ramp.Green[i] = (ushort)Math.Round(g * 65535.0);
                ramp.Blue[i] = (ushort)Math.Round(b * 65535.0);
            }

            return ramp;
        }

        private static int ApplyRampToAllMonitors(ref RAMP ramp, out int totalMonitors)
        {
            List<string> devices = new List<string>();
            try
            {
                EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero,
                    delegate(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData)
                    {
                        MONITORINFOEX mi = new MONITORINFOEX();
                        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFOEX));
                        if (GetMonitorInfo(hMonitor, ref mi) && !string.IsNullOrEmpty(mi.szDevice))
                        {
                            if (!devices.Contains(mi.szDevice))
                            {
                                devices.Add(mi.szDevice);
                            }
                        }
                        return true;
                    },
                    IntPtr.Zero);
            }
            catch
            {
            }

            int updated = 0;
            foreach (string dev in devices)
            {
                IntPtr hdc = IntPtr.Zero;
                try
                {
                    hdc = CreateDC("DISPLAY", dev, null, IntPtr.Zero);
                    if (hdc != IntPtr.Zero)
                    {
                        if (SetDeviceGammaRamp(hdc, ref ramp))
                        {
                            updated++;
                        }
                    }
                }
                catch
                {
                }
                finally
                {
                    if (hdc != IntPtr.Zero)
                    {
                        DeleteDC(hdc);
                    }
                }
            }

            if (updated == 0)
            {
                IntPtr desktopDc = GetDC(IntPtr.Zero);
                if (desktopDc != IntPtr.Zero)
                {
                    try
                    {
                        if (SetDeviceGammaRamp(desktopDc, ref ramp))
                        {
                            updated++;
                        }
                    }
                    finally
                    {
                        ReleaseDC(IntPtr.Zero, desktopDc);
                    }
                }
            }

            totalMonitors = devices.Count > 0 ? devices.Count : (updated > 0 ? updated : 1);
            if (updated > totalMonitors) totalMonitors = updated;
            return updated;
        }

        public static int Main(string[] args)
        {
            try
            {
                RAMP ramp;
                int totalMonitors;
                int updated = 0;

                if (args.Length >= 1 && string.Equals(args[0], "reset", StringComparison.OrdinalIgnoreCase))
                {
                    ramp = BuildIdentityRamp();
                    updated = ApplyRampToAllMonitors(ref ramp, out totalMonitors);
                }
                else if (args.Length >= 4)
                {
                    double brightness = double.Parse(args[0], CultureInfo.InvariantCulture);
                    double contrast = double.Parse(args[1], CultureInfo.InvariantCulture);
                    double gamma = double.Parse(args[2], CultureInfo.InvariantCulture);
                    double warmth = double.Parse(args[3], CultureInfo.InvariantCulture);
                    double[] scales = new double[] { 1.0, 0.75, 0.5 };
                    totalMonitors = 1;
                    foreach (double sc in scales)
                    {
                        ramp = BuildRamp(brightness * sc, contrast * sc, 1.0 + (gamma - 1.0) * sc, warmth * sc);
                        updated = ApplyRampToAllMonitors(ref ramp, out totalMonitors);
                        if (updated > 0) break;
                    }
                }
                else
                {
                    Console.Error.WriteLine("Uso: pulse_gamma_v1.exe reset | <brightness> <contrast> <gamma> <warmth>");
                    return 2;
                }

                Console.WriteLine("OK:" + updated.ToString(CultureInfo.InvariantCulture) + "/" + totalMonitors.ToString(CultureInfo.InvariantCulture));
                return updated > 0 ? 0 : 1;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(ex.Message);
                return 3;
            }
        }
    }
}
`;

const SOURCE_HASH = crypto
  .createHash('sha256')
  .update(CSHARP_SOURCE, 'utf8')
  .digest('hex');

let compilePromise = null;
let appliedInSession = false;

function hasAppliedInSession() {
  return appliedInSession;
}

function clamp(num, min, max, fallback) {
  const n = Number(num);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function round2(num) {
  return Math.round(num * 100) / 100;
}

function getBinaryPath() {
  return path.join(winutil.getDataDir(), BINARY_NAME);
}

function getBinaryHashPath() {
  return path.join(winutil.getDataDir(), BINARY_HASH_NAME);
}

function getStatePath() {
  return path.join(winutil.getDataDir(), STATE_FILE_NAME);
}

function findCscPath() {
  const candidates = [
    path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function isBinaryUpToDate(binPath, hashPath) {
  try {
    if (!fs.existsSync(binPath) || !fs.existsSync(hashPath)) return false;
    const stored = fs.readFileSync(hashPath, 'utf8').trim();
    return stored === SOURCE_HASH;
  } catch (_) {
    return false;
  }
}

/**
 * Compila o utilitário nativo pulse_gamma_v1.exe uma única vez em %LOCALAPPDATA%\PulseControl (recompilando se o hash mudar).
 * @returns {Promise<string>}
 */
async function ensureGammaBinary() {
  const binPath = getBinaryPath();
  const hashPath = getBinaryHashPath();
  if (isBinaryUpToDate(binPath, hashPath)) {
    return binPath;
  }
  if (compilePromise) {
    return compilePromise;
  }

  compilePromise = (async () => {
    try {
      if (isBinaryUpToDate(binPath, hashPath)) return binPath;

      const cscPath = findCscPath();
      if (!cscPath) {
        throw new Error('Compilador .NET (csc.exe) não encontrado no Windows.');
      }

      const dataDir = winutil.getDataDir();
      const srcPath = path.join(dataDir, `pulse_gamma_v1_${process.pid}.cs`);
      const tmpExePath = path.join(dataDir, `pulse_gamma_v1_${process.pid}.tmp.exe`);

      try {
        fs.writeFileSync(srcPath, '\uFEFF' + CSHARP_SOURCE, 'utf8');
        const res = await winutil.runCommand(
          cscPath,
          ['/nologo', '/optimize+', '/target:exe', `/out:${tmpExePath}`, srcPath],
          { timeoutMs: 20000 }
        );

        if (res.code !== 0 || !fs.existsSync(tmpExePath)) {
          throw new Error(
            `Falha ao compilar utilitário de cores: ${(res.stderr || res.stdout || `código ${res.code}`).trim()}`
          );
        }

        try {
          if (fs.existsSync(binPath)) fs.unlinkSync(binPath);
          fs.renameSync(tmpExePath, binPath);
        } catch (_) {
          fs.copyFileSync(tmpExePath, binPath);
          try {
            fs.unlinkSync(tmpExePath);
          } catch (_) {
            // ignora
          }
        }

        try {
          fs.writeFileSync(hashPath, SOURCE_HASH, 'utf8');
        } catch (_) {
          // ignora
        }
      } finally {
        try {
          if (fs.existsSync(srcPath)) fs.unlinkSync(srcPath);
        } catch (_) {
          // ignora
        }
        try {
          if (fs.existsSync(tmpExePath)) fs.unlinkSync(tmpExePath);
        } catch (_) {
          // ignora
        }
      }

      return binPath;
    } finally {
      compilePromise = null;
    }
  })();

  return compilePromise;
}

function isIdentityValues(state) {
  return (
    Math.abs(state.brightness) < 0.001 &&
    Math.abs(state.contrast) < 0.001 &&
    Math.abs(state.gamma - 1.0) < 0.001 &&
    Math.abs(state.warmth) < 0.001
  );
}

function normalizeSettings(input = {}) {
  let base = {
    brightness: 0,
    contrast: 0,
    gamma: 1.0,
    warmth: 0,
    preset: 'custom',
  };

  if (input && typeof input.preset === 'string' && PRESET_MAP.has(input.preset)) {
    const p = PRESET_MAP.get(input.preset);
    base = {
      brightness: p.brightness,
      contrast: p.contrast,
      gamma: p.gamma,
      warmth: p.warmth,
      preset: p.id,
    };
  }

  const brightness = Math.round(clamp(input.brightness, -40, 40, base.brightness));
  const contrast = Math.round(clamp(input.contrast, -40, 40, base.contrast));
  const gamma = round2(clamp(input.gamma, 0.6, 2.0, base.gamma));
  const warmth = Math.round(clamp(input.warmth, -30, 30, base.warmth));

  // Detecta se os valores coincidem exatamente com algum preset conhecido
  let matchedPreset = 'custom';
  for (const p of PRESETS) {
    if (
      p.brightness === brightness &&
      p.contrast === contrast &&
      Math.abs(p.gamma - gamma) < 0.001 &&
      p.warmth === warmth
    ) {
      matchedPreset = p.id;
      break;
    }
  }

  return {
    brightness,
    contrast,
    gamma,
    warmth,
    preset: matchedPreset,
  };
}

function readSavedState() {
  const defaultState = {
    brightness: 0,
    contrast: 0,
    gamma: 1.0,
    warmth: 0,
    preset: 'default',
  };
  try {
    const file = getStatePath();
    if (!fs.existsSync(file)) return defaultState;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return defaultState;
    return normalizeSettings(raw);
  } catch (_) {
    return defaultState;
  }
}

function saveState(state) {
  try {
    const file = getStatePath();
    const payload = {
      brightness: state.brightness,
      contrast: state.contrast,
      gamma: state.gamma,
      warmth: state.warmth,
      preset: state.preset,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
  } catch (_) {
    // ignora falha de escrita em disco
  }
}

/**
 * Retorna o estado atual de cores salvo e a lista de presets disponíveis.
 */
function getColors() {
  const state = readSavedState();
  return {
    ...state,
    active: !isIdentityValues(state),
    presets: PRESETS.map((p) => ({ ...p })),
  };
}

/**
 * Aplica brilho, contraste, gama e temperatura de cor via Win32 SetDeviceGammaRamp.
 * @param {{ brightness?: number, contrast?: number, gamma?: number, warmth?: number, preset?: string, dryRun?: boolean, persist?: boolean }} [opts]
 */
async function applyColors(opts = {}) {
  const dryRun = Boolean(opts && opts.dryRun);
  const persist = opts && opts.persist === false ? false : true;
  const next = normalizeSettings(opts || {});

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      ...next,
      active: !isIdentityValues(next),
      monitorsUpdated: 0,
      monitorsTotal: 0,
      message: `[Simulação] Aplicaria cores (Brilho ${next.brightness}, Contraste ${next.contrast}, Gama ${next.gamma.toFixed(2)}, Temperatura ${next.warmth}).`,
    };
  }

  try {
    const binPath = await ensureGammaBinary();
    const args = isIdentityValues(next)
      ? ['reset']
      : [
          String(next.brightness),
          String(next.contrast),
          next.gamma.toFixed(2),
          String(next.warmth),
        ];

    const res = await winutil.runCommand(binPath, args, { timeoutMs: 5000 });
    const match = String(res.stdout || '').match(/OK:(\d+)(?:\/(\d+))?/);
    const monitorsUpdated = match ? parseInt(match[1], 10) : 0;
    const monitorsTotal = match && match[2] ? parseInt(match[2], 10) : monitorsUpdated;

    if (res.code !== 0 || monitorsUpdated === 0) {
      return {
        ok: false,
        ...next,
        active: !isIdentityValues(next),
        monitorsUpdated,
        monitorsTotal,
        message:
          (res.stderr || '').trim() ||
          'Não foi possível aplicar a rampa de gama neste monitor (verifique se HDR ou driver bloqueia SetDeviceGammaRamp).',
      };
    }

    if (persist) {
      saveState(next);
    }
    appliedInSession = !isIdentityValues(next);

    let message;
    if (monitorsUpdated < monitorsTotal) {
      const skipped = monitorsTotal - monitorsUpdated;
      message = isIdentityValues(next)
        ? `Cores originais restauradas em ${monitorsUpdated} de ${monitorsTotal} monitor(es). Aviso: ${skipped} monitor(es) não pôde(puderam) ser atualizado(s) (verifique se HDR está ativo).`
        : `Perfil de cores aplicado em ${monitorsUpdated} de ${monitorsTotal} monitor(es). Aviso: ${skipped} monitor(es) não pôde(puderam) ser atualizado(s) (verifique se HDR está ativo).`;
    } else {
      message = isIdentityValues(next)
        ? `Cores originais restauradas em ${monitorsUpdated} monitor(es).`
        : `Perfil de cores aplicado em ${monitorsUpdated} monitor(es).`;
    }

    return {
      ok: true,
      ...next,
      active: !isIdentityValues(next),
      monitorsUpdated,
      monitorsTotal,
      message,
    };
  } catch (err) {
    return {
      ok: false,
      ...next,
      active: !isIdentityValues(next),
      monitorsUpdated: 0,
      monitorsTotal: 0,
      message: err && err.message ? err.message : String(err),
    };
  }
}

/**
 * Restaura a rampa de gama linear pura (0..65535) em todos os monitores.
 * Seguro para ser chamado no evento before-quit (nunca lança exceção).
 * @param {{ dryRun?: boolean, persist?: boolean }} [opts]
 */
async function resetColors(opts = {}) {
  const persist = opts && opts.persist !== false;
  try {
    return await applyColors({
      brightness: 0,
      contrast: 0,
      gamma: 1.0,
      warmth: 0,
      preset: 'default',
      dryRun: Boolean(opts && opts.dryRun),
      persist,
    });
  } catch (err) {
    return {
      ok: false,
      brightness: 0,
      contrast: 0,
      gamma: 1.0,
      warmth: 0,
      preset: 'default',
      active: false,
      monitorsUpdated: 0,
      monitorsTotal: 0,
      message: err && err.message ? err.message : String(err),
    };
  }
}

module.exports = {
  PRESETS,
  getColors,
  applyColors,
  resetColors,
  hasAppliedInSession,
};
