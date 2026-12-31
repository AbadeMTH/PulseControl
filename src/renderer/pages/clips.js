(function () {
  'use strict';

  window.PulsePages = window.PulsePages || {};

  const DURATION_OPTIONS = [
    { value: 15, label: '15 segundos' },
    { value: 30, label: '30 segundos' },
    { value: 60, label: '60 segundos (1 min)' },
    { value: 120, label: '120 segundos (2 min)' },
  ];

  const FPS_OPTIONS = [
    { value: 30, label: '30 FPS (mais leve)' },
    { value: 60, label: '60 FPS (mais fluido)' },
  ];

  const RESOLUTION_OPTIONS = [
    { value: 'native', label: 'Nativa da tela' },
    { value: '1080p', label: '1080p (Full HD)' },
    { value: '720p', label: '720p (HD leve)' },
  ];

  const SAVE_HOTKEYS = ['Alt+F10', 'Alt+F8', 'Ctrl+Shift+S'];
  const RECORD_HOTKEYS = ['Alt+F9', 'Alt+F7', 'Ctrl+Shift+R'];

  function unwrap(res) {
    if (res && typeof res === 'object' && 'data' in res && res.data !== undefined) {
      return res.data;
    }
    return res;
  }

  function formatEncoder(status) {
    if (!status) return { label: 'Detecção automática', badge: 'badge-muted' };
    if (status.encoderLabel) {
      const lower = String(status.encoderLabel).toLowerCase();
      const isHw =
        lower.includes('nvenc') ||
        lower.includes('amf') ||
        lower.includes('qsv') ||
        lower.includes('hardware') ||
        lower.includes('gpu');
      return {
        label: String(status.encoderLabel),
        badge: isHw ? 'badge-ok' : 'badge-muted',
      };
    }

    const enc = String(status.encoder || '').toLowerCase();
    if (enc.includes('nvenc')) {
      return { label: 'NVIDIA NVENC (Hardware — baixo uso de CPU)', badge: 'badge-ok' };
    }
    if (enc.includes('amf')) {
      return { label: 'AMD AMF (Hardware — baixo uso de CPU)', badge: 'badge-ok' };
    }
    if (enc.includes('qsv')) {
      return { label: 'Intel QSV (Hardware — baixo uso de CPU)', badge: 'badge-ok' };
    }
    if (enc.includes('x264') || enc.includes('cpu') || enc.includes('software')) {
      return { label: 'CPU (Software — compatibilidade universal)', badge: 'badge-muted' };
    }
    return { label: enc || 'Automático', badge: 'badge-muted' };
  }

  function formatElapsed(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  window.PulsePages.clips = {
    async render(root) {
      const A = window.PulseUI || window.PulseApp;
      const esc = A.escapeHtml;
      const getIcon = (name, size = 16) => (typeof A.icon === 'function' ? A.icon(name, size) : '');

      let alive = true;
      let loading = true;
      let installing = false;
      let installPct = 0;
      let installMsg = 'Preparando download...';
      let busyAction = false;

      let status = {
        installed: false,
        encoder: '',
        encoderLabel: '',
        bufferRunning: false,
        recording: false,
        recordingStartedAt: 0,
        clipsDir: '',
        shortcutConflicts: [],
      };

      let installedShellMounted = false;

      let settings = {
        durationSec: 30,
        fps: 60,
        resolution: 'native',
        saveHotkey: 'Alt+F10',
        recordHotkey: 'Alt+F9',
        clipsDir: '',
        captureSystemAudio: true,
        captureMic: false,
        micDevice: '',
        autoStartWithApp: false,
        autoGameMode: false,
      };

      let audioDevices = [];
      let loadingAudioDevices = false;

      let clips = [];
      let recTimer = null;
      let unsubInstall = null;
      let unsubState = null;

      function stopRecTimer() {
        if (recTimer) {
          clearInterval(recTimer);
          recTimer = null;
        }
      }

      function updateRecTimerEl() {
        if (!alive || document.hidden || !document.hasFocus()) return;
        const el = root.querySelector('#clipsRecElapsed');
        if (!el || !status.recording) return;
        const started = status.recordingStartedAt || Date.now();
        const next = formatElapsed(Date.now() - started);
        if (el.textContent !== next) el.textContent = next;
      }

      function syncRecTimer() {
        stopRecTimer();
        if (!alive || !status.recording) return;
        updateRecTimerEl();
        recTimer = setInterval(updateRecTimerEl, 1000);
      }

      const onVisibilityOrFocus = () => {
        if (alive && !document.hidden && document.hasFocus() && status.recording) {
          updateRecTimerEl();
        }
      };
      document.addEventListener('visibilitychange', onVisibilityOrFocus);
      window.addEventListener('focus', onVisibilityOrFocus);

      function extractClipShortcutConflicts(rawVal, fallback) {
        if (rawVal === undefined || rawVal === null) return fallback;
        if (Array.isArray(rawVal)) {
          return rawVal
            .map((item) => {
              if (typeof item === 'string') return item;
              if (item && typeof item === 'object') {
                if (item.action && item.action !== 'saveClip' && item.action !== 'recordClip') return '';
                return String(item.accelerator || '');
              }
              return '';
            })
            .filter(Boolean);
        }
        if (typeof rawVal === 'object') {
          const out = [];
          if (Array.isArray(rawVal.conflicts)) {
            for (const c of rawVal.conflicts) {
              if (!c || typeof c !== 'object') continue;
              if (c.action === 'saveClip' || c.action === 'recordClip') {
                if (c.accelerator) out.push(String(c.accelerator));
              }
            }
          }
          if (!out.length) {
            if (rawVal.saveClipOk === false) out.push(settings.saveHotkey || 'Alt+F10');
            if (rawVal.recordClipOk === false) out.push(settings.recordHotkey || 'Alt+F9');
          }
          return out;
        }
        return fallback;
      }

      function normalizeStatus(raw) {
        if (!raw || typeof raw !== 'object') return;
        const installed =
          raw.ffmpegInstalled !== undefined
            ? !!raw.ffmpegInstalled
            : raw.installed !== undefined
              ? !!raw.installed
              : status.installed;

        const bufferRunning =
          raw.bufferActive !== undefined
            ? !!raw.bufferActive
            : raw.bufferRunning !== undefined
              ? !!raw.bufferRunning
              : raw.replayActive !== undefined
                ? !!raw.replayActive
                : raw.buffering !== undefined
                  ? !!raw.buffering
                  : status.bufferRunning;

        const recording =
          raw.recordingActive !== undefined
            ? !!raw.recordingActive
            : raw.recording !== undefined
              ? !!raw.recording
              : raw.isRecording !== undefined
                ? !!raw.isRecording
                : status.recording;

        let recordingStartedAt = status.recordingStartedAt;
        if (recording) {
          if (raw.recordingStartedAt) {
            recordingStartedAt = Number(raw.recordingStartedAt);
          } else if (!status.recording) {
            recordingStartedAt = Date.now();
          }
        } else {
          recordingStartedAt = 0;
        }

        const conflicts = extractClipShortcutConflicts(raw.shortcutConflicts, status.shortcutConflicts);

        status = {
          installed,
          encoder: raw.encoder !== undefined ? raw.encoder : status.encoder,
          encoderLabel: raw.encoderLabel !== undefined ? raw.encoderLabel : status.encoderLabel,
          bufferRunning,
          recording,
          recordingStartedAt,
          clipsDir: raw.clipsDir || raw.outputDir || status.clipsDir,
          shortcutConflicts: conflicts,
        };
      }

      function formatCaptureInfoNote(cfg) {
        const sys = !!(cfg && cfg.captureSystemAudio);
        const mic = !!(cfg && cfg.captureMic);
        if (sys && mic) return 'Captura do monitor principal · Vídeo + Áudio do PC + Microfone';
        if (sys) return 'Captura do monitor principal · Vídeo + Áudio do PC';
        if (mic) return 'Captura do monitor principal · Vídeo + Microfone';
        return 'Captura do monitor principal · Somente vídeo (áudio desligado)';
      }

      function normalizeAudioDevices(raw) {
        const list = Array.isArray(raw)
          ? raw
          : Array.isArray(raw?.devices)
            ? raw.devices
            : Array.isArray(raw?.microphones)
              ? raw.microphones
              : Array.isArray(raw?.audioDevices)
                ? raw.audioDevices
                : [];
        return list
          .filter((d) => d && (d.name || d.altName))
          .map((d) => ({
            name: String(d.name || d.altName || 'Microfone'),
            altName: d.altName ? String(d.altName) : '',
          }));
      }

      function normalizeSettings(raw) {
        if (!raw || typeof raw !== 'object') return;
        if (raw.shortcutConflicts !== undefined) {
          status.shortcutConflicts = extractClipShortcutConflicts(raw.shortcutConflicts, status.shortcutConflicts);
        }
        settings = {
          durationSec: Number(raw.durationSec ?? raw.duration ?? settings.durationSec) || 30,
          fps: Number(raw.fps ?? settings.fps) || 60,
          resolution: String(raw.resolution ?? settings.resolution ?? 'native'),
          saveHotkey: String(raw.saveHotkey ?? raw.saveShortcut ?? settings.saveHotkey ?? 'Alt+F10'),
          recordHotkey: String(raw.recordHotkey ?? raw.recordShortcut ?? settings.recordHotkey ?? 'Alt+F9'),
          clipsDir: raw.clipsDir || raw.outputDir || settings.clipsDir || status.clipsDir || '',
          captureSystemAudio:
            raw.captureSystemAudio !== undefined ? !!raw.captureSystemAudio : settings.captureSystemAudio,
          captureMic: raw.captureMic !== undefined ? !!raw.captureMic : settings.captureMic,
          micDevice: raw.micDevice !== undefined ? String(raw.micDevice || '') : settings.micDevice,
          autoStartWithApp:
            raw.autoStartWithApp !== undefined ? !!raw.autoStartWithApp : settings.autoStartWithApp,
          autoGameMode: raw.autoGameMode !== undefined ? !!raw.autoGameMode : settings.autoGameMode,
        };
      }

      function normalizeClipsList(raw) {
        const list = Array.isArray(raw) ? raw : Array.isArray(raw?.clips) ? raw.clips : Array.isArray(raw?.items) ? raw.items : [];
        return list.map((item) => ({
          name: item.name || item.filename || 'clipe.mp4',
          filePath: item.filePath || item.path || item.name || '',
          size: Number(item.size ?? item.sizeBytes ?? 0) || 0,
          date: item.mtime || item.createdAt || item.modifiedAt || item.date || '',
        }));
      }

      async function loadAudioDevices({ force = false, notify = false } = {}) {
        const p = window.pulse || {};
        if (typeof p.listClipsAudioDevices !== 'function' || loadingAudioDevices) return;
        loadingAudioDevices = true;
        const refreshBtn = root.querySelector('#clipsRefreshMicBtn');
        if (refreshBtn) refreshBtn.disabled = true;
        try {
          const res = await p.listClipsAudioDevices(force ? { force: true } : {});
          if (!alive) return;
          if (res && res.ok !== false) {
            audioDevices = normalizeAudioDevices(unwrap(res));
            syncMicSelectInPlace();
            if (notify) {
              A.toast(
                audioDevices.length
                  ? `${audioDevices.length} ${audioDevices.length === 1 ? 'microfone encontrado' : 'microfones encontrados'}.`
                  : 'Nenhum microfone detectado (usando padrão do Windows).',
                'info',
                2200
              );
            }
          } else if (notify) {
            A.toast(res?.error || 'Não foi possível listar microfones.', 'error');
          }
        } catch (err) {
          if (alive && notify) {
            A.toast(err?.message || 'Erro ao buscar microfones.', 'error');
          }
        } finally {
          loadingAudioDevices = false;
          if (alive) {
            const btn = root.querySelector('#clipsRefreshMicBtn');
            if (btn) btn.disabled = !settings.captureMic;
          }
        }
      }

      function syncMicSelectInPlace() {
        const micSel = root.querySelector('#clipsMicSel');
        const micRow = root.querySelector('#clipsMicSelectRow');
        const refreshBtn = root.querySelector('#clipsRefreshMicBtn');
        if (!micSel) return;

        const currentVal = String(settings.micDevice || '');
        micSel.innerHTML = '';

        const defaultOpt = document.createElement('option');
        defaultOpt.value = '';
        defaultOpt.textContent = 'Automático (microfone padrão)';
        micSel.appendChild(defaultOpt);

        let matched = currentVal === '';
        for (const d of audioDevices) {
          const opt = document.createElement('option');
          const val = d.altName || d.name;
          opt.value = val;
          opt.textContent = d.name;
          if (val === currentVal) matched = true;
          micSel.appendChild(opt);
        }

        if (!matched && currentVal) {
          const savedOpt = document.createElement('option');
          savedOpt.value = currentVal;
          savedOpt.textContent = `${currentVal} (desconectado)`;
          micSel.appendChild(savedOpt);
        }

        micSel.value = currentVal;
        micSel.disabled = !settings.captureMic;
        if (refreshBtn) refreshBtn.disabled = !settings.captureMic || loadingAudioDevices;
        if (micRow) {
          micRow.style.opacity = settings.captureMic ? '1' : '0.55';
        }
      }

      async function loadAllData() {
        const p = window.pulse || {};
        try {
          if (typeof p.getClipsStatus === 'function') {
            const stRes = await p.getClipsStatus();
            if (stRes && stRes.ok !== false) normalizeStatus(unwrap(stRes));
          }
          if (typeof p.getClipsSettings === 'function') {
            const cfgRes = await p.getClipsSettings();
            if (cfgRes && cfgRes.ok !== false) normalizeSettings(unwrap(cfgRes));
          }
          if (status.installed && typeof p.listClips === 'function') {
            const listRes = await p.listClips();
            if (listRes && listRes.ok !== false) {
              clips = normalizeClipsList(unwrap(listRes));
            }
          }
          if (status.installed && typeof p.listClipsAudioDevices === 'function') {
            loadAudioDevices({ force: false, notify: false });
          }
        } catch (err) {
          if (alive) A.toast(err?.message || 'Não foi possível carregar o status de Clipes.', 'error');
        } finally {
          loading = false;
        }
      }

      async function refreshClipsList() {
        const p = window.pulse || {};
        if (typeof p.listClips !== 'function') return;
        try {
          const listRes = await p.listClips();
          if (alive && listRes && listRes.ok !== false) {
            clips = normalizeClipsList(unwrap(listRes));
            renderClipsListOnly();
          }
        } catch {
          // ignore
        }
      }

      function renderClipsListOnly() {
        const listHost = root.querySelector('#clipsRecentList');
        const countBadge = root.querySelector('#clipsCountBadge');
        if (!listHost) return;
        if (countBadge) {
          countBadge.textContent = `${clips.length} ${clips.length === 1 ? 'clipe' : 'clipes'}`;
        }

        if (!clips.length) {
          listHost.innerHTML = `
            <div class="empty-state" style="padding:28px 16px;">
              <div class="empty-state-title">Nenhum clipe salvo ainda</div>
              <p style="margin:6px 0 0;font-size:12.5px;color:var(--text-secondary);">
                Ligue a captura de Clipes acima e aperte <strong class="mono">${esc(settings.saveHotkey)}</strong> durante o jogo para salvar os últimos ${esc(settings.durationSec)}s.
              </p>
            </div>
          `;
          return;
        }

        listHost.innerHTML = `
          <div class="stack-sm">
            ${clips
              .map(
                (clip, idx) => `
              <div class="tweak-row-card" style="padding:11px 14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                <div style="min-width:0;flex:1;">
                  <div style="font-weight:600;font-size:13.5px;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${esc(clip.name)}">
                    ${esc(clip.name)}
                  </div>
                  <div style="display:flex;align-items:center;gap:10px;margin-top:3px;font-size:12px;color:var(--text-secondary);flex-wrap:wrap;">
                    <span class="mono tabular">${esc(A.formatBytes(clip.size))}</span>
                    <span style="color:var(--text-muted);">•</span>
                    <span>${esc(A.formatDate(clip.date))}</span>
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                  <button class="btn btn-secondary btn-sm" type="button" data-clip-watch="${idx}">
                    ${getIcon('play', 14)}
                    <span>Assistir</span>
                  </button>
                  <button class="btn btn-ghost btn-sm" type="button" data-clip-delete="${idx}" style="color:var(--status-err);">
                    ${getIcon('clean', 14)}
                    <span>Excluir</span>
                  </button>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        `;

        listHost.querySelectorAll('[data-clip-watch]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const clip = clips[Number(btn.dataset.clipWatch)];
            if (!clip || !window.pulse || typeof window.pulse.openClipFile !== 'function') return;
            try {
              const res = await window.pulse.openClipFile(clip.filePath);
              const data = unwrap(res);
              if ((res && res.ok === false) || (data && data.ok === false)) {
                A.toast(res?.error || data?.error || 'Não foi possível abrir o vídeo.', 'error');
              }
            } catch (err) {
              A.toast(err?.message || 'Erro ao abrir o clipe.', 'error');
            }
          });
        });

        listHost.querySelectorAll('[data-clip-delete]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const clip = clips[Number(btn.dataset.clipDelete)];
            if (!clip || !window.pulse || typeof window.pulse.deleteClip !== 'function') return;
            const confirmed = await A.confirm({
              title: 'Excluir clipe',
              body: `Tem certeza que deseja excluir "${clip.name}"? O arquivo será removido do seu computador.`,
              confirmText: 'Excluir',
              cancelText: 'Cancelar',
              danger: true,
            });
            if (!confirmed || !alive) return;

            try {
              const res = await window.pulse.deleteClip(clip.filePath);
              const data = unwrap(res);
              if ((res && res.ok === false) || (data && data.ok === false)) {
                A.toast(res?.error || data?.error || 'Não foi possível excluir o clipe.', 'error');
              } else {
                A.toast('Clipe excluído com sucesso.', 'success');
                await refreshClipsList();
              }
            } catch (err) {
              A.toast(err?.message || 'Erro ao excluir o clipe.', 'error');
            }
          });
        });
      }

      function syncInstalledInPlace() {
        if (!alive || !installedShellMounted) return;

        const encInfo = formatEncoder(status);
        const encBadge = root.querySelector('#clipsEncoderBadge');
        if (encBadge) {
          encBadge.className = `badge ${encInfo.badge}`;
          encBadge.textContent = `Codificador: ${encInfo.label}`;
        }

        const quickSub = root.querySelector('#clipsQuickSubtitle');
        if (quickSub) {
          quickSub.textContent = `Escolha entre salvar os últimos ${settings.durationSec} segundos (Modo Replay) ou gravar continuamente.`;
        }
        const captureInfoNote = root.querySelector('#clipsCaptureInfoNote');
        if (captureInfoNote) {
          captureInfoNote.textContent = formatCaptureInfoNote(settings);
        }

        const conflictBox = root.querySelector('#clipsConflictWarn');
        if (conflictBox) {
          const list = Array.isArray(status.shortcutConflicts) ? status.shortcutConflicts.filter(Boolean) : [];
          if (list.length) {
            conflictBox.textContent = `Atenção: conflito de atalho detectado (${list.join(', ')}). Escolha outra combinação abaixo caso o atalho não responda em jogos.`;
            conflictBox.classList.remove('hidden');
          } else {
            conflictBox.classList.add('hidden');
          }
        }

        const replayCard = root.querySelector('#clipsReplayCard');
        if (replayCard) {
          replayCard.style.borderColor = status.bufferRunning ? 'var(--accent)' : 'var(--border-subtle)';
        }
        const replayTitle = root.querySelector('#clipsReplayTitle');
        if (replayTitle) {
          replayTitle.textContent = `Modo Replay (Últimos ${settings.durationSec}s)`;
        }
        const replayBadge = root.querySelector('#clipsReplayBadge');
        if (replayBadge) {
          replayBadge.className = `badge ${status.bufferRunning ? 'badge-ok' : 'badge-muted'}`;
          replayBadge.textContent = status.bufferRunning ? 'Ativo' : 'Desligado';
        }
        const toggleBufBtn = root.querySelector('#clipsToggleBufferBtn');
        if (toggleBufBtn) {
          toggleBufBtn.className = `btn ${status.bufferRunning ? 'btn-danger' : 'btn-primary'}`;
          toggleBufBtn.textContent = status.bufferRunning ? 'Desligar captura' : 'Ligar captura de Clipes';
          toggleBufBtn.disabled = busyAction;
        }
        const saveNowBtn = root.querySelector('#clipsSaveNowBtn');
        if (saveNowBtn) {
          saveNowBtn.disabled = !status.bufferRunning || busyAction;
          saveNowBtn.innerHTML = `Salvar clipe agora <span class="mono" style="font-size:11px;opacity:0.8;margin-left:4px;">(${esc(settings.saveHotkey)})</span>`;
        }

        const recCard = root.querySelector('#clipsRecCard');
        if (recCard) {
          recCard.style.borderColor = status.recording ? 'var(--status-err)' : 'var(--border-subtle)';
        }
        const recBadgeWrap = root.querySelector('#clipsRecBadgeWrap');
        if (recBadgeWrap) {
          recBadgeWrap.innerHTML = status.recording
            ? `<span class="badge badge-err" style="display:inline-flex;align-items:center;gap:6px;"><span style="width:7px;height:7px;border-radius:50%;background:var(--status-err);"></span>REC <span id="clipsRecElapsed" class="mono tabular">00:00</span></span>`
            : `<span class="badge badge-muted">Parada</span>`;
        }
        const toggleRecBtn = root.querySelector('#clipsToggleRecBtn');
        if (toggleRecBtn) {
          toggleRecBtn.className = `btn ${status.recording ? 'btn-danger' : 'btn-secondary'}`;
          toggleRecBtn.disabled = busyAction;
          toggleRecBtn.innerHTML = `${status.recording ? 'Parar gravação' : 'Gravar sem limite'} <span class="mono" style="font-size:11px;opacity:0.8;margin-left:4px;">(${esc(settings.recordHotkey)})</span>`;
        }

        const durSel = root.querySelector('#clipsDurationSel');
        if (durSel && String(durSel.value) !== String(settings.durationSec)) durSel.value = String(settings.durationSec);
        const fpsSel = root.querySelector('#clipsFpsSel');
        if (fpsSel && String(fpsSel.value) !== String(settings.fps)) fpsSel.value = String(settings.fps);
        const resSel = root.querySelector('#clipsResSel');
        if (resSel && resSel.value !== settings.resolution) resSel.value = settings.resolution;
        const saveKeySel = root.querySelector('#clipsSaveKeySel');
        if (saveKeySel && saveKeySel.value !== settings.saveHotkey) saveKeySel.value = settings.saveHotkey;
        const recKeySel = root.querySelector('#clipsRecKeySel');
        if (recKeySel && recKeySel.value !== settings.recordHotkey) recKeySel.value = settings.recordHotkey;

        const dirInput = root.querySelector('#clipsDirInput');
        const dirDisplay = settings.clipsDir || status.clipsDir || '%USERPROFILE%\\Videos\\PulseControl';
        if (dirInput && dirInput.value !== dirDisplay) dirInput.value = dirDisplay;

        const sysAudioToggle = root.querySelector('#clipsSystemAudioToggle');
        if (sysAudioToggle) sysAudioToggle.checked = !!settings.captureSystemAudio;
        const micToggle = root.querySelector('#clipsMicToggle');
        if (micToggle) micToggle.checked = !!settings.captureMic;
        syncMicSelectInPlace();

        const autoStartToggle = root.querySelector('#clipsAutoStartToggle');
        if (autoStartToggle) autoStartToggle.checked = !!settings.autoStartWithApp;
        const autoGameToggle = root.querySelector('#clipsAutoGameToggle');
        if (autoGameToggle) autoGameToggle.checked = !!settings.autoGameMode;

        renderClipsListOnly();
        syncRecTimer();
      }

      function renderView() {
        if (!alive) return;

        if (loading) {
          installedShellMounted = false;
          stopRecTimer();
          root.innerHTML = `
            <div class="page-header">
              <div>
                <h1 class="page-title">Clipes</h1>
                <p class="page-subtitle">Salve os últimos segundos das suas jogadas ou grave sua tela usando a placa de vídeo, 100% local.</p>
              </div>
            </div>
            <div class="card" style="padding:28px;text-align:center;color:var(--text-secondary);">
              Verificando gravador local...
            </div>
          `;
          return;
        }

        if (!status.installed) {
          installedShellMounted = false;
          stopRecTimer();
          root.innerHTML = `
            <div class="page-header">
              <div>
                <h1 class="page-title">Clipes</h1>
                <p class="page-subtitle">Salve suas melhores jogadas com 1 atalho no teclado — sem conta, sem marca d'água e 100% no seu PC.</p>
              </div>
              <div class="page-actions">
                <span class="badge badge-muted">Gravador opcional</span>
              </div>
            </div>

            <div class="stack-md">
              <div class="card" style="padding:24px;">
                <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;">
                  <div style="max-width:640px;">
                    <span class="badge badge-accent" style="margin-bottom:10px;">Download único e opcional</span>
                    <h2 class="card-title" style="margin:0;font-size:18px;">Ative a gravação de Clipes</h2>
                    <p style="margin:10px 0 0;font-size:13.5px;color:var(--text-secondary);line-height:1.6;">
                      Para manter o instalador do PulseControl leve, o gravador <strong>FFmpeg</strong> (código aberto) só é baixado uma única vez se você quiser usar Clipes.
                    </p>
                    <div style="margin-top:14px;display:flex;flex-wrap:wrap;gap:8px;">
                      <span class="badge badge-ok">Usa sua placa de vídeo (NVENC / AMF / QSV)</span>
                      <span class="badge badge-muted">Sem marca d'água</span>
                      <span class="badge badge-muted">0% de CPU quando desligado</span>
                    </div>
                  </div>
                </div>

                <div id="clipsInstallProgressWrap" style="margin-top:18px;display:${installing ? 'block' : 'none'};">
                  <div class="row-between" style="margin-bottom:6px;font-size:12.5px;">
                    <span id="clipsInstallMsg" style="color:var(--text-secondary);">${esc(installMsg)}</span>
                    <span id="clipsInstallPct" class="mono tabular" style="font-weight:650;color:var(--accent);">${esc(Math.round(installPct))}%</span>
                  </div>
                  <div class="progress-track">
                    <div id="clipsInstallBar" class="progress-fill" style="width:${Math.max(0, Math.min(100, Math.round(installPct)))}%;"></div>
                  </div>
                </div>

                <div style="margin-top:20px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
                  <button id="clipsInstallBtn" class="btn btn-primary" type="button" ${installing ? 'disabled' : ''}>
                    ${installing ? 'Baixando e configurando FFmpeg...' : 'Baixar e ativar Clipes'}
                  </button>
                  <span style="font-size:12px;color:var(--text-muted);">Salvo apenas na pasta local do PulseControl.</span>
                </div>
              </div>
            </div>
          `;

          const installBtn = root.querySelector('#clipsInstallBtn');
          if (installBtn) {
            installBtn.addEventListener('click', async () => {
              if (installing || !window.pulse || typeof window.pulse.installClipsFfmpeg !== 'function') return;
              installing = true;
              installPct = 4;
              installMsg = 'Iniciando download do FFmpeg...';
              renderView();

              try {
                const res = await window.pulse.installClipsFfmpeg();
                if (!alive) return;
                const ok = !!(res && res.ok !== false && (!res.data || res.data.ok !== false));
                if (ok) {
                  installing = false;
                  A.toast('FFmpeg instalado! Clipes prontos para uso.', 'success');
                  await loadAllData();
                  renderView();
                } else {
                  installing = false;
                  renderView();
                  A.toast(res?.error || res?.data?.error || 'Falha ao baixar o FFmpeg.', 'error');
                }
              } catch (err) {
                if (!alive) return;
                installing = false;
                renderView();
                A.toast(err?.message || 'Erro ao baixar o FFmpeg.', 'error');
              }
            });
          }
          return;
        }

        // ---- FFmpeg Installed: Full Beginner-Friendly Clips UI ----
        if (installedShellMounted) {
          syncInstalledInPlace();
          return;
        }

        stopRecTimer();
        const encInfo = formatEncoder(status);
        const dirDisplay = settings.clipsDir || status.clipsDir || '%USERPROFILE%\\Videos\\PulseControl';

        root.innerHTML = `
          <div class="page-header">
            <div>
              <h1 class="page-title">Clipes</h1>
              <p class="page-subtitle">Salve os últimos segundos das suas jogadas ou grave sem limite — 100% local, sem marca d'água e com baixo uso de CPU.</p>
            </div>
            <div class="page-actions">
              <button id="clipsOpenFolderTopBtn" class="btn btn-secondary btn-sm" type="button">
                ${getIcon('folder', 15)}
                <span>Abrir pasta dos clipes</span>
              </button>
            </div>
          </div>

          <div class="stack-md">
            <div id="clipsConflictWarn" class="callout callout-amber hidden"></div>

            <!-- Status & Quick Actions Card -->
            <div class="card">
              <div class="card-header" style="margin-bottom:14px;">
                <div>
                  <h2 class="card-title" style="margin:0;font-size:15px;">Captura Rápida</h2>
                  <p id="clipsQuickSubtitle" class="card-subtitle" style="margin-top:3px;">Escolha entre salvar os últimos ${esc(settings.durationSec)} segundos (Modo Replay) ou gravar continuamente.</p>
                  <p id="clipsCaptureInfoNote" style="margin:4px 0 0;font-size:11.8px;color:var(--text-muted);">${esc(formatCaptureInfoNote(settings))}</p>
                </div>
                <span id="clipsEncoderBadge" class="badge ${encInfo.badge}">Codificador: ${esc(encInfo.label)}</span>
              </div>

              <div class="grid-2" style="gap:12px;">
                <!-- Modo Replay -->
                <div id="clipsReplayCard" class="tweak-row-card" style="padding:16px;display:flex;flex-direction:column;justify-content:space-between;gap:14px;border-color:${status.bufferRunning ? 'var(--accent)' : 'var(--border-subtle)'};">
                  <div>
                    <div class="row-between" style="gap:8px;">
                      <div id="clipsReplayTitle" style="font-weight:700;font-size:14.5px;color:var(--text-primary);">Modo Replay (Últimos ${esc(settings.durationSec)}s)</div>
                      <span id="clipsReplayBadge" class="badge ${status.bufferRunning ? 'badge-ok' : 'badge-muted'}">${status.bufferRunning ? 'Ativo' : 'Desligado'}</span>
                    </div>
                    <p style="margin:6px 0 0;font-size:12.5px;color:var(--text-secondary);line-height:1.5;">
                      Fica pronto em segundo plano para salvar uma jogada que acabou de acontecer. Quando desligado, consome 0% de CPU.
                    </p>
                  </div>

                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <button id="clipsToggleBufferBtn" class="btn ${status.bufferRunning ? 'btn-danger' : 'btn-primary'}" type="button" ${busyAction ? 'disabled' : ''}>
                      ${status.bufferRunning ? 'Desligar captura' : 'Ligar captura de Clipes'}
                    </button>
                    <button id="clipsSaveNowBtn" class="btn btn-secondary" type="button" ${!status.bufferRunning || busyAction ? 'disabled' : ''}>
                      Salvar clipe agora
                      <span class="mono" style="font-size:11px;opacity:0.8;margin-left:4px;">(${esc(settings.saveHotkey)})</span>
                    </button>
                  </div>
                </div>

                <!-- Gravação Contínua -->
                <div id="clipsRecCard" class="tweak-row-card" style="padding:16px;display:flex;flex-direction:column;justify-content:space-between;gap:14px;border-color:${status.recording ? 'var(--status-err)' : 'var(--border-subtle)'};">
                  <div>
                    <div class="row-between" style="gap:8px;">
                      <div style="font-weight:700;font-size:14.5px;color:var(--text-primary);">Gravação Contínua</div>
                      <span id="clipsRecBadgeWrap">
                        ${
                          status.recording
                            ? `<span class="badge badge-err" style="display:inline-flex;align-items:center;gap:6px;"><span style="width:7px;height:7px;border-radius:50%;background:var(--status-err);"></span>REC <span id="clipsRecElapsed" class="mono tabular">00:00</span></span>`
                            : `<span class="badge badge-muted">Parada</span>`
                        }
                      </span>
                    </div>
                    <p style="margin:6px 0 0;font-size:12.5px;color:var(--text-secondary);line-height:1.5;">
                      Grave partidas inteiras ou tutoriais sem limite de tempo até clicar em parar ou apertar o atalho.
                    </p>
                  </div>

                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <button id="clipsToggleRecBtn" class="btn ${status.recording ? 'btn-danger' : 'btn-secondary'}" type="button" ${busyAction ? 'disabled' : ''}>
                      ${status.recording ? 'Parar gravação' : 'Gravar sem limite'}
                      <span class="mono" style="font-size:11px;opacity:0.8;margin-left:4px;">(${esc(settings.recordHotkey)})</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <!-- Simple Settings (2-column clean card) -->
            <div class="card">
              <div class="card-header" style="margin-bottom:14px;">
                <div>
                  <h2 class="card-title" style="margin:0;font-size:15px;">Configurações simples</h2>
                  <p class="card-subtitle" style="margin-top:3px;">Ajuste a duração, qualidade e atalhos do teclado. Tudo é salvo automaticamente.</p>
                </div>
              </div>

              <div class="grid-2" style="gap:14px;">
                <div class="stack-sm">
                  <div>
                    <label for="clipsDurationSel" style="display:block;font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">Duração do clipe (Modo Replay)</label>
                    <select id="clipsDurationSel" class="select" style="width:100%;">
                      ${DURATION_OPTIONS.map((o) => `<option value="${o.value}" ${Number(settings.durationSec) === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
                    </select>
                  </div>

                  <div>
                    <label for="clipsFpsSel" style="display:block;font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">Quadros por segundo (FPS)</label>
                    <select id="clipsFpsSel" class="select" style="width:100%;">
                      ${FPS_OPTIONS.map((o) => `<option value="${o.value}" ${Number(settings.fps) === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
                    </select>
                  </div>

                  <div>
                    <label for="clipsResSel" style="display:block;font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">Resolução</label>
                    <select id="clipsResSel" class="select" style="width:100%;">
                      ${RESOLUTION_OPTIONS.map((o) => `<option value="${esc(o.value)}" ${settings.resolution === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
                    </select>
                  </div>
                </div>

                <div class="stack-sm">
                  <div>
                    <label for="clipsSaveKeySel" style="display:block;font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">Atalho — Salvar Clipe</label>
                    <select id="clipsSaveKeySel" class="select mono" style="width:100%;">
                      ${SAVE_HOTKEYS.map((k) => `<option value="${esc(k)}" ${settings.saveHotkey === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}
                    </select>
                  </div>

                  <div>
                    <label for="clipsRecKeySel" style="display:block;font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">Atalho — Gravar / Parar</label>
                    <select id="clipsRecKeySel" class="select mono" style="width:100%;">
                      ${RECORD_HOTKEYS.map((k) => `<option value="${esc(k)}" ${settings.recordHotkey === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}
                    </select>
                  </div>

                  <div>
                    <div style="font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">Pasta de destino</div>
                    <div style="display:flex;align-items:center;gap:8px;">
                      <input id="clipsDirInput" type="text" class="input mono" value="${esc(dirDisplay)}" readonly style="flex:1;min-width:0;font-size:12px;" />
                      <button id="clipsOpenFolderBtn" class="btn btn-secondary btn-sm" type="button" style="flex-shrink:0;">Abrir pasta</button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Áudio dos Clipes -->
              <div style="margin-top:18px;padding-top:16px;border-top:1px solid var(--border-subtle);">
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
                  <span style="display:inline-flex;color:var(--accent);">${getIcon('volume', 15)}</span>
                  <h3 style="margin:0;font-size:13.5px;font-weight:700;color:var(--text-primary);">Áudio dos Clipes</h3>
                </div>
                <div class="stack-sm">
                  <label class="tweak-row-card" style="cursor:pointer;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:14px;">
                    <div>
                      <div style="font-weight:600;font-size:13.5px;color:var(--text-primary);">Gravar áudio do PC e do jogo</div>
                      <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">Captura o som do jogo, Discord e sistema direto do Windows (WASAPI)</div>
                    </div>
                    <span class="switch">
                      <input id="clipsSystemAudioToggle" type="checkbox" ${settings.captureSystemAudio ? 'checked' : ''} />
                      <span class="switch-slider"></span>
                    </span>
                  </label>

                  <label class="tweak-row-card" style="cursor:pointer;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:14px;">
                    <div>
                      <div style="font-weight:600;font-size:13.5px;color:var(--text-primary);">Gravar meu microfone</div>
                      <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">Mistura sua voz junto com o som do jogo no clipe</div>
                    </div>
                    <span class="switch">
                      <input id="clipsMicToggle" type="checkbox" ${settings.captureMic ? 'checked' : ''} />
                      <span class="switch-slider"></span>
                    </span>
                  </label>

                  <div id="clipsMicSelectRow" class="tweak-row-card" style="padding:12px 14px;transition:opacity 0.15s ease;opacity:${settings.captureMic ? '1' : '0.55'};">
                    <label for="clipsMicSel" style="display:block;font-size:12.5px;font-weight:600;color:var(--text-secondary);margin-bottom:6px;">Microfone</label>
                    <div style="display:flex;align-items:center;gap:8px;">
                      <select id="clipsMicSel" class="select" style="flex:1;min-width:0;" ${settings.captureMic ? '' : 'disabled'}>
                        <option value="">Automático (microfone padrão)</option>
                      </select>
                      <button id="clipsRefreshMicBtn" class="btn btn-secondary btn-sm" type="button" title="Atualizar lista de microfones" ${settings.captureMic ? '' : 'disabled'} style="flex-shrink:0;">
                        ${getIcon('refresh', 14)}
                        <span>Atualizar</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Automação -->
              <div style="margin-top:18px;padding-top:16px;border-top:1px solid var(--border-subtle);">
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
                  <span style="display:inline-flex;color:var(--accent);">${getIcon('bolt', 15)}</span>
                  <h3 style="margin:0;font-size:13.5px;font-weight:700;color:var(--text-primary);">Automação</h3>
                </div>
                <div class="stack-sm">
                  <label class="tweak-row-card" style="cursor:pointer;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:14px;">
                    <div>
                      <div style="font-weight:600;font-size:13.5px;color:var(--text-primary);">Ligar Clipes automaticamente ao abrir o PulseControl</div>
                      <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">Inicia o buffer de replay assim que o aplicativo abre</div>
                    </div>
                    <span class="switch">
                      <input id="clipsAutoStartToggle" type="checkbox" ${settings.autoStartWithApp ? 'checked' : ''} />
                      <span class="switch-slider"></span>
                    </span>
                  </label>

                  <label class="tweak-row-card" style="cursor:pointer;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:14px;">
                    <div>
                      <div style="font-weight:600;font-size:13.5px;color:var(--text-primary);">Ligar ao abrir um jogo e desligar ao fechar</div>
                      <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">Ativa os Clipes só quando você joga e desliga ao sair para economizar recursos</div>
                    </div>
                    <span class="switch">
                      <input id="clipsAutoGameToggle" type="checkbox" ${settings.autoGameMode ? 'checked' : ''} />
                      <span class="switch-slider"></span>
                    </span>
                  </label>
                </div>
              </div>
            </div>

            <!-- Recently Saved Clips -->
            <div class="card">
              <div class="card-header" style="margin-bottom:12px;">
                <div>
                  <h2 class="card-title" style="margin:0;font-size:15px;">Clipes salvos recentemente</h2>
                  <p class="card-subtitle" style="margin-top:3px;">Clique em Assistir para abrir no player padrão do Windows.</p>
                </div>
                <div style="display:flex;align-items:center;gap:8px;">
                  <span id="clipsCountBadge" class="badge badge-muted">${clips.length} ${clips.length === 1 ? 'clipe' : 'clipes'}</span>
                  <button id="clipsRefreshListBtn" class="btn btn-ghost btn-sm" type="button" title="Atualizar lista">
                    ${getIcon('refresh', 14)}
                  </button>
                </div>
              </div>
              <div id="clipsRecentList"></div>
            </div>
          </div>
        `;

        installedShellMounted = true;
        syncInstalledInPlace();

        // Bind quick actions
        const openFolder = async () => {
          if (!window.pulse || typeof window.pulse.openClipsFolder !== 'function') return;
          try {
            const res = await window.pulse.openClipsFolder();
            const data = unwrap(res);
            if ((res && res.ok === false) || (data && data.ok === false)) {
              A.toast(res?.error || data?.error || 'Não foi possível abrir a pasta.', 'error');
            }
          } catch (err) {
            A.toast(err?.message || 'Erro ao abrir pasta dos clipes.', 'error');
          }
        };

        root.querySelector('#clipsOpenFolderTopBtn')?.addEventListener('click', openFolder);
        root.querySelector('#clipsOpenFolderBtn')?.addEventListener('click', openFolder);
        root.querySelector('#clipsRefreshListBtn')?.addEventListener('click', () => refreshClipsList());

        root.querySelector('#clipsToggleBufferBtn')?.addEventListener('click', async () => {
          if (busyAction || !window.pulse) return;
          busyAction = true;
          renderView();
          try {
            const fn = status.bufferRunning ? window.pulse.stopClipsBuffer : window.pulse.startClipsBuffer;
            if (typeof fn !== 'function') throw new Error('Função de captura indisponível.');
            const res = await fn();
            if (!alive) return;
            const data = unwrap(res);
            if ((res && res.ok === false) || (data && data.ok === false)) {
              A.toast(res?.error || data?.error || 'Não foi possível alterar o Modo Replay.', 'error');
            } else {
              if (data && typeof data === 'object') {
                normalizeStatus(data);
              } else {
                status.bufferRunning = !status.bufferRunning;
              }
              A.toast(
                status.bufferRunning
                  ? `Captura de Clipes ligada! Aperte ${settings.saveHotkey} para salvar os últimos ${settings.durationSec}s.`
                  : 'Captura de Clipes desligada.',
                status.bufferRunning ? 'success' : 'info'
              );
            }
          } catch (err) {
            if (alive) A.toast(err?.message || 'Erro ao alternar captura de Clipes.', 'error');
          } finally {
            busyAction = false;
            if (alive) renderView();
          }
        });

        root.querySelector('#clipsSaveNowBtn')?.addEventListener('click', async () => {
          if (busyAction || !status.bufferRunning || !window.pulse || typeof window.pulse.saveClip !== 'function') return;
          busyAction = true;
          renderView();
          try {
            const res = await window.pulse.saveClip();
            if (!alive) return;
            const data = unwrap(res);
            if ((res && res.ok === false) || (data && data.ok === false)) {
              A.toast(res?.error || data?.error || 'Não foi possível salvar o clipe.', 'error');
            } else {
              A.toast('Clipe salvo com sucesso!', 'success');
              await refreshClipsList();
            }
          } catch (err) {
            if (alive) A.toast(err?.message || 'Erro ao salvar o clipe.', 'error');
          } finally {
            busyAction = false;
            if (alive) renderView();
          }
        });

        root.querySelector('#clipsToggleRecBtn')?.addEventListener('click', async () => {
          if (busyAction || !window.pulse) return;
          busyAction = true;
          renderView();
          try {
            const fn = status.recording ? window.pulse.stopClipsRecording : window.pulse.startClipsRecording;
            if (typeof fn !== 'function') throw new Error('Função de gravação indisponível.');
            const res = await fn();
            if (!alive) return;
            const data = unwrap(res);
            if ((res && res.ok === false) || (data && data.ok === false)) {
              A.toast(res?.error || data?.error || 'Não foi possível alterar a gravação.', 'error');
            } else {
              const wasRecording = status.recording;
              if (data && typeof data === 'object') {
                normalizeStatus(data);
              } else {
                status.recording = !wasRecording;
                status.recordingStartedAt = status.recording ? Date.now() : 0;
              }
              A.toast(
                status.recording ? 'Gravação contínua iniciada!' : 'Gravação finalizada e salva.',
                status.recording ? 'info' : 'success'
              );
              if (!status.recording) {
                await refreshClipsList();
              }
            }
          } catch (err) {
            if (alive) A.toast(err?.message || 'Erro ao alternar gravação.', 'error');
          } finally {
            busyAction = false;
            if (alive) renderView();
          }
        });

        // Bind settings selects & toggles
        const CAPTURE_KEYS = ['durationSec', 'fps', 'resolution', 'captureSystemAudio', 'captureMic', 'micDevice'];
        async function savePartialSettings(partial) {
          const wasBufferRunning = !!status.bufferRunning;
          const affectsCapture = CAPTURE_KEYS.some((k) => k in partial);
          settings = { ...settings, ...partial };
          syncInstalledInPlace();
          if (!window.pulse || typeof window.pulse.setClipsSettings !== 'function') return;
          try {
            const res = await window.pulse.setClipsSettings(partial);
            if (!alive) return;
            if (res && res.ok === false) {
              A.toast(res.error || 'Não foi possível salvar a configuração.', 'error');
            } else {
              const data = unwrap(res);
              if (data && typeof data === 'object') normalizeSettings(data);
              const restarted = !!(data && data.bufferRestarted) || (wasBufferRunning && affectsCapture);
              A.toast(
                restarted ? 'Configuração aplicada (buffer atualizado).' : 'Configuração de Clipes salva.',
                'success',
                restarted ? 2400 : 2000
              );
              renderView();
            }
          } catch (err) {
            if (alive) A.toast(err?.message || 'Erro ao salvar configuração.', 'error');
          }
        }

        root.querySelector('#clipsDurationSel')?.addEventListener('change', (e) => {
          savePartialSettings({ durationSec: Number(e.target.value) || 30 });
        });
        root.querySelector('#clipsFpsSel')?.addEventListener('change', (e) => {
          savePartialSettings({ fps: Number(e.target.value) || 60 });
        });
        root.querySelector('#clipsResSel')?.addEventListener('change', (e) => {
          savePartialSettings({ resolution: String(e.target.value || 'native') });
        });
        root.querySelector('#clipsSaveKeySel')?.addEventListener('change', (e) => {
          const val = String(e.target.value || 'Alt+F10');
          savePartialSettings({ saveHotkey: val, saveShortcut: val });
        });
        root.querySelector('#clipsRecKeySel')?.addEventListener('change', (e) => {
          const val = String(e.target.value || 'Alt+F9');
          savePartialSettings({ recordHotkey: val, recordShortcut: val });
        });

        root.querySelector('#clipsSystemAudioToggle')?.addEventListener('change', (e) => {
          savePartialSettings({ captureSystemAudio: !!e.target.checked });
        });
        root.querySelector('#clipsMicToggle')?.addEventListener('change', (e) => {
          const enabled = !!e.target.checked;
          if (enabled && !audioDevices.length) {
            loadAudioDevices({ force: false, notify: false });
          }
          savePartialSettings({ captureMic: enabled });
        });
        root.querySelector('#clipsMicSel')?.addEventListener('change', (e) => {
          savePartialSettings({ micDevice: String(e.target.value || '') });
        });
        root.querySelector('#clipsRefreshMicBtn')?.addEventListener('click', () => {
          loadAudioDevices({ force: true, notify: true });
        });

        root.querySelector('#clipsAutoStartToggle')?.addEventListener('change', (e) => {
          savePartialSettings({ autoStartWithApp: !!e.target.checked });
        });
        root.querySelector('#clipsAutoGameToggle')?.addEventListener('change', (e) => {
          savePartialSettings({ autoGameMode: !!e.target.checked });
        });
      }

      // Subscribe to real-time install progress & state updates
      if (window.pulse && typeof window.pulse.onClipsInstallProgress === 'function') {
        unsubInstall = window.pulse.onClipsInstallProgress((payload) => {
          if (!alive || !payload) return;
          if (typeof payload.progress === 'number') {
            installPct = Math.max(0, Math.min(100, payload.progress));
          } else if (typeof payload.percent === 'number') {
            installPct = Math.max(0, Math.min(100, payload.percent));
          }
          if (payload.message || payload.stage || payload.status) {
            installMsg = String(payload.message || payload.stage || payload.status);
          }

          const wrap = root.querySelector('#clipsInstallProgressWrap');
          const msgEl = root.querySelector('#clipsInstallMsg');
          const pctEl = root.querySelector('#clipsInstallPct');
          const barEl = root.querySelector('#clipsInstallBar');
          if (wrap) wrap.style.display = 'block';
          if (msgEl) msgEl.textContent = installMsg;
          if (pctEl) pctEl.textContent = `${Math.round(installPct)}%`;
          if (barEl) barEl.style.width = `${Math.round(installPct)}%`;
        });
      }

      if (window.pulse && typeof window.pulse.onClipsState === 'function') {
        unsubState = window.pulse.onClipsState((payload) => {
          if (!alive || !payload) return;
          const prevRecording = status.recording;
          normalizeStatus(payload);
          if (payload.clipSaved || payload.lastAction === 'clip-saved' || (prevRecording && !status.recording)) {
            refreshClipsList();
          }
          if (!loading) renderView();
        });
      }

      renderView();
      await loadAllData();
      if (alive) renderView();

      return () => {
        alive = false;
        stopRecTimer();
        document.removeEventListener('visibilitychange', onVisibilityOrFocus);
        window.removeEventListener('focus', onVisibilityOrFocus);
        if (typeof unsubInstall === 'function') {
          try {
            unsubInstall();
          } catch {
            // ignore
          }
          unsubInstall = null;
        }
        if (typeof unsubState === 'function') {
          try {
            unsubState();
          } catch {
            // ignore
          }
          unsubState = null;
        }
      };
    },
  };
})();
