'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const winutil = require('./winutil');

const BINARY_NAME = 'pulse_display_helper_v1.exe';
const BINARY_HASH_NAME = 'pulse_display_helper_v1.sha256';
const GENERIC_MONITOR_RE = /generic pnp|genérico pnp|pnp-monitor/i;

const CSHARP_SOURCE = `using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace PulseDisplayHelper
{
    public static class Program
    {
        public const int ENUM_CURRENT_SETTINGS = -1;
        public const uint DISPLAY_DEVICE_ATTACHED_TO_DESKTOP = 0x00000001;
        public const uint DISPLAY_DEVICE_PRIMARY_DEVICE = 0x00000004;
        public const uint DM_INTERLACED = 0x00000002;
        public const int DM_BITSPERPEL = 0x00040000;
        public const int DM_PELSWIDTH = 0x00080000;
        public const int DM_PELSHEIGHT = 0x00100000;
        public const int DM_DISPLAYFREQUENCY = 0x00400000;
        public const uint CDS_UPDATEREGISTRY = 0x00000001;
        public const uint CDS_TEST = 0x00000002;
        public const int DISP_CHANGE_SUCCESSFUL = 0;
        public const int DISP_CHANGE_RESTART = 1;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct DISPLAY_DEVICEW
        {
            public int cb;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
            public string DeviceName;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
            public string DeviceString;
            public uint StateFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
            public string DeviceID;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
            public string DeviceKey;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct DEVMODEW
        {
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
            public string dmDeviceName;
            public short dmSpecVersion;
            public short dmDriverVersion;
            public short dmSize;
            public short dmDriverExtra;
            public int dmFields;
            public int dmPositionX;
            public int dmPositionY;
            public int dmDisplayOrientation;
            public int dmDisplayFixedOutput;
            public short dmColor;
            public short dmDuplex;
            public short dmYResolution;
            public short dmTTOption;
            public short dmCollate;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
            public string dmFormName;
            public short dmLogPixels;
            public int dmBitsPerPel;
            public int dmPelsWidth;
            public int dmPelsHeight;
            public int dmDisplayFlags;
            public int dmDisplayFrequency;
            public int dmICMMethod;
            public int dmICMIntent;
            public int dmMediaType;
            public int dmDitherType;
            public int dmReserved1;
            public int dmReserved2;
            public int dmPanningWidth;
            public int dmPanningHeight;
        }

        public class DisplayInfo
        {
            public string device;
            public string adapter;
            public string monitorName;
            public int width;
            public int height;
            public int currentHz;
            public int maxHz;
            public bool primary;
        }

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern bool EnumDisplayDevicesW(string lpDevice, uint iDevNum, ref DISPLAY_DEVICEW lpDisplayDevice, uint dwFlags);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern bool EnumDisplaySettingsW(string lpszDeviceName, int iModeNum, ref DEVMODEW lpDevMode);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int ChangeDisplaySettingsExW(string lpszDeviceName, ref DEVMODEW lpDevMode, IntPtr hwnd, uint dwflags, IntPtr lParam);

        private static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            var sb = new StringBuilder(s.Length + 8);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                switch (c)
                {
                    case '\\\\': sb.Append("\\\\\\\\"); break;
                    case '"': sb.Append("\\\\\\""); break;
                    case '\\b': sb.Append("\\\\b"); break;
                    case '\\f': sb.Append("\\\\f"); break;
                    case '\\n': sb.Append("\\\\n"); break;
                    case '\\r': sb.Append("\\\\r"); break;
                    case '\\t': sb.Append("\\\\t"); break;
                    default:
                        if (c < 0x20) sb.AppendFormat("\\\\u{0:x4}", (int)c);
                        else sb.Append(c);
                        break;
                }
            }
            return sb.ToString();
        }

        public static List<DisplayInfo> ListDisplays()
        {
            var list = new List<DisplayInfo>();
            uint devNum = 0;
            while (true)
            {
                var dd = new DISPLAY_DEVICEW();
                dd.cb = Marshal.SizeOf(typeof(DISPLAY_DEVICEW));
                if (!EnumDisplayDevicesW(null, devNum, ref dd, 0))
                {
                    break;
                }
                devNum++;

                if ((dd.StateFlags & DISPLAY_DEVICE_ATTACHED_TO_DESKTOP) == 0)
                {
                    continue;
                }

                var cur = new DEVMODEW();
                cur.dmSize = (short)Marshal.SizeOf(typeof(DEVMODEW));
                if (!EnumDisplaySettingsW(dd.DeviceName, ENUM_CURRENT_SETTINGS, ref cur))
                {
                    continue;
                }

                string monName = "";
                var mon = new DISPLAY_DEVICEW();
                mon.cb = Marshal.SizeOf(typeof(DISPLAY_DEVICEW));
                if (EnumDisplayDevicesW(dd.DeviceName, 0, ref mon, 0) && !string.IsNullOrWhiteSpace(mon.DeviceString))
                {
                    monName = mon.DeviceString.Trim();
                }

                int maxHz = cur.dmDisplayFrequency;
                int modeIdx = 0;
                var mode = new DEVMODEW();
                mode.dmSize = (short)Marshal.SizeOf(typeof(DEVMODEW));
                while (EnumDisplaySettingsW(dd.DeviceName, modeIdx, ref mode))
                {
                    modeIdx++;
                    if (mode.dmPelsWidth == cur.dmPelsWidth &&
                        mode.dmPelsHeight == cur.dmPelsHeight &&
                        mode.dmBitsPerPel == cur.dmBitsPerPel &&
                        (mode.dmDisplayFlags & DM_INTERLACED) == 0 &&
                        mode.dmDisplayFrequency > 1 &&
                        mode.dmDisplayFrequency <= 1000)
                    {
                        if (mode.dmDisplayFrequency > maxHz)
                        {
                            maxHz = mode.dmDisplayFrequency;
                        }
                    }
                }

                list.Add(new DisplayInfo
                {
                    device = dd.DeviceName,
                    adapter = string.IsNullOrWhiteSpace(dd.DeviceString) ? "Adaptador de vídeo" : dd.DeviceString.Trim(),
                    monitorName = monName,
                    width = cur.dmPelsWidth,
                    height = cur.dmPelsHeight,
                    currentHz = cur.dmDisplayFrequency,
                    maxHz = maxHz,
                    primary = (dd.StateFlags & DISPLAY_DEVICE_PRIMARY_DEVICE) != 0
                });
            }
            return list;
        }

        public static int SetRefreshRate(string deviceName, int targetHz)
        {
            var dm = new DEVMODEW();
            dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODEW));
            if (!EnumDisplaySettingsW(deviceName, ENUM_CURRENT_SETTINGS, ref dm))
            {
                return -99;
            }
            dm.dmDisplayFrequency = targetHz;
            dm.dmFields = DM_PELSWIDTH | DM_PELSHEIGHT | DM_BITSPERPEL | DM_DISPLAYFREQUENCY;

            int testRes = ChangeDisplaySettingsExW(deviceName, ref dm, IntPtr.Zero, CDS_TEST, IntPtr.Zero);
            if (testRes != DISP_CHANGE_SUCCESSFUL && testRes != DISP_CHANGE_RESTART)
            {
                return testRes;
            }
            return ChangeDisplaySettingsExW(deviceName, ref dm, IntPtr.Zero, CDS_UPDATEREGISTRY, IntPtr.Zero);
        }

        public static int Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            if (args.Length == 0 || string.Equals(args[0], "list", StringComparison.OrdinalIgnoreCase))
            {
                var items = ListDisplays();
                var sb = new StringBuilder();
                sb.Append('[');
                for (int i = 0; i < items.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    var d = items[i];
                    sb.Append('{');
                    sb.Append("\\"device\\":\\"").Append(EscapeJson(d.device)).Append("\\",");
                    sb.Append("\\"adapter\\":\\"").Append(EscapeJson(d.adapter)).Append("\\",");
                    sb.Append("\\"monitorName\\":\\"").Append(EscapeJson(d.monitorName)).Append("\\",");
                    sb.Append("\\"width\\":").Append(d.width).Append(',');
                    sb.Append("\\"height\\":").Append(d.height).Append(',');
                    sb.Append("\\"currentHz\\":").Append(d.currentHz).Append(',');
                    sb.Append("\\"maxHz\\":").Append(d.maxHz).Append(',');
                    sb.Append("\\"primary\\":").Append(d.primary ? "true" : "false");
                    sb.Append('}');
                }
                sb.Append(']');
                Console.WriteLine(sb.ToString());
                return 0;
            }

            if (string.Equals(args[0], "set-max", StringComparison.OrdinalIgnoreCase) && args.Length >= 3)
            {
                string dev = args[1];
                int hz;
                if (!int.TryParse(args[2], out hz) || hz <= 1 || hz > 1000)
                {
                    Console.WriteLine("{\\"code\\":-98}");
                    return 1;
                }
                int code = SetRefreshRate(dev, hz);
                Console.WriteLine("{\\"code\\":" + code + "}");
                return (code == DISP_CHANGE_SUCCESSFUL || code == DISP_CHANGE_RESTART) ? 0 : 1;
            }

            Console.Error.WriteLine("Usage: pulse_display_helper_v1.exe list | set-max <device> <hz>");
            return 2;
        }
    }
}
`;

