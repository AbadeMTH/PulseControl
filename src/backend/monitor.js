'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const winutil = require('./winutil');

// --- Helpers numéricos ---

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function round1(val) {
  return Math.round(val * 10) / 10;
}

function parseFinite(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

// --- CPU % via delta de os.cpus() ---

function readCpuTotals() {
  const cpus = os.cpus() || [];
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    const t = c.times || {};
    const cIdle = Number(t.idle) || 0;
    const cTotal =
      cIdle +
      (Number(t.user) || 0) +
      (Number(t.nice) || 0) +
      (Number(t.sys) || 0) +
      (Number(t.irq) || 0);
    idle += cIdle;
    total += cTotal;
  }
  return { idle, total };
}

let prevCpu = readCpuTotals();
let lastCpuPercent = 0;

function computeCpuPercent() {
  const curr = readCpuTotals();
  const idleDelta = curr.idle - prevCpu.idle;
  const totalDelta = curr.total - prevCpu.total;
  prevCpu = curr;

  if (totalDelta <= 0) {
    return lastCpuPercent;
  }
  const busy = clamp(1 - idleDelta / totalDelta, 0, 1);
  lastCpuPercent = round1(busy * 100);
  return lastCpuPercent;
}

// --- Cache de sensores (Zero PowerShell, Zero WMI, < 15 ms por amostra) ---

const SENSOR_INTERVAL_MS = 2800;
const PAUSE_SHUTDOWN_MS = 15000;
const AUTO_IDLE_SHUTDOWN_MS = 30000;
const SAMPLE_TIMEOUT_MS = 4000;
const HELPER_RETRY_BACKOFF_MS = 10000;

let paused = false;
let sensorInFlight = false;
let lastSensorQueryAt = 0;
let pauseShutdownTimer = null;
let autoIdleTimer = null;

let prevNetCounters = null; // { rx, tx, ts }

const cached = {
  cpuTempC: null,
  cpuTempSource: null,
  gpuPercent: null,
  gpuTempC: null,
  gpuTempSource: null,
  gpuVramUsedBytes: null,
  gpuVramTotalBytes: null,
  gpuFanRpm: null,
  gpuPowerW: null,
  diskPercent: null,
  netRxBps: 0,
  netTxBps: 0,
};

// --- Fallback nvidia-smi (usado APENAS se D3DKMT não retornar temperatura da GPU) ---

const NVIDIA_SMI_CANDIDATES = [
  'C:\\Windows\\System32\\nvidia-smi.exe',
  'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe',
  'nvidia-smi',
];

const NVIDIA_SMI_COOLDOWN_MS = 15000;
const NVIDIA_SMI_FAIL_BACKOFF_MS = 60000;

let resolvedNvidiaSmi = undefined; // undefined = não verificado, string = caminho válido, false = ausente
let nvidiaSmiNextQueryAt = 0;
let lastNvidiaSmiResult = null;

function execNvidiaSmi(exePath) {
  return new Promise((resolve) => {
    execFile(
      exePath,
      [
        '--query-gpu=temperature.gpu,utilization.gpu,memory.used,memory.total,power.draw,fan.speed',
        '--format=csv,noheader,nounits',
      ],
      { timeout: 2500, windowsHide: true },
      (err, stdout) => {
        if (err) {
          resolve({ ok: false, enoent: err.code === 'ENOENT' });
          return;
        }
        resolve({ ok: true, stdout: String(stdout || '') });
      }
    );
  });
}

function parseNvidiaSmiOutput(stdout) {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let best = null;
  for (const line of lines) {
    const parts = line.split(',').map((p) => p.trim());
    if (parts.length < 4) continue;

    const rawTemp = parseFinite(parts[0]);
    const rawUtil = parseFinite(parts[1]);
    const rawMemUsedMiB = parseFinite(parts[2]);
    const rawMemTotalMiB = parseFinite(parts[3]);
    const rawPowerW = parts.length >= 5 ? parseFinite(parts[4]) : null;

    const tempC = rawTemp !== null && rawTemp >= 10 && rawTemp <= 125 ? round1(rawTemp) : null;
    const gpuPercent = rawUtil !== null ? round1(clamp(rawUtil, 0, 100)) : null;
    const vramUsedBytes =
      rawMemUsedMiB !== null && rawMemUsedMiB >= 0
        ? Math.round(rawMemUsedMiB * 1024 * 1024)
        : null;
    const vramTotalBytes =
      rawMemTotalMiB !== null && rawMemTotalMiB > 0
        ? Math.round(rawMemTotalMiB * 1024 * 1024)
        : null;
    const powerW = rawPowerW !== null && rawPowerW > 0 ? round1(rawPowerW) : null;

    const candidate = {
      tempC,
      gpuPercent,
      vramUsedBytes,
      vramTotalBytes,
      powerW,
    };

    if (!best || (candidate.vramTotalBytes || 0) > (best.vramTotalBytes || 0)) {
      best = candidate;
    }
  }
  return best;
}

async function readNvidiaSmi() {
  if (resolvedNvidiaSmi === false) return null;

  const now = Date.now();
  if (now < nvidiaSmiNextQueryAt) {
    return lastNvidiaSmiResult;
  }

  if (typeof resolvedNvidiaSmi === 'string') {
    const res = await execNvidiaSmi(resolvedNvidiaSmi);
    if (!res.ok) {
      nvidiaSmiNextQueryAt = Date.now() + NVIDIA_SMI_FAIL_BACKOFF_MS;
      return null;
    }
    lastNvidiaSmiResult = parseNvidiaSmiOutput(res.stdout);
    nvidiaSmiNextQueryAt = Date.now() + NVIDIA_SMI_COOLDOWN_MS;
    return lastNvidiaSmiResult;
  }

  for (const candidate of NVIDIA_SMI_CANDIDATES) {
    if (candidate.includes('\\') && !fs.existsSync(candidate)) {
      continue;
    }
    const res = await execNvidiaSmi(candidate);
    if (res.ok) {
      resolvedNvidiaSmi = candidate;
      lastNvidiaSmiResult = parseNvidiaSmiOutput(res.stdout);
      nvidiaSmiNextQueryAt = Date.now() + NVIDIA_SMI_COOLDOWN_MS;
      return lastNvidiaSmiResult;
    }
  }

  resolvedNvidiaSmi = false;
  nvidiaSmiNextQueryAt = Date.now() + NVIDIA_SMI_FAIL_BACKOFF_MS;
  return null;
}

// --- Micro-Helper C# Nativo Persistente (pulse_sensor_helper_v3.exe) ---
// Zero PowerShell, Zero WMI, 100% APIs nativas Win32/D3DKMT/PawnIO, 0.00% CPU em idle.

const HELPER_EXE_NAME = 'pulse_sensor_helper_v3.exe';
const HELPER_HASH_NAME = 'pulse_sensor_helper_v3.sha256';

function resolvePawnIoDir() {
  const candidates = [];
  const localDir = path.join(__dirname, 'pawnio');
  if (localDir.includes('app.asar') && !localDir.includes('app.asar.unpacked')) {
    candidates.push(localDir.replace('app.asar', 'app.asar.unpacked'));
  }
  candidates.push(localDir);
  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir)) return dir;
    } catch (_) {
      // ignora
    }
  }
  return candidates[0];
}

