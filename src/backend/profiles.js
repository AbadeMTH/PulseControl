'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { getDataDir } = require('./winutil');
const { getTweakById } = require('./tweaks-catalog');

/**
 * 6 perfis integrados do PulseControl.
 * Todos os IDs em tweakIds correspondem estritamente ao catálogo oficial em tweaks-catalog.js.
 */
const BUILTIN_PROFILES = [
  {
    id: 'pulse_basic',
    name: 'PulseControl Básico (Recomendado)',
    description:
      'Otimização segura para uso diário: energia responsiva, Modo de Jogo, MMCSS, privacidade essencial, bloqueio de IA intrusiva e Explorer limpo — sem ajustes agressivos.',
    badge: 'Recomendado',
    icon: 'sparkles',
    builtin: true,
    action: 'apply',
    tweakIds: [
      'power_plan_pulsecontrol',
      'disable_pcie_aspm',
      'disable_wifi_power_saving',
      'disable_fast_startup',
      'ntfs_disable_last_access',
      'enable_long_paths',
      'disable_fth',
      'disable_startup_delay',
      'faster_shutdown',
      'disable_background_apps',
      'disable_edge_preload',
      'wu_no_auto_reboot',
      'disable_maintenance_wakeup',
      'enable_game_mode',
      'mmcss_games_priority',
      'disable_game_dvr',
      'max_monitor_refresh_rate',
      'disable_accessibility_hotkeys',
      'disable_narrator_hotkey',
      'zero_menu_show_delay',
      'disable_audio_ducking',
      'disable_telemetry',
      'disable_diagtrack',
      'disable_telemetry_tasks',
      'disable_appcompat_inventory',
      'disable_wer',
      'disable_tailored_experiences',
      'disable_feedback',
      'disable_activity_history',
      'disable_advertising_id',
      'disable_settings_clipboard_sync',
      'disable_speech_ink_typing',
      'powershell_telemetry_optout',
      'disable_ceip',
      'disable_experimentation',
      'disable_mrt_reporting',
      'disable_windows_copilot',
      'disable_windows_recall',
      'disable_click_to_do',
      'disable_edge_copilot',
      'disable_network_throttling',
      'disable_delivery_optimization',
      'show_file_extensions',
      'disable_widgets',
      'disable_teams_chat',
      'disable_notifications_tips',
      'explorer_no_home_gallery',
      'always_show_copy_details',
      'debloat_edge',
      'disable_wpbt',
      'block_peripheral_coinstallers',
      'disable_autoplay',
      'disable_remote_assistance',
    ],
  },
  {
    id: 'competitive',
    name: 'Competitivo / FPS Máximo',
    description:
      'Foco total em menor latência de entrada e estabilidade de frame time (1% Low): Core Parking desativado, HAGS, Win32PrioritySeparation=38, MMCSS, mouse 1:1, teclado rápido e mínimo ruído em segundo plano.',
    badge: 'Gaming',
    icon: 'crosshair',
    builtin: true,
    action: 'apply',
    tweakIds: [
      'power_plan_pulsecontrol',
      'disable_core_parking',
      'disable_pcie_aspm',
      'disable_wifi_power_saving',
      'disable_fast_startup',
      'ntfs_disable_last_access',
      'disable_fth',
      'disable_startup_delay',
      'faster_shutdown',
      'disable_background_apps',
      'disable_edge_preload',
      'wu_no_auto_reboot',
      'disable_maintenance_wakeup',
      'enable_game_mode',
      'mmcss_games_priority',
      'disable_game_dvr',
      'enable_hags',
      'win32_priority_separation',
      'max_monitor_refresh_rate',
      'disable_mouse_accel',
      'optimize_keyboard_response',
      'disable_accessibility_hotkeys',
      'disable_alt_shift_layout',
      'disable_narrator_hotkey',
      'classic_print_screen',
      'zero_menu_show_delay',
      'disable_audio_ducking',
      'disable_dynamic_lighting',
      'disable_telemetry',
      'disable_diagtrack',
      'disable_telemetry_tasks',
      'disable_appcompat_inventory',
      'disable_wer',
      'disable_tailored_experiences',
      'disable_feedback',
      'disable_activity_history',
      'disable_advertising_id',
      'disable_settings_clipboard_sync',
      'disable_ceip',
      'disable_experimentation',
      'disable_windows_copilot',
      'disable_windows_recall',
      'disable_click_to_do',
      'disable_edge_copilot',
      'disable_network_throttling',
      'disable_delivery_optimization',
      'prefer_ipv4',
      'light_visual_effects',
      'disable_transparency',
      'disable_widgets',
      'disable_teams_chat',
      'disable_notifications_tips',
      'debloat_edge',
      'disable_wpbt',
      'block_peripheral_coinstallers',
    ],
  },
  {
    id: 'balanced',
    name: 'Equilibrado / Produtividade',
    description:
      'Mantém a busca do Windows, hibernação, impressoras e visual moderno intactos, enquanto elimina telemetria, anúncios, recursos de IA indesejados e lentidões do Explorer.',
    badge: 'Trabalho',
    icon: 'briefcase',
    builtin: true,
    action: 'apply',
    tweakIds: [
      'disable_wifi_power_saving',
      'enable_long_paths',
      'ntfs_disable_last_access',
      'disable_startup_delay',
      'disable_edge_preload',
      'wu_no_auto_reboot',
      'disable_maintenance_wakeup',
      'zero_menu_show_delay',
      'disable_audio_ducking',
      'disable_telemetry',
      'disable_telemetry_tasks',
      'disable_appcompat_inventory',
      'disable_tailored_experiences',
      'disable_feedback',
      'disable_activity_history',
      'disable_advertising_id',
      'disable_settings_clipboard_sync',
      'disable_speech_ink_typing',
      'powershell_telemetry_optout',
      'disable_office_telemetry',
      'disable_ceip',
      'disable_experimentation',
      'disable_mrt_reporting',
      'disable_http_accept_language',
      'disable_windows_copilot',
      'disable_windows_recall',
      'disable_click_to_do',
      'disable_edge_copilot',
      'disable_settings_ai',
      'disable_delivery_optimization',
      'classic_context_menu',
      'show_file_extensions',
      'disable_widgets',
      'disable_teams_chat',
      'disable_notifications_tips',
      'explorer_no_home_gallery',
      'always_show_copy_details',
      'debloat_edge',
      'disable_wpbt',
      'disable_autoplay',
      'disable_remote_assistance',
    ],
  },
  {
    id: 'modest',
    name: 'PC Modesto / Máxima Economia de Recursos',
    description:
      'Ideal para computadores com pouca RAM, GPU integrada ou CPU mais antiga: desativa transparência, animações, apps em segundo plano, indexação pesada, telemetria e IA.',
    badge: 'Leve',
    icon: 'feather',
    builtin: true,
    action: 'apply',
    tweakIds: [
      'disable_fast_startup',
      'disable_sysmain',
      'disable_windows_search',
      'ntfs_disable_last_access',
      'disable_fth',
      'disable_startup_delay',
      'faster_shutdown',
      'disable_background_apps',
      'disable_edge_preload',
      'disable_storage_sense',
      'wu_no_auto_reboot',
      'disable_maintenance_wakeup',
      'enable_game_mode',
      'disable_game_dvr',
      'disable_accessibility_hotkeys',
      'zero_menu_show_delay',
      'disable_telemetry',
      'disable_diagtrack',
      'disable_telemetry_tasks',
      'disable_appcompat_inventory',
      'disable_wer',
      'disable_tailored_experiences',
      'disable_feedback',
      'disable_activity_history',
      'disable_advertising_id',
      'disable_settings_clipboard_sync',
      'disable_ceip',
      'disable_windows_copilot',
      'disable_windows_recall',
      'disable_click_to_do',
      'disable_paint_ai',
      'disable_notepad_ai',
      'disable_edge_copilot',
      'disable_settings_ai',
      'disable_delivery_optimization',
      'light_visual_effects',
      'disable_transparency',
      'show_file_extensions',
      'disable_widgets',
      'disable_teams_chat',
      'disable_notifications_tips',
      'explorer_no_home_gallery',
      'explorer_no_recent_files',
      'debloat_edge',
      'disable_wpbt',
      'disable_autoplay',
      'disable_remote_assistance',
    ],
  },
  {
    id: 'no_ai',
    name: 'Zero IA (Anti-Copilot & Recall)',
    description:
      'Remove e bloqueia todos os recursos de IA integrados ao Windows 11 (Copilot, Recall, Click to Do, Paint AI, Bloco de Notas AI, Edge Copilot, Configurações AI e pacotes Appx) mais privacidade essencial.',
    badge: 'Privacidade',
    icon: 'shield-off',
    builtin: true,
    action: 'apply',
    tweakIds: [
      'disable_windows_copilot',
      'disable_windows_recall',
      'disable_click_to_do',
      'disable_paint_ai',
      'disable_notepad_ai',
      'disable_edge_copilot',
      'disable_settings_ai',
      'remove_copilot_packages',
      'disable_telemetry',
      'disable_diagtrack',
      'disable_telemetry_tasks',
      'disable_tailored_experiences',
      'disable_feedback',
      'disable_activity_history',
      'disable_advertising_id',
      'disable_settings_clipboard_sync',
      'disable_speech_ink_typing',
      'disable_ceip',
      'disable_experimentation',
    ],
  },
  {
    id: 'windows_default',
    name: 'Padrão do Windows (Reverter Alterações)',
    description:
      'Restaura as alterações aplicadas pelo PulseControl usando os snapshots salvos no histórico local, devolvendo o sistema ao comportamento padrão do Windows.',
    badge: 'Restaurar',
    icon: 'rotate-ccw',
    builtin: true,
    action: 'revert_all',
    tweakIds: [],
  },
];

