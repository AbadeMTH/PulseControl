'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const winutil = require('./winutil');

const HELPER_EXE_NAME = 'pulse_rawmouse_v2.exe';
const HELPER_HASH_NAME = 'pulse_rawmouse_v2.sha256';
const HELPER_SRC_NAME = 'pulse_rawmouse_v2.cs';

const LEGACY_FILES = [
  'pulse_rawmouse_v1.exe',
  'pulse_rawmouse_v1.sha256',
  'pulse_rawmouse_v1.cs',
];

const WINDIR = process.env.WINDIR || 'C:\\Windows';
const CSC_CANDIDATES = [
  path.join(WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
  path.join(WINDIR, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
];

const CSHARP_SOURCE = `using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace PulseControl.RawMouse
{
    internal static class NativeMethods
    {
        public const int WM_INPUT = 0x00FF;
        public const int WM_APP_QUIT = 0x8001;
        public const uint RID_INPUT = 0x10000003;
        public const uint RIM_TYPEMOUSE = 0;
        public const uint RIDEV_INPUTSINK = 0x00000100;
        public const int SW_SHOW = 5;

        [StructLayout(LayoutKind.Sequential)]
        public struct RAWINPUTDEVICE
        {
            public ushort usUsagePage;
            public ushort usUsage;
            public uint dwFlags;
            public IntPtr hwndTarget;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct RAWINPUTHEADER
        {
            public uint dwType;
            public uint dwSize;
            public IntPtr hDevice;
            public IntPtr wParam;
        }

        [DllImport("user32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool RegisterRawInputDevices(
            [MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 1)] RAWINPUTDEVICE[] pRawInputDevices,
            uint uiNumDevices,
            uint cbSize);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint GetRawInputData(
            IntPtr hRawInput,
            uint uiCommand,
            IntPtr pData,
            ref uint pcbSize,
            uint cbSizeHeader);

        [DllImport("user32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool PostMessage(
            IntPtr hWnd,
            int msg,
            IntPtr wParam,
            IntPtr lParam);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetProcessDPIAware();
    }

    internal sealed class RawMouseCaptureForm : Form
    {
        private const int RING_SIZE = 16384;
        private const int RING_MASK = RING_SIZE - 1;
        private const int RAW_BUF_SIZE = 256;

        private readonly long[] _ring = new long[RING_SIZE];
        private int _ringHead;
        private int _ringCount;
        private long _lastMoveTs;

        private readonly long[] _windowBuf = new long[RING_SIZE];
        private readonly double[] _deltaBuf = new double[RING_SIZE];

        private readonly double _freq = Stopwatch.Frequency;
        private readonly long _windowTicks;
        private readonly long _activeTicks;
        private readonly uint _headerSize;

        private IntPtr _rawBuf;
        private int _maxHz;
        private double _avgHzSum;
        private int _avgHzCount;
        private bool _armed;
        private bool _exiting;
        private bool _deactivatedEmitted;
        private bool _rawRegistered;
        private bool _inputSinkFallback;

        public RawMouseCaptureForm(Rectangle initialBounds)
        {
            _windowTicks = (long)(_freq * 0.25);
            _activeTicks = (long)(_freq * 0.20);
            _headerSize = (uint)Marshal.SizeOf(typeof(NativeMethods.RAWINPUTHEADER));
            _rawBuf = Marshal.AllocHGlobal(RAW_BUF_SIZE);

            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            Opacity = 0.01;
            BackColor = Color.Black;
            StartPosition = FormStartPosition.Manual;
            Cursor = Cursors.Cross;
            KeyPreview = true;
            Bounds = initialBounds;
            Text = "PulseControlRawMouseV2";
        }

        public void RequestQuit()
        {
            _exiting = true;
            if (IsHandleCreated)
            {
                NativeMethods.PostMessage(Handle, NativeMethods.WM_APP_QUIT, IntPtr.Zero, IntPtr.Zero);
            }
        }

        public void UpdateCaptureBounds(int x, int y, int width, int height)
        {
            int w = Math.Max(32, width);
            int h = Math.Max(32, height);
            Bounds = new Rectangle(x, y, w, h);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            if (!_rawRegistered)
            {
                var rid = new NativeMethods.RAWINPUTDEVICE[1];
                rid[0].usUsagePage = 0x01; // Generic Desktop Controls
                rid[0].usUsage = 0x02;     // Mouse
                rid[0].dwFlags = 0;        // Foreground raw input (ZERO Windows 11 125 Hz throttling)
                rid[0].hwndTarget = Handle;

                if (!NativeMethods.RegisterRawInputDevices(rid, 1, (uint)Marshal.SizeOf(typeof(NativeMethods.RAWINPUTDEVICE))))
                {
                    int err = Marshal.GetLastWin32Error();
                    throw new InvalidOperationException("RegisterRawInputDevices failed with Win32 error " + err);
                }
                _rawRegistered = true;
            }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            NativeMethods.ShowWindow(Handle, NativeMethods.SW_SHOW);
            Activate();
            if (!NativeMethods.SetForegroundWindow(Handle))
            {
                var rid = new NativeMethods.RAWINPUTDEVICE[1];
                rid[0].usUsagePage = 0x01;
                rid[0].usUsage = 0x02;
                rid[0].dwFlags = NativeMethods.RIDEV_INPUTSINK;
                rid[0].hwndTarget = Handle;
                if (NativeMethods.RegisterRawInputDevices(rid, 1, (uint)Marshal.SizeOf(typeof(NativeMethods.RAWINPUTDEVICE))))
                {
                    _inputSinkFallback = true;
                }
            }
            _armed = true;
        }

        protected override void OnKeyDown(KeyEventArgs e)
        {
            base.OnKeyDown(e);
            if (e.KeyCode == Keys.Escape)
            {
                e.Handled = true;
                ExitWithDeactivated();
            }
        }

        protected override void OnDeactivate(EventArgs e)
        {
            base.OnDeactivate(e);
            if (_armed && !_exiting && !_inputSinkFallback)
            {
                ExitWithDeactivated();
            }
        }

        private void ExitWithDeactivated()
        {
            if (_exiting) return;
            _exiting = true;
            if (!_deactivatedEmitted)
            {
                _deactivatedEmitted = true;
                int avgHz = _avgHzCount > 0 ? (int)Math.Round(_avgHzSum / _avgHzCount) : 0;
                string line = string.Format(
                    CultureInfo.InvariantCulture,
                    "{{\\"deactivated\\":true,\\"hz\\":0,\\"maxHz\\":{0},\\"avgHz\\":{1},\\"intervalMs\\":0,\\"samples\\":0,\\"active\\":false}}",
                    _maxHz,
                    avgHz
                );
                try
                {
                    Console.Out.WriteLine(line);
                    Console.Out.Flush();
                }
                catch { }
            }
            Application.ExitThread();
        }

        public void ResetStats()
        {
            _ringHead = 0;
            _ringCount = 0;
            _lastMoveTs = 0;
            _maxHz = 0;
            _avgHzSum = 0;
            _avgHzCount = 0;
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == NativeMethods.WM_INPUT)
            {
                HandleRawInput(m.LParam);
                return;
            }
            if (m.Msg == NativeMethods.WM_APP_QUIT)
            {
                _exiting = true;
                Application.ExitThread();
                return;
            }
            base.WndProc(ref m);
        }

        private void HandleRawInput(IntPtr hRawInput)
        {
            if (_rawBuf == IntPtr.Zero) return;

            uint size = RAW_BUF_SIZE;
            uint res = NativeMethods.GetRawInputData(hRawInput, NativeMethods.RID_INPUT, _rawBuf, ref size, _headerSize);
            if (res == unchecked((uint)-1) || res < _headerSize + 20)
            {
                return;
            }

            uint dwType = unchecked((uint)Marshal.ReadInt32(_rawBuf, 0));
            if (dwType != NativeMethods.RIM_TYPEMOUSE)
            {
                return;
            }

            int baseOffset = (int)_headerSize;
            int lLastX = Marshal.ReadInt32(_rawBuf, baseOffset + 12);
            int lLastY = Marshal.ReadInt32(_rawBuf, baseOffset + 16);

            if (lLastX == 0 && lLastY == 0)
            {
                return;
            }

            long ts = Stopwatch.GetTimestamp();
            _ring[_ringHead] = ts;
            _ringHead = (_ringHead + 1) & RING_MASK;
            if (_ringCount < RING_SIZE)
            {
                _ringCount++;
            }
            _lastMoveTs = ts;
        }

        public void EmitTick()
        {
            if (_exiting) return;

            long nowTs = Stopwatch.GetTimestamp();
            long cutoff = nowTs - _windowTicks;
            bool active = _lastMoveTs > 0 && (nowTs - _lastMoveTs) <= _activeTicks;

            int count = 0;
            int oldestIdx = (_ringHead - _ringCount + RING_SIZE) & RING_MASK;
            for (int i = 0; i < _ringCount; i++)
            {
                long ts = _ring[(oldestIdx + i) & RING_MASK];
                if (ts >= cutoff)
                {
                    _windowBuf[count++] = ts;
                }
            }

            int hz = 0;
            double intervalMs = 0.0;

            if (count >= 15)
            {
                long firstTs = _windowBuf[0];
                long lastTs = _windowBuf[count - 1];
                double spanSec = (lastTs - firstTs) / _freq;
                if (spanSec > 0.005)
                {
                    double rawHz = (count - 1) / spanSec;
                    hz = (int)Math.Round(rawHz);
                }

                int dCount = 0;
                for (int i = 1; i < count; i++)
                {
                    long diff = _windowBuf[i] - _windowBuf[i - 1];
                    if (diff > 0)
                    {
                        _deltaBuf[dCount++] = (diff * 1000.0) / _freq;
                    }
                }

                if (dCount > 0)
                {
                    Array.Sort(_deltaBuf, 0, dCount);
                    intervalMs = _deltaBuf[dCount / 2];
                }
                else if (hz > 0)
                {
                    intervalMs = 1000.0 / hz;
                }

                if (hz > 0)
                {
                    if (hz > _maxHz) _maxHz = hz;
                    _avgHzSum += hz;
                    _avgHzCount++;
                }
            }
            else if (count >= 2 && active)
            {
                long firstTs = _windowBuf[0];
                long lastTs = _windowBuf[count - 1];
                double spanSec = (lastTs - firstTs) / _freq;
                if (spanSec > 0.005)
                {
                    double rawHz = (count - 1) / spanSec;
                    if (rawHz <= 10000.0)
                    {
                        hz = (int)Math.Round(rawHz);
                        intervalMs = 1000.0 / rawHz;
                    }
                }
            }

            int avgHz = _avgHzCount > 0 ? (int)Math.Round(_avgHzSum / _avgHzCount) : 0;

            string line = string.Format(
                CultureInfo.InvariantCulture,
                "{{\\"hz\\":{0},\\"maxHz\\":{1},\\"avgHz\\":{2},\\"intervalMs\\":{3:0.###},\\"samples\\":{4},\\"active\\":{5}}}",
                hz,
                _maxHz,
                avgHz,
                intervalMs,
                count,
                active ? "true" : "false"
            );

            try
            {
                Console.Out.WriteLine(line);
                Console.Out.Flush();
            }
            catch
            {
                _exiting = true;
                Application.ExitThread();
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (_rawBuf != IntPtr.Zero)
            {
                Marshal.FreeHGlobal(_rawBuf);
                _rawBuf = IntPtr.Zero;
            }
            base.Dispose(disposing);
        }
    }

    internal static class Program
    {
        private static Rectangle ParseInitialBounds(string[] args)
        {
            if (args != null && args.Length >= 4)
            {
                int x, y, w, h;
                if (int.TryParse(args[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out x) &&
                    int.TryParse(args[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out y) &&
                    int.TryParse(args[2], NumberStyles.Integer, CultureInfo.InvariantCulture, out w) &&
                    int.TryParse(args[3], NumberStyles.Integer, CultureInfo.InvariantCulture, out h) &&
                    w > 0 && h > 0)
                {
                    return new Rectangle(x, y, Math.Max(32, w), Math.Max(32, h));
                }
            }

            Rectangle screen = Screen.PrimaryScreen != null
                ? Screen.PrimaryScreen.WorkingArea
                : new Rectangle(0, 0, 1920, 1080);
            int size = 320;
            int cx = screen.Left + (screen.Width - size) / 2;
            int cy = screen.Top + (screen.Height - size) / 2;
            return new Rectangle(cx, cy, size, size);
        }

        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                try { NativeMethods.SetProcessDPIAware(); } catch { }
                Rectangle initialBounds = ParseInitialBounds(args);
                using (var form = new RawMouseCaptureForm(initialBounds))
                using (var timer = new System.Windows.Forms.Timer())
                {
                    // Garante criação do handle antes de iniciar a thread de stdin
                    IntPtr hwnd = form.Handle;
                    int resetRequested = 0;

                    timer.Interval = 100;
                    timer.Tick += delegate
                    {
                        if (Interlocked.Exchange(ref resetRequested, 0) != 0)
                        {
                            form.ResetStats();
                        }
                        form.EmitTick();
                    };
                    timer.Start();

                    var stdinThread = new Thread(new ThreadStart(delegate
                    {
                        try
                        {
                            string line;
                            while ((line = Console.In.ReadLine()) != null)
                            {
                                string cmd = line.Trim();
                                if (cmd.Length == 0) continue;

                                string lower = cmd.ToLowerInvariant();
                                if (lower == "quit" || lower == "exit")
                                {
                                    break;
                                }
                                if (lower == "reset")
                                {
                                    Interlocked.Exchange(ref resetRequested, 1);
                                    continue;
                                }
                                if (lower.StartsWith("bounds "))
                                {
                                    string[] parts = cmd.Split(new[] { ' ', '\\t' }, StringSplitOptions.RemoveEmptyEntries);
                                    int bx, by, bw, bh;
                                    if (parts.Length >= 5 &&
                                        int.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out bx) &&
                                        int.TryParse(parts[2], NumberStyles.Integer, CultureInfo.InvariantCulture, out by) &&
                                        int.TryParse(parts[3], NumberStyles.Integer, CultureInfo.InvariantCulture, out bw) &&
                                        int.TryParse(parts[4], NumberStyles.Integer, CultureInfo.InvariantCulture, out bh) &&
                                        bw > 0 && bh > 0)
                                    {
                                        try
                                        {
                                            if (form.IsHandleCreated && !form.IsDisposed)
                                            {
                                                form.BeginInvoke((MethodInvoker)delegate
                                                {
                                                    if (!form.IsDisposed)
                                                    {
                                                        form.UpdateCaptureBounds(bx, by, bw, bh);
                                                    }
                                                });
                                            }
                                        }
                                        catch { }
                                    }
                                }
                            }
                        }
                        catch
                        {
                            // EOF ou pipe fechado
                        }
                        finally
                        {
                            form.RequestQuit();
                            NativeMethods.PostMessage(hwnd, NativeMethods.WM_APP_QUIT, IntPtr.Zero, IntPtr.Zero);
                        }
                    }));
                    stdinThread.IsBackground = true;
                    stdinThread.Start();

                    Application.Run(form);
                    timer.Stop();
                }
                return 0;
            }
            catch (Exception ex)
            {
                try
                {
                    Console.Error.WriteLine(ex.Message);
                    Console.Error.Flush();
                }
                catch { }
                return 1;
            }
        }
    }
}
`;

const SOURCE_HASH = crypto.createHash('sha256').update(CSHARP_SOURCE, 'utf8').digest('hex');

// --- Estado do módulo ---

let childProc = null;
let activeOnTick = null;
let stdoutBuffer = '';
let compilePromise = null;
let sessionToken = 0;

function getExePath() {
  return path.join(winutil.getDataDir(), HELPER_EXE_NAME);
}

function getHashPath() {
  return path.join(winutil.getDataDir(), HELPER_HASH_NAME);
}

function getSourceHash() {
  return SOURCE_HASH;
}

function cleanupLegacyFiles() {
  try {
    const dataDir = winutil.getDataDir();
    for (const name of LEGACY_FILES) {
      const p = path.join(dataDir, name);
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch (_) {}
      }
    }
  } catch (_) {}
}

function findCscPath() {
  for (const candidate of CSC_CANDIDATES) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Compila o helper C# Win32 Raw Input Foreground uma única vez em %LOCALAPPDATA%\PulseControl\pulse_rawmouse_v2.exe.
 * @returns {Promise<string>} Caminho absoluto do executável compilado.
 */
function ensureCompiled() {
  if (compilePromise) return compilePromise;

  compilePromise = new Promise((resolve, reject) => {
    cleanupLegacyFiles();

    const exePath = getExePath();
    const hashPath = getHashPath();
    const expectedHash = getSourceHash();

    try {
      if (fs.existsSync(exePath) && fs.existsSync(hashPath)) {
        const storedHash = fs.readFileSync(hashPath, 'utf8').trim();
        if (storedHash === expectedHash) {
          resolve(exePath);
          return;
        }
      }
    } catch (_) {
      // Recompila se falhar leitura do hash
    }

    const cscPath = findCscPath();
    if (!cscPath) {
      reject(new Error('Compilador .NET Framework (csc.exe) não encontrado neste sistema.'));
      return;
    }

    const dataDir = winutil.getDataDir();
    const srcPath = path.join(dataDir, `pulse_rawmouse_v2_${process.pid}.cs`);
    const tmpExePath = path.join(dataDir, `${HELPER_EXE_NAME}.${process.pid}.tmp`);

    try {
      fs.writeFileSync(srcPath, '\uFEFF' + CSHARP_SOURCE, 'utf8');
    } catch (err) {
      reject(new Error(`Falha ao gravar código-fonte do helper Raw Mouse: ${err.message}`));
      return;
    }

    const args = [
      '/nologo',
      '/optimize+',
      '/target:winexe',
      '/r:System.dll',
      '/r:System.Drawing.dll',
      '/r:System.Windows.Forms.dll',
      `/out:${tmpExePath}`,
      srcPath,
    ];

    execFile(cscPath, args, { timeout: 25000, windowsHide: true }, (err, stdout, stderr) => {
      try {
        if (fs.existsSync(srcPath)) fs.unlinkSync(srcPath);
      } catch (_) {}

      if (err) {
        try {
          if (fs.existsSync(tmpExePath)) fs.unlinkSync(tmpExePath);
        } catch (_) {}
        const detail = String(stderr || stdout || err.message || '').trim();
        reject(new Error(`Falha ao compilar helper Raw Mouse: ${detail}`));
        return;
      }

      try {
        try {
          if (fs.existsSync(exePath)) {
            fs.unlinkSync(exePath);
          }
          fs.renameSync(tmpExePath, exePath);
        } catch (_) {
          fs.copyFileSync(tmpExePath, exePath);
          try {
            if (fs.existsSync(tmpExePath)) fs.unlinkSync(tmpExePath);
          } catch (_) {}
        }
        fs.writeFileSync(hashPath, expectedHash, 'utf8');
        resolve(exePath);
      } catch (moveErr) {
        try {
          if (fs.existsSync(tmpExePath)) fs.unlinkSync(tmpExePath);
        } catch (_) {}
        reject(new Error(`Falha ao finalizar executável Raw Mouse: ${moveErr.message}`));
      }
    });
  }).finally(() => {
    compilePromise = null;
  });

  return compilePromise;
}

/**
 * Retorna true se o processo helper de Raw Input estiver ativo.
 * @returns {boolean}
 */
function isRunning() {
  return Boolean(childProc && !childProc.killed && childProc.exitCode === null);
}

function stopExistingProcessAsync() {
  const proc = childProc;
  activeOnTick = null;
  stdoutBuffer = '';
  childProc = null;

  if (!proc || proc.killed || proc.exitCode !== null) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };

    proc.once('exit', finish);

    try {
      if (proc.stdin && !proc.stdin.destroyed && proc.stdin.writable) {
        proc.stdin.write('quit\n');
        proc.stdin.end();
      }
    } catch (_) {}

    const timer = setTimeout(() => {
      if (!proc.killed && proc.exitCode === null) {
        try {
          proc.kill();
        } catch (_) {}
      }
      finish();
    }, 350);
    if (timer.unref) timer.unref();
  });
}