const CSHARP_HELPER_SOURCE = `
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32;

namespace PulseSensorHelper {
    internal static class Program {
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr LoadLibraryW(string lpLibFileName);

        [DllImport("kernel32.dll", CharSet = CharSet.Ansi, SetLastError = true)]
        private static extern IntPtr GetProcAddress(IntPtr hModule, string procName);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool FreeLibrary(IntPtr hModule);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int PawnIoOpenDelegate(out IntPtr handle);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int PawnIoLoadDelegate(IntPtr handle, byte[] blob, UIntPtr size);

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int PawnIoExecuteDelegate(
            IntPtr handle,
            [MarshalAs(UnmanagedType.LPStr)] string name,
            ulong[] inBuf,
            UIntPtr inSize,
            [Out] ulong[] outBuf,
            UIntPtr outSize,
            out UIntPtr returnSize
        );

        [UnmanagedFunctionPointer(CallingConvention.StdCall)]
        private delegate int PawnIoCloseDelegate(IntPtr handle);

        private static IntPtr _pawnDll = IntPtr.Zero;
        private static IntPtr _pawnHandle = IntPtr.Zero;
        private static PawnIoOpenDelegate _pawnOpen = null;
        private static PawnIoLoadDelegate _pawnLoad = null;
        private static PawnIoExecuteDelegate _pawnExec = null;
        private static PawnIoCloseDelegate _pawnClose = null;
        private static int _pawnMode = 0; // 0 = disabled, 1 = AMD Family 17h/19h/1Ah SMN, 2 = Intel MSR
        private static double _amdTctlOffset = 0.0;
        private static int _intelTjMax = 100;
        private static readonly ulong[] _pawnInBuf = new ulong[1];
        private static readonly ulong[] _pawnOutBuf = new ulong[1];

        private static PerformanceCounter _acpiTempCounter = null;

        private static void CleanupPawnIo() {
            _pawnMode = 0;
            if (_pawnHandle != IntPtr.Zero && _pawnClose != null) {
                try { _pawnClose(_pawnHandle); } catch { }
            }
            _pawnHandle = IntPtr.Zero;
            _pawnOpen = null;
            _pawnLoad = null;
            _pawnExec = null;
            _pawnClose = null;
            if (_pawnDll != IntPtr.Zero) {
                try { FreeLibrary(_pawnDll); } catch { }
                _pawnDll = IntPtr.Zero;
            }
        }

        private static void ReadCpuIdentity(out string vendor, out string modelName) {
            vendor = "";
            modelName = "";
            try {
                using (var key = Registry.LocalMachine.OpenSubKey(@"HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0")) {
                    if (key != null) {
                        object v = key.GetValue("VendorIdentifier");
                        if (v != null) vendor = v.ToString();
                        object m = key.GetValue("ProcessorNameString");
                        if (m != null) modelName = m.ToString();
                    }
                }
            } catch { }
            if (string.IsNullOrEmpty(vendor)) {
                try {
                    vendor = Environment.GetEnvironmentVariable("PROCESSOR_IDENTIFIER") ?? "";
                } catch { }
            }
        }

        private static double DetectAmdTctlOffset(string modelName) {
            if (string.IsNullOrEmpty(modelName)) return 0.0;
            string up = modelName.ToUpperInvariant();
            if (up.Contains("1600X") || up.Contains("1700X") || up.Contains("1800X")) return 20.0;
            if (up.Contains("2700X")) return 10.0;
            if (up.Contains("1900X") || up.Contains("1920X") || up.Contains("1950X") ||
                up.Contains("2920X") || up.Contains("2950X") || up.Contains("2970WX") || up.Contains("2990WX")) {
                return 27.0;
            }
            return 0.0;
        }

        private static void InitPawnIo() {
            try {
                string pawnDir = Environment.GetEnvironmentVariable("PULSE_PAWNIO_DIR") ?? "";
                if (string.IsNullOrEmpty(pawnDir) || !Directory.Exists(pawnDir)) return;

                string progFiles = Environment.GetEnvironmentVariable("ProgramFiles") ?? @"C:\\Program Files";
                string[] dllCandidates = new string[] {
                    Path.Combine(progFiles, "PawnIO", "PawnIOLib.dll"),
                    @"C:\\Program Files\\PawnIO\\PawnIOLib.dll",
                    "PawnIOLib.dll"
                };

                string dllPath = null;
                for (int i = 0; i < dllCandidates.Length; i++) {
                    if (i < 2) {
                        if (File.Exists(dllCandidates[i])) {
                            dllPath = dllCandidates[i];
                            break;
                        }
                    } else {
                        dllPath = dllCandidates[i];
                    }
                }
                if (string.IsNullOrEmpty(dllPath)) return;

                _pawnDll = LoadLibraryW(dllPath);
                if (_pawnDll == IntPtr.Zero) return;

                IntPtr pOpen = GetProcAddress(_pawnDll, "pawnio_open");
                IntPtr pLoad = GetProcAddress(_pawnDll, "pawnio_load");
                IntPtr pExec = GetProcAddress(_pawnDll, "pawnio_execute");
                IntPtr pClose = GetProcAddress(_pawnDll, "pawnio_close");
                if (pOpen == IntPtr.Zero || pLoad == IntPtr.Zero || pExec == IntPtr.Zero || pClose == IntPtr.Zero) {
                    CleanupPawnIo();
                    return;
                }

                _pawnOpen = (PawnIoOpenDelegate)Marshal.GetDelegateForFunctionPointer(pOpen, typeof(PawnIoOpenDelegate));
                _pawnLoad = (PawnIoLoadDelegate)Marshal.GetDelegateForFunctionPointer(pLoad, typeof(PawnIoLoadDelegate));
                _pawnExec = (PawnIoExecuteDelegate)Marshal.GetDelegateForFunctionPointer(pExec, typeof(PawnIoExecuteDelegate));
                _pawnClose = (PawnIoCloseDelegate)Marshal.GetDelegateForFunctionPointer(pClose, typeof(PawnIoCloseDelegate));

                string vendor, modelName;
                ReadCpuIdentity(out vendor, out modelName);
                string vendorUp = (vendor ?? "").ToUpperInvariant();
                bool isAmd = vendorUp.Contains("AMD");
                bool isIntel = !isAmd && vendorUp.Contains("INTEL");
                if (!isAmd && !isIntel) {
                    CleanupPawnIo();
                    return;
                }

                string blobPath = Path.Combine(pawnDir, isAmd ? "AMDFamily17.bin" : "IntelMSR.bin");
                if (!File.Exists(blobPath)) {
                    CleanupPawnIo();
                    return;
                }

                byte[] blob = File.ReadAllBytes(blobPath);
                if (blob == null || blob.Length == 0) {
                    CleanupPawnIo();
                    return;
                }

                IntPtr handle;
                if (_pawnOpen(out handle) < 0 || handle == IntPtr.Zero) {
                    CleanupPawnIo();
                    return;
                }
                _pawnHandle = handle;

                if (_pawnLoad(_pawnHandle, blob, (UIntPtr)blob.Length) < 0) {
                    CleanupPawnIo();
                    return;
                }

                if (isAmd) {
                    _amdTctlOffset = DetectAmdTctlOffset(modelName);
                    _pawnMode = 1;
                } else {
                    _intelTjMax = 100;
                    try {
                        _pawnInBuf[0] = 0x1A2UL;
                        _pawnOutBuf[0] = 0UL;
                        UIntPtr retSize;
                        if (_pawnExec(_pawnHandle, "ioctl_read_msr", _pawnInBuf, (UIntPtr)1, _pawnOutBuf, (UIntPtr)1, out retSize) >= 0 &&
                            retSize.ToUInt64() >= 1UL) {
                            int tj = (int)((_pawnOutBuf[0] >> 16) & 0xFFUL);
                            if (tj >= 60 && tj <= 125) _intelTjMax = tj;
                        }
                    } catch { }
                    _pawnMode = 2;
                }
            } catch {
                CleanupPawnIo();
            }
        }

        private static double ReadPawnIoCpuTemp() {
            if (_pawnMode == 0 || _pawnHandle == IntPtr.Zero || _pawnExec == null) return double.NaN;
            try {
                UIntPtr retSize;
                if (_pawnMode == 1) {
                    _pawnInBuf[0] = 0x00059800UL; // F17H_M01H_THM_TCON_CUR_TMP
                    _pawnOutBuf[0] = 0UL;
                    int hr = _pawnExec(_pawnHandle, "ioctl_read_smn", _pawnInBuf, (UIntPtr)1, _pawnOutBuf, (UIntPtr)1, out retSize);
                    if (hr < 0 || retSize.ToUInt64() < 1UL) return double.NaN;

                    ulong raw = _pawnOutBuf[0];
                    double temp = ((raw >> 21) & 0x7FFUL) * 0.125;
                    if ((raw & 0x80000UL) != 0UL) {
                        temp -= 49.0;
                    }
                    temp -= _amdTctlOffset;
                    if (temp > 0.0 && temp < 125.0) {
                        return Math.Round(temp, 1);
                    }
                } else if (_pawnMode == 2) {
                    _pawnInBuf[0] = 0x19CUL; // IA32_THERM_STATUS
                    _pawnOutBuf[0] = 0UL;
                    int hr = _pawnExec(_pawnHandle, "ioctl_read_msr", _pawnInBuf, (UIntPtr)1, _pawnOutBuf, (UIntPtr)1, out retSize);
                    if (hr < 0 || retSize.ToUInt64() < 1UL) return double.NaN;

                    int digitalReadout = (int)((_pawnOutBuf[0] >> 16) & 0x7FUL);
                    double temp = (double)(_intelTjMax - digitalReadout);
                    if (temp > 0.0 && temp < 125.0) {
                        return Math.Round(temp, 1);
                    }
                }
            } catch { }
            return double.NaN;
        }

        private static void InitAcpiThermalCounter() {
            try {
                var cat = new PerformanceCounterCategory("Thermal Zone Information");
                string[] instances = cat.GetInstanceNames();
                if (instances == null || instances.Length == 0) return;
                for (int i = 0; i < instances.Length; i++) {
                    PerformanceCounter pc = null;
                    try {
                        pc = new PerformanceCounter("Thermal Zone Information", "Temperature", instances[i], true);
                        double c = (double)pc.NextValue() - 273.15;
                        if (c > 15.0 && c < 115.0) {
                            _acpiTempCounter = pc;
                            return;
                        }
                    } catch { }
                    if (pc != null) {
                        try { pc.Dispose(); } catch { }
                    }
                }
            } catch {
                _acpiTempCounter = null;
            }
        }

        private static double ReadAcpiCpuTemp() {
            if (_acpiTempCounter == null) return double.NaN;
            try {
                double c = (double)_acpiTempCounter.NextValue() - 273.15;
                if (c > 15.0 && c < 115.0) {
                    return Math.Round(c, 1);
                }
            } catch { }
            return double.NaN;
        }
        [StructLayout(LayoutKind.Sequential)]
        private struct LUID {
            public uint LowPart;
            public int HighPart;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct D3DKMT_ADAPTERINFO {
            public uint hAdapter;
            public LUID AdapterLuid;
            public uint NumOfSources;
            public int bPresentMoveRegionsPreferred;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct D3DKMT_ENUMADAPTERS2 {
            public uint NumAdapters;
            public IntPtr pAdapters;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct D3DKMT_QUERYADAPTERINFO {
            public uint hAdapter;
            public uint Type;
            public IntPtr pPrivateDriverData;
            public uint PrivateDriverDataSize;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct D3DKMT_ADAPTER_PERFDATA {
            public uint PhysicalAdapterIndex;
            public ulong MemoryFrequency;
            public ulong MaxMemoryFrequency;
            public ulong MaxMemoryFrequencyOC;
            public ulong MemoryBandwidth;
            public ulong PCIEBandwidth;
            public uint FanRPM;
            public uint Power;
            public uint Temperature;
            public byte PowerStateOverride;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct D3DKMT_SEGMENTSIZEINFO {
            public ulong DedicatedVideoMemorySize;
            public ulong DedicatedSystemMemorySize;
            public ulong SharedSystemMemorySize;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct D3DKMT_CLOSEADAPTER {
            public uint hAdapter;
        }

        [DllImport("gdi32.dll")]
        private static extern int D3DKMTEnumAdapters2(ref D3DKMT_ENUMADAPTERS2 pEnum);

        [DllImport("gdi32.dll")]
        private static extern int D3DKMTQueryAdapterInfo(ref D3DKMT_QUERYADAPTERINFO pQuery);

        [DllImport("gdi32.dll")]
        private static extern int D3DKMTCloseAdapter(ref D3DKMT_CLOSEADAPTER pClose);

        [DllImport("gdi32.dll")]
        private static extern int D3DKMTQueryStatistics(IntPtr pStats);

        private const int STATS_BUF_SIZE = 2048;
        private const int STATS_QUERY_INPUT_OFFSET = 800; // 24 (header x64) + 776 (sizeof D3DKMT_QUERYSTATISTICS_RESULT)

        private static IntPtr _statsBuf = IntPtr.Zero;
        private static IntPtr _perfBuf = IntPtr.Zero;
        private static IntPtr _segBuf = IntPtr.Zero;
        private static int _perfSize;
        private static int _segSize;
        private static int _adapterItemSize;

        // Estado de delta para GPU Utilization % via D3DKMTQueryStatistics(NODE)
        private static bool _hasPrevNodes = false;
        private static LUID _prevNodeLuid;
        private static long _prevNodeTicks = 0;
        private static long[] _prevNodeRunTime = null;

        // Contador nativo de atividade de disco (sem WMI)
        private static PerformanceCounter _diskCounter = null;

        private struct GpuSnapshot {
            public bool HasLuid;
            public LUID AdapterLuid;
            public double TempC;
            public int FanRpm;
            public double PowerW;
            public long VramTotalBytes;
            public long VramUsedBytes;
            public double GpuUtilPct;
        }

        private static void ZeroMemory(IntPtr ptr, int size) {
            int longs = size >> 3;
            for (int i = 0; i < longs; i++) {
                Marshal.WriteInt64(ptr, i << 3, 0L);
            }
        }

        private static GpuSnapshot ReadGpu(bool computeDelta) {
            var res = new GpuSnapshot {
                HasLuid = false,
                TempC = double.NaN,
                FanRpm = 0,
                PowerW = 0.0,
                VramTotalBytes = 0L,
                VramUsedBytes = -1L,
                GpuUtilPct = double.NaN
            };

            try {
                var enumData = new D3DKMT_ENUMADAPTERS2();
                int st = D3DKMTEnumAdapters2(ref enumData);
                if (st != 0 || enumData.NumAdapters == 0 || enumData.NumAdapters > 64) {
                    return res;
                }

                IntPtr listBuf = Marshal.AllocHGlobal(_adapterItemSize * (int)enumData.NumAdapters);
                try {
                    enumData.pAdapters = listBuf;
                    st = D3DKMTEnumAdapters2(ref enumData);
                    if (st != 0) return res;

                    long bestScore = -1;

                    for (int i = 0; i < enumData.NumAdapters; i++) {
                        var info = (D3DKMT_ADAPTERINFO)Marshal.PtrToStructure(
                            IntPtr.Add(listBuf, i * _adapterItemSize),
                            typeof(D3DKMT_ADAPTERINFO)
                        );
                        try {
                            long vramTotal = 0;
                            ZeroMemory(_segBuf, _segSize);
                            var qSeg = new D3DKMT_QUERYADAPTERINFO {
                                hAdapter = info.hAdapter,
                                Type = 3, // KMTQAITYPE_GETSEGMENTSIZE
                                pPrivateDriverData = _segBuf,
                                PrivateDriverDataSize = (uint)_segSize
                            };
                            if (D3DKMTQueryAdapterInfo(ref qSeg) == 0) {
                                var seg = (D3DKMT_SEGMENTSIZEINFO)Marshal.PtrToStructure(_segBuf, typeof(D3DKMT_SEGMENTSIZEINFO));
                                if (seg.DedicatedVideoMemorySize > 0 && seg.DedicatedVideoMemorySize < (1UL << 46)) {
                                    vramTotal = (long)seg.DedicatedVideoMemorySize;
                                }
                            }

                            ZeroMemory(_perfBuf, _perfSize);
                            var qPerf = new D3DKMT_QUERYADAPTERINFO {
                                hAdapter = info.hAdapter,
                                Type = 62, // KMTQAITYPE_ADAPTERPERFDATA
                                pPrivateDriverData = _perfBuf,
                                PrivateDriverDataSize = (uint)_perfSize
                            };
                            int qst = D3DKMTQueryAdapterInfo(ref qPerf);
                            if (qst == 0) {
                                var perf = (D3DKMT_ADAPTER_PERFDATA)Marshal.PtrToStructure(_perfBuf, typeof(D3DKMT_ADAPTER_PERFDATA));
                                double tempC = perf.Temperature / 10.0;
                                bool validTemp = tempC >= 10.0 && tempC <= 125.0;

                                long score = (validTemp ? 1000000000000L : 0L) + vramTotal + (perf.MemoryFrequency > 0 ? 1000000L : 0L);
                                if ((validTemp || vramTotal > 0) && score > bestScore) {
                                    bestScore = score;
                                    res.HasLuid = true;
                                    res.AdapterLuid = info.AdapterLuid;
                                    res.TempC = validTemp ? Math.Round(tempC, 1) : double.NaN;
                                    res.FanRpm = perf.FanRPM > 0 && perf.FanRPM < 20000 ? (int)perf.FanRPM : 0;
                                    res.PowerW = perf.Power > 0 && perf.Power < 2000 ? (double)perf.Power : 0.0;
                                    res.VramTotalBytes = vramTotal;
                                }
                            } else if (!res.HasLuid && vramTotal > res.VramTotalBytes) {
                                res.HasLuid = true;
                                res.AdapterLuid = info.AdapterLuid;
                                res.VramTotalBytes = vramTotal;
                            }
                        } finally {
                            var cl = new D3DKMT_CLOSEADAPTER { hAdapter = info.hAdapter };
                            D3DKMTCloseAdapter(ref cl);
                        }
                    }
                } finally {
                    Marshal.FreeHGlobal(listBuf);
                }

                if (res.HasLuid) {
                    QueryAdapterStatistics(ref res, computeDelta);
                }
            } catch {
                // Silencioso: retorna snapshot parcial
            }

            return res;
        }

        private static void QueryAdapterStatistics(ref GpuSnapshot snap, bool computeDelta) {
            try {
                // 1. D3DKMT_QUERYSTATISTICS_ADAPTER (Type = 0)
                ZeroMemory(_statsBuf, STATS_BUF_SIZE);
                Marshal.WriteInt32(_statsBuf, 0, 0);
                Marshal.WriteInt32(_statsBuf, 4, (int)snap.AdapterLuid.LowPart);
                Marshal.WriteInt32(_statsBuf, 8, snap.AdapterLuid.HighPart);
                if (D3DKMTQueryStatistics(_statsBuf) != 0) return;

                uint nbSegments = (uint)Marshal.ReadInt32(_statsBuf, 24);
                uint nodeCount = (uint)Marshal.ReadInt32(_statsBuf, 28);
                if (nbSegments > 256) nbSegments = 256;
                if (nodeCount > 256) nodeCount = 256;

                // 2. VRAM Dedicada Usada via D3DKMT_QUERYSTATISTICS_SEGMENT (Type = 3)
                ulong localResident = 0;
                bool anyLocalSeg = false;
                for (uint s = 0; s < nbSegments; s++) {
                    ZeroMemory(_statsBuf, STATS_BUF_SIZE);
                    Marshal.WriteInt32(_statsBuf, 0, 3);
                    Marshal.WriteInt32(_statsBuf, 4, (int)snap.AdapterLuid.LowPart);
                    Marshal.WriteInt32(_statsBuf, 8, snap.AdapterLuid.HighPart);
                    Marshal.WriteInt32(_statsBuf, STATS_QUERY_INPUT_OFFSET, (int)s);
                    if (D3DKMTQueryStatistics(_statsBuf) != 0) continue;

                    uint aperture = (uint)Marshal.ReadInt32(_statsBuf, 64);
                    if (aperture == 0) {
                        ulong bytesResident = (ulong)Marshal.ReadInt64(_statsBuf, 40);
                        localResident += bytesResident;
                        anyLocalSeg = true;
                    }
                }
                if (anyLocalSeg) {
                    long used = (long)Math.Min(localResident, (ulong)long.MaxValue);
                    if (snap.VramTotalBytes > 0 && used > snap.VramTotalBytes) {
                        used = snap.VramTotalBytes;
                    }
                    snap.VramUsedBytes = used;
                }

                // 3. GPU Utilization % via D3DKMT_QUERYSTATISTICS_NODE (Type = 5)
                if (nodeCount > 0) {
                    long nowTicks = Stopwatch.GetTimestamp();
                    long[] currRun = new long[nodeCount];
                    for (uint n = 0; n < nodeCount; n++) {
                        ZeroMemory(_statsBuf, STATS_BUF_SIZE);
                        Marshal.WriteInt32(_statsBuf, 0, 5);
                        Marshal.WriteInt32(_statsBuf, 4, (int)snap.AdapterLuid.LowPart);
                        Marshal.WriteInt32(_statsBuf, 8, snap.AdapterLuid.HighPart);
                        Marshal.WriteInt32(_statsBuf, STATS_QUERY_INPUT_OFFSET, (int)n);
                        if (D3DKMTQueryStatistics(_statsBuf) == 0) {
                            currRun[n] = Marshal.ReadInt64(_statsBuf, 24);
                        } else {
                            currRun[n] = -1L;
                        }
                    }

                    bool sameLuid = _hasPrevNodes &&
                        _prevNodeLuid.LowPart == snap.AdapterLuid.LowPart &&
                        _prevNodeLuid.HighPart == snap.AdapterLuid.HighPart &&
                        _prevNodeRunTime != null &&
                        _prevNodeRunTime.Length == (int)nodeCount;

                    if (computeDelta && sameLuid && nowTicks > _prevNodeTicks) {
                        double elapsed100ns = ((double)(nowTicks - _prevNodeTicks) * 10000000.0) / (double)Stopwatch.Frequency;
                        if (elapsed100ns >= 200000.0) { // >= 20 ms
                            double maxUtil = 0.0;
                            bool anyValid = false;
                            for (int n = 0; n < (int)nodeCount; n++) {
                                if (currRun[n] >= 0 && _prevNodeRunTime[n] >= 0) {
                                    long delta = currRun[n] - _prevNodeRunTime[n];
                                    if (delta >= 0) {
                                        double pct = ((double)delta / elapsed100ns) * 100.0;
                                        if (pct > maxUtil) maxUtil = pct;
                                        anyValid = true;
                                    }
                                }
                            }
                            if (anyValid) {
                                if (maxUtil < 0.0) maxUtil = 0.0;
                                if (maxUtil > 100.0) maxUtil = 100.0;
                                snap.GpuUtilPct = Math.Round(maxUtil, 1);
                            }
                        }
                    }

                    _hasPrevNodes = true;
                    _prevNodeLuid = snap.AdapterLuid;
                    _prevNodeTicks = nowTicks;
                    _prevNodeRunTime = currRun;
                }
            } catch {
                // Silencioso
            }
        }

        private static string ReadCString(MemoryMappedViewAccessor acc, long offset, int maxLen) {
            byte[] buf = new byte[maxLen];
            acc.ReadArray(offset, buf, 0, maxLen);
            int len = 0;
            while (len < maxLen && buf[len] != 0) len++;
            if (len == 0) return "";
            return Encoding.ASCII.GetString(buf, 0, len).Trim();
        }

        private static double ReadHwInfoCpuTemp() {
            try {
                using (var mmf = MemoryMappedFile.OpenExisting("Global\\\\HWiNFO_SENS_SM2", MemoryMappedFileRights.Read))
                using (var acc = mmf.CreateViewAccessor(0, 0, MemoryMappedFileAccess.Read)) {
                    uint sig = acc.ReadUInt32(0);
                    if (sig != 0x53695748u && sig != 0x48576953u) return double.NaN;

                    uint readOffset = acc.ReadUInt32(28);
                    uint readSize = acc.ReadUInt32(32);
                    uint readCount = acc.ReadUInt32(36);

                    if (readSize < 292 || readCount == 0) return double.NaN;
                    if (readCount > 4096) readCount = 4096;

                    long capacity = acc.Capacity;
                    double bestTemp = double.NaN;
                    int bestPriority = 0;

                    for (uint i = 0; i < readCount; i++) {
                        long baseOff = (long)readOffset + (long)i * (long)readSize;
                        if (baseOff + 292 > capacity) break;

                        uint tReading = acc.ReadUInt32(baseOff);
                        if (tReading != 1u) continue; // SENSOR_TYPE_TEMP

                        double val = acc.ReadDouble(baseOff + 284);
                        if (double.IsNaN(val) || double.IsInfinity(val) || val < 20.0 || val > 115.0) continue;

                        string labelOrig = ReadCString(acc, baseOff + 12, 128).ToLowerInvariant();
                        string labelUser = ReadCString(acc, baseOff + 140, 128).ToLowerInvariant();
                        string label = labelOrig + " " + labelUser;

                        if (label.Contains("gpu") || label.Contains("vrm") || label.Contains("motherboard") ||
                            label.Contains("system") || label.Contains("pch") || label.Contains("chipset") ||
                            label.Contains("drive") || label.Contains("nvme") || label.Contains("dimm")) {
                            continue;
                        }

                        int prio = 0;
                        if (label.Contains("tctl/tdie") || label.Contains("cpu package")) prio = 4;
                        else if (label.Contains("core max") || label.Contains("cpu die") || label.Contains("tdie") || label.Contains("tctl")) prio = 3;
                        else if (label.Contains("cpu") && (label.Contains("package") || label.Contains("core"))) prio = 2;
                        else if (label.Contains("cpu")) prio = 1;

                        if (prio > bestPriority) {
                            bestPriority = prio;
                            bestTemp = Math.Round(val, 1);
                            if (prio == 4) break;
                        }
                    }

                    return bestTemp;
                }
            } catch {
                return double.NaN;
            }
        }

        private static void ReadNetworkBytes(out long rxBytes, out long txBytes) {
            rxBytes = 0L;
            txBytes = 0L;
            try {
                var nics = NetworkInterface.GetAllNetworkInterfaces();
                for (int i = 0; i < nics.Length; i++) {
                    var nic = nics[i];
                    if (nic.OperationalStatus != OperationalStatus.Up) continue;
                    if (nic.NetworkInterfaceType == NetworkInterfaceType.Loopback ||
                        nic.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
                    try {
                        var st = nic.GetIPv4Statistics();
                        if (st != null) {
                            if (st.BytesReceived > 0) rxBytes += st.BytesReceived;
                            if (st.BytesSent > 0) txBytes += st.BytesSent;
                        }
                    } catch {
                        // ignora interface sem IPv4
                    }
                }
            } catch {
                // silencioso
            }
        }

        private static double ReadDiskPercent() {
            if (_diskCounter == null) return double.NaN;
            try {
                float val = _diskCounter.NextValue();
                if (float.IsNaN(val) || float.IsInfinity(val)) return double.NaN;
                double d = val;
                if (d < 0.0) d = 0.0;
                if (d > 100.0) d = 100.0;
                return Math.Round(d, 1);
            } catch {
                return double.NaN;
            }
        }

        private static void AppendNullableDouble(StringBuilder sb, string key, double val, bool comma) {
            if (comma) sb.Append(',');
            sb.Append('"').Append(key).Append("\\":");
            if (double.IsNaN(val) || double.IsInfinity(val)) {
                sb.Append("null");
            } else {
                sb.Append(val.ToString("0.#", CultureInfo.InvariantCulture));
            }
        }

        private static void AppendNullableLong(StringBuilder sb, string key, long val, bool valid, bool comma) {
            if (comma) sb.Append(',');
            sb.Append('"').Append(key).Append("\\":");
            if (!valid) {
                sb.Append("null");
            } else {
                sb.Append(val.ToString(CultureInfo.InvariantCulture));
            }
        }

        public static int Main(string[] args) {
            try {
                Process.GetCurrentProcess().PriorityClass = ProcessPriorityClass.BelowNormal;
            } catch { }

            try {
                Console.InputEncoding = Encoding.UTF8;
                Console.OutputEncoding = Encoding.UTF8;
            } catch { }

            _adapterItemSize = Marshal.SizeOf(typeof(D3DKMT_ADAPTERINFO));
            _perfSize = Marshal.SizeOf(typeof(D3DKMT_ADAPTER_PERFDATA));
            _segSize = Marshal.SizeOf(typeof(D3DKMT_SEGMENTSIZEINFO));
            _statsBuf = Marshal.AllocHGlobal(STATS_BUF_SIZE);
            _perfBuf = Marshal.AllocHGlobal(_perfSize);
            _segBuf = Marshal.AllocHGlobal(_segSize);

            // Inicializa PawnIO (leitura nativa de CPU Temp < 0.2ms) e fallback ACPI Thermal Zone
            InitPawnIo();
            if (_pawnMode == 0) {
                InitAcpiThermalCounter();
            }

            // Inicializa PerformanceCounter de disco uma única vez (sem WMI)
            try {
                _diskCounter = new PerformanceCounter("PhysicalDisk", "% Disk Time", "_Total", true);
                _diskCounter.NextValue(); // primeira leitura de baseline
            } catch {
                _diskCounter = null;
            }

            // Prime inicial dos nós da GPU + pausa curta de baseline para que o 1o "sample" já tenha delta válido de gpuUtil
            try {
                ReadGpu(false);
                Thread.Sleep(35);
            } catch { }

            var sb = new StringBuilder(448);
            var sw = new Stopwatch();

            try {
                while (true) {
                    string line = Console.ReadLine();
                    if (line == null) break;

                    string cmd = line.Trim();
                    if (cmd.Length == 0) continue;
                    if (cmd.Equals("quit", StringComparison.OrdinalIgnoreCase) ||
                        cmd.Equals("exit", StringComparison.OrdinalIgnoreCase)) {
                        break;
                    }

                    if (cmd.Equals("sample", StringComparison.OrdinalIgnoreCase)) {
                        sw.Restart();
                        var gpu = ReadGpu(true);
                        double pawnCpuTemp = ReadPawnIoCpuTemp();
                        double hwCpuTemp = double.IsNaN(pawnCpuTemp) ? ReadHwInfoCpuTemp() : double.NaN;
                        double acpiCpuTemp = (double.IsNaN(pawnCpuTemp) && double.IsNaN(hwCpuTemp)) ? ReadAcpiCpuTemp() : double.NaN;
                        double diskPct = ReadDiskPercent();
                        long rxBytes, txBytes;
                        ReadNetworkBytes(out rxBytes, out txBytes);
                        sw.Stop();

                        sb.Length = 0;
                        sb.Append('{');
                        AppendNullableDouble(sb, "d3dTemp", gpu.TempC, false);
                        AppendNullableLong(sb, "d3dFan", gpu.FanRpm, gpu.FanRpm > 0, true);
                        AppendNullableDouble(sb, "d3dPower", gpu.PowerW > 0.0 ? gpu.PowerW : double.NaN, true);
                        AppendNullableLong(sb, "d3dVramTotal", gpu.VramTotalBytes, gpu.VramTotalBytes > 0, true);
                        AppendNullableLong(sb, "gpuVramUsed", gpu.VramUsedBytes, gpu.VramUsedBytes >= 0, true);
                        AppendNullableDouble(sb, "gpuUtil", gpu.GpuUtilPct, true);
                        AppendNullableDouble(sb, "pawnCpuTemp", pawnCpuTemp, true);
                        AppendNullableDouble(sb, "hwCpuTemp", hwCpuTemp, true);
                        AppendNullableDouble(sb, "acpiCpuTemp", acpiCpuTemp, true);
                        AppendNullableDouble(sb, "diskPct", diskPct, true);
                        AppendNullableLong(sb, "rx", rxBytes, true, true);
                        AppendNullableLong(sb, "tx", txBytes, true, true);
                        AppendNullableDouble(sb, "ms", Math.Round(sw.Elapsed.TotalMilliseconds, 2), true);
                        sb.Append('}');

                        Console.WriteLine(sb.ToString());
                        Console.Out.Flush();
                    }
                }
            } finally {
                CleanupPawnIo();
                if (_acpiTempCounter != null) {
                    try { _acpiTempCounter.Dispose(); } catch { }
                    _acpiTempCounter = null;
                }
                if (_diskCounter != null) {
                    try { _diskCounter.Dispose(); } catch { }
                    _diskCounter = null;
                }
                if (_statsBuf != IntPtr.Zero) Marshal.FreeHGlobal(_statsBuf);
                if (_perfBuf != IntPtr.Zero) Marshal.FreeHGlobal(_perfBuf);
                if (_segBuf != IntPtr.Zero) Marshal.FreeHGlobal(_segBuf);
            }

            return 0;
        }
    }
}
`;

