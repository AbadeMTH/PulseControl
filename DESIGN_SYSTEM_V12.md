# PulseControl v1.2.0 — Design System & Telemetry Contract

## 1. Anti-AI-Slop Visual Rules (MANDATORY)
- **NO `.ambient-bg` / `.ambient-orb` / blurred background blobs.**
- **NO `backdrop-filter: blur(...)` glassmorphism on cards or panels.**
- **NO neon glows, NO decorative gradients on cards/headers, NO bouncy hover animations.**
- **Solid, tactile, layered surfaces** with 1px structural hairline borders and `140ms ease-out` mechanical transitions.
- **Two complete themes** controlled via `<html data-theme="dark|light">`:
  - **Dark Graphite (`dark`, default)**:
    - `--bg-canvas: #0c0d10`
    - `--bg-sidebar: #111317`
    - `--bg-surface: #16191f`
    - `--bg-card: #16191f`
    - `--bg-card-2: #1c2028`
    - `--bg-card-hover: #1e232c`
    - `--bg-input: #101217`
    - `--border-subtle: rgba(255, 255, 255, 0.075)`
    - `--border-strong: rgba(255, 255, 255, 0.14)`
    - `--text-primary: #eef0f4`
    - `--text-secondary: #98a1b0`
    - `--text-muted: #667080`
  - **Clean Light (`light`)**:
    - `--bg-canvas: #f3f5f8`
    - `--bg-sidebar: #eaedf3`
    - `--bg-surface: #ffffff`
    - `--bg-card: #ffffff`
    - `--bg-card-2: #f6f8fb`
    - `--bg-card-hover: #f0f4f9`
    - `--bg-input: #ffffff`
    - `--border-subtle: #dce2ec`
    - `--border-strong: #c4cedd`
    - `--text-primary: #0f172a`
    - `--text-secondary: #475569`
    - `--text-muted: #64748b`
- **Restrained Accent (`data-accent="blue|emerald|indigo|amber"`, default `blue` `#1a9dff` / `#0a7cff`)**:
  - Used ONLY for primary action button, active nav indicator, active toggle switch, and progress bars.
  - Status colors (`--status-ok: #16a34a/#22c55e`, `--status-warn: #d97706/#f59e0b`, `--status-err: #dc2626/#ef4444`) used ONLY for real status.
- **Typography**:
  - Display/titles/big numbers: `'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif`
  - Body: `'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif`
  - Mono (technical details, logs, eyebrows): `'Cascadia Mono', 'Consolas', monospace`
  - All numeric readouts use `font-variant-numeric: tabular-nums`.

## 2. Telemetry Payload Contract (`monitor.sampleTelemetry()`)
```js
{
  timestamp: number,
  cpuPercent: number,            // 0..100
  cpuTempC: number | null,       // °C or null
  cpuTempSource: string | null,  // 'HWiNFO' | 'ACPI' | null
  gpuPercent: number | null,     // 0..100
  gpuTempC: number | null,       // °C (via D3DKMT or nvidia-smi)
  gpuTempSource: string | null,  // 'D3DKMT' | 'nvidia-smi' | null
  gpuVramUsedBytes: number | null,
  gpuVramTotalBytes: number | null,
  gpuFanRpm: number | null,
  gpuPowerW: number | null,
  diskPercent: number | null,    // 0..100
  ramUsedPercent: number,        // 0..100
  ramUsedBytes: number,
  ramTotalBytes: number,
  uptimeSeconds: number,
  netRxBps: number,
  netTxBps: number,
}
```

## 3. Shared CSS Classes & `window.PulseUI` Helpers (for all `pages/*.js`)
Keep ALL existing `window.PulseUI` methods intact (`escapeHtml`, `formatBytes`, `formatUptime`, `toast`, `confirm`, `showInfoModal`, `closeInfoModal`, `runTask`, `navigate`, `renderScoreRing`, `drawSparkline`, `setAccent`, `getSettings`, `updateSettings`, `refreshAppInfo`, `state`, `registerPage`), and ADD:
- `PulseUI.setTheme(theme)` (`'dark' | 'light'`)
- `PulseUI.toggleTheme()`
- `PulseUI.toggleSidebar()`
- `PulseUI.icon(name, size = 18)` — returns crisp inline SVG string for icons (`cpu`, `gpu`, `ram`, `disk`, `shield`, `bolt`, `check`, `warn`, `sparkle`, `gamepad`, `network`, `clean`, `wrench`, `history`, `settings`, `sun`, `moon`, `chevron`, `info`, `refresh`, `play`, `apps`, `startup`, `debloat`, `profiles`, `tweaks`, `home`, `thermometer`).
- New clean CSS classes available to pages:
  - `.dash-greeting`, `.dash-hero-grid`, `.hub-ring-card`, `.ring-areas-list`, `.ring-area-row`
  - `.hw-cards-grid`, `.hw-part-card`, `.hw-part-head`, `.hw-part-icon`, `.hw-part-metric`, `.hw-part-bar`, `.hw-part-sub`
  - `.quick-cards-grid`, `.quick-action-card`
  - `.goal-chips`, `.goal-chip`, `.goal-chip.active`
  - `.tweak-row-card`, `.tweak-row-main`, `.tweak-row-details`, `.tweak-expand-btn`
  - `.switch` (clean native-style toggle switch: `<label class="switch"><input type="checkbox" ... /><span class="switch-slider"></span></label>`)
  - `.tabular` (`font-variant-numeric: tabular-nums`)
  - Preserve existing generic classes (`.page-header`, `.card`, `.btn`, `.btn-primary`, `.btn-ghost`, `.btn-danger-soft`, `.badge`, `.badge-ok`, `.badge-warn`, `.badge-err`, `.badge-cyan`, `.badge-muted`, `.tabs`, `.tab-btn`, `.input`, `.grid-2`, `.grid-3`, `.table`, etc.) styled cleanly in the new non-slop design system so all 14 pages immediately look unified and crisp!