function parseBounds(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const x = Math.round(Number(raw.x));
  const y = Math.round(Number(raw.y));
  const width = Math.round(Number(raw.width));
  const height = Math.round(Number(raw.height));
  if (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0
  ) {
    return { x, y, width, height };
  }
  return null;
}

/**
 * Inicia a captura de polling rate real do mouse via Win32 Raw Input em primeiro plano (sem throttle de 125 Hz do Win11).
 * @param {((data: { hz: number, maxHz: number, avgHz: number, intervalMs: number, samples: number, active: boolean, deactivated?: boolean }) => void) | { onTick?: Function, bounds?: { x: number, y: number, width: number, height: number } }} optsOrCb
 * @returns {Promise<{ ok: boolean, running: boolean, exePath?: string, error?: string }>}
 */
async function startRawMouse(optsOrCb) {
  const myToken = ++sessionToken;
  const cb =
    typeof optsOrCb === 'function'
      ? optsOrCb
      : optsOrCb && typeof optsOrCb.onTick === 'function'
        ? optsOrCb.onTick
        : null;
  const bounds =
    optsOrCb && typeof optsOrCb === 'object' ? parseBounds(optsOrCb.bounds) : null;

  // Se já estiver rodando, encerra a instância anterior de forma limpa antes de reiniciar com os novos bounds
  if (isRunning()) {
    await stopExistingProcessAsync();
    if (myToken !== sessionToken) {
      return { ok: false, running: false, cancelled: true };
    }
  }

  activeOnTick = cb;

  let exePath;
  try {
    exePath = await ensureCompiled();
  } catch (err) {
    return { ok: false, running: false, error: err.message };
  }

  if (myToken !== sessionToken) {
    return { ok: false, running: false, cancelled: true };
  }

  if (isRunning()) {
    await stopExistingProcessAsync();
    if (myToken !== sessionToken) {
      return { ok: false, running: false, cancelled: true };
    }
    activeOnTick = cb;
  }

  const spawnArgs = bounds
    ? [String(bounds.x), String(bounds.y), String(bounds.width), String(bounds.height)]
    : [];

  return new Promise((resolve) => {
    let settled = false;
    stdoutBuffer = '';

    let proc;
    try {
      proc = spawn(exePath, spawnArgs, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: false,
      });
    } catch (err) {
      resolve({ ok: false, running: false, error: `Falha ao iniciar helper Raw Mouse: ${err.message}` });
      return;
    }

    childProc = proc;

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk;
      let idx;
      while ((idx = stdoutBuffer.indexOf('\n')) !== -1) {
        const line = stdoutBuffer.slice(0, idx).trim();
        stdoutBuffer = stdoutBuffer.slice(idx + 1);
        if (!line) continue;
        try {
          const parsed = JSON.parse(line);
          if (typeof activeOnTick === 'function') {
            activeOnTick(parsed);
          }
        } catch (_) {
          // Ignora linha malformada
        }
      }
    });

    let stderrText = '';
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      if (stderrText.length < 1024) {
        stderrText += chunk;
      }
    });

    proc.on('error', (err) => {
      if (childProc === proc) {
        childProc = null;
      }
      if (!settled) {
        settled = true;
        resolve({ ok: false, running: false, error: err.message });
      }
    });

    proc.on('exit', (code) => {
      if (childProc === proc) {
        childProc = null;
      }
      if (!settled) {
        settled = true;
        const msg = stderrText.trim() || `Helper Raw Mouse encerrou inesperadamente (código ${code}).`;
        resolve({ ok: false, running: false, error: msg });
      }
    });

    // Confirma que o processo permaneceu vivo após exibir a janela de captura em primeiro plano
    const readyTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ ok: true, running: isRunning(), exePath });
      }
    }, 150);
    if (readyTimer.unref) readyTimer.unref();
  });
}