const SOURCE_HASH = crypto
  .createHash('sha256')
  .update(CSHARP_SOURCE, 'utf8')
  .digest('hex');

let compilePromise = null;

function getBinaryPath() {
  return path.join(winutil.getDataDir(), BINARY_NAME);
}

function getBinaryHashPath() {
  return path.join(winutil.getDataDir(), BINARY_HASH_NAME);
}

function findCscPath() {
  const windir = process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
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
 * Compila o utilitário nativo pulse_display_helper_v1.exe uma única vez em %LOCALAPPDATA%\PulseControl.
 * @returns {Promise<string|null>}
 */
async function ensureDisplayBinary() {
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
        return null;
      }

      const dataDir = winutil.getDataDir();
      const srcPath = path.join(dataDir, `pulse_display_helper_v1_${process.pid}.cs`);
      const tmpExePath = path.join(dataDir, `pulse_display_helper_v1_${process.pid}.tmp.exe`);

      try {
        fs.writeFileSync(srcPath, '\uFEFF' + CSHARP_SOURCE, 'utf8');
        const res = await winutil.runCommand(
          cscPath,
          ['/nologo', '/optimize+', '/target:exe', `/out:${tmpExePath}`, srcPath],
          { timeoutMs: 20000 }
        );

        if (res.code !== 0 || !fs.existsSync(tmpExePath)) {
          return null;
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

      return fs.existsSync(binPath) ? binPath : null;
    } catch (_) {
      return null;
    } finally {
      compilePromise = null;
    }
  })();

  return compilePromise;
}