const HELPER_SOURCE_HASH = crypto
  .createHash('sha256')
  .update(CSHARP_HELPER_SOURCE, 'utf8')
  .digest('hex');

function getHelperPaths() {
  let baseDir;
  try {
    baseDir = winutil.getDataDir();
  } catch (_) {
    baseDir = os.tmpdir();
  }
  return {
    baseDir,
    exePath: path.join(baseDir, HELPER_EXE_NAME),
    hashPath: path.join(baseDir, HELPER_HASH_NAME),
  };
}

function findCscExe() {
  const windir = process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch (_) {
      // ignora
    }
  }
  return null;
}

// --- Gerenciamento do processo persistente do micro-helper ---

let helperProc = null;
let helperStdoutBuf = '';
let pendingSample = null; // { resolve, timer }
let compilePromise = null;
let cachedVerifiedExePath = null;
let helperPermanentlyUnavailable = false;
let helperNextRetryAt = 0;

function ensureHelperCompiled() {
  if (helperPermanentlyUnavailable) return Promise.resolve(null);
  if (cachedVerifiedExePath) return Promise.resolve(cachedVerifiedExePath);
  if (compilePromise) return compilePromise;

  compilePromise = new Promise((resolve) => {
    const { baseDir, exePath, hashPath } = getHelperPaths();

    // Limpeza de binários legados da v1/v2 se ainda existirem
    try {
      for (const legacyName of [
        'pulse_hw_sensors_v1.dll',
        'pulse_sensor_helper_v2.exe',
        'pulse_sensor_helper_v2.sha256',
      ]) {
        const legacyPath = path.join(baseDir, legacyName);
        if (fs.existsSync(legacyPath)) {
          fs.unlinkSync(legacyPath);
        }
      }
    } catch (_) {}

    try {
      if (fs.existsSync(exePath) && fs.existsSync(hashPath)) {
        const storedHash = fs.readFileSync(hashPath, 'utf8').trim();
        if (storedHash === HELPER_SOURCE_HASH) {
          cachedVerifiedExePath = exePath;
          resolve(exePath);
          return;
        }
      }
    } catch (_) {
      // segue para recompilação
    }

    const cscExe = findCscExe();
    if (!cscExe) {
      helperPermanentlyUnavailable = true;
      resolve(null);
      return;
    }

    const token = crypto.randomBytes(6).toString('hex');
    const tmpCs = path.join(baseDir, `pulse_sensor_helper_${process.pid}_${token}.cs`);
    const tmpExe = path.join(baseDir, `pulse_sensor_helper_${process.pid}_${token}.exe`);

    const cleanupTmp = () => {
      try { if (fs.existsSync(tmpCs)) fs.unlinkSync(tmpCs); } catch (_) {}
      try { if (fs.existsSync(tmpExe)) fs.unlinkSync(tmpExe); } catch (_) {}
    };

    try {
      fs.writeFileSync(tmpCs, CSHARP_HELPER_SOURCE, 'utf8');
    } catch (_) {
      cleanupTmp();
      resolve(null);
      return;
    }

    execFile(
      cscExe,
      [
        '/nologo',
        '/optimize+',
        '/platform:x64',
        '/target:exe',
        '/r:System.dll',
        '/r:System.Core.dll',
        `/out:${tmpExe}`,
        tmpCs,
      ],
      { timeout: 20000, windowsHide: true },
      (err) => {
        if (err || !fs.existsSync(tmpExe)) {
          cleanupTmp();
          helperNextRetryAt = Date.now() + HELPER_RETRY_BACKOFF_MS;
          resolve(null);
          return;
        }

        try {
          if (fs.existsSync(exePath)) {
            try { fs.unlinkSync(exePath); } catch (_) {}
          }
          fs.renameSync(tmpExe, exePath);
          fs.writeFileSync(hashPath, HELPER_SOURCE_HASH, 'utf8');
          cleanupTmp();
          cachedVerifiedExePath = exePath;
          resolve(exePath);
        } catch (_) {
          // Se o exe antigo estiver em uso, mantém o tmpExe se necessário ou usa exePath existente
          cleanupTmp();
          resolve(fs.existsSync(exePath) ? exePath : null);
        }
      }
    );
  }).finally(() => {
    compilePromise = null;
  });

  return compilePromise;
}

