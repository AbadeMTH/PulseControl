'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { runCommand, isAdmin, getDataDir } = require('./winutil');

const TASK_NAME = 'PulseControlAutostart';

/**
 * Escapa caracteres especiais para uso seguro em XML.
 * @param {any} str
 * @returns {string}
 */
function escapeXml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Reverte entidades XML padrão e numéricas para texto literal.
 * @param {string} str
 * @returns {string}
 */
function unescapeXml(str) {
  return String(str == null ? '' : str)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch (_) {
        return _;
      }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch (_) {
        return _;
      }
    })
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

/**
 * Remove aspas duplas externas, se presentes.
 * @param {string} value
 * @returns {string}
 */
function stripOuterQuotes(value) {
  const s = String(value == null ? '' : value).trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1).trim();
  }
  return s;
}

/**
 * Normaliza caminho Windows para comparação case-insensitive.
 * @param {string} p
 * @returns {string}
 */
function normalizeWinPath(p) {
  const cleaned = stripOuterQuotes(p);
  if (!cleaned) return '';
  try {
    return path.resolve(cleaned).toLowerCase();
  } catch (_) {
    return cleaned.toLowerCase();
  }
}

/**
 * Obtém o identificador DOMAIN\USER atual do ambiente Windows quando disponível.
 * @returns {string}
 */
function getDefaultUserId() {
  const user = String(process.env.USERNAME || '').trim();
  if (!user) return '';
  const domain = String(process.env.USERDOMAIN || '').trim();
  return domain ? `${domain}\\${user}` : user;
}

/**
 * Extrai o conteúdo interno de uma tag XML (case-insensitive).
 * @param {string} xml
 * @param {string} tagName
 * @returns {string|null}
 */
function extractTagContent(xml, tagName) {
  const regex = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, 'i');
  const match = String(xml || '').match(regex);
  return match ? match[1] : null;
}

let cachedUserSid = null;

/**
 * Resolve o SID do usuário atual via `whoami /user /fo csv /nh` (evita erro 0x80070534 em contas Microsoft/Entra ID).
 * @returns {Promise<string>}
 */
