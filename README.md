# PulseControl

> Otimizador, monitor de hardware, gerenciador de drivers e suíte de ferramentas para **Windows 10 e 11 (64-bit)** — **100% local, sem conta, sem telemetria, sem bloqueio por hardware (HWID) e com foco em zero travamentos**.

---

## Princípios do Projeto

- **100% Local & Livre:** não exige login, assinatura, chave de licença ou vínculo com HWID. Tudo roda localmente no seu computador.
- **Zero Travamentos em Jogos:** aceleração por GPU do Electron desativada para não disputar VRAM com jogos, sensores leves em helper nativo compilado uma única vez e atualização de gráficos pausada automaticamente quando a janela está minimizada ou fora de foco.
- **Segurança e Reversibilidade:** cada ajuste grava um snapshot anterior no histórico local (`%LOCALAPPDATA%\PulseControl`), suporta **Modo Simulação (Dry-Run)** global e cria Ponto de Restauração automático antes de lotes de otimização.
- **Elevação Nativa & Bandeja:** executa nativamente como Administrador (`requireAdministrator`) e inicia minimizado na bandeja do Windows via Tarefa Agendada sem prompts repetidos de UAC.

---

## Funcionalidades (27 Abas)

### Visão Geral
- **Painel:** pontuação de otimização, uso e temperatura ao vivo de CPU e GPU, memória RAM e atalhos rápidos.
- **Meu PC:** inventário em 2 estágios (carregamento instantâneo) com cards clicáveis de CPU, GPU, RAM, Placa-Mãe, Discos e Monitor, consultor de BIOS e exportação em `.txt`.
- **Check-up:** diagnóstico de saúde (Secure Boot, TPM, XMP/DOCP, SSD TRIM, taxa de atualização do monitor).
- **Memória RAM:** liberação de standby/working set, top processos e limpeza automática opcional acima de 85%.
- **Overlay de jogo:** HUD flutuante leve (`Alt+O`) com uso e temperatura de CPU/GPU e RAM.
- **Manutenção:** DISM, SFC, verificação online de disco, reset de rede, reset de periféricos USB/mouse e execução em segundo plano.

### Otimizar
- **Perfis:** pacotes prontos (*Pulse Básico*, *Gamer Competitivo*, *Equilibrado*, *Padrão do Windows*) + criação, exportação e importação de perfis próprios.
- **Windows / Mouse / Teclado / GPU:** mais de 100 ajustes granulares categorizados com explicação clara e aviso de cautela onde aplicável.
- **Debloat:** remoção em 3 níveis (*Essencial*, *Recomendado*, *Agressivo*) protegendo sempre Store, Winget, Calculadora e Terminal.
- **Limpeza de Disco:** caches temporários, shaders, Windows Update, Lixeira e DNS.
- **Inicialização:** gerenciador de itens de boot do Windows.
- **Jogos:** detecção automática de jogos com proteção rigorosa contra anti-cheat (*Vanguard, EAC, BattlEye, Ricochet, Warden, AntiCheatExpert*).

### Ferramentas
- **Instalar apps:** catálogo curado via `winget` com instalação e atualização em lote.
- **Desinstalador Completo:** desinstalação em 2 fases com ícones nativos do Windows + scanner de sobras (pastas, saves e registro) com lista rígida de caminhos protegidos.
- **Defender & IA:** exclusão automática no Windows Defender e desativação de Copilot, Recall e telemetria de IA.
- **Cores da tela:** presets de brilho, contraste e gama via helper nativo.
- **Clipes:** buffer contínuo de replay e gravação de tela via FFmpeg com escolha de áudio/microfone e notificação estilo overlay.
- **Teste do mouse:** medição de polling rate real (1000–8000 Hz) via Raw Input nativo.
- **Teste de monitor:** ghosting (UFO), pixels mortos e uniformidade de tela.
- **Rede:** teste de velocidade, perda de pacotes e traceroute com validação estrita contra injeção de comandos.

### Sistema
- **Relógio e Hora:** verificação via NTP.br / Cloudflare / Google + fallback HTTP e correção nativa via Win32 `SetSystemTime` e serviço `w32time`.
- **Drivers:** inventário rápido via registro, verificação e instalação oficial WHQL via Microsoft Update (`Microsoft.Update.Session`), portais de fabricantes e backup via `pnputil`.
- **Histórico & Restaurar:** linha do tempo reversível de todas as alterações aplicadas.
- **Configurações:** tema escuro/claro, cor de destaque, automação local e verificador de atualizações.

---

## Arquitetura de Atualizações Seguras (Zero Credenciais)

O PulseControl baixa atualizações diretamente das **GitHub Releases** oficiais (`AbadeMTH/PulseControl`) com **zero tokens ou credenciais embutidos no aplicativo**:

No cliente (`src/backend/updater.js`):
- **Allowlist estrita de domínios HTTPS:** aceita apenas `api.github.com`, `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com` e `github-releases.githubusercontent.com`.
- **Validação de nome de arquivo:** aceita apenas instaladores no formato `PulseControl-Setup-<versão>-x64.exe`.
- **Verificação criptográfica SHA-256:** calcula o hash do instalador baixado e compara com o `SHA-256:` publicado nas notas da release antes de executar — descartando o arquivo imediatamente em caso de divergência.

---

## Desenvolvimento Local

### Pré-requisitos
- Windows 10 ou 11 (64-bit)
- Node.js 20+ (`npm.cmd`)
- Git 2.40+

### Comandos
```powershell
# Instalar dependências
npm.cmd install

# Executar em modo desenvolvimento
npm.cmd start

# Rodar suíte de testes automatizados
npm.cmd test

# Smoke tests do Electron (normal e bandeja)
.\node_modules\.bin\electron.cmd . --smoke-test
.\node_modules\.bin\electron.cmd . --tray --smoke-test

# Compilar instalador Windows x64 (.exe NSIS)
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
npm.cmd run build:setup
```

O instalador será gerado em `dist\PulseControl-Setup-<versão>-x64.exe`.

---

## Fluxo de Versionamento (Gitflow)

Este repositório segue o modelo **Gitflow**:

| Branch | Finalidade |
| :--- | :--- |
| `main` | Versões estáveis em produção. Cada release recebe uma tag anotada (`v2.7.0`, `v2.8.0`, etc.). |
| `develop` | Branch de integração contínua para novas funcionalidades e melhorias. |
| `feature/<nome>` | Desenvolvimento de novas funcionalidades (criada a partir de `develop`, merge de volta em `develop`). |
| `release/<x.y.z>` | Preparação final de versão, bump no `package.json` e QA (merge em `main` + tag + merge de volta em `develop`). |
| `hotfix/<nome>` | Correção emergencial a partir de `main` (merge em `main` + tag + merge em `develop`). |

### Publicando uma nova atualização para amigos
1. Atualize a versão no `package.json`, rode `npm.cmd test` e gere o instalador com `npm.cmd run build:setup`.
2. Execute o script auxiliar (que calcula o SHA-256 automaticamente e publica no repositório público de releases usando sua sessão local do `gh` CLI — **sem salvar tokens no código**):

```powershell
.\scripts\publish-release.ps1 -Notes "Novidades desta versão"
```

---

## Créditos de Terceiros

- Módulos assinados **PawnIO** (`AMDFamily17.bin`, `IntelMSR.bin`) incluídos sob licença **LGPL-2.1** (`src/backend/pawnio/COPYING-LGPL-2.1.txt`) para leitura nativa de temperatura de CPU AMD e Intel.