/**
 * Zera as estatísticas acumuladas (maxHz / avgHz) do helper em execução.
 */
function resetRawMouseStats() {
  if (!isRunning()) return false;
  try {
    childProc.stdin.write('reset\n');
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Encerra o processo helper de Raw Input de forma limpa, garantindo 0 processos órfãos.
 */
function stopRawMouse() {
  sessionToken += 1;
  activeOnTick = null;
  stdoutBuffer = '';

  const proc = childProc;
  childProc = null;

  if (!proc) return;

  try {
    if (proc.stdin && !proc.stdin.destroyed && proc.stdin.writable) {
      proc.stdin.write('quit\n');
      proc.stdin.end();
    }
  } catch (_) {
    // Ignora se o pipe já estiver fechado
  }

  if (!proc.killed && proc.exitCode === null) {
    const killTimer = setTimeout(() => {
      if (!proc.killed && proc.exitCode === null) {
        try {
          proc.kill();
        } catch (_) {}
      }
    }, 350);
    if (killTimer.unref) killTimer.unref();
  }
}

process.on('exit', () => {
  const proc = childProc;
  childProc = null;
  if (proc && !proc.killed && proc.exitCode === null) {
    try {
      proc.kill();
    } catch (_) {}
  }
});

module.exports = {
  startRawMouse,
  stopRawMouse,
  isRunning,
  resetRawMouseStats,
  ensureCompiled,
  getExePath,
};