async function resolveCurrentUserSid() {
  if (cachedUserSid) return cachedUserSid;
  try {
    const res = await runCommand('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { timeoutMs: 5000 });
    if (res && res.code === 0 && res.stdout) {
      const line = String(res.stdout).trim().split(/\r?\n/)[0] || '';
      const m = line.match(/"(S-1-[0-9-]+)"/);
      if (m && m[1]) {
        cachedUserSid = m[1];
        return cachedUserSid;
      }
    }
  } catch (_) {
    // fallback para DOMAIN\USER
  }
  return getDefaultUserId();
}

/**
 * Gera o XML v1.2 do Agendador de Tarefas do Windows para inicialização elevada com --tray.
 * @param {{ exePath?: string, workDir?: string, userId?: string, principalUserId?: string, omitTriggerUserId?: boolean, delay?: string }} [options]
 * @returns {string}
 */
function buildTaskXml({ exePath, workDir, userId, principalUserId, omitTriggerUserId = false, delay = 'PT15S' } = {}) {
  const resolvedExe = String(exePath || process.execPath || '').trim();
  const resolvedWorkDir = String(
    workDir || (resolvedExe ? path.dirname(resolvedExe) : getDataDir())
  ).trim();
  const resolvedUserId =
    userId === undefined ? getDefaultUserId() : String(userId || '').trim();
  const resolvedPrincipalUserId =
    principalUserId === undefined ? resolvedUserId : String(principalUserId || '').trim();
  const resolvedDelay =
    delay === undefined || delay === null || String(delay).trim() === ''
      ? 'PT15S'
      : String(delay).trim();

  const commandValue =
    /\s/.test(resolvedExe) && !(resolvedExe.startsWith('"') && resolvedExe.endsWith('"'))
      ? `"${resolvedExe}"`
      : resolvedExe;
  const escapedExe = escapeXml(commandValue);
  const escapedWorkDir = escapeXml(resolvedWorkDir);
  const escapedDelay = escapeXml(resolvedDelay);

  const triggerLines = ['      <Enabled>true</Enabled>'];
  if (!omitTriggerUserId && resolvedUserId) {
    triggerLines.push(`      <UserId>${escapeXml(resolvedUserId)}</UserId>`);
  }
  triggerLines.push(`      <Delay>${escapedDelay}</Delay>`);

  const principalLines = [];
  if (resolvedPrincipalUserId) {
    principalLines.push(`      <UserId>${escapeXml(resolvedPrincipalUserId)}</UserId>`);
  }
  principalLines.push('      <LogonType>InteractiveToken</LogonType>');
  principalLines.push('      <RunLevel>HighestAvailable</RunLevel>');

  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo>',
    '    <Author>PulseControl</Author>',
    '    <Description>Inicia o PulseControl em segundo plano na bandeja do Windows com privilégios de administrador.</Description>',
    '  </RegistrationInfo>',
    '  <Triggers>',
    '    <LogonTrigger>',
    ...triggerLines,
    '    </LogonTrigger>',
    '  </Triggers>',
    '  <Principals>',
    '    <Principal id="Author">',
    ...principalLines,
    '    </Principal>',
    '  </Principals>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <AllowHardTerminate>true</AllowHardTerminate>',
    '    <StartWhenAvailable>true</StartWhenAvailable>',
    '    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>',
    '    <AllowStartOnDemand>true</AllowStartOnDemand>',
    '    <Enabled>true</Enabled>',
    '    <Hidden>false</Hidden>',
    '    <RunOnlyIfIdle>false</RunOnlyIfIdle>',
    '    <WakeToRun>false</WakeToRun>',
    '    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>',
    '    <Priority>5</Priority>',
    '  </Settings>',
    '  <Actions Context="Author">',
    '    <Exec>',
    `      <Command>${escapedExe}</Command>`,
    '      <Arguments>--tray</Arguments>',
    `      <WorkingDirectory>${escapedWorkDir}</WorkingDirectory>`,
    '    </Exec>',
    '  </Actions>',
    '</Task>',
    '',
  ].join('\r\n');
}

/**
 * Consulta o estado atual da tarefa agendada de inicialização automática do PulseControl.
 * Não lança erro quando a tarefa não existe.
 * @param {{ exePath?: string, signal?: AbortSignal }} [options]
 * @returns {Promise<{ exists: boolean, enabled: boolean, highestAvailable: boolean, trayArg: boolean, command: string|null, problems: string[] }>}
 */