function normalizeDisplayRow(d, idx = 0) {
  const width = Number(d && d.width) || 0;
  const height = Number(d && d.height) || 0;
  const currentHz = Number(d && d.currentHz) || 0;
  const maxHz = Math.max(currentHz, Number(d && d.maxHz) || 0);
  // Evita falso positivo em monitores 60 Hz reportados como 59 Hz (59,94 Hz) pelo Windows
  const needsUpgrade = maxHz > currentHz && (maxHz - currentHz) >= 2;
  const adapterBase = (d && d.adapter) ? String(d.adapter).trim() : 'Adaptador de vídeo';
  const monitorName = (d && d.monitorName) ? String(d.monitorName).trim() : '';
  const isGenericMon = !monitorName || GENERIC_MONITOR_RE.test(monitorName);
  const adapter = !isGenericMon
    ? `${monitorName} (${adapterBase})`
    : adapterBase;

  return {
    device: (d && d.device) ? String(d.device) : `\\\\.\\DISPLAY${idx + 1}`,
    adapter,
    name: !isGenericMon ? monitorName : adapterBase,
    width,
    height,
    currentHz,
    maxHz,
    primary: Boolean(d && d.primary),
    needsUpgrade,
  };
}

/**
 * Enumera monitores conectados com resolução atual, taxa de atualização atual e máxima suportada.
 * Usa binário nativo C# compilado uma única vez (< 20ms) com fallback seguro via CIM.
 * @returns {Promise<Array<{ device: string, adapter: string, name: string, width: number, height: number, currentHz: number, maxHz: number, primary: boolean, needsUpgrade: boolean }>>}
 */
