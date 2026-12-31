(function () {
  'use strict';

  let svgUid = 1;
  function nextId(prefix) {
    return `pa_${prefix}_${svgUid++}`;
  }

  function esc(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeColor(color, fallback = 'var(--accent)') {
    if (typeof color !== 'string') return fallback;
    const trimmed = color.trim();
    if (/^(#[0-9a-fA-F]{3,8}|rgba?\([0-9.,\s%]+\)|var\(--[a-zA-Z0-9_-]+(?:\s*,\s*#[0-9a-fA-F]{3,8})?\))$/.test(trimmed)) {
      return trimmed;
    }
    return fallback;
  }

  function truncate(str, max) {
    const s = String(str || '').trim();
    if (s.length <= max) return s;
    return `${s.slice(0, Math.max(1, max - 1))}…`;
  }

  function cleanDiskShortName(disk) {
    const raw = String((disk && (disk.model || disk.name)) || '').trim();
    if (!raw) return '';
    const cleaned = raw
      .replace(/\b(NVMe|SSD|HDD|USB|Device|Disk|Drive|SATA|M\.2|PCIe|2\.5|3\.5)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    return truncate(cleaned || raw, 14);
  }

  /**
   * Realistic metallic CPU package with green/dark substrate border,
   * brushed aluminum IHS, engraved brand/model text, and gold pin-1 triangle.
   */
  function cpuChip(brand = 'CPU', modelShort = '') {
    const ihsId = nextId('cpu_ihs');
    const subId = nextId('cpu_sub');
    const bRaw = String(brand || '').trim();
    const bUp = bRaw.toUpperCase();
    const isAmd = /AMD|RYZEN|ATHLON|THREADRIPPER/i.test(bRaw + ' ' + modelShort);
    const isIntel = /INTEL|CORE|XEON|PENTIUM|CELERON/i.test(bRaw + ' ' + modelShort);

    const topLabel = esc(truncate(isAmd ? 'AMD RYZEN' : isIntel ? 'INTEL CORE' : (bUp || 'PROCESSOR'), 13));
    const subLabel = esc(truncate(modelShort || (isAmd ? 'SERIES' : isIntel ? 'PROCESSOR' : 'x64'), 15));
    const accentStrip = isAmd ? '#f97316' : '#2294ff';

    return `
      <svg viewBox="0 0 112 112" width="96" height="96" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="${subId}" x1="8" y1="8" x2="104" y2="104" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#13382c" />
            <stop offset="100%" stop-color="#0b221b" />
          </linearGradient>
          <linearGradient id="${ihsId}" x1="20" y1="18" x2="92" y2="94" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#cbd5e1" />
            <stop offset="48%" stop-color="#94a3b8" />
            <stop offset="100%" stop-color="#64748b" />
          </linearGradient>
        </defs>
        <!-- Outer PCB Substrate -->
        <rect x="6" y="6" width="100" height="100" rx="8" fill="url(#${subId})" stroke="#2a6b55" stroke-width="1.5" />
        <!-- Substrate SMD capacitors -->
        <rect x="14" y="10" width="6" height="2.4" rx="0.8" fill="#d4a74a" opacity="0.85" />
        <rect x="24" y="10" width="6" height="2.4" rx="0.8" fill="#d4a74a" opacity="0.85" />
        <rect x="82" y="10" width="6" height="2.4" rx="0.8" fill="#d4a74a" opacity="0.85" />
        <rect x="92" y="10" width="6" height="2.4" rx="0.8" fill="#d4a74a" opacity="0.85" />
        <rect x="14" y="99.6" width="6" height="2.4" rx="0.8" fill="#d4a74a" opacity="0.85" />
        <rect x="82" y="99.6" width="6" height="2.4" rx="0.8" fill="#d4a74a" opacity="0.85" />
        <!-- Brushed Aluminum IHS -->
        <path d="M24 18 H88 L94 24 V88 L88 94 H24 L18 88 V24 Z" fill="url(#${ihsId})" stroke="#e2e8f0" stroke-opacity="0.55" stroke-width="1.2" />
        <!-- Inner Bevel -->
        <rect x="24" y="24" width="64" height="64" rx="4" fill="none" stroke="#1e293b" stroke-opacity="0.28" stroke-width="1" />
        <!-- Subtle Brushed Lines -->
        <line x1="25" y1="32" x2="87" y2="32" stroke="#ffffff" stroke-opacity="0.18" stroke-width="0.7" />
        <line x1="25" y1="80" x2="87" y2="80" stroke="#0f172a" stroke-opacity="0.16" stroke-width="0.7" />
        <!-- Brand Accent Bar -->
        <rect x="34" y="37" width="44" height="2.5" rx="1.25" fill="${accentStrip}" opacity="0.9" />
        <!-- Engraved Text -->
        <text x="56" y="55" text-anchor="middle" fill="#0f172a" font-family="Segoe UI, system-ui, sans-serif" font-size="9.5" font-weight="800" letter-spacing="0.4">${topLabel}</text>
        <text x="56" y="69" text-anchor="middle" fill="#1e293b" font-family="Cascadia Mono, Consolas, monospace" font-size="8.2" font-weight="700">${subLabel}</text>
        <!-- Micro laser etching marks -->
        <line x1="38" y1="77" x2="74" y2="77" stroke="#334155" stroke-opacity="0.45" stroke-width="0.8" stroke-dasharray="3 2" />
        <!-- Gold Pin-1 Corner Triangle -->
        <polygon points="10,94 10,102 18,102" fill="#f5b942" />
      </svg>
    `;
  }

  /**
   * Realistic dual-fan graphics card SVG (dark shroud, 2 multi-blade fans,
   * cobalt/brand accent strip, cleaned modelShort silkscreen, PCIe gold pins).
   */
  function gpuCard(brand = 'GPU', modelShort = '') {
    const shroudId = nextId('gpu_sh');
    const fanBgId = nextId('gpu_fb');
    const bStr = String(brand || '').trim();
    const mStr = String(modelShort || '').trim();
    const combined = `${bStr} ${mStr}`;
    const isNvidia = /NVIDIA|GEFORCE|RTX|GTX/i.test(combined);
    const isAmd = /AMD|RADEON|RX\s?\d/i.test(combined);
    const isIntel = /INTEL|ARC/i.test(combined);
    const stripColor = isNvidia ? '#22c55e' : isAmd ? '#ef4444' : isIntel ? '#38bdf8' : '#2294ff';
    const defaultTag = isNvidia ? 'GEFORCE' : isAmd ? 'RADEON' : isIntel ? 'INTEL ARC' : (bStr.toUpperCase() || 'GPU');
    const silkscreen = esc(truncate(mStr || defaultTag, 14));

    function fanBlades(cx, cy) {
      let blades = '';
      for (let i = 0; i < 7; i++) {
        const angle = (i * 360) / 7;
        blades += `<path d="M${cx} ${cy} Q${cx + 7} ${cy - 10} ${cx + 17} ${cy - 5} Q${cx + 12} ${cy + 2} ${cx} ${cy} Z" fill="#334155" stroke="#475569" stroke-width="0.5" transform="rotate(${angle} ${cx} ${cy})" />`;
      }
      return `
        <circle cx="${cx}" cy="${cy}" r="20.5" fill="url(#${fanBgId})" stroke="#263954" stroke-width="1.4" />
        ${blades}
        <circle cx="${cx}" cy="${cy}" r="5.5" fill="#1e293b" stroke="#64748b" stroke-width="1" />
        <circle cx="${cx}" cy="${cy}" r="2" fill="${stripColor}" opacity="0.85" />
      `;
    }

    return `
      <svg viewBox="0 0 184 96" width="164" height="86" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="${shroudId}" x1="12" y1="10" x2="174" y2="80" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#1c2a3f" />
            <stop offset="55%" stop-color="#111b2b" />
            <stop offset="100%" stop-color="#0b121e" />
          </linearGradient>
          <radialGradient id="${fanBgId}" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#070d17" />
            <stop offset="100%" stop-color="#0f1c2e" />
          </radialGradient>
        </defs>
        <!-- I/O Metal Bracket (Left) -->
        <path d="M8 10 H15 V86 H11 V78 H8 Z" fill="#94a3b8" stroke="#475569" stroke-width="0.9" />
        <rect x="6" y="8" width="11" height="4" rx="1" fill="#cbd5e1" />
        <!-- GPU Shroud Body -->
        <path d="M15 14 H168 L176 22 V72 L168 78 H15 Z" fill="url(#${shroudId})" stroke="#2d4566" stroke-width="1.4" />
        <!-- Top Cobalt / Brand Accent LED Strip -->
        <rect x="24" y="17.5" width="64" height="3" rx="1.5" fill="${stripColor}" />
        <!-- Model Silkscreen Tag -->
        <text x="164" y="22.8" text-anchor="end" fill="#cbd5e1" font-family="Cascadia Mono, Consolas, monospace" font-size="7.2" font-weight="700" letter-spacing="0.4">${silkscreen}</text>
        <!-- Diagonal Geometric Shroud Accents -->
        <path d="M22 72 L30 64 M156 72 L166 62" stroke="#2294ff" stroke-opacity="0.35" stroke-width="1.4" stroke-linecap="round" />
        <!-- Dual Multi-Blade Fans -->
        ${fanBlades(62, 48)}
        ${fanBlades(128, 48)}
        <!-- PCIe x16 Gold Connector Edge -->
        <rect x="34" y="78" width="84" height="8" rx="1.5" fill="#13382c" stroke="#1e4d3d" stroke-width="0.8" />
        <g fill="#e5b94c">
          <rect x="38" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="42.5" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="47" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="55" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="59.5" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="64" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="68.5" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="73" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="77.5" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="82" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="86.5" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="91" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="95.5" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="100" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="104.5" y="80" width="2.2" height="5" rx="0.4" />
          <rect x="109" y="80" width="2.2" height="5" rx="0.4" />
        </g>
        <!-- PCIe Key Notch -->
        <rect x="51" y="82" width="2.8" height="4.5" fill="#060d18" />
      </svg>
    `;
  }

  /**
   * Compact integrated GPU silicon die SVG (for Intel UHD/Iris, AMD Radeon APU, etc.).
   */
  function igpuChip(brand = 'iGPU', modelShort = '') {
    const subId = nextId('igpu_sub');
    const dieId = nextId('igpu_die');
    const combined = `${brand || ''} ${modelShort || ''}`;
    const isAmd = /AMD|RADEON|VEGA/i.test(combined);
    const isIntel = /INTEL|UHD|IRIS|HD\s*GRAPHICS/i.test(combined);
    const accentColor = isAmd ? '#ef4444' : isIntel ? '#38bdf8' : '#2294ff';
    const topTag = esc(truncate(isAmd ? 'RADEON iGPU' : isIntel ? 'INTEL iGPU' : (String(brand || 'iGPU').toUpperCase()), 13));
    const subTag = esc(truncate(modelShort || 'INTEGRATED', 14));

    return `
      <svg viewBox="0 0 116 96" width="104" height="86" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="${subId}" x1="10" y1="8" x2="106" y2="88" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#12273d" />
            <stop offset="100%" stop-color="#091524" />
          </linearGradient>
          <linearGradient id="${dieId}" x1="26" y1="22" x2="90" y2="74" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#334155" />
            <stop offset="50%" stop-color="#1e293b" />
            <stop offset="100%" stop-color="#0f172a" />
          </linearGradient>
        </defs>
        <!-- Compact BGA Package Substrate -->
        <rect x="10" y="8" width="96" height="80" rx="8" fill="url(#${subId})" stroke="#2a4c73" stroke-width="1.4" />
        <!-- Micro SMD Array -->
        <g fill="#d4a74a" opacity="0.85">
          <rect x="20" y="13" width="5" height="2" rx="0.5" />
          <rect x="30" y="13" width="5" height="2" rx="0.5" />
          <rect x="81" y="13" width="5" height="2" rx="0.5" />
          <rect x="91" y="13" width="5" height="2" rx="0.5" />
          <rect x="20" y="81" width="5" height="2" rx="0.5" />
          <rect x="81" y="81" width="5" height="2" rx="0.5" />
        </g>
        <!-- Exposed Silicon Die -->
        <rect x="24" y="21" width="68" height="54" rx="5" fill="url(#${dieId})" stroke="${accentColor}" stroke-opacity="0.65" stroke-width="1.3" />
        <!-- Die Trace Accents -->
        <rect x="30" y="27" width="56" height="2.4" rx="1.2" fill="${accentColor}" opacity="0.9" />
        <line x1="30" y1="67" x2="86" y2="67" stroke="${accentColor}" stroke-opacity="0.35" stroke-width="0.9" stroke-dasharray="4 3" />
        <!-- Silkscreen Labels -->
        <text x="58" y="45" text-anchor="middle" fill="#e2efff" font-family="Segoe UI, system-ui, sans-serif" font-size="8.4" font-weight="800" letter-spacing="0.4">${topTag}</text>
        <text x="58" y="58" text-anchor="middle" fill="#8ba5c4" font-family="Cascadia Mono, Consolas, monospace" font-size="7.4" font-weight="700">${subTag}</text>
        <!-- Gold Pin-1 Triangle -->
        <polygon points="14,76 14,84 22,84" fill="#f5b942" />
      </svg>
    `;
  }

  /**
   * 2 stacked horizontal DDR4/DDR5 RAM modules with metallic heatsink ridges,
   * speed badge, and gold contact pins.
   */
  function ramSticks(speedText = 'DDR4') {
    const hsId = nextId('ram_hs');
    const badge = esc(truncate(speedText || 'DDR4', 14));

    function stick(yOffset, showBadge) {
      let pins = '';
      for (let x = 14; x <= 154; x += 5) {
        if (x >= 88 && x <= 94) continue; // DIMM key notch
        pins += `<rect x="${x}" y="${yOffset + 27}" width="2.8" height="4.5" rx="0.4" fill="#e5b94c" />`;
      }
      return `
        <g>
          <!-- Top Light / Accent Diffuser Bar -->
          <rect x="12" y="${yOffset}" width="148" height="3.2" rx="1.6" fill="#2294ff" opacity="0.88" />
          <!-- Metallic Heatsink Body -->
          <path d="M8 ${yOffset + 5} L14 ${yOffset + 3.2} H158 L164 ${yOffset + 5} V${yOffset + 26} H8 Z" fill="url(#${hsId})" stroke="#334c70" stroke-width="1.1" />
          <!-- Heatsink Ridges -->
          <line x1="20" y1="${yOffset + 9}" x2="46" y2="${yOffset + 9}" stroke="#64748b" stroke-opacity="0.55" stroke-width="1.2" />
          <line x1="20" y1="${yOffset + 14}" x2="40" y2="${yOffset + 14}" stroke="#64748b" stroke-opacity="0.4" stroke-width="1.2" />
          <line x1="126" y1="${yOffset + 9}" x2="152" y2="${yOffset + 9}" stroke="#64748b" stroke-opacity="0.55" stroke-width="1.2" />
          <line x1="132" y1="${yOffset + 14}" x2="152" y2="${yOffset + 14}" stroke="#64748b" stroke-opacity="0.4" stroke-width="1.2" />
          <!-- Center Label Plate -->
          <rect x="54" y="${yOffset + 7.5}" width="64" height="14" rx="3" fill="#091424" stroke="#2294ff" stroke-opacity="0.45" stroke-width="0.9" />
          <text x="86" y="${yOffset + 17.3}" text-anchor="middle" fill="#e2efff" font-family="Cascadia Mono, Consolas, monospace" font-size="8" font-weight="700">${showBadge ? badge : 'DUAL CH'}</text>
          <!-- PCB Bottom Strip + Gold Pins -->
          <rect x="10" y="${yOffset + 26}" width="152" height="6" rx="1" fill="#0f2d23" />
          ${pins}
          <!-- Key Notch -->
          <rect x="89" y="${yOffset + 28}" width="4" height="4.5" fill="#060d18" />
        </g>
      `;
    }

    return `
      <svg viewBox="0 0 172 86" width="156" height="78" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="${hsId}" x1="8" y1="0" x2="164" y2="30" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#25354d" />
            <stop offset="50%" stop-color="#172336" />
            <stop offset="100%" stop-color="#0f1826" />
          </linearGradient>
        </defs>
        ${stick(6, true)}
        ${stick(46, false)}
      </svg>
    `;
  }

  /**
   * M.2 NVMe stick (dark PCB, silver controller, 2 NAND chips, M-key notch)
   * OR 2.5" SATA SSD casing with brand accent bar and model label.
   */
  function ssdDrive(isNvme = true, modelShort = '') {
    const bodyId = nextId('ssd_bd');
    const label = esc(truncate(modelShort || (isNvme ? 'NVMe M.2' : 'SATA SSD'), 14));

    if (isNvme) {
      return `
        <svg viewBox="0 0 172 68" width="156" height="62" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <defs>
            <linearGradient id="${bodyId}" x1="10" y1="12" x2="162" y2="56" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#162336" />
              <stop offset="100%" stop-color="#0b1320" />
            </linearGradient>
          </defs>
          <!-- M.2 PCB with Half-Circle Screw Cutout on Right -->
          <path d="M22 14 H160 A4 4 0 0 1 164 18 V29 A5 5 0 0 0 164 39 V50 A4 4 0 0 1 160 54 H22 Z" fill="url(#${bodyId})" stroke="#2a4365" stroke-width="1.4" />
          <!-- M-Key Gold Connector (Left) -->
          <rect x="8" y="18" width="14" height="32" rx="1.5" fill="#13382c" />
          <g fill="#e5b94c">
            <rect x="9.5" y="20" width="10" height="2.2" rx="0.4" />
            <rect x="9.5" y="24" width="10" height="2.2" rx="0.4" />
            <rect x="9.5" y="28" width="10" height="2.2" rx="0.4" />
            <rect x="9.5" y="36" width="10" height="2.2" rx="0.4" />
            <rect x="9.5" y="40" width="10" height="2.2" rx="0.4" />
            <rect x="9.5" y="44" width="10" height="2.2" rx="0.4" />
          </g>
          <!-- M-Key Notch -->
          <rect x="8" y="31.5" width="9" height="3.2" fill="#060d18" />
          <!-- Silver Controller IC -->
          <rect x="30" y="22" width="24" height="24" rx="2.5" fill="#94a3b8" stroke="#cbd5e1" stroke-width="0.9" />
          <rect x="34" y="26" width="16" height="16" rx="1.5" fill="#64748b" />
          <!-- DRAM Cache -->
          <rect x="60" y="26" width="12" height="16" rx="1.5" fill="#1e293b" stroke="#475569" stroke-width="0.8" />
          <!-- 2 NAND Flash Chips -->
          <rect x="78" y="20" width="34" height="28" rx="2.5" fill="#111827" stroke="#334155" stroke-width="1" />
          <rect x="118" y="20" width="34" height="28" rx="2.5" fill="#111827" stroke="#334155" stroke-width="1" />
          <!-- Cobalt Accent & Model Label -->
          <rect x="81" y="23" width="68" height="2.5" rx="1.25" fill="#2294ff" />
          <text x="115" y="38" text-anchor="middle" fill="#cbd5e1" font-family="Cascadia Mono, Consolas, monospace" font-size="7.5" font-weight="700">${label}</text>
          <text x="115" y="45" text-anchor="middle" fill="#5ab6ff" font-family="Segoe UI, sans-serif" font-size="6" font-weight="700">PCIe NVMe</text>
        </svg>
      `;
    }

    // 2.5" SATA SSD Casing
    return `
      <svg viewBox="0 0 132 88" width="120" height="80" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="${bodyId}" x1="12" y1="8" x2="120" y2="80" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#24334a" />
            <stop offset="100%" stop-color="#111b2b" />
          </linearGradient>
        </defs>
        <!-- Outer Metallic Enclosure -->
        <rect x="10" y="8" width="112" height="72" rx="7" fill="url(#${bodyId})" stroke="#345075" stroke-width="1.4" />
        <!-- Corner Screws -->
        <circle cx="18" cy="16" r="2.2" fill="#475569" />
        <circle cx="114" cy="16" r="2.2" fill="#475569" />
        <circle cx="18" cy="72" r="2.2" fill="#475569" />
        <circle cx="114" cy="72" r="2.2" fill="#475569" />
        <!-- Brand Accent Bar -->
        <rect x="22" y="24" width="88" height="4" rx="2" fill="#2294ff" />
        <!-- Center Sticker -->
        <rect x="24" y="34" width="84" height="28" rx="4" fill="#091424" stroke="#2294ff" stroke-opacity="0.3" stroke-width="0.9" />
        <text x="66" y="46.5" text-anchor="middle" fill="#e2efff" font-family="Cascadia Mono, Consolas, monospace" font-size="8.2" font-weight="700">${label}</text>
        <text x="66" y="57" text-anchor="middle" fill="#8ba5c4" font-family="Segoe UI, sans-serif" font-size="6.5" font-weight="600">2.5&quot; SOLID STATE</text>
        <!-- SATA Connector Bottom -->
        <rect x="34" y="76" width="24" height="4" rx="1" fill="#e5b94c" opacity="0.85" />
        <rect x="64" y="76" width="14" height="4" rx="1" fill="#e5b94c" opacity="0.85" />
      </svg>
    `;
  }

  /**
   * 3.5" metallic HDD with platter rings, spindle hub, and actuator arm.
   */
  function hddDrive(modelShort = '') {
    const bodyId = nextId('hdd_bd');
    const platterId = nextId('hdd_pl');
    const label = esc(truncate(modelShort || 'SATA HDD', 12));

    return `
      <svg viewBox="0 0 132 92" width="120" height="84" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="${bodyId}" x1="12" y1="6" x2="120" y2="86" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#2c3a4f" />
            <stop offset="100%" stop-color="#141e2e" />
          </linearGradient>
          <radialGradient id="${platterId}" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#cbd5e1" />
            <stop offset="65%" stop-color="#64748b" />
            <stop offset="100%" stop-color="#334155" />
          </radialGradient>
        </defs>
        <!-- Outer Metallic Chassis -->
        <rect x="10" y="6" width="112" height="80" rx="7" fill="url(#${bodyId})" stroke="#476082" stroke-width="1.4" />
        <!-- Corner Screws -->
        <circle cx="17" cy="13" r="2" fill="#64748b" />
        <circle cx="115" cy="13" r="2" fill="#64748b" />
        <circle cx="17" cy="79" r="2" fill="#64748b" />
        <circle cx="115" cy="79" r="2" fill="#64748b" />
        <!-- Magnetic Platter Disc -->
        <circle cx="52" cy="44" r="27" fill="url(#${platterId})" stroke="#94a3b8" stroke-width="1.1" />
        <circle cx="52" cy="44" r="20" fill="none" stroke="#e2e8f0" stroke-opacity="0.28" stroke-width="0.9" />
        <circle cx="52" cy="44" r="13" fill="none" stroke="#0f172a" stroke-opacity="0.32" stroke-width="0.9" />
        <!-- Spindle Hub -->
        <circle cx="52" cy="44" r="6.5" fill="#1e293b" stroke="#cbd5e1" stroke-width="1.1" />
        <circle cx="52" cy="44" r="2.2" fill="#94a3b8" />
        <!-- Actuator Arm -->
        <path d="M98 64 L66 47 L69 42 L103 57 Z" fill="#cbd5e1" stroke="#334155" stroke-width="0.8" />
        <circle cx="99" cy="60" r="6" fill="#1e293b" stroke="#64748b" stroke-width="1.1" />
        <circle cx="99" cy="60" r="2" fill="#2294ff" />
        <!-- Model Label Plate -->
        <rect x="78" y="15" width="36" height="19" rx="3" fill="#091424" stroke="#2294ff" stroke-opacity="0.4" stroke-width="0.9" />
        <text x="96" y="23.5" text-anchor="middle" fill="#e2efff" font-family="Cascadia Mono, Consolas, monospace" font-size="6.4" font-weight="700">${label}</text>
        <text x="96" y="31" text-anchor="middle" fill="#8ba5c4" font-family="Segoe UI, sans-serif" font-size="5.4" font-weight="700">3.5&quot; HDD</text>
        <!-- SATA Pins -->
        <rect x="36" y="82" width="24" height="4" rx="1" fill="#e5b94c" opacity="0.85" />
        <rect x="66" y="82" width="14" height="4" rx="1" fill="#e5b94c" opacity="0.85" />
      </svg>
    `;
  }

  /**
   * USB removable storage SVGs:
   * - 'stick': USB pen drive
   * - 'extssd': portable SSD enclosure + USB cable
   * - 'exthd': external HDD enclosure + platter motif + USB cable
   */
  function usbDrive(kind = 'stick', modelShort = '') {
    const bodyId = nextId('usb_bd');
    const mode = String(kind || 'stick').toLowerCase();

    if (mode === 'extssd') {
      const label = esc(truncate(modelShort || 'PORTABLE SSD', 12));
      return `
        <svg viewBox="0 0 156 88" width="140" height="80" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <defs>
            <linearGradient id="${bodyId}" x1="16" y1="14" x2="112" y2="74" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#22344d" />
              <stop offset="100%" stop-color="#0e1828" />
            </linearGradient>
          </defs>
          <!-- USB-C Cable Pigtail -->
          <path d="M112 44 H126 Q138 44 138 32 V24" stroke="#475569" stroke-width="3.2" stroke-linecap="round" fill="none" />
          <rect x="133" y="14" width="10" height="12" rx="2" fill="#94a3b8" stroke="#475569" stroke-width="0.9" />
          <!-- Compact Ribbed Portable SSD Body -->
          <rect x="14" y="14" width="98" height="60" rx="10" fill="url(#${bodyId})" stroke="#385a85" stroke-width="1.4" />
          <rect x="24" y="23" width="78" height="3" rx="1.5" fill="#2294ff" />
          <rect x="24" y="33" width="78" height="24" rx="4" fill="#091424" stroke="#2294ff" stroke-opacity="0.35" stroke-width="0.9" />
          <text x="63" y="44" text-anchor="middle" fill="#e2efff" font-family="Cascadia Mono, Consolas, monospace" font-size="7.6" font-weight="700">${label}</text>
          <text x="63" y="53" text-anchor="middle" fill="#5ab6ff" font-family="Segoe UI, sans-serif" font-size="5.8" font-weight="700">USB-C SSD</text>
          <circle cx="104" cy="64" r="2" fill="#22c55e" />
        </svg>
      `;
    }

    if (mode === 'exthd') {
      const label = esc(truncate(modelShort || 'EXT HDD', 12));
      return `
        <svg viewBox="0 0 156 88" width="140" height="80" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <defs>
            <linearGradient id="${bodyId}" x1="14" y1="10" x2="112" y2="78" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#1e2d42" />
              <stop offset="100%" stop-color="#0c1524" />
            </linearGradient>
          </defs>
          <!-- USB Cable Pigtail -->
          <path d="M112 44 H126 Q138 44 138 56 V64" stroke="#475569" stroke-width="3.2" stroke-linecap="round" fill="none" />
          <rect x="133" y="62" width="10" height="12" rx="2" fill="#94a3b8" stroke="#475569" stroke-width="0.9" />
          <!-- External HDD Case -->
          <rect x="12" y="10" width="100" height="68" rx="8" fill="url(#${bodyId})" stroke="#345075" stroke-width="1.4" />
          <!-- Subtle Platter Motif -->
          <circle cx="42" cy="44" r="18" fill="none" stroke="#64748b" stroke-opacity="0.55" stroke-width="1.2" />
          <circle cx="42" cy="44" r="11" fill="none" stroke="#475569" stroke-opacity="0.45" stroke-width="1" />
          <circle cx="42" cy="44" r="4" fill="#334155" stroke="#94a3b8" stroke-width="0.9" />
          <!-- Label -->
          <rect x="64" y="28" width="40" height="30" rx="4" fill="#091424" stroke="#2294ff" stroke-opacity="0.35" stroke-width="0.9" />
          <text x="84" y="41" text-anchor="middle" fill="#e2efff" font-family="Cascadia Mono, Consolas, monospace" font-size="6.8" font-weight="700">${label}</text>
          <text x="84" y="51" text-anchor="middle" fill="#8ba5c4" font-family="Segoe UI, sans-serif" font-size="5.6" font-weight="700">EXT HDD</text>
          <circle cx="104" cy="18" r="2" fill="#22c55e" />
        </svg>
      `;
    }

    // Default: 'stick' USB pen drive
    const label = esc(truncate(modelShort || 'USB FLASH', 11));
    return `
      <svg viewBox="0 0 164 68" width="148" height="62" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="${bodyId}" x1="40" y1="14" x2="152" y2="54" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#22354f" />
            <stop offset="100%" stop-color="#0f1b2d" />
          </linearGradient>
        </defs>
        <!-- Metal USB-A Plug (Left) -->
        <rect x="10" y="22" width="32" height="24" rx="2" fill="#cbd5e1" stroke="#64748b" stroke-width="1.1" />
        <rect x="18" y="26" width="6" height="5" rx="0.8" fill="#334155" />
        <rect x="18" y="37" width="6" height="5" rx="0.8" fill="#334155" />
        <!-- Pen Drive Body -->
        <rect x="40" y="14" width="110" height="40" rx="8" fill="url(#${bodyId})" stroke="#385a85" stroke-width="1.4" />
        <!-- Cobalt Accent Strip -->
        <rect x="50" y="19" width="76" height="2.8" rx="1.4" fill="#2294ff" />
        <!-- Label -->
        <text x="90" y="37.5" text-anchor="middle" fill="#e2efff" font-family="Cascadia Mono, Consolas, monospace" font-size="8.2" font-weight="700">${label}</text>
        <text x="90" y="47" text-anchor="middle" fill="#8ba5c4" font-family="Segoe UI, sans-serif" font-size="6" font-weight="700">USB DRIVE</text>
        <!-- Keyring Hole & Activity LED -->
        <circle cx="138" cy="34" r="5" fill="#060d18" stroke="#476082" stroke-width="1.2" />
        <circle cx="50" cy="45" r="2" fill="#22c55e" />
      </svg>
    `;
  }

  /**
   * Smart storage illustration picker based on disk busType, mediaType, removable flag, and model.
   */
  function storageArt(disk) {
    const d = disk && typeof disk === 'object' ? disk : {};
    const bus = String(d.busType || '').trim();
    const media = String(d.mediaType || '').trim();
    const model = String(d.model || d.name || '').trim();
    const combined = `${bus} ${media} ${model}`;
    const shortName = cleanDiskShortName(d);

    const isUsb =
      Boolean(d.removable) ||
      /\busb\b|\bsd\b|removable|removível/i.test(bus + ' ' + media) ||
      /cruzer|datatraveler|pen\s*drive|flash\s*drive|sandisk\s*ultra/i.test(model);

    if (isUsb) {
      if (/\bssd\b|nvme|\bt7\b|\bt5\b|extreme\s*pro|\bx8\b|\bx9\b/i.test(combined)) {
        return usbDrive('extssd', shortName);
      }
      if (/\bhdd\b|elements|my\s*passport|expansion|canvio|backup\s*plus/i.test(combined) || (Number(d.sizeGb) >= 500 && !/ssd/i.test(media))) {
        return usbDrive('exthd', shortName);
      }
      return usbDrive('stick', shortName);
    }

    if (/nvme|m\.2/i.test(combined)) {
      return ssdDrive(true, shortName);
    }
    if (/\bhdd\b|hard\s*disk|barracuda|caviar|ironwolf|skyhawk|p300/i.test(combined)) {
      return hddDrive(shortName);
    }
    return ssdDrive(false, shortName);
  }

  /**
   * Realistic dark PCB motherboard with CPU socket, VRM heatsinks,
   * 4 RAM slots, PCIe x16 reinforced slot, and chipset heatsink with engraved chipsetText.
   */
  function motherboard(chipsetText = '') {
    const pcbId = nextId('mb_pcb');
    const chip = esc(truncate(String(chipsetText || '').trim().toUpperCase(), 6));

    return `
      <svg viewBox="0 0 116 116" width="96" height="96" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="${pcbId}" x1="8" y1="8" x2="108" y2="108" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#142236" />
            <stop offset="100%" stop-color="#0a1322" />
          </linearGradient>
        </defs>
        <!-- PCB Board -->
        <rect x="8" y="8" width="100" height="100" rx="6" fill="url(#${pcbId})" stroke="#2a4569" stroke-width="1.4" />
        <!-- Mounting Holes -->
        <circle cx="14" cy="14" r="2" fill="#475569" />
        <circle cx="102" cy="14" r="2" fill="#475569" />
        <circle cx="14" cy="102" r="2" fill="#475569" />
        <circle cx="102" cy="102" r="2" fill="#475569" />
        <!-- I/O Shroud & Left VRM Heatsink -->
        <rect x="14" y="20" width="14" height="36" rx="2.5" fill="#1e2f47" stroke="#3b5a85" stroke-width="1" />
        <line x1="17" y1="26" x2="25" y2="26" stroke="#2294ff" stroke-width="1.3" />
        <line x1="17" y1="31" x2="25" y2="31" stroke="#2294ff" stroke-opacity="0.55" stroke-width="1.3" />
        <!-- Top VRM Heatsink -->
        <rect x="32" y="14" width="32" height="10" rx="2" fill="#1e2f47" stroke="#3b5a85" stroke-width="1" />
        <!-- CPU Socket -->
        <rect x="34" y="29" width="28" height="28" rx="3" fill="#0d1726" stroke="#94a3b8" stroke-width="1.2" />
        <rect x="39" y="34" width="18" height="18" rx="1.5" fill="#1e293b" stroke="#64748b" stroke-width="0.8" />
        <circle cx="48" cy="43" r="3" fill="#2294ff" opacity="0.45" />
        <!-- 4 DIMM RAM Slots -->
        <rect x="70" y="20" width="4" height="40" rx="1" fill="#1e3a5f" stroke="#38a3ff" stroke-opacity="0.55" stroke-width="0.7" />
        <rect x="77" y="20" width="4" height="40" rx="1" fill="#1e293b" stroke="#475569" stroke-width="0.7" />
        <rect x="84" y="20" width="4" height="40" rx="1" fill="#1e3a5f" stroke="#38a3ff" stroke-opacity="0.55" stroke-width="0.7" />
        <rect x="91" y="20" width="4" height="40" rx="1" fill="#1e293b" stroke="#475569" stroke-width="0.7" />
        <!-- M.2 Shield -->
        <rect x="24" y="64" width="38" height="8" rx="1.5" fill="#1e2f47" stroke="#3b5a85" stroke-width="0.9" />
        <!-- Reinforced PCIe x16 Slot -->
        <rect x="20" y="78" width="48" height="6" rx="1.2" fill="#0f172a" stroke="#cbd5e1" stroke-width="1.1" />
        <!-- Secondary PCIe Slot -->
        <rect x="20" y="90" width="38" height="4.5" rx="1" fill="#0f172a" stroke="#475569" stroke-width="0.9" />
        <!-- Chipset Heatsink (Bottom Right) -->
        <path d="M72 70 H99 V97 H78 L72 91 Z" fill="#1b2c45" stroke="#2294ff" stroke-opacity="0.65" stroke-width="1.1" />
        ${
          chip
            ? `<text x="86" y="86.5" text-anchor="middle" fill="#7cc4ff" font-family="Cascadia Mono, Consolas, monospace" font-size="7.4" font-weight="800" letter-spacing="0.2">${chip}</text>`
            : `<path d="M78 80 L93 80 M78 85 L90 85" stroke="#2294ff" stroke-width="1.4" stroke-linecap="round" />`
        }
      </svg>
    `;
  }

  /**
   * Sleek thin-bezel monitor on stand displaying resolution and refresh rate cleanly on screen.
   */
  function monitor(resText = '1920×1080', hzText = '60 Hz') {
    const scrId = nextId('mon_scr');
    const res = esc(truncate(resText || '1920×1080', 14));
    const hz = esc(truncate(hzText || '60 Hz', 10));

    return `
      <svg viewBox="0 0 144 96" width="132" height="88" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id="${scrId}" x1="12" y1="10" x2="132" y2="72" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#0f2544" />
            <stop offset="100%" stop-color="#071224" />
          </linearGradient>
        </defs>
        <!-- Outer Thin Bezel -->
        <rect x="10" y="8" width="124" height="68" rx="5" fill="#182436" stroke="#36537a" stroke-width="1.4" />
        <!-- Display Panel -->
        <rect x="14" y="12" width="116" height="58" rx="2.5" fill="url(#${scrId})" />
        <!-- Subtle Top Screen Glint -->
        <path d="M14 14.5 A2.5 2.5 0 0 1 16.5 12 H76 L46 70 H16.5 A2.5 2.5 0 0 1 14 67.5 Z" fill="#2294ff" fill-opacity="0.06" />
        <!-- Resolution Text -->
        <text x="72" y="38" text-anchor="middle" fill="#f1f6fc" font-family="Cascadia Mono, Consolas, monospace" font-size="11.5" font-weight="700">${res}</text>
        <!-- Refresh Rate Pill -->
        <rect x="48" y="45" width="48" height="15" rx="7.5" fill="#2294ff" fill-opacity="0.18" stroke="#2294ff" stroke-opacity="0.55" stroke-width="0.9" />
        <text x="72" y="55.3" text-anchor="middle" fill="#7cc4ff" font-family="Cascadia Mono, Consolas, monospace" font-size="8.5" font-weight="700">${hz}</text>
        <!-- Chin Status LED -->
        <circle cx="72" cy="73" r="1.3" fill="#22c55e" />
        <!-- Monitor Stand Neck -->
        <path d="M64 76 H80 L83 87 H61 Z" fill="#263852" stroke="#3c567a" stroke-width="0.9" />
        <!-- Stand Base -->
        <rect x="44" y="86.5" width="56" height="4.5" rx="2.25" fill="#324969" />
      </svg>
    `;
  }

  /**
   * 44px circular SVG progress ring with crisp centered value + tiny label below.
   */
  function miniGauge(percent = 0, valueText = '', subLabel = '', color = 'var(--accent)', title = '') {
    const pct = Math.max(0, Math.min(100, Number(percent) || 0));
    const size = 44;
    const stroke = 3.8;
    const r = (size - stroke) / 2;
    const circ = 2 * Math.PI * r;
    const offset = circ - (pct / 100) * circ;
    const strokeCol = safeColor(color, 'var(--accent)');
    const valStr = esc(valueText !== '' && valueText !== null && valueText !== undefined ? valueText : `${Math.round(pct)}%`);
    const subStr = esc(subLabel || '');
    const titleAttr = title ? ` title="${esc(title)}"` : '';

    return `
      <div class="hw-mini-gauge"${titleAttr}>
        <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
          <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--track-bg)" stroke-width="${stroke}" />
          <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${strokeCol}" stroke-width="${stroke}"
            stroke-linecap="round"
            stroke-dasharray="${circ.toFixed(2)}"
            stroke-dashoffset="${offset.toFixed(2)}"
            transform="rotate(-90 ${size / 2} ${size / 2})" />
          <text x="${size / 2}" y="${size / 2 + 3.4}" text-anchor="middle" fill="var(--text-primary)"
            font-family="Cascadia Mono, Consolas, monospace" font-size="9.5" font-weight="700">${valStr}</text>
        </svg>
        ${subStr ? `<span class="hw-mini-gauge-label">${subStr}</span>` : ''}
      </div>
    `;
  }

  /**
   * Renders `.seg-pill-bar` with `totalPills` (default 36) vertical rounded pills
   * proportionally colored by `items = [{ label, percent, color }]`.
   */
  function segmentedBar(items = [], totalPills = 36) {
    const count = Math.max(4, Math.min(120, Math.round(Number(totalPills) || 36)));
    const normalized = Array.isArray(items)
      ? items
          .map((it) => ({
            label: String((it && it.label) || ''),
            percent: Math.max(0, Number(it && it.percent) || 0),
            color: safeColor(it && it.color, 'var(--accent)'),
          }))
          .filter((it) => it.percent > 0)
      : [];

    const allocations = [];
    let allocated = 0;
    for (const it of normalized) {
      const want = Math.round((it.percent / 100) * count);
      const take = Math.max(it.percent >= 1 ? 1 : 0, want);
      const clamped = Math.min(take, Math.max(0, count - allocated));
      if (clamped > 0) {
        allocations.push({ ...it, pills: clamped });
        allocated += clamped;
      }
    }

    const pillsHtml = [];
    for (const seg of allocations) {
      const title = esc(seg.label ? `${seg.label}: ${Math.round(seg.percent)}%` : `${Math.round(seg.percent)}%`);
      for (let i = 0; i < seg.pills; i++) {
        pillsHtml.push(`<span class="seg-pill" style="background:${seg.color}" title="${title}"></span>`);
      }
    }
    for (let i = allocated; i < count; i++) {
      pillsHtml.push('<span class="seg-pill"></span>');
    }

    return `<div class="seg-pill-bar" role="img" aria-label="Barra segmentada de uso">${pillsHtml.join('')}</div>`;
  }

  /**
   * Pro-esports wireless gaming mouse SVG (superlight aerodynamic silhouette,
   * split L/R triggers, notched scroll wheel, side thumb buttons, DPI LED,
   * and subtle PulseControl palm emblem).
   */
  function gamingMouse(opts = {}) {
    const optimized = Boolean(opts && opts.optimized);
    const accent = optimized ? '#10b981' : '#1a9dff';
    const accentHi = optimized ? '#34d399' : '#38bdf8';
    const shellId = nextId('ms_sh');
    const rimId = nextId('ms_rm');
    const glowId = nextId('ms_gl');
    const wheelId = nextId('ms_wh');

    return `
      <svg viewBox="0 0 120 144" width="96" height="115" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="display:block;flex-shrink:0;">
        <defs>
          <linearGradient id="${shellId}" x1="24" y1="10" x2="96" y2="134" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#27364f" />
            <stop offset="45%" stop-color="#152033" />
            <stop offset="100%" stop-color="#0b1220" />
          </linearGradient>
          <linearGradient id="${rimId}" x1="60" y1="8" x2="60" y2="136" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="${accentHi}" stop-opacity="0.85" />
            <stop offset="55%" stop-color="#3b5375" stop-opacity="0.65" />
            <stop offset="100%" stop-color="${accent}" stop-opacity="0.75" />
          </linearGradient>
          <radialGradient id="${glowId}" cx="50%" cy="84%" r="48%">
            <stop offset="0%" stop-color="${accent}" stop-opacity="0.32" />
            <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
          </radialGradient>
          <linearGradient id="${wheelId}" x1="55" y1="26" x2="65" y2="50" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#334155" />
            <stop offset="50%" stop-color="#0f172a" />
            <stop offset="100%" stop-color="#334155" />
          </linearGradient>
        </defs>

        <!-- Subtle Rear Underglow -->
        <ellipse cx="60" cy="126" rx="34" ry="12" fill="url(#${glowId})" />

        <!-- Left Side Thumb Buttons (M4 / M5) -->
        <path d="M22.5 52 C20 52 19 54 19 56.5 L19 67.5 C19 69.5 20.3 71 22.5 71 Z" fill="#1e293b" stroke="${accent}" stroke-opacity="0.55" stroke-width="1" />
        <path d="M22 74 C19.8 74 18.8 75.6 18.8 77.8 L18.8 87.5 C18.8 89.6 20.2 91 22.5 91 Z" fill="#1e293b" stroke="#475569" stroke-width="1" />

        <!-- Main Sculpted Mouse Shell -->
        <path d="M60 10 C79 10 92 20 95 40 C97.5 56 97 73 95 92 C92.5 117 81 134 60 134 C39 134 27.5 117 25 92 C23 73 22.5 56 25 40 C28 20 41 10 60 10 Z"
          fill="url(#${shellId})" stroke="url(#${rimId})" stroke-width="1.8" />

        <!-- Inner Contour Highlight -->
        <path d="M60 14.5 C76 14.5 87.5 23 90.2 41 C92.3 55 92 71 90.2 89 C88 111 78.2 128 60 128 C41.8 128 32 111 29.8 89 C28 71 27.7 55 29.8 41 C32.5 23 44 14.5 60 14.5 Z"
          fill="none" stroke="#93c5fd" stroke-opacity="0.12" stroke-width="1" />

        <!-- Split Primary Click Seams (LMB / RMB) -->
        <path d="M26 56 Q43 60 55 57.5" stroke="#0a101d" stroke-width="1.8" stroke-linecap="round" />
        <path d="M94 56 Q77 60 65 57.5" stroke="#0a101d" stroke-width="1.8" stroke-linecap="round" />
        <path d="M60 11 L60 25" stroke="#0a101d" stroke-width="2" />

        <!-- Scroll Wheel Well -->
        <rect x="53.5" y="24" width="13" height="28" rx="6.5" fill="#070d18" stroke="#334155" stroke-width="1" />
        <!-- Luminous Scroll Rim -->
        <rect x="55" y="26.5" width="10" height="23" rx="5" fill="url(#${wheelId})" stroke="${accent}" stroke-width="1.35" />
        <!-- Scroll Wheel Tread Notches -->
        <line x1="56.5" y1="31.5" x2="63.5" y2="31.5" stroke="#64748b" stroke-width="1.1" stroke-linecap="round" />
        <line x1="56.5" y1="35.5" x2="63.5" y2="35.5" stroke="#64748b" stroke-width="1.1" stroke-linecap="round" />
        <line x1="56.5" y1="39.5" x2="63.5" y2="39.5" stroke="#64748b" stroke-width="1.1" stroke-linecap="round" />
        <line x1="56.5" y1="43.5" x2="63.5" y2="43.5" stroke="#64748b" stroke-width="1.1" stroke-linecap="round" />

        <!-- DPI Button & Luminous Status LED -->
        <rect x="57.5" y="56" width="5" height="9" rx="2.5" fill="#0f172a" stroke="#475569" stroke-width="0.9" />
        <circle cx="60" cy="60.5" r="1.6" fill="${accentHi}" />

        <!-- PulseControl Heartbeat Emblem on Palm Rest -->
        <path d="M44 96 H50 L53.5 87 L58 106 L62.5 83 L66.5 98 L69.5 96 H76"
          stroke="${accentHi}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />

        <!-- Rear Light Strip Accent -->
        <path d="M43 125.5 Q60 132 77 125.5" stroke="${accent}" stroke-width="2.2" stroke-linecap="round" opacity="0.88" />
      </svg>
    `;
  }

  window.PulseArt = {
    cpuChip,
    gpuCard,
    igpuChip,
    ramSticks,
    ssdDrive,
    hddDrive,
    usbDrive,
    storageArt,
    motherboard,
    monitor,
    gamingMouse,
    miniGauge,
    segmentedBar,
  };
})();