async function getAutostartStatus({ exePath, signal } = {}) {
  const emptyStatus = {
    exists: false,
    enabled: false,
    highestAvailable: false,
    trayArg: false,
    command: null,
    problems: [],
  };

  let res;
  try {
    res = await runCommand('schtasks.exe', ['/Query', '/TN', TASK_NAME, '/XML'], {
      timeoutMs: 10000,
      signal,
      encoding: 'utf16le',
    });
  } catch (_) {
    return emptyStatus;
  }

  if (!res || res.code !== 0) {
    return emptyStatus;
  }

  const xml = String(res.stdout || '')
    .replace(/\u0000/g, '')
    .replace(/^\uFEFF/, '')
    .trim();

  if (!xml || !/<Task\b/i.test(xml)) {
    return emptyStatus;
  }

  const problems = [];

  // <Settings><Enabled>
  const settingsBlock = extractTagContent(xml, 'Settings') || '';
  const settingsEnabledRaw = extractTagContent(settingsBlock, 'Enabled');
  const settingsEnabled =
    settingsEnabledRaw === null ? true : /^true$/i.test(settingsEnabledRaw.trim());
  if (!settingsEnabled) {
    problems.push('A tarefa agendada está desativada nas configurações.');
  }

  // <Triggers><LogonTrigger><Enabled>
  const triggersBlock = extractTagContent(xml, 'Triggers') || '';
  const logonTriggerBlock = extractTagContent(triggersBlock, 'LogonTrigger');
  const hasLogonTrigger = logonTriggerBlock !== null;
  let triggerEnabled = false;
  if (!hasLogonTrigger) {
    problems.push('A tarefa agendada não possui gatilho de logon (LogonTrigger).');
  } else {
    const triggerEnabledRaw = extractTagContent(logonTriggerBlock, 'Enabled');
    triggerEnabled =
      triggerEnabledRaw === null ? true : /^true$/i.test(triggerEnabledRaw.trim());
    if (!triggerEnabled) {
      problems.push('O gatilho de logon da tarefa agendada está desativado.');
    }
  }

  // <Principals><Principal><RunLevel>
  const principalsBlock = extractTagContent(xml, 'Principals') || xml;
  const runLevelRaw = extractTagContent(principalsBlock, 'RunLevel');
  const highestAvailable = Boolean(
    runLevelRaw && /^HighestAvailable$/i.test(runLevelRaw.trim())
  );
  if (!highestAvailable) {
    problems.push(
      'A tarefa não está configurada com privilégios elevados (HighestAvailable).'
    );
  }

  // <Actions><Exec><Command> e <Arguments>
  const actionsBlock = extractTagContent(xml, 'Actions') || xml;
  const execBlock = extractTagContent(actionsBlock, 'Exec') || actionsBlock;
  const rawCommand = extractTagContent(execBlock, 'Command');
  const rawArguments = extractTagContent(execBlock, 'Arguments');

  const command = rawCommand !== null ? stripOuterQuotes(unescapeXml(rawCommand)) : null;
  const argsText = rawArguments !== null ? unescapeXml(rawArguments).trim() : '';
  const trayArg = /(?:^|\s)--tray(?:\s|$)/i.test(argsText);

  if (!command) {
    problems.push('O caminho do executável está ausente na ação da tarefa.');
  } else if (exePath) {
    const expectedNorm = normalizeWinPath(exePath);
    const actualNorm = normalizeWinPath(command);
    if (expectedNorm && actualNorm && expectedNorm !== actualNorm) {
      problems.push(
        'O caminho do executável na tarefa agendada difere do executável atual do PulseControl.'
      );
    }
  }

  if (!trayArg) {
    problems.push('O argumento --tray está ausente na ação da tarefa.');
  }

  const enabled = Boolean(settingsEnabled && hasLogonTrigger && triggerEnabled);

  return {
    exists: true,
    enabled,
    highestAvailable,
    trayArg,
    command: command || null,
    problems,
  };
}

/**
 * Ativa (cria ou atualiza) a tarefa agendada de inicialização automática elevada.
 * Suporta modo simulação (`dryRun: true`) sem invocar schtasks.exe.
 * @param {{ exePath?: string, workDir?: string, userId?: string, delay?: string, dryRun?: boolean, signal?: AbortSignal }} [options]
 * @returns {Promise<{ ok: boolean, dryRun?: boolean, enabled: boolean, taskName: string, xml?: string, command?: string, message?: string, error?: string, requiresAdmin?: boolean, aborted?: boolean }>}
 */