function resolvePendingSample(value) {
  if (!pendingSample) return;
  const p = pendingSample;
  pendingSample = null;
  if (p.timer) clearTimeout(p.timer);
  p.resolve(value);
}

function stopHelperProcess() {
  resolvePendingSample(null);
  const proc = helperProc;
  helperProc = null;
  helperStdoutBuf = '';

  if (!proc) return;

  try {
    if (proc.stdin && !proc.stdin.destroyed && proc.stdin.writable) {
      proc.stdin.write('quit\n');
      proc.stdin.end();
    }
  } catch (_) {
    // ignora
  }

  const killTimer = setTimeout(() => {
    try {
      if (!proc.killed && proc.exitCode === null) {
        proc.kill();
      }
    } catch (_) {
      // ignora
    }
  }, 500);
  if (killTimer.unref) killTimer.unref();
}

async function ensureHelperRunning() {
  if (paused || helperPermanentlyUnavailable) return null;
  if (helperProc && !helperProc.killed && helperProc.exitCode === null) {
    return helperProc;
  }
  if (Date.now() < helperNextRetryAt) return null;

  const exePath = await ensureHelperCompiled();
  if (!exePath || paused) return null;

  // Verifica novamente após await
  if (helperProc && !helperProc.killed && helperProc.exitCode === null) {
    return helperProc;
  }

  try {
    const child = spawn(exePath, [], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        ...process.env,
        PULSE_PAWNIO_DIR: resolvePawnIoDir(),
      },
    });

    helperProc = child;
    helperStdoutBuf = '';

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      helperStdoutBuf += chunk;
      let nlIdx;
      while ((nlIdx = helperStdoutBuf.indexOf('\n')) !== -1) {
        const rawLine = helperStdoutBuf.slice(0, nlIdx).trim();
        helperStdoutBuf = helperStdoutBuf.slice(nlIdx + 1);
        if (!rawLine) continue;
        let parsed = null;
        try {
          parsed = JSON.parse(rawLine);
        } catch (_) {
          parsed = null;
        }
        resolvePendingSample(parsed);
      }
    });

    child.on('error', () => {
      if (helperProc === child) {
        helperProc = null;
        helperStdoutBuf = '';
        helperNextRetryAt = Date.now() + HELPER_RETRY_BACKOFF_MS;
      }
      resolvePendingSample(null);
    });

    child.on('exit', () => {
      if (helperProc === child) {
        helperProc = null;
        helperStdoutBuf = '';
      }
      resolvePendingSample(null);
    });

    return child;
  } catch (_) {
    helperNextRetryAt = Date.now() + HELPER_RETRY_BACKOFF_MS;
    return null;
  }
}