async function listDisplays() {
  try {
    const binPath = await ensureDisplayBinary();
    if (binPath) {
      const res = await winutil.runCommand(binPath, ['list'], { timeoutMs: 5000 });
      if (res && res.code === 0 && res.stdout) {
        const parsed = JSON.parse(res.stdout.trim());
        const arr = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : []);
        if (arr.length > 0) {
          return arr.map((item, idx) => normalizeDisplayRow(item, idx));
        }
      }
    }
  } catch {
    // Fallback via CIM abaixo
  }

  // Fallback seguro usando Win32_VideoController caso csc.exe não esteja disponível
  try {
    const fallbackScript = `
$gpus = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.CurrentHorizontalResolution -gt 0 }
$idx = 1
$out = foreach ($g in $gpus) {
  [pscustomobject]@{
    device = "\\\\.\\DISPLAY$idx"
    adapter = if ($g.Name) { $g.Name } else { "Adaptador de vídeo" }
    monitorName = ""
    width = [int]$g.CurrentHorizontalResolution
    height = [int]$g.CurrentVerticalResolution
    currentHz = [int]$g.CurrentRefreshRate
    maxHz = [int]$g.MaxRefreshRate
    primary = ($idx -eq 1)
  }
  $idx++
}
@($out) | ConvertTo-Json -Depth 3 -Compress
`;
    const raw = await winutil.runPowerShellJson(fallbackScript, { timeoutMs: 10000 });
    const arr = Array.isArray(raw) ? raw : (raw ? [raw] : []);
    return arr.map((item, idx) => normalizeDisplayRow(item, idx));
  } catch {
    return [];
  }
}

/**
 * Aplica a taxa de atualização máxima suportada na resolução atual para monitores que estão abaixo do máximo.
 * @param {{ dryRun?: boolean, onLog?: (msg: string) => void }} [opts]
 * @returns {Promise<{ ok: boolean, changed: Array<{ device: string, fromHz: number, toHz: number }> }>}
 */
async function setMaxRefreshRates(opts = {}) {
  const dryRun = Boolean(opts.dryRun);
  const log = typeof opts.onLog === 'function' ? opts.onLog : () => {};

  const displays = await listDisplays();
  if (!displays.length) {
    log('Nenhum monitor ativo detectado para ajustar.');
    return { ok: false, changed: [] };
  }

  const targets = displays.filter((d) => d.needsUpgrade && d.maxHz > d.currentHz);
  if (!targets.length) {
    log('Todos os monitores já estão operando na taxa de atualização máxima suportada.');
    return { ok: true, changed: [] };
  }

  if (dryRun) {
    const simulated = targets.map((d) => {
      log(`[Simulação] ${d.device} (${d.width}x${d.height}): alteraria de ${d.currentHz} Hz para ${d.maxHz} Hz.`);
      return { device: d.device, fromHz: d.currentHz, toHz: d.maxHz };
    });
    return { ok: true, changed: simulated };
  }

  const binPath = await ensureDisplayBinary();
  if (!binPath) {
    log('Compilador nativo indisponível para alterar taxa de atualização automaticamente.');
    return { ok: false, changed: [] };
  }

  const changed = [];
  let allOk = true;

  for (const d of targets) {
    if (!/^\\\\\.\\DISPLAY\d+$/i.test(d.device)) {
      log(`Dispositivo ignorado por formato inesperado: ${d.device}`);
      continue;
    }
    const targetHz = Math.floor(d.maxHz);
    try {
      log(`Ajustando ${d.device} (${d.width}x${d.height}) de ${d.currentHz} Hz para ${targetHz} Hz...`);
      const res = await winutil.runCommand(binPath, ['set-max', d.device, String(targetHz)], { timeoutMs: 8000 });
      let code = -1;
      if (res && res.stdout) {
        try {
          const parsed = JSON.parse(res.stdout.trim());
          if (parsed && typeof parsed.code === 'number') code = parsed.code;
        } catch (_) {
          // ignora parse
        }
      }
      if (code === 0 || code === 1) {
        changed.push({ device: d.device, fromHz: d.currentHz, toHz: targetHz });
        log(`${d.device}: taxa atualizada para ${targetHz} Hz${code === 1 ? ' (pode exigir reinício)' : ''}.`);
      } else {
        allOk = false;
        log(`Não foi possível alterar ${d.device} para ${targetHz} Hz (código Windows: ${code}).`);
      }
    } catch (err) {
      allOk = false;
      log(`Erro ao ajustar ${d.device}: ${err.message || err}`);
    }
  }

  return { ok: allOk || changed.length > 0, changed };
}

module.exports = {
  listDisplays,
  setMaxRefreshRates,
};