async function enableAutostart({
  exePath,
  workDir,
  userId,
  delay,
  dryRun = false,
  signal,
} = {}) {
  if (signal && signal.aborted) {
    return {
      ok: false,
      aborted: true,
      enabled: false,
      taskName: TASK_NAME,
      error: 'Operação cancelada pelo usuário.',
    };
  }

  const targetExe = String(exePath || process.execPath || '').trim();
  if (!targetExe) {
    return {
      ok: false,
      enabled: false,
      taskName: TASK_NAME,
      error: 'Não foi possível determinar o caminho do executável do PulseControl.',
    };
  }

  const targetWorkDir = String(workDir || path.dirname(targetExe) || getDataDir()).trim();

  if (dryRun) {
    const resolvedUid = userId !== undefined ? userId : getDefaultUserId();
    const xml = buildTaskXml({
      exePath: targetExe,
      workDir: targetWorkDir,
      userId: resolvedUid,
      principalUserId: resolvedUid,
      delay,
    });
    return {
      ok: true,
      dryRun: true,
      enabled: true,
      taskName: TASK_NAME,
      xml,
      command: targetExe,
      message:
        'Simulação: a tarefa de inicialização automática seria criada/atualizada no Agendador de Tarefas.',
    };
  }

  const [resolvedUid, admin] = await Promise.all([
    userId !== undefined ? Promise.resolve(userId) : resolveCurrentUserSid(),
    isAdmin(),
  ]);

  if (!admin) {
    return {
      ok: false,
      enabled: false,
      requiresAdmin: true,
      taskName: TASK_NAME,
      error:
        'Permissão negada: execute o PulseControl como Administrador para ativar a inicialização automática com privilégios elevados.',
    };
  }

  const xml = buildTaskXml({
    exePath: targetExe,
    workDir: targetWorkDir,
    userId: resolvedUid,
    principalUserId: resolvedUid,
    delay,
  });

  const token = crypto.randomBytes(8).toString('hex');
  const tempDir = os.tmpdir() || getDataDir();
  const tempXmlPath = path.join(tempDir, `pulsecontrol_autostart_${process.pid}_${token}.xml`);

  const writeAndRegister = async (xmlContent) => {
    const bom = Buffer.from([0xff, 0xfe]);
    const body = Buffer.from(xmlContent, 'utf16le');
    fs.writeFileSync(tempXmlPath, Buffer.concat([bom, body]));
    return runCommand(
      'schtasks.exe',
      ['/Create', '/TN', TASK_NAME, '/XML', tempXmlPath, '/F'],
      { timeoutMs: 15000, signal }
    );
  };

  try {
    let res = await writeAndRegister(xml);

    // Fallback para contas Microsoft / Entra ID onde <LogonTrigger><UserId> falha com 0x80070534
    if (!res.aborted && res.code !== 0) {
      const fallbackXml = buildTaskXml({
        exePath: targetExe,
        workDir: targetWorkDir,
        userId: resolvedUid,
        principalUserId: resolvedUid,
        omitTriggerUserId: true,
        delay,
      });
      res = await writeAndRegister(fallbackXml);
    }

    if (res.aborted) {
      return {
        ok: false,
        aborted: true,
        enabled: false,
        taskName: TASK_NAME,
        error: 'Operação cancelada pelo usuário.',
      };
    }

    if (res.code === 0) {
      return {
        ok: true,
        enabled: true,
        taskName: TASK_NAME,
        command: targetExe,
        message: 'Inicialização automática ativada com sucesso no Agendador de Tarefas.',
      };
    }

    const detail = (res.stderr || res.stdout || `código ${res.code}`).trim();
    return {
      ok: false,
      enabled: false,
      taskName: TASK_NAME,
      error: `Não foi possível criar a tarefa de inicialização automática: ${detail}`,
    };
  } catch (err) {
    return {
      ok: false,
      enabled: false,
      taskName: TASK_NAME,
      error: `Falha ao gravar ou registrar a tarefa de inicialização automática: ${
        err && err.message ? err.message : String(err)
      }`,
    };
  } finally {
    try {
      if (fs.existsSync(tempXmlPath)) {
        fs.unlinkSync(tempXmlPath);
      }
    } catch (_) {
      // ignora erro ao remover arquivo temporário
    }
  }
}

/**
 * Desativa (remove) a tarefa agendada de inicialização automática do PulseControl.
 * Trata tarefa inexistente como já desativada (`ok: true`).
 * @param {{ dryRun?: boolean, signal?: AbortSignal }} [options]
 * @returns {Promise<{ ok: boolean, dryRun?: boolean, enabled: boolean, alreadyDisabled?: boolean, taskName: string, message?: string, error?: string, requiresAdmin?: boolean, aborted?: boolean }>}
 */