async function queryHelperSample() {
  const proc = await ensureHelperRunning();
  if (!proc || paused) return null;
  if (pendingSample) return null;

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolvePendingSample(null);
    }, SAMPLE_TIMEOUT_MS);
    if (timer.unref) timer.unref();

    pendingSample = { resolve, timer };

    try {
      proc.stdin.write('sample\n');
    } catch (_) {
      resolvePendingSample(null);
      stopHelperProcess();
    }
  });
}

// --- Timers de ciclo de vida (Zero processos em segundo plano quando ocioso/pausado) ---

function clearPauseShutdownTimer() {
  if (pauseShutdownTimer) {
    clearTimeout(pauseShutdownTimer);
    pauseShutdownTimer = null;
  }
}

function clearAutoIdleTimer() {
  if (autoIdleTimer) {
    clearTimeout(autoIdleTimer);
    autoIdleTimer = null;
  }
}

function touchAutoIdleTimer() {
  clearAutoIdleTimer();
  autoIdleTimer = setTimeout(() => {
    autoIdleTimer = null;
    stopHelperProcess();
  }, AUTO_IDLE_SHUTDOWN_MS);
  if (autoIdleTimer.unref) autoIdleTimer.unref();
}

/**
 * Pausa a coleta de sensores nativos (0.0% CPU imediato).
 * Se permanecer pausado por 15 segundos, encerra o processo helper de forma limpa.
 */