const BUILTIN_IDS = new Set(BUILTIN_PROFILES.map((p) => p.id));

/**
 * Caminho do arquivo de perfis do usuário (profiles.json).
 * @param {string} [customPath]
 * @returns {string}
 */
function getProfilesPath(customPath) {
  if (customPath && typeof customPath === 'string') {
    return customPath;
  }
  return path.join(getDataDir(), 'profiles.json');
}

/**
 * Escrita atômica de JSON para profiles.json.
 */
function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    try {
      fs.renameSync(tmpPath, filePath);
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EEXIST')) {
        fs.copyFileSync(tmpPath, filePath);
        try {
          fs.unlinkSync(tmpPath);
        } catch (_) {
          // ignora
        }
      } else {
        throw err;
      }
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_) {
      // ignora
    }
    throw err;
  }
}

/**
 * Carrega apenas os perfis personalizados do usuário.
 * @param {string} [customPath]
 * @returns {Array<object>}
 */
function loadUserProfiles(customPath) {
  const filePath = getProfilesPath(customPath);
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw || !raw.trim()) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

/**
 * Lista todos os perfis disponíveis (integrados + personalizados do usuário).
 * @param {string} [customPath]
 * @returns {Array<object>}
 */
function listProfiles(customPath) {
  const builtins = BUILTIN_PROFILES.map((p) => ({ ...p, tweakIds: [...p.tweakIds] }));
  const users = loadUserProfiles(customPath).map((p) => ({
    ...p,
    builtin: false,
    tweakIds: Array.isArray(p.tweakIds) ? [...p.tweakIds] : [],
  }));
  return [...builtins, ...users];
}