async function disableAutostart({ dryRun = false, signal } = {}) {
  if (signal && signal.aborted) {
    return {
      ok: false,
      aborted: true,
      enabled: false,
      taskName: TASK_NAME,
      error: 'Operação cancelada pelo usuário.',
    };
  }

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      enabled: false,
      taskName: TASK_NAME,
      message:
        'Simulação: a tarefa de inicialização automática seria removida do Agendador de Tarefas.',
    };
  }

  const res = await runCommand('schtasks.exe', ['/Delete', '/TN', TASK_NAME, '/F'], {
    timeoutMs: 15000,
    signal,
  });

  if (res.aborted) {
    return {
      ok: false,
      aborted: true,
      enabled: false,
      taskName: TASK_NAME,
      error: 'Operação cancelada pelo usuário.',
    };
  }

  if (res.code === 0) {
    return {
      ok: true,
      enabled: false,
      taskName: TASK_NAME,
      message: 'Inicialização automática desativada com sucesso.',
    };
  }

  const output = `${res.stderr || ''}\n${res.stdout || ''}`.trim();
  const notFoundPattern =
    /não pode encontrar|não encontrado|cannot find|does not exist|not found|sistema não pode localizar/i;

  if (notFoundPattern.test(output)) {
    return {
      ok: true,
      enabled: false,
      alreadyDisabled: true,
      taskName: TASK_NAME,
      message: 'A inicialização automática já estava desativada.',
    };
  }

  // Verificação independente de idioma para confirmar se a tarefa realmente não existe
  const status = await getAutostartStatus({ signal });
  if (!status.exists) {
    return {
      ok: true,
      enabled: false,
      alreadyDisabled: true,
      taskName: TASK_NAME,
      message: 'A inicialização automática já estava desativada.',
    };
  }

  const admin = await isAdmin();
  if (!admin) {
    return {
      ok: false,
      enabled: true,
      requiresAdmin: true,
      taskName: TASK_NAME,
      error:
        'Permissão negada: execute o PulseControl como Administrador para desativar a inicialização automática elevada.',
    };
  }

  return {
    ok: false,
    enabled: true,
    taskName: TASK_NAME,
    error: `Não foi possível remover a tarefa de inicialização automática: ${
      output || `código ${res.code}`
    }`,
  };
}

/**
 * Garante que a tarefa de inicialização automática existe e está corretamente configurada.
 * Se não existir ou apresentar problemas (caminho divergente, sem --tray, sem HighestAvailable ou desativada),
 * recria a tarefa automaticamente.
 * @param {{ exePath?: string, dryRun?: boolean, signal?: AbortSignal }} [options]
 * @returns {Promise<{ ok: boolean, repaired: boolean, status: object, dryRun?: boolean, xml?: string, error?: string, requiresAdmin?: boolean }>}
 */
async function ensureAutostart({ exePath, dryRun = false, signal } = {}) {
  const targetExe = String(exePath || process.execPath || '').trim();
  const currentStatus = await getAutostartStatus({ exePath: targetExe, signal });

  const needsRepair =
    !currentStatus.exists ||
    !currentStatus.enabled ||
    !currentStatus.highestAvailable ||
    !currentStatus.trayArg ||
    (Array.isArray(currentStatus.problems) && currentStatus.problems.length > 0);

  if (!needsRepair) {
    return {
      ok: true,
      repaired: false,
      status: currentStatus,
    };
  }

  const enableResult = await enableAutostart({
    exePath: targetExe,
    dryRun,
    signal,
  });

  if (!enableResult.ok) {
    return {
      ok: false,
      repaired: false,
      status: currentStatus,
      error: enableResult.error,
      requiresAdmin: Boolean(enableResult.requiresAdmin),
    };
  }

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      repaired: true,
      status: currentStatus,
      xml: enableResult.xml,
    };
  }

  const updatedStatus = await getAutostartStatus({ exePath: targetExe, signal });
  return {
    ok: true,
    repaired: true,
    status: updatedStatus,
  };
}

module.exports = {
  TASK_NAME,
  escapeXml,
  buildTaskXml,
  getAutostartStatus,
  enableAutostart,
  disableAutostart,
  ensureAutostart,
};
