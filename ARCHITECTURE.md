# PulseControl — Arquitetura e Contrato Compartilhado

Aplicativo desktop local para Windows (Electron + Node.js + HTML/CSS/JS moderno), inspirado em ferramentas de otimização de Windows, **100% local, sem contas, sem login, sem telemetria própria e sem bloqueio por hardware**.

## Estrutura de Diretórios

```
PulseControl/
├── package.json
├── ARCHITECTURE.md
├── src/
│   ├── shared/
│   │   └── ipc-contract.js        # Canais IPC e tipos compartilhados
│   ├── main/
│   │   ├── main.js                # Processo principal Electron, Tray, IPC handlers
│   │   └── preload.js             # ContextBridge seguro (window.pulse)
│   ├── backend/
│   │   ├── winutil.js             # Execução segura PowerShell/reg/sc/powercfg/admin
│   │   ├── history.js             # Histórico reversível (%LOCALAPPDATA%\PulseControl\changes.json)
│   │   ├── tweaks-catalog.js      # Catálogo completo de ajustes (~75+ tweaks)
│   │   ├── tweaks-engine.js       # Leitura de estado, score, aplicação, reversão e dry-run
│   │   ├── profiles.js            # Perfis integrados + perfis customizados (JSON)
│   │   ├── memory.js              # Uso de RAM ao vivo + limpeza (WorkingSet/Standby)
│   │   ├── cleanup.js             # Medição e limpeza de temporários/caches + simulação
│   │   ├── debloat.js             # Catálogo e remoção de apps Appx pré-instalados
│   │   ├── startup.js             # Itens de inicialização (Run/StartupApproved)
│   │   ├── repair.js              # Revisão semanal (DISM/SFC/CHKDSK) e reparos rápidos
│   │   ├── apps.js                # Gerenciador de apps via winget
│   │   ├── apps-catalog.json      # Catálogo curado de aplicativos winget
│   │   ├── sysinfo.js             # Inventário completo de hardware (CPU/GPU/RAM/Discos/BIOS)
│   │   ├── checkup.js             # Check-up somente leitura (Secure Boot/TPM/XMP/DualChannel/SMART)
│   │   ├── games.js               # Descoberta Steam/Epic/Battle.net/Xbox + Preparar e jogar + Anti-cheat
│   │   ├── monitor.js             # Telemetria em tempo real (CPU/RAM/Disco/Rede)
│   │   ├── display.js             # Monitores e taxa de atualização (Hz)
│   │   └── network.js             # Speedtest (Cloudflare) + Perda de pacotes ICMP + Rota
│   └── renderer/
│       ├── index.html
│       ├── styles.css
│       ├── app.js
│       └── pages/
│           ├── dashboard.js
│           ├── profiles.js
│           ├── tweaks.js
│           ├── games.js
│           ├── memory.js
│           ├── cleanup.js
│           ├── debloat.js
│           ├── startup.js
│           ├── apps.js
│           ├── checkup.js
│           ├── network.js
│           ├── repair.js
│           ├── history.js
│           └── settings.js
└── tests/
    └── pulsecontrol.test.js
```

## Princípios Obrigatórios
1. **Zero contas / zero licenciamento / zero bloqueio por PC.** Tudo funciona localmente sem login ou validação online.
2. **Transparência e segurança:** cada ajuste explica o que faz, se precisa de reinício/admin e traz aviso (`caution`) quando houver trade-off (ex.: HVCI, UAC, serviços).
3. **Reversibilidade:** toda alteração de registro, serviço, plano de energia ou inicialização grava snapshot no histórico (`changes.json`) e pode ser desfeita individualmente ou em massa ("Reverter tudo").
4. **Modo Simulação (Dry-Run):** usuário pode testar Perfis, Ajustes e Limpeza em modo simulação sem alterar nada no sistema.
5. **Segurança de jogos:** nunca alterar arquivos ou processos de jogos quando anti-cheat for detectado (EAC, BattlEye, Vanguard, Ricochet, AntiCheatExpert, Warden).
6. **CommonJS (`require`/`module.exports`)** em `src/shared/`, `src/backend/` e `src/main/`; ES Modules ou scripts limpos em `src/renderer/`.