/**
 * Busca um perfil por ID (integrado ou personalizado).
 * @param {string} id
 * @param {string} [customPath]
 * @returns {object|null}
 */
function getProfileById(id, customPath) {
  if (!id || typeof id !== 'string') return null;
  const all = listProfiles(customPath);
  return all.find((p) => p.id === id) || null;
}

/**
 * Cria ou atualiza um perfil personalizado do usuário.
 * @param {{ id?: string, name: string, description?: string, tweakIds: string[] }} input
 * @param {string} [customPath]
 * @returns {object}
 */
function saveUserProfile(input, customPath) {
  if (!input || typeof input !== 'object') {
    throw new Error('Dados do perfil inválidos.');
  }
  const name = String(input.name || '').trim();
  if (!name) {
    throw new Error('Informe um nome válido para o perfil.');
  }

  let id = input.id ? String(input.id).trim() : '';
  if (id && BUILTIN_IDS.has(id)) {
    throw new Error('Não é possível sobrescrever um perfil integrado do PulseControl.');
  }
  if (!id) {
    id = `user_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  }

  const rawIds = Array.isArray(input.tweakIds) ? input.tweakIds : [];
  const validIds = Array.from(
    new Set(rawIds.filter((tid) => typeof tid === 'string' && getTweakById(tid) !== null))
  );

  const filePath = getProfilesPath(customPath);
  const userProfiles = loadUserProfiles(filePath);
  const now = new Date().toISOString();
  const idx = userProfiles.findIndex((p) => p && p.id === id);

  const profile = {
    id,
    name,
    description: String(input.description || '').trim(),
    badge: 'Personalizado',
    icon: 'bookmark',
    builtin: false,
    action: 'apply',
    tweakIds: validIds,
    createdAt: idx >= 0 && userProfiles[idx].createdAt ? userProfiles[idx].createdAt : now,
    updatedAt: now,
  };

  if (idx >= 0) {
    userProfiles[idx] = profile;
  } else {
    userProfiles.push(profile);
  }

  writeJsonAtomic(filePath, userProfiles);
  return profile;
}

/**
 * Remove um perfil personalizado do usuário. Perfis integrados não podem ser removidos.
 * @param {string} id
 * @param {string} [customPath]
 * @returns {boolean}
 */
function deleteUserProfile(id, customPath) {
  if (!id || BUILTIN_IDS.has(id)) return false;
  const filePath = getProfilesPath(customPath);
  const userProfiles = loadUserProfiles(filePath);
  const next = userProfiles.filter((p) => p && p.id !== id);
  if (next.length === userProfiles.length) return false;
  writeJsonAtomic(filePath, next);
  return true;
}

/**
 * Exporta um perfil (integrado ou personalizado) para um arquivo JSON compartilhável.
 * @param {string} id
 * @param {string} filePath
 * @param {string} [customPath]
 * @returns {{ ok: boolean, path: string }}
 */
function exportProfile(id, filePath, customPath) {
  const profile = getProfileById(id, customPath);
  if (!profile) {
    throw new Error(`Perfil não encontrado: ${id}`);
  }
  if (!filePath || typeof filePath !== 'string') {
    throw new Error('Caminho de destino inválido para exportação.');
  }

  const payload = {
    schema: 'pulsecontrol-profile/v1',
    exportedAt: new Date().toISOString(),
    profile: {
      name: profile.name,
      description: profile.description || '',
      tweakIds: [...(profile.tweakIds || [])],
    },
  };

  writeJsonAtomic(filePath, payload);
  return { ok: true, path: filePath };
}

/**
 * Importa um perfil a partir de um arquivo JSON, filtrando IDs desconhecidos e salvando como perfil do usuário.
 * @param {string} filePath
 * @param {string} [customPath]
 * @returns {{ profile: object, unknownIds: string[] }}
 */
function importProfile(filePath, customPath) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Arquivo de perfil não encontrado.');
  }

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new Error(`Arquivo JSON inválido: ${err.message}`);
  }

  const source = parsed && typeof parsed.profile === 'object' && parsed.profile !== null
    ? parsed.profile
    : parsed;

  if (!source || typeof source !== 'object') {
    throw new Error('Estrutura de perfil inválida no arquivo JSON.');
  }

  const rawName = String(source.name || '').trim() || `Perfil Importado (${path.basename(filePath, '.json')})`;
  const description = String(source.description || '').trim();
  const rawIds = Array.isArray(source.tweakIds) ? source.tweakIds : [];

  const validIds = [];
  const unknownIds = [];
  const seen = new Set();

  for (const tid of rawIds) {
    if (typeof tid !== 'string' || !tid.trim()) continue;
    const clean = tid.trim();
    if (seen.has(clean)) continue;
    seen.add(clean);
    if (getTweakById(clean)) {
      validIds.push(clean);
    } else {
      unknownIds.push(clean);
    }
  }

  const profile = saveUserProfile(
    {
      name: rawName,
      description,
      tweakIds: validIds,
    },
    customPath
  );

  return { profile, unknownIds };
}

module.exports = {
  BUILTIN_PROFILES,
  listProfiles,
  getProfileById,
  saveUserProfile,
  deleteUserProfile,
  exportProfile,
  importProfile,
};
