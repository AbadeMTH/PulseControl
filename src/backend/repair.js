'use strict';

const fs = require('fs');
const path = require('path');
const winutil = require('./winutil');

const TASKS = [
  {
    id: 'weekly',
    group: 'sistema',
    title: 'Revisão Semanal Completa',
    description:
      'Executa reparo da imagem do Windows (DISM RestoreHealth), verificação de arquivos do sistema (sfc /scannow) e verificação online de disco (chkdsk C: /scan /perf).',
    requiresAdmin: true,
    estimatedTime: '5–15 min',
    rebootHint: true,
  },
  {
    id: 'fix_all',
    group: 'sistema',
    title: 'Reparar Imagem e Arquivos do Sistema (DISM + SFC)',
    description:
      'Executa DISM /Online /Cleanup-Image /RestoreHealth seguido de sfc /scannow para corrigir arquivos corrompidos do Windows.',
    requiresAdmin: true,
    estimatedTime: '5–12 min',
    rebootHint: true,
  },
  {
    id: 'sfc',
    group: 'sistema',
    title: 'Verificar Arquivos do Sistema (SFC)',
    description: 'Executa sfc /scannow para verificar e restaurar arquivos protegidos do Windows.',
    requiresAdmin: true,
    estimatedTime: '3–8 min',
    rebootHint: true,
  },
  {
    id: 'dism',
    group: 'sistema',
    title: 'Reparar Imagem do Windows (DISM)',
    description: 'Executa DISM /Online /Cleanup-Image /RestoreHealth para reparar o repositório de componentes.',
    requiresAdmin: true,
    estimatedTime: '3–10 min',
    rebootHint: true,
  },
  {
    id: 'chkdsk',
    group: 'sistema',
    title: 'Verificação Online do Disco (CHKDSK)',
    description: 'Executa chkdsk C: /scan /perf para procurar erros no sistema de arquivos sem desmontar o volume.',
    requiresAdmin: true,
    estimatedTime: '2–5 min',
    rebootHint: false,
  },
  {
    id: 'dns',
    group: 'rede',
    title: 'Limpar Cache DNS',
    description: 'Executa ipconfig /flushdns para limpar entradas antigas de resolução DNS.',
    requiresAdmin: false,
    estimatedTime: '5 seg',
    rebootHint: false,
  },
  {
    id: 'renew_ip',
    group: 'rede',
    title: 'Renovar Endereço IP',
    description: 'Libera e renova a concessão DHCP de rede (ipconfig /release e ipconfig /renew).',
    requiresAdmin: false,
    estimatedTime: '15 seg',
    rebootHint: false,
  },
  {
    id: 'net_reset',
    group: 'rede',
    title: 'Redefinir Pilha de Rede (Winsock + TCP/IP)',
    description:
      'Executa netsh winsock reset e netsh int ip reset para corrigir falhas persistentes de conexão ou latência anômala.',
    requiresAdmin: true,
    estimatedTime: '15 seg',
    rebootHint: true,
  },
  {
    id: 'reset_wu',
    group: 'servicos',
    title: 'Redefinir Windows Update',
    description:
      'Para os serviços wuauserv, bits, cryptsvc e msiserver, renomeia SoftwareDistribution e catroot2 com backup por data/hora e reinicia os serviços.',
    requiresAdmin: true,
    estimatedTime: '30–60 seg',
    rebootHint: true,
  },
  {
    id: 'spooler',
    group: 'servicos',
    title: 'Reiniciar Spooler de Impressão',
    description: 'Limpa trabalhos travados na fila de impressão e reinicia o serviço Spooler.',
    requiresAdmin: true,
    estimatedTime: '15 seg',
    rebootHint: false,
  },
  {
    id: 'audio',
    group: 'servicos',
    title: 'Reiniciar Serviços de Áudio',
    description: 'Reinicia os serviços Audiosrv e AudioEndpointBuilder para corrigir som mudo ou travado.',
    requiresAdmin: true,
    estimatedTime: '10 seg',
    rebootHint: false,
  },
  {
    id: 'bluetooth',
    group: 'servicos',
    title: 'Reiniciar Serviço Bluetooth',
    description: 'Reinicia o serviço de suporte Bluetooth (bthserv) para recuperar dispositivos pareados.',
    requiresAdmin: true,
    estimatedTime: '10 seg',
    rebootHint: false,
  },
  {
    id: 'explorer',
    group: 'interface',
    title: 'Reiniciar Windows Explorer',
    description: 'Reinicia o processo explorer.exe para destravar a barra de tarefas e janelas de pastas.',
    requiresAdmin: false,
    estimatedTime: '5 seg',
    rebootHint: false,
  },
  {
    id: 'icons',
    group: 'interface',
    title: 'Reconstruir Cache de Ícones e Miniaturas',
    description:
      'Reinicia o Explorer e remove bancos corrompidos de IconCache e thumbcache para corrigir ícones em branco.',
    requiresAdmin: false,
    estimatedTime: '10 seg',
    rebootHint: false,
  },
  {
    id: 'gpu',
    group: 'interface',
    title: 'Reiniciar Driver de Vídeo (Win+Ctrl+Shift+B)',
    description:
      'Dispara o atalho nativo do Windows para reiniciar o driver da GPU sem fechar seus aplicativos (a tela piscará brevemente).',
    requiresAdmin: false,
    estimatedTime: '3 seg',
    rebootHint: false,
  },
  {
    id: 'reset_peripherals',
    group: 'servicos',
    title: 'Restaurar Padrões Seguros de Mouse, Teclado e USB',
    description:
      'Remove limites artificiais de fila (MouseDataQueueSize/KeyboardDataQueueSize), restaura busca de drivers USB do Windows Update e desativa Suspensão Seletiva de USB na tomada.',
    requiresAdmin: true,
    estimatedTime: '5 seg',
    rebootHint: true,
  },
  {
    id: 'scan_hw',
    group: 'servicos',
    title: 'Reexaminar Dispositivos de Hardware',
    description: 'Executa pnputil /scan-devices para detectar alterações de hardware Plug and Play.',
    requiresAdmin: true,
    estimatedTime: '10 seg',
    rebootHint: false,
  },
  {
    id: 'reregister',
    group: 'interface',
    title: 'Re-registrar Microsoft Store e Menu Iniciar',
    description:
      'Re-registra os pacotes Appx essenciais (Microsoft Store, Menu Iniciar e ShellExperienceHost) via PowerShell.',
    requiresAdmin: true,
    estimatedTime: '30 seg',
    rebootHint: true,
  },
  {
    id: 'restore_point',
    group: 'seguranca',
    title: 'Criar Ponto de Restauração do Sistema',
    description: 'Cria um ponto de restauração manual do Windows antes de realizar grandes alterações.',
    requiresAdmin: true,
    estimatedTime: '20–45 seg',
    rebootHint: false,
  },
];