function pauseMonitoring() {
  paused = true;
  clearAutoIdleTimer();
  if (!pauseShutdownTimer && helperProc) {
    pauseShutdownTimer = setTimeout(() => {
      pauseShutdownTimer = null;
      if (paused) {
        stopHelperProcess();
      }
    }, PAUSE_SHUTDOWN_MS);
    if (pauseShutdownTimer.unref) pauseShutdownTimer.unref();
  }
}

/**
 * Retoma a coleta de sensores nativos.
 */
function resumeMonitoring() {
  paused = false;
  clearPauseShutdownTimer();
  if (helperProc && !helperProc.killed && helperProc.exitCode === null) {
    touchAutoIdleTimer();
  }
}

/**
 * Encerra imediatamente o processo helper e limpa todos os timers ativos.
 */
function shutdownMonitor() {
  paused = true;
  clearPauseShutdownTimer();
  clearAutoIdleTimer();
  stopHelperProcess();
}

process.on('exit', () => {
  if (helperProc && !helperProc.killed && helperProc.exitCode === null) {
    try {
      helperProc.kill();
    } catch (_) {
      // ignora
    }
  }
});

// --- Atualização assíncrona dos sensores ---

async function runSensorRefresh() {
  if (paused) return;

  const data = await queryHelperSample().catch(() => null);

  if (data && typeof data === 'object') {
    // 1. Rede RX / TX
    const rx = parseFinite(data.rx);
    const tx = parseFinite(data.tx);
    if (rx !== null && tx !== null) {
      const ts = Date.now();
      if (prevNetCounters && ts > prevNetCounters.ts) {
        const dtSec = (ts - prevNetCounters.ts) / 1000;
        const rxDelta = rx - prevNetCounters.rx;
        const txDelta = tx - prevNetCounters.tx;
        if (dtSec > 0 && rxDelta >= 0 && txDelta >= 0) {
          cached.netRxBps = Math.round(rxDelta / dtSec);
          cached.netTxBps = Math.round(txDelta / dtSec);
        }
      }
      prevNetCounters = { rx, tx, ts };
    }

    // 2. Disco %
    const diskPct = parseFinite(data.diskPct);
    if (diskPct !== null) {
      cached.diskPercent = round1(clamp(diskPct, 0, 100));
    }

    // 3. Temperatura da CPU (Prioridade: PawnIO -> HWiNFO Shared Memory -> ACPI Thermal Zone)
    const pawnCpu = parseFinite(data.pawnCpuTemp);
    const hwCpu = parseFinite(data.hwCpuTemp);
    const acpiCpu = parseFinite(data.acpiCpuTemp);

    if (pawnCpu !== null && pawnCpu > 0 && pawnCpu < 125) {
      cached.cpuTempC = round1(pawnCpu);
      cached.cpuTempSource = 'pawnio';
    } else if (hwCpu !== null && hwCpu >= 20 && hwCpu <= 115) {
      cached.cpuTempC = round1(hwCpu);
      cached.cpuTempSource = 'HWiNFO';
    } else if (acpiCpu !== null && acpiCpu > 15 && acpiCpu < 115) {
      cached.cpuTempC = round1(acpiCpu);
      cached.cpuTempSource = 'acpi';
    } else {
      cached.cpuTempC = null;
      cached.cpuTempSource = null;
    }

    // 4. GPU nativa via D3DKMT (temperatura, utilização, VRAM usada/total, fan, potência)
    const d3dTemp = parseFinite(data.d3dTemp);
    const d3dFan = parseFinite(data.d3dFan);
    const d3dPower = parseFinite(data.d3dPower);
    const d3dVramTotal = parseFinite(data.d3dVramTotal);
    const gpuUtil = parseFinite(data.gpuUtil);
    const gpuVramUsed = parseFinite(data.gpuVramUsed);

    if (d3dTemp !== null && d3dTemp >= 10 && d3dTemp <= 125) {
      cached.gpuTempC = round1(d3dTemp);
      cached.gpuTempSource = 'D3DKMT';
    }

    if (gpuUtil !== null) {
      cached.gpuPercent = round1(clamp(gpuUtil, 0, 100));
    }

    if (gpuVramUsed !== null && gpuVramUsed >= 0) {
      cached.gpuVramUsedBytes = Math.round(gpuVramUsed);
    }

    if (d3dVramTotal !== null && d3dVramTotal > 0) {
      cached.gpuVramTotalBytes = Math.round(d3dVramTotal);
    }

    if (d3dFan !== null && d3dFan > 0) {
      cached.gpuFanRpm = Math.round(d3dFan);
    }

    if (d3dPower !== null && d3dPower > 0) {
      cached.gpuPowerW = round1(d3dPower);
    }

    // Fallback nvidia-smi APENAS se D3DKMT não retornou temperatura da GPU
    if (d3dTemp === null && !paused) {
      const nv = await readNvidiaSmi().catch(() => null);
      if (nv) {
        if (nv.tempC !== null) {
          cached.gpuTempC = nv.tempC;
          cached.gpuTempSource = 'nvidia-smi';
        }
        if (nv.gpuPercent !== null) cached.gpuPercent = nv.gpuPercent;
        if (nv.vramUsedBytes !== null) cached.gpuVramUsedBytes = nv.vramUsedBytes;
        if (nv.vramTotalBytes !== null) cached.gpuVramTotalBytes = nv.vramTotalBytes;
        if (nv.powerW !== null) cached.gpuPowerW = nv.powerW;
      }
    }
  } else if (!paused) {
    // Helper indisponível: tenta apenas nvidia-smi se existir (nunca spawna PowerShell)
    const nv = await readNvidiaSmi().catch(() => null);
    if (nv) {
      if (nv.tempC !== null) {
        cached.gpuTempC = nv.tempC;
        cached.gpuTempSource = 'nvidia-smi';
      }
      if (nv.gpuPercent !== null) cached.gpuPercent = nv.gpuPercent;
      if (nv.vramUsedBytes !== null) cached.gpuVramUsedBytes = nv.vramUsedBytes;
      if (nv.vramTotalBytes !== null) cached.gpuVramTotalBytes = nv.vramTotalBytes;
      if (nv.powerW !== null) cached.gpuPowerW = nv.powerW;
    }
  }
}

