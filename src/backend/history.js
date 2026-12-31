'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getDataDir } = require('./winutil');

const MAX_HISTORY_ENTRIES = 2000;

/**
 * Retorna o caminho do arquivo de histórico (changes.json).
 * Aceita customPath opcional para testes isolados.
 * @param {string} [customPath]
 * @returns {string}
 */
function getHistoryPath(customPath) {
  if (customPath && typeof customPath === 'string') {
    return customPath;
  }
  return path.join(getDataDir(), 'changes.json');
}

/**
 * Escrita atômica de JSON em disco (grava em arquivo temporário no mesmo diretório e renomeia).
 * @param {string} filePath
 * @param {any} data
 */
function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  const payload = JSON.stringify(data, null, 2);

  try {
    fs.writeFileSync(tmpPath, payload, { encoding: 'utf8' });
    try {
      fs.renameSync(tmpPath, filePath);
    } catch (renameErr) {
      // Fallback no Windows caso antivírus ou indexador bloqueie rename brevemente
      if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY' || renameErr.code === 'EEXIST')) {
        fs.copyFileSync(tmpPath, filePath);
        try {
          fs.unlinkSync(tmpPath);
        } catch (_) {
          // ignora
        }
      } else {
        throw renameErr;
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
 * Carrega a lista de entradas do histórico (mais recente primeiro).
 * Retorna [] se o arquivo não existir ou estiver corrompido.
 * @param {string} [customPath]
 * @returns {Array<object>}
 */
function loadHistory(customPath) {
  const filePath = getHistoryPath(customPath);
  if (!fs.existsSync(filePath)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw || !raw.trim()) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed;
  } catch (_) {
    return [];
  }
}

/**
 * Registra uma nova alteração no histórico (inserida no topo - mais recente primeiro).
 * @param {{ kind?: string, title?: string, category?: string, tweakId?: string|null, ops?: Array<object>, reversible?: boolean }} entry
 * @param {string} [customPath]
 * @returns {object}
 */
function recordChange(entry, customPath) {
  const filePath = getHistoryPath(customPath);
  const list = loadHistory(filePath);
  const ops = Array.isArray(entry && entry.ops) ? entry.ops : [];
  const reversible =
    entry && typeof entry.reversible === 'boolean' ? entry.reversible : ops.length > 0;

  const record = {
    id: `chg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    timestamp: new Date().toISOString(),
    kind: (entry && entry.kind) || 'tweak',
    title: (entry && entry.title) || 'Alteração do sistema',
    category: (entry && entry.category) || 'geral',
    tweakId: entry && entry.tweakId !== undefined ? entry.tweakId : null,
    ops,
    reversible,
    undone: false,
    undoneAt: null,
  };

  list.unshift(record);
  if (list.length > MAX_HISTORY_ENTRIES) {
    list.length = MAX_HISTORY_ENTRIES;
  }

  writeJsonAtomic(filePath, list);
  return record;
}

/**
 * Marca uma entrada do histórico como desfeita.
 * @param {string} entryId
 * @param {string} [customPath]
 * @returns {boolean}
 */
function markUndone(entryId, customPath) {
  if (!entryId) return false;
  const filePath = getHistoryPath(customPath);
  const list = loadHistory(filePath);
  const target = list.find((item) => item && item.id === entryId);
  if (!target) return false;

  target.undone = true;
  target.undoneAt = new Date().toISOString();
  writeJsonAtomic(filePath, list);
  return true;
}

/**
 * Retorna a entrada mais recente (ainda não desfeita) associada a um tweakId.
 * @param {string} tweakId
 * @param {string} [customPath]
 * @returns {object|null}
 */
function getLatestEntryForTweak(tweakId, customPath) {
  if (!tweakId) return null;
  const list = loadHistory(customPath);
  for (const entry of list) {
    if (entry && entry.tweakId === tweakId && !entry.undone) {
      return entry;
    }
  }
  return null;
}

/**
 * Executa a reversão de uma entrada específica do histórico usando o undoRunner fornecido.
 * @param {string} entryId
 * @param {(ops: Array<object>, opts?: { dryRun?: boolean, onLog?: Function }) => Promise<void>} undoRunner
 * @param {{ dryRun?: boolean, onLog?: Function, customPath?: string }} [opts]
 * @returns {Promise<{ ok: boolean, title?: string, error?: string }>}
 */
async function undoEntry(entryId, undoRunner, opts = {}) {
  const { dryRun = false, onLog, customPath } = opts || {};
  const list = loadHistory(customPath);
  const entry = list.find((item) => item && item.id === entryId);

  if (!entry) {
    return { ok: false, error: 'Entrada não encontrada no histórico.' };
  }

  if (entry.undone) {
    return {
      ok: false,
      title: entry.title,
      error: 'Esta alteração já foi desfeita anteriormente.',
    };
  }

  if (!entry.reversible || !Array.isArray(entry.ops) || entry.ops.length === 0) {
    return {
      ok: false,
      title: entry.title,
      error: 'Esta entrada não possui operações de reversão registradas.',
    };
  }

  if (typeof undoRunner !== 'function') {
    return {
      ok: false,
      title: entry.title,
      error: 'Executor de reversão (undoRunner) não fornecido.',
    };
  }

  try {
    if (onLog) {
      onLog(
        `${dryRun ? '[SIMULAÇÃO] ' : ''}Desfazendo "${entry.title}" (${entry.ops.length} operação(ões))...`,
        'info'
      );
    }
    await undoRunner(entry.ops, { dryRun: Boolean(dryRun), onLog });
    if (!dryRun) {
      markUndone(entryId, customPath);
    }
    if (onLog) {
      onLog(
        `${dryRun ? '[SIMULAÇÃO] ' : ''}Alteração "${entry.title}" revertida com sucesso.`,
        'success'
      );
    }
    return { ok: true, title: entry.title };
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    if (onLog) {
      onLog(`Erro ao desfazer "${entry.title}": ${message}`, 'error');
    }
    return { ok: false, title: entry.title, error: message };
  }
}

/**
 * Limpa todo o histórico gravando uma lista vazia de forma atômica.
 * @param {string} [customPath]
 */
function clearHistory(customPath) {
  const filePath = getHistoryPath(customPath);
  writeJsonAtomic(filePath, []);
}

module.exports = {
  getHistoryPath,
  loadHistory,
  recordChange,
  markUndone,
  getLatestEntryForTweak,
  undoEntry,
  clearHistory,
};