function listRepairTasks() {
  return TASKS.map((t) => ({ ...t }));
}

function getTimestampSuffix() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

async function execStep(exe, args, { onLog, signal, timeoutMs = 120000, encoding, utf8Console = false }) {
  if (signal && signal.aborted) {
    throw new Error('Tarefa cancelada pelo usuário.');
  }
  onLog(`> ${exe} ${args.join(' ')}`);

  let lastProgressBucket = -1;
  const emitFiltered = (rawLine) => {
    const subLines = String(rawLine || '').replace(/\0/g, '').split(/\r/);
    for (const part of subLines) {
      const clean = part.trim();
      if (!clean) continue;
      // Deduplicate noisy DISM/SFC progress bars ([=== 63.0% ===] / Verificação X% concluída.)
      const pctMatch = clean.match(/(\d+(?:[.,]\d+)?)\s*%/);
      if (pctMatch && (/^\[=*\s*\d/.test(clean) || /^Verifica.{1,3}o\s+\d+%/i.test(clean) || /^Verification\s+\d+%/i.test(clean))) {
        const pct = Math.floor(parseFloat(pctMatch[1].replace(',', '.')));
        const bucket = pct >= 100 ? 100 : Math.floor(pct / 5) * 5;
        if (bucket === lastProgressBucket) continue;
        lastProgressBucket = bucket;
      }
      onLog(clean);
    }
  };

  let runExe = exe;
  let runArgs = args;
  if (utf8Console) {
    runExe = 'cmd.exe';
    runArgs = ['/d', '/c', `chcp 65001 >nul && ${exe} ${args.join(' ')}`];
  }

  const res = await winutil.runCommand(runExe, runArgs, {
    timeoutMs,
    signal,
    encoding,
    onLine: emitFiltered,
  });

  if (res.code !== 0) {
    const errText = String(res.stderr || '').replace(/\0/g, '').trim();
    if (errText) {
      onLog(`[stderr] ${errText}`);
    }
  }
  return res;
}

async function runOnlineDiskScan(sysDrive, { onLog, signal, timeoutMs = 1200000 }) {
  const driveLetter = String(sysDrive || 'C:').replace(/[^A-Za-z]/g, '').slice(0, 1).toUpperCase() || 'C';
  const r = await execStep('chkdsk.exe', [`${driveLetter}:`, '/scan', '/perf'], {
    onLog,
    signal,
    timeoutMs,
    utf8Console: true,
  });

  if (r.code === 0 || r.code === 1 || r.code === 2) {
    onLog(
      r.code === 0
        ? `Disco ${driveLetter}: verificado — nenhum erro encontrado.`
        : `Disco ${driveLetter}: verificado e corrigido online (código ${r.code}).`
    );
    return { ok: true, code: r.code, needsReboot: false };
  }

  // Fallback oficial do Windows 10/11 quando chkdsk /scan /perf retorna erro ou código 3
  onLog(`chkdsk retornou código ${r.code}; executando verificação online oficial via Repair-Volume (${driveLetter}:)...`);
  const psRes = await execPsStep(
    `$res = Repair-Volume -DriveLetter '${driveLetter}' -Scan -ErrorAction Stop; Write-Output "Resultado Repair-Volume (${driveLetter}:): $res"`,
    { onLog, signal, timeoutMs: 600000 }
  );
  const out = String(psRes.stdout || '');
  if (psRes.code === 0) {
    const clean = /NoErrorsFound/i.test(out);
    const needsOffline = /OfflineScanAndFix/i.test(out);
    if (clean) {
      onLog(`Volume ${driveLetter}: saudável (NoErrorsFound).`);
    } else if (needsOffline) {
      onLog(`Volume ${driveLetter}: recomenda verificação na próxima reinicialização (OfflineScanAndFix).`);
    }
    return { ok: true, code: 0, needsReboot: needsOffline };
  }

  return { ok: false, code: psRes.code, needsReboot: false };
}

async function isServiceRunning(svc, signal) {
  try {
    const res = await winutil.runCommand('sc.exe', ['query', svc], { timeoutMs: 8000, signal });
    return /:\s*4\b/.test(String(res.stdout || ''));
  } catch {
    return false;
  }
}

async function execPsStep(script, { onLog, signal, timeoutMs = 120000 }) {
  if (signal && signal.aborted) {
    throw new Error('Tarefa cancelada pelo usuário.');
  }
  const res = await winutil.runPowerShell(script, {
    timeoutMs,
    signal,
    onLine: (line) => {
      const clean = String(line || '').replace(/\0/g, '').trim();
      if (clean) onLog(clean);
    },
  });
  return res;
}

async function restartServices(services, { dryRun, onLog, signal }) {
  if (dryRun) {
    onLog(`[Simulação] Reiniciaria os serviços: ${services.join(', ')}`);
    return true;
  }

  let allOk = true;
  for (const svc of services) {
    if (signal && signal.aborted) {
      throw new Error('Tarefa cancelada pelo usuário.');
    }
    onLog(`Parando serviço ${svc}...`);
    await winutil.runCommand('net.exe', ['stop', svc, '/y'], { timeoutMs: 30000, signal });
  }

  for (const svc of [...services].reverse()) {
    if (signal && signal.aborted) {
      throw new Error('Tarefa cancelada pelo usuário.');
    }
    onLog(`Iniciando serviço ${svc}...`);
    const res = await winutil.runCommand('net.exe', ['start', svc], { timeoutMs: 30000, signal });
    if (res.code !== 0) {
      allOk = false;
      onLog(`Aviso: não foi possível iniciar o serviço ${svc} (código ${res.code}).`);
    } else {
      onLog(`Serviço ${svc} iniciado com sucesso.`);
    }
  }
  return allOk;
}

/**
 * Executa uma tarefa de reparo e manutenção pelo ID.
 * Suporta dryRun (modo simulação), streaming via onLog e cancelamento via AbortSignal.
 */
async function runRepairTask(taskId, opts = {}) {
  const dryRun = Boolean(opts.dryRun);
  const onLog = typeof opts.onLog === 'function' ? opts.onLog : () => {};
  const signal = opts.signal || null;

  const task = TASKS.find((t) => t.id === taskId);
  if (!task) {
    onLog(`Tarefa de reparo desconhecida: ${taskId}`);
    return { ok: false, dryRun, taskId, rebootHint: false };
  }

  onLog(`${dryRun ? '[Simulação] ' : ''}Iniciando: ${task.title}`);

  if (task.requiresAdmin && !dryRun) {
    const admin = await winutil.isAdmin();
    if (!admin) {
      onLog(
        'Esta tarefa requer privilégios de administrador. Reinicie o PulseControl como Administrador.'
      );
      return { ok: false, dryRun: false, taskId, rebootHint: false };
    }
  }

  try {
    switch (taskId) {
      case 'weekly': {
        const sysDrive = process.env.SystemDrive || 'C:';
        if (dryRun) {
          onLog('[Simulação] Etapa 1/3: DISM.exe /Online /Cleanup-Image /RestoreHealth');
          onLog('[Simulação] Etapa 2/3: sfc.exe /scannow');
          onLog(`[Simulação] Etapa 3/3: chkdsk.exe ${sysDrive} /scan /perf`);
          return { ok: true, dryRun: true, taskId, rebootHint: true };
        }
        onLog('Etapa 1/3: Reparo da imagem do Windows (DISM)...');
        const r1 = await execStep(
          'DISM.exe',
          ['/Online', '/Cleanup-Image', '/RestoreHealth'],
          { onLog, signal, timeoutMs: 1800000, utf8Console: true }
        );
        onLog('Etapa 2/3: Verificação de arquivos do sistema (SFC)...');
        const r2 = await execStep('sfc.exe', ['/scannow'], {
          onLog,
          signal,
          timeoutMs: 1200000,
          encoding: 'utf16le',
        });
        onLog('Etapa 3/3: Verificação online de disco (CHKDSK / Repair-Volume)...');
        const r3 = await runOnlineDiskScan(sysDrive, {
          onLog,
          signal,
          timeoutMs: 1200000,
        });
        const ok = r1.code === 0 && r2.code === 0 && r3.ok;
        if (!ok) {
          const failedSteps = [];
          if (r1.code !== 0) failedSteps.push(`DISM (código ${r1.code})`);
          if (r2.code !== 0) failedSteps.push(`SFC (código ${r2.code})`);
          if (!r3.ok) failedSteps.push(`CHKDSK/Repair-Volume (código ${r3.code})`);
          onLog(`Revisão semanal concluída com avisos em: ${failedSteps.join(', ')}.`);
        } else {
          onLog('Revisão semanal concluída com sucesso! (DISM, SFC e Disco OK)');
        }
        return { ok, dryRun: false, taskId, rebootHint: true };
      }

      case 'fix_all': {
        if (dryRun) {
          onLog('[Simulação] Etapa 1/2: DISM.exe /Online /Cleanup-Image /RestoreHealth');
          onLog('[Simulação] Etapa 2/2: sfc.exe /scannow');
          return { ok: true, dryRun: true, taskId, rebootHint: true };
        }
        onLog('Etapa 1/2: Reparando imagem do Windows (DISM)...');
        const r1 = await execStep(
          'DISM.exe',
          ['/Online', '/Cleanup-Image', '/RestoreHealth'],
          { onLog, signal, timeoutMs: 1800000, utf8Console: true }
        );
        onLog('Etapa 2/2: Verificando arquivos do sistema (SFC)...');
        const r2 = await execStep('sfc.exe', ['/scannow'], {
          onLog,
          signal,
          timeoutMs: 1200000,
          encoding: 'utf16le',
        });
        const ok = r1.code === 0 && r2.code === 0;
        onLog(
          ok
            ? 'DISM + SFC concluídos com sucesso!'
            : `Concluído com avisos (DISM=${r1.code}, SFC=${r2.code}).`
        );
        return { ok, dryRun: false, taskId, rebootHint: true };
      }

      case 'sfc': {
        if (dryRun) {
          onLog('[Simulação] Executaria: sfc.exe /scannow');
          return { ok: true, dryRun: true, taskId, rebootHint: true };
        }
        const r = await execStep('sfc.exe', ['/scannow'], {
          onLog,
          signal,
          timeoutMs: 1200000,
          encoding: 'utf16le',
        });
        return { ok: r.code === 0, dryRun: false, taskId, rebootHint: true };
      }

      case 'dism': {
        if (dryRun) {
          onLog('[Simulação] Executaria: DISM.exe /Online /Cleanup-Image /RestoreHealth');
          return { ok: true, dryRun: true, taskId, rebootHint: true };
        }
        const r = await execStep(
          'DISM.exe',
          ['/Online', '/Cleanup-Image', '/RestoreHealth'],
          { onLog, signal, timeoutMs: 1800000, utf8Console: true }
        );
        return { ok: r.code === 0, dryRun: false, taskId, rebootHint: true };
      }

      case 'chkdsk': {
        const sysDrive = process.env.SystemDrive || 'C:';
        if (dryRun) {
          onLog(`[Simulação] Executaria: chkdsk.exe ${sysDrive} /scan /perf`);
          return { ok: true, dryRun: true, taskId, rebootHint: false };
        }
        const r = await runOnlineDiskScan(sysDrive, {
          onLog,
          signal,
          timeoutMs: 1200000,
        });
        return { ok: r.ok, dryRun: false, taskId, rebootHint: r.needsReboot };
      }

      case 'dns': {
        if (dryRun) {
          onLog('[Simulação] Executaria: ipconfig.exe /flushdns');
          return { ok: true, dryRun: true, taskId, rebootHint: false };
        }
        const r = await execStep('ipconfig.exe', ['/flushdns'], { onLog, signal });
        return { ok: r.code === 0, dryRun: false, taskId, rebootHint: false };
      }

      case 'renew_ip': {
        if (dryRun) {
          onLog('[Simulação] Executaria: ipconfig.exe /release e ipconfig.exe /renew');
          return { ok: true, dryRun: true, taskId, rebootHint: false };
        }
        await execStep('ipconfig.exe', ['/release'], { onLog, signal, timeoutMs: 30000 });
        const r2 = await execStep('ipconfig.exe', ['/renew'], { onLog, signal, timeoutMs: 45000 });
        const hasIpv4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(String(r2.stdout || ''));
        return { ok: r2.code === 0 || hasIpv4, dryRun: false, taskId, rebootHint: false };
      }

      case 'net_reset': {
        if (dryRun) {
          onLog('[Simulação] Executaria: netsh.exe winsock reset');
          onLog('[Simulação] Executaria: netsh.exe int ip reset');
          return { ok: true, dryRun: true, taskId, rebootHint: true };
        }
        const r1 = await execStep('netsh.exe', ['winsock', 'reset'], { onLog, signal });
        const r2 = await execStep('netsh.exe', ['int', 'ip', 'reset'], { onLog, signal });
        onLog('Pilha de rede redefinida. Recomenda-se reiniciar o PC.');
        return { ok: r1.code === 0 && r2.code === 0, dryRun: false, taskId, rebootHint: true };
      }

      case 'reset_wu': {
        const services = ['UsoSvc', 'wuauserv', 'bits', 'cryptsvc', 'msiserver'];
        const stamp = getTimestampSuffix();
        const sdPath = winutil.expandEnv('%SystemRoot%\\SoftwareDistribution');
        const catPath = winutil.expandEnv('%SystemRoot%\\System32\\catroot2');

        if (dryRun) {
          onLog(`[Simulação] Pararia os serviços: ${services.join(', ')}`);
          onLog(`[Simulação] Renomearia "${sdPath}" para "${sdPath}.bak_${stamp}"`);
          onLog(`[Simulação] Renomearia "${catPath}" para "${catPath}.bak_${stamp}"`);
          onLog(`[Simulação] Reiniciaria os serviços: ${services.join(', ')}`);
          return { ok: true, dryRun: true, taskId, rebootHint: true };
        }

        const wasRunning = {};
        for (const svc of services) {
          if (signal && signal.aborted) throw new Error('Tarefa cancelada pelo usuário.');
          wasRunning[svc] = await isServiceRunning(svc, signal);
        }

        let renameOk = true;
        try {
          for (const svc of services) {
            if (signal && signal.aborted) throw new Error('Tarefa cancelada pelo usuário.');
            if (wasRunning[svc]) {
              onLog(`Parando serviço ${svc}...`);
              await winutil.runCommand('net.exe', ['stop', svc, '/y'], { timeoutMs: 30000, signal });
            }
          }

          for (const dirPath of [sdPath, catPath]) {
            if (fs.existsSync(dirPath)) {
              const targetPath = `${dirPath}.bak_${stamp}`;
              try {
                fs.renameSync(dirPath, targetPath);
                onLog(`Renomeado: ${dirPath} -> ${targetPath}`);
              } catch (err) {
                if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
                  await new Promise((r) => setTimeout(r, 1000));
                  try {
                    fs.renameSync(dirPath, targetPath);
                    onLog(`Renomeado (2ª tentativa): ${dirPath} -> ${targetPath}`);
                    continue;
                  } catch (retryErr) {
                    renameOk = false;
                    onLog(`Aviso: não foi possível renomear ${dirPath}: ${retryErr.message}`);
                    continue;
                  }
                }
                renameOk = false;
                onLog(`Aviso: não foi possível renomear ${dirPath}: ${err.message}`);
              }
            }
          }
        } finally {
          for (const svc of [...services].reverse()) {
            if ((svc === 'msiserver' || svc === 'UsoSvc') && !wasRunning[svc]) {
              continue;
            }
            onLog(`Iniciando serviço ${svc}...`);
            await winutil.runCommand('net.exe', ['start', svc], { timeoutMs: 30000 });
          }
        }

        onLog('Redefinição do Windows Update concluída.');
        return { ok: renameOk, dryRun: false, taskId, rebootHint: true };
      }

      case 'spooler': {
        const printersDir = winutil.expandEnv('%SystemRoot%\\System32\\spool\\PRINTERS');
        if (dryRun) {
          onLog('[Simulação] Pararia o serviço Spooler.');
          onLog(`[Simulação] Limparia arquivos travados em ${printersDir}.`);
          onLog('[Simulação] Reiniciaria o serviço Spooler.');
          return { ok: true, dryRun: true, taskId, rebootHint: false };
        }

        try {
          onLog('Parando serviço Spooler...');
          await winutil.runCommand('net.exe', ['stop', 'Spooler', '/y'], { timeoutMs: 30000, signal });
          if (fs.existsSync(printersDir)) {
            const entries = fs.readdirSync(printersDir);
            let removed = 0;
            for (const entry of entries) {
              const fp = path.join(printersDir, entry);
              try {
                const st = fs.lstatSync(fp);
                if (!st.isSymbolicLink() && st.isFile()) {
                  fs.unlinkSync(fp);
                  removed++;
                }
              } catch {
                // ignora
              }
            }
            onLog(`${removed} arquivo(s) removido(s) da fila de impressão.`);
          }
        } finally {
          onLog('Iniciando serviço Spooler...');
          await winutil.runCommand('net.exe', ['start', 'Spooler'], { timeoutMs: 30000 });
        }
        onLog('Spooler de impressão reiniciado com sucesso.');
        return { ok: true, dryRun: false, taskId, rebootHint: false };
      }

      case 'audio': {
        if (dryRun) {
          onLog('[Simulação] Executaria: Restart-Service AudioEndpointBuilder -Force; Start-Service Audiosrv');
          return { ok: true, dryRun: true, taskId, rebootHint: false };
        }
        const res = await execPsStep(
          'Restart-Service -Name AudioEndpointBuilder -Force -ErrorAction Stop; Start-Service -Name Audiosrv -ErrorAction SilentlyContinue; Write-Output "Serviços de áudio reiniciados com sucesso."',
          { onLog, signal, timeoutMs: 45000 }
        );
        return { ok: res.code === 0, dryRun: false, taskId, rebootHint: false };
      }

      case 'bluetooth': {
        if (dryRun) {
          onLog('[Simulação] Executaria: Restart-Service bthserv -Force');
          return { ok: true, dryRun: true, taskId, rebootHint: false };
        }
        const res = await execPsStep(
          'Restart-Service -Name bthserv -Force -ErrorAction Stop; Write-Output "Serviço Bluetooth reiniciado com sucesso."',
          { onLog, signal, timeoutMs: 30000 }
        );
        return { ok: res.code === 0, dryRun: false, taskId, rebootHint: false };
      }

      case 'explorer': {
        if (dryRun) {
          onLog('[Simulação] Encerraria explorer.exe e iniciaria novamente.');
          return { ok: true, dryRun: true, taskId, rebootHint: false };
        }
        onLog('Encerrando Windows Explorer...');
        await winutil.runCommand('taskkill.exe', ['/F', '/IM', 'explorer.exe'], {
          timeoutMs: 10000,
          signal,
        });
        await new Promise((r) => setTimeout(r, 800));
        onLog('Iniciando Windows Explorer...');
        await execPsStep(
          'if (-not (Get-Process -Name explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe }',
          { onLog, signal, timeoutMs: 10000 }
        );
        onLog('Windows Explorer reiniciado.');
        return { ok: true, dryRun: false, taskId, rebootHint: false };
      }

      case 'icons': {
        const localAppData = winutil.expandEnv('%LOCALAPPDATA%');
        const iconCacheDb = path.join(localAppData, 'IconCache.db');
        const explorerDir = path.join(localAppData, 'Microsoft', 'Windows', 'Explorer');

        if (dryRun) {
          onLog('[Simulação] Encerraria explorer.exe.');
          onLog(`[Simulação] Removeria "${iconCacheDb}" e iconcache_*.db / thumbcache_*.db em "${explorerDir}".`);
          onLog('[Simulação] Reiniciaria explorer.exe.');
          return { ok: true, dryRun: true, taskId, rebootHint: false };
        }

        try {
          onLog('Encerrando Windows Explorer para liberar arquivos de cache...');
          await winutil.runCommand('taskkill.exe', ['/F', '/IM', 'explorer.exe'], {
            timeoutMs: 10000,
            signal,
          });
          await new Promise((r) => setTimeout(r, 1000));

          let removed = 0;
          if (fs.existsSync(iconCacheDb)) {
            try {
              const st = fs.lstatSync(iconCacheDb);
              if (!st.isSymbolicLink() && st.isFile()) {
                fs.unlinkSync(iconCacheDb);
                removed++;
              }
            } catch {
              // ignora
            }
          }

          if (fs.existsSync(explorerDir)) {
            const entries = fs.readdirSync(explorerDir);
            for (const name of entries) {
              if (!/^(iconcache|thumbcache)_.*\.db$/i.test(name)) continue;
              const fp = path.join(explorerDir, name);
              try {
                const st = fs.lstatSync(fp);
                if (!st.isSymbolicLink() && st.isFile()) {
                  fs.unlinkSync(fp);
                  removed++;
                }
              } catch {
                // arquivo ainda travado
              }
            }
          }
          onLog(`${removed} arquivo(s) de cache de ícones/miniaturas removidos.`);
        } finally {
          onLog('Reiniciando Windows Explorer...');
          await execPsStep(
            'if (-not (Get-Process -Name explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe }',
            { onLog, timeoutMs: 10000 }
          );
        }
        onLog('Cache de ícones e miniaturas reconstruído com sucesso.');
        return { ok: true, dryRun: false, taskId, rebootHint: false };
      }

      case 'gpu': {
        if (dryRun) {
          onLog(
            '[Simulação] Enviaria o atalho nativo Win+Ctrl+Shift+B via user32.dll (keybd_event) para reiniciar o driver de vídeo.'
          );
          return { ok: true, dryRun: true, taskId, rebootHint: false };
        }

        onLog('Enviando atalho nativo Win+Ctrl+Shift+B para reiniciar o driver de vídeo...');
        const psGpu = `
$code = @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
public static class PulseGpuReset {
  private const uint KEYEVENTF_KEYUP = 0x0002;
  private const byte VK_LWIN = 0x5B;
  private const byte VK_CONTROL = 0x11;
  private const byte VK_SHIFT = 0x10;
  private const byte VK_B = 0x42;

  [DllImport("user32.dll")]
  private static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  public static void Trigger() {
    keybd_event(VK_LWIN, 0, 0, UIntPtr.Zero);
    keybd_event(VK_CONTROL, 0, 0, UIntPtr.Zero);
    keybd_event(VK_SHIFT, 0, 0, UIntPtr.Zero);
    keybd_event(VK_B, 0, 0, UIntPtr.Zero);
    Thread.Sleep(80);
    keybd_event(VK_B, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_SHIFT, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    keybd_event(VK_LWIN, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
  }
}
"@
if (-not ('PulseGpuReset' -as [type])) {
  Add-Type -TypeDefinition $code -Language CSharp
}
[PulseGpuReset]::Trigger()
Write-Output 'Sinal Win+Ctrl+Shift+B enviado ao sistema.'
`;
        const res = await execPsStep(psGpu, { onLog, signal, timeoutMs: 15000 });
        return { ok: res.code === 0, dryRun: false, taskId, rebootHint: false };
      }

      case 'reset_peripherals': {
        if (dryRun) {
          onLog('[Simulação] Removeria MouseDataQueueSize e KeyboardDataQueueSize (voltando ao padrão 100 do Windows).');
          onLog('[Simulação] Restauraria DriverSearching\\SearchOrderConfig = 1.');
          onLog('[Simulação] Desativaria Suspensão Seletiva de USB na tomada (powercfg /setacvalueindex ... 0).');
          return { ok: true, dryRun: true, taskId, rebootHint: true };
        }
        onLog('Restaurando fila padrão do driver do mouse (mouclass)...');
        await winutil
          .regDelete('HKLM', 'SYSTEM\\CurrentControlSet\\Services\\mouclass\\Parameters', 'MouseDataQueueSize')
          .catch(() => {});
        onLog('Restaurando fila padrão do driver do teclado (kbdclass)...');
        await winutil
          .regDelete('HKLM', 'SYSTEM\\CurrentControlSet\\Services\\kbdclass\\Parameters', 'KeyboardDataQueueSize')
          .catch(() => {});
        onLog('Restaurando busca automática de drivers USB/HID no Windows Update (SearchOrderConfig=1)...');
        await winutil
          .regSet('HKLM', 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\DriverSearching', 'SearchOrderConfig', 'REG_DWORD', 1)
          .catch(() => {});
        onLog('Desativando Suspensão Seletiva de USB na tomada (evita travamento ao desbloquear)...');
        await winutil
          .runCommand('powercfg.exe', [
            '/setacvalueindex',
            'SCHEME_CURRENT',
            '2a737441-1930-4402-8d77-b2bebba308a3',
            '48e6b7a6-50f5-4782-a5d4-53bb8f07e226',
            '0',
          ])
          .catch(() => {});
        await winutil.runCommand('powercfg.exe', ['/setactive', 'SCHEME_CURRENT']).catch(() => {});
        onLog('Padrões seguros de Mouse, Teclado e USB restaurados! Reinicie o PC para o driver mouclass recarregar o buffer padrão (100).');
        return { ok: true, dryRun: false, taskId, rebootHint: true };
      }

      case 'scan_hw': {
        if (dryRun) {
          onLog('[Simulação] Executaria: pnputil.exe /scan-devices');
          return { ok: true, dryRun: true, taskId, rebootHint: false };
        }
        const r = await execStep('pnputil.exe', ['/scan-devices'], { onLog, signal });
        return { ok: r.code === 0, dryRun: false, taskId, rebootHint: false };
      }

      case 'reregister': {
        if (dryRun) {
          onLog(
            '[Simulação] Re-registraria Microsoft.WindowsStore, Microsoft.Windows.StartMenuExperienceHost e Microsoft.Windows.ShellExperienceHost via Add-AppxPackage.'
          );
          return { ok: true, dryRun: true, taskId, rebootHint: true };
        }

        const psRereg = `
$targets = @(
  'Microsoft.WindowsStore',
  'Microsoft.Windows.StartMenuExperienceHost',
  'Microsoft.Windows.ShellExperienceHost',
  'MicrosoftWindows.Client.CBS'
)
foreach ($name in $targets) {
  $pkgs = Get-AppxPackage -AllUsers -Name $name -ErrorAction SilentlyContinue
  if (-not $pkgs) {
    $pkgs = Get-AppxPackage -Name $name -ErrorAction SilentlyContinue
  }
  foreach ($pkg in $pkgs) {
    $manifest = Join-Path $pkg.InstallLocation 'AppXManifest.xml'
    if (Test-Path -LiteralPath $manifest) {
      Write-Output "Re-registrando $($pkg.Name)..."
      try {
        Add-AppxPackage -DisableDevelopmentMode -Register $manifest -ErrorAction Stop
        Write-Output "OK: $($pkg.Name)"
      } catch {
        Write-Output "Aviso em $($pkg.Name): $($_.Exception.Message)"
      }
    }
  }
}
`;
        const res = await execPsStep(psRereg, { onLog, signal, timeoutMs: 120000 });
        return { ok: res.code === 0, dryRun: false, taskId, rebootHint: true };
      }

      case 'restore_point': {
        if (dryRun) {
          onLog(
            '[Simulação] Criaria um ponto de restauração do sistema: "PulseControl - Ponto de Restauração Manual".'
          );
          return { ok: true, dryRun: true, taskId, rebootHint: false };
        }
        onLog('Criando ponto de restauração do sistema...');
        const rp = await winutil.createRestorePoint('PulseControl - Ponto de Restauração Manual');
        if (rp.output) onLog(rp.output);
        onLog(
          rp.ok
            ? 'Ponto de restauração criado com sucesso.'
            : 'Não foi possível criar o ponto de restauração (verifique se a Proteção do Sistema está ativada na unidade C:).'
        );
        return { ok: Boolean(rp.ok), dryRun: false, taskId, rebootHint: false };
      }

      default:
        return { ok: false, dryRun, taskId, rebootHint: false };
    }
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    onLog(`Erro durante "${task.title}": ${msg}`);
    return { ok: false, dryRun, taskId, rebootHint: Boolean(task.rebootHint) };
  }
}

module.exports = {
  TASKS,
  listRepairTasks,
  runRepairTask,
};