function refreshSensorsAsync() {
  if (paused) return;
  const now = Date.now();
  if (sensorInFlight || (now - lastSensorQueryAt) < SENSOR_INTERVAL_MS) return;
  sensorInFlight = true;
  lastSensorQueryAt = now;

  runSensorRefresh()
    .catch(() => {
      // mantém últimos valores válidos
    })
    .finally(() => {
      sensorInFlight = false;
    });
}

/**
 * Captura um snapshot leve e não-bloqueante em tempo real de CPU, GPU, RAM, Disco, Rede e Temperaturas.
 * Contrato PulseControl v1.2.0 — 100% nativo (zero PowerShell, zero WMI).
 * @returns {Promise<{
 *   timestamp: number,
 *   cpuPercent: number,
 *   cpuTempC: number|null,
 *   cpuTempSource: string|null,
 *   gpuPercent: number|null,
 *   gpuTempC: number|null,
 *   gpuTempSource: string|null,
 *   gpuVramUsedBytes: number|null,
 *   gpuVramTotalBytes: number|null,
 *   gpuFanRpm: number|null,
 *   gpuPowerW: number|null,
 *   diskPercent: number|null,
 *   ramUsedPercent: number,
 *   ramUsedBytes: number,
 *   ramTotalBytes: number,
 *   uptimeSeconds: number,
 *   netRxBps: number,
 *   netTxBps: number
 * }>}
 */
async function sampleTelemetry() {
  const timestamp = Date.now();
  const cpuPercent = computeCpuPercent();
  const ramTotalBytes = os.totalmem();
  const ramFreeBytes = os.freemem();
  const ramUsedBytes = Math.max(0, ramTotalBytes - ramFreeBytes);
  const ramUsedPercent = ramTotalBytes > 0
    ? round1(clamp((ramUsedBytes / ramTotalBytes) * 100, 0, 100))
    : 0;
  const uptimeSeconds = Math.floor(os.uptime());

  if (!paused) {
    touchAutoIdleTimer();
    refreshSensorsAsync();
  }

  return {
    timestamp,
    cpuPercent,
    cpuTempC: cached.cpuTempC,
    cpuTempSource: cached.cpuTempSource,
    gpuPercent: cached.gpuPercent,
    gpuTempC: cached.gpuTempC,
    gpuTempSource: cached.gpuTempSource,
    gpuVramUsedBytes: cached.gpuVramUsedBytes,
    gpuVramTotalBytes: cached.gpuVramTotalBytes,
    gpuFanRpm: cached.gpuFanRpm,
    gpuPowerW: cached.gpuPowerW,
    diskPercent: cached.diskPercent,
    ramUsedPercent,
    ramUsedBytes,
    ramTotalBytes,
    uptimeSeconds,
    netRxBps: cached.netRxBps,
    netTxBps: cached.netTxBps,
  };
}

module.exports = {
  sampleTelemetry,
  pauseMonitoring,
  resumeMonitoring,
  shutdownMonitor,
};
