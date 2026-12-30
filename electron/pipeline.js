const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { getFFmpegPath, probeVideo } = require('./ffprobe');
const { cleanVideoTempFolders } = require('./storage');
const { generateAssContent, buildFFmpegExportCommand, getTargetResolution, isNvencAvailable } = require('./ffmpegBuilder');
const {
  containsKhmer,
  hasForeignScriptLeak,
  shouldSkipCueTranslation,
  translateLinesCnToKm,
  refineSpeakerGendersWithAi
} = require('./translator');
const {
  HYBRID_ASR_MODEL_ID,
  resolvePythonExecutable,
  runCommandWithLogs,
  runLocalTranscript,
  shutdownAsrWorkers,
  killChildTree
} = require('./asrRunner');
const { detectAudioGendersForCues, normalizeSpeakerGender, shutdownGenderWorkers } = require('./genderDetector');
const {
  clampBgmVolumePct,
  ensureCleanBackgroundTrack,
  generateKhmerDubForProject,
  shutdownDemucsWorkers
} = require('./ttsRunner');
const { extractAndTranslateScreenText, sanitizeOcrRegions } = require('./visionSubtitles');

function sanitizePathSegment(raw) {
  const cleaned = String(raw || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return '';
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned) ? `${cleaned}_dir` : cleaned;
}

function resolveExportDir(settings, video, fallbackDir) {
  const baseDir = settings?.exportDir && fs.existsSync(settings.exportDir)
    ? settings.exportDir
    : fallbackDir;
  const relSegs = String(video?.relativeFolder || '')
    .split(/[\\/]+/)
    .map(sanitizePathSegment)
    .filter(Boolean);
  if (relSegs.length === 0) return baseDir;
  const resolvedBase = path.resolve(baseDir);
  if (relSegs.length === 1 && path.basename(resolvedBase).toLowerCase() === relSegs[0].toLowerCase()) {
    return resolvedBase;
  }
  return path.join(resolvedBase, ...relSegs);
}

function buildExportVideoPath(exportDir, videoName) {
  const rawBase = path.basename(String(videoName || 'video'), path.extname(String(videoName || '')));
  const cleanBase = rawBase.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '') || 'video';
  const safeBase = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleanBase) ? `${cleanBase}_video` : cleanBase;
  return path.join(exportDir, `${safeBase}.mp4`);
}

function runFFmpeg(args, onStderrLine, signal) {
  return new Promise((resolve, reject) => {
    const ffmpeg = getFFmpegPath();
    const child = spawn(ffmpeg, args, { windowsHide: true });
    let stderrBuf = '';
    let aborted = false;

    const onAbort = () => {
      aborted = true;
      killChildTree(child);
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        reject(new Error('Pipeline cancelled by user'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderrBuf = (stderrBuf + text).slice(-4000);
      if (onStderrLine) {
        for (const line of text.split(/\r?\n/)) {
          if (line.trim()) onStderrLine(line.trim());
        }
      }
    });

    child.stdout.on('data', (chunk) => {
      if (onStderrLine) {
        for (const line of chunk.toString().split(/\r?\n/)) {
          if (line.trim()) onStderrLine(line.trim(), true);
        }
      }
    });

    child.on('error', (err) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(err);
    });

    child.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (aborted) {
        reject(new Error('Pipeline cancelled by user'));
        return;
      }
      if (code === 0) {
        resolve({ stderr: stderrBuf });
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderrBuf.slice(-400)}`));
      }
    });
  });
}

class AsyncSemaphore {
  constructor(max = 1) {
    this.max = Math.max(1, Number(max) || 1);
    this.active = 0;
    this.waiters = [];
  }

  async run(fn, signal = null) {
    if (signal?.aborted) {
      throw new Error('Pipeline cancelled by user');
    }
    if (this.active >= this.max) {
      await new Promise((resolve, reject) => {
        const entry = { resolve, reject, onAbort: null };
        if (signal) {
          entry.onAbort = () => {
            const idx = this.waiters.indexOf(entry);
            if (idx !== -1) this.waiters.splice(idx, 1);
            reject(new Error('Pipeline cancelled by user'));
          };
          signal.addEventListener('abort', entry.onAbort, { once: true });
        }
        this.waiters.push(entry);
      });
    }
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      const next = this.waiters.shift();
      if (next) {
        if (signal && next.onAbort) {
          signal.removeEventListener('abort', next.onAbort);
        }
        next.resolve();
      }
    }
  }
}

class PipelineRunner {
  constructor({
    storage,
    appRoot,
    geminiRouterManager = null,
    onProgress,
    onLog,
    onGeminiKeyStatus = null,
    onGroqKeyStatus = null
  }) {
    this.storage = storage;
    this.appRoot = appRoot;
    this.geminiRouterManager = geminiRouterManager;
    this.onProgress = onProgress;
    this.onLog = onLog;
    this.onGeminiKeyStatus = onGeminiKeyStatus;
    this.onGroqKeyStatus = onGroqKeyStatus;
    this.abortControllers = new Map();
    const cpuThreads = os.cpus().length;
    this.gpuSepSemaphore = new AsyncSemaphore(cpuThreads >= 48 ? 4 : (cpuThreads >= 32 ? 3 : (cpuThreads >= 16 ? 2 : 1)));
    this.localAsrSemaphore = new AsyncSemaphore(cpuThreads >= 48 ? 4 : (cpuThreads >= 32 ? 3 : (cpuThreads >= 16 ? 2 : 1)));
    this.ttsSemaphore = new AsyncSemaphore(8);
    this.onlineTtsSemaphore = new AsyncSemaphore(cpuThreads >= 32 ? 12 : (cpuThreads >= 16 ? 8 : 6));
    this.nvencSemaphore = new AsyncSemaphore(cpuThreads >= 16 ? 5 : 3);
    this.exportCopySemaphore = new AsyncSemaphore(4);
    this.asrGroqCursor = 0;
    this.asrHybridCursor = 0;
    this.groqAsrInFlight = 0;
    this.translateGeminiCursor = 0;
    this.translateGroqCursor = 0;
  }

  _pickHybridAsrBackend(settings) {
    const groqCount = Array.isArray(settings?.groqKeys)
      ? settings.groqKeys.filter((k) => String(k || '').trim()).length
      : 0;
    if (groqCount === 0) return 'local';
    const slot = this.asrHybridCursor++;
    const groqBusy = this.groqAsrInFlight >= Math.min(3, groqCount);
    const localHasIdle = this.localAsrSemaphore.active < this.localAsrSemaphore.max;
    if (groqBusy && localHasIdle) return 'local';
    if (!groqBusy && !localHasIdle) return 'groq';
    return slot % 2 === 0 ? 'groq' : 'local';
  }

  _nextRotatedSettings(settings) {
    const base = settings || {};
    const groqCount = Array.isArray(base.groqKeys) ? base.groqKeys.length : 0;
    const geminiCount = Array.isArray(base.geminiKeys) ? base.geminiKeys.length : 0;
    return {
      ...base,
      ...(groqCount > 0 ? { activeGroqKeyIndex: (this.translateGroqCursor++) % groqCount } : {}),
      ...(geminiCount > 0 ? { activeGeminiKeyIndex: (this.translateGeminiCursor++) % geminiCount } : {})
    };
  }

  _nextAsrSettings(settings) {
    const base = settings || {};
    const groqCount = Array.isArray(base.groqKeys) ? base.groqKeys.length : 0;
    if (groqCount === 0) return base;
    return {
      ...base,
      activeGroqKeyIndex: (this.asrGroqCursor++) % groqCount
    };
  }

  shutdownWorkers() {
    shutdownDemucsWorkers();
    shutdownAsrWorkers();
    shutdownGenderWorkers();
  }

  cancelAll() {
    for (const controller of this.abortControllers.values()) {
      controller.abort();
    }
    this.abortControllers.clear();
  }

  cancelVideo(videoId) {
    const ctrl = this.abortControllers.get(videoId);
    if (ctrl) {
      ctrl.abort();
      this.abortControllers.delete(videoId);
    }
  }

  _isInsideTempDir(targetPath) {
    if (!targetPath || !this.storage?.tempDir) return false;
    const tempNorm = normComparePath(this.storage.tempDir);
    const targetNorm = normComparePath(targetPath);
    return targetNorm === tempNorm || targetNorm.startsWith(`${tempNorm}${path.sep}`);
  }

  async _cleanupAfterVideoExport(videoId) {
    if (!this.storage?.tempDir) return;
    await cleanVideoTempFolders(this.storage.tempDir, videoId, { attempts: 8, delayMs: 120 });
    if (this.abortControllers.size === 0) {
      await this.storage.cleanTempDirAsync?.({ keepProxyDir: false, attempts: 8, delayMs: 120 });
      this.onLog?.('info', `[Temp] Video export finished — cleared all files in "${this.storage.tempDir}".`);
    }
  }

  emitStage(videoId, stage, progress, status = 'processing', extra = {}) {
    this.onProgress?.({
      videoId,
      stage,
      progress: Math.max(0, Math.min(100, Math.round(progress))),
      status,
      ...extra
    });
  }

  async runStageSeparate(video, workDir, settings, signal) {
    const audioWavPath = path.join(workDir, 'extracted_audio.wav');
    const bgmWavPath = path.join(workDir, 'bgm_bed.wav');
    const sepDir = path.join(this.storage.tempDir, `sep_${video.id}`);
    const source44kPath = path.join(sepDir, 'source_44k.wav');
    const useDemucsBgm =
      clampBgmVolumePct(settings?.ttsBgmVolume) > 0 && settings?.ttsRemoveVocals !== false;

    this.emitStage(video.id, 'separate', 15, 'processing');
    if (video.hasAudio) {
      if (useDemucsBgm) {
        fs.mkdirSync(sepDir, { recursive: true });
        if (!fs.existsSync(source44kPath) || fs.statSync(source44kPath).size <= 1024) {
          this.onLog('command', `[Stage 1/6 Separate] Extracting 44.1kHz stereo WAV -> "${source44kPath}"`);
          await runFFmpeg(
            ['-y', '-i', video.filePath, '-vn', '-acodec', 'pcm_s16le', '-ar', '44100', '-ac', '2', source44kPath],
            null,
            signal
          );
        }
        this.emitStage(video.id, 'separate', 100);
        this.onLog('success', `[Stage 1/6 Separate] Audio extracted for AI vocal separation.`);
      } else {
        this.onLog('command', `[Stage 1/6 Separate] ffmpeg -y -i "${video.filePath}" -vn -acodec pcm_s16le -ar 44100 -ac 2 "${audioWavPath}"`);
        await runFFmpeg(
          ['-y', '-i', video.filePath, '-vn', '-acodec', 'pcm_s16le', '-ar', '44100', '-ac', '2', audioWavPath],
          null,
          signal
        );
        this.emitStage(video.id, 'separate', 60);

        // Side-channel subtraction to attenuate center vocals and preserve BGM music bed
        this.onLog('command', `[Stage 1/6 Separate] Isolating BGM bed via center-channel attenuation -> "${bgmWavPath}"`);
        await runFFmpeg(
          ['-y', '-i', audioWavPath, '-af', 'pan=stereo|c0=c0-0.75*c1|c1=c1-0.75*c0,highpass=f=80,volume=0.85', bgmWavPath],
          null,
          signal
        );
        this.emitStage(video.id, 'separate', 100);
        this.onLog('success', `[Stage 1/6 Separate] Audio & BGM bed separated cleanly.`);
      }
    } else {
      this.onLog('warn', `[Stage 1/6 Separate] Video has no audio stream; skipping vocal split.`);
      this.emitStage(video.id, 'separate', 100);
    }

    return { audioWavPath, bgmWavPath, source44kPath };
  }

  async runSeparateOnly({ video, settings }) {
    if (!video.hasAudio) {
      throw new Error(`Video "${video.name}" has no audio stream to separate.`);
    }

    const controller = new AbortController();
    this.abortControllers.set(video.id, controller);
    const workDir = path.join(this.storage.tempDir, `sep_${video.id}`);
    const stemsDir = path.join(workDir, 'stems');
    fs.mkdirSync(stemsDir, { recursive: true });

    const sourceWav = path.join(workDir, 'source_44k.wav');
    const metaJson = path.join(workDir, 'separate_meta.json');
    const exportDir = resolveExportDir(settings, video, this.storage.buildsDir);
    fs.mkdirSync(exportDir, { recursive: true });

    const safeBaseName = path.basename(video.name, path.extname(video.name)).replace(/[^\w\u1780-\u17ff-]+/g, '_');
    const outputWav = path.join(exportDir, `${safeBaseName}_NoVocals_htdemucs_6s.wav`);

    try {
      this.emitStage(video.id, 'separate', 10, 'processing');
      this.onLog('command', `[Separate htdemucs_6s] Extracting 44.1kHz stereo WAV -> "${sourceWav}"`);
      await runFFmpeg(
        ['-y', '-i', video.filePath, '-vn', '-acodec', 'pcm_s16le', '-ar', '44100', '-ac', '2', sourceWav],
        null,
        controller.signal
      );

      this.emitStage(video.id, 'separate', 30, 'processing');
      const pythonExe = resolvePythonExecutable(this.appRoot);
      const workerScript = path.join(this.appRoot, 'scripts', 'separate_worker.py');
      this.onLog('command', `[Separate htdemucs_6s] ${pythonExe} "${workerScript}" --audio "${sourceWav}" --out "${outputWav}"`);

      await runCommandWithLogs(
        pythonExe,
        [workerScript, '--audio', sourceWav, '--out', outputWav, '--stems-dir', stemsDir, '--meta', metaJson],
        (lvl, msg) => this.onLog(lvl, msg),
        {},
        controller.signal
      );

      const meta = fs.existsSync(metaJson) ? JSON.parse(fs.readFileSync(metaJson, 'utf8')) : {};
      this.emitStage(video.id, 'separate', 100, 'queued');
      this.onLog('success', `[Separate htdemucs_6s] Instrumental ready (Vocals removed): "${outputWav}"`);

      return {
        outputPath: outputWav,
        mediaUrl: `media://audio?path=${encodeURIComponent(outputWav)}`,
        keptStems: meta.keptStems || ['drums', 'bass', 'other', 'guitar', 'piano'],
        removedStems: ['vocals']
      };
    } catch (err) {
      if (err.message === 'Pipeline cancelled by user') {
        this.emitStage(video.id, null, 0, 'queued');
      } else {
        this.onLog('error', `[Separate htdemucs_6s] Failed for "${video.name}": ${err.message}`);
        this.emitStage(video.id, 'separate', 0, 'error');
      }
      throw err;
    } finally {
      this.abortControllers.delete(video.id);
    }
  }

  async runFullPipeline({ video, project, settings }) {
    const controller = new AbortController();
    this.abortControllers.set(video.id, controller);
    const { signal } = controller;

    const workDir = path.join(this.storage.tempDir, `job_${video.id}`);
    fs.mkdirSync(workDir, { recursive: true });

    const mixedAudioPath = path.join(workDir, 'dub_mixed.wav');
    const assPath = path.join(workDir, 'overlays_subs.ass');
    const fontsDir = path.join(this.appRoot, 'assets', 'fonts');

    const exportDir = resolveExportDir(settings, video, this.storage.buildsDir);
    fs.mkdirSync(exportDir, { recursive: true });

    const outputPath = buildExportVideoPath(exportDir, video.name);

    try {
      const screenTextOnlyMode = Boolean(settings?.visionHardsubVerify);
      const safeOcrRegions = sanitizeOcrRegions(settings?.ocrRegions);
      if (screenTextOnlyMode && safeOcrRegions.length === 0) {
        throw new Error('បានបើក «ផ្ទៀងផ្ទាត់អក្សរលើអេក្រង់» ប៉ុន្តែមិនទាន់បានកំណត់តំបន់អក្សរ (OCR Region) ទេ! សូមគូសកំណត់តំបន់លើ Video Preview ជាមុនសិន។');
      }

      this.onLog(
        'info',
        screenTextOnlyMode
          ? `=== Starting Screen-OCR-Only AI Dub Pipeline for "${video.name}" (${safeOcrRegions.length} region(s), NO audio ASR) ===`
          : `=== Starting 6-Stage AI Dub Pipeline for "${video.name}" ===`
      );

      // STAGE 1: Separate / Extract base audio (used only for BGM mixing on export, NOT for transcription when Screen OCR Only is ON)
      const { audioWavPath, bgmWavPath, source44kPath } = await this.runStageSeparate(video, workDir, settings, signal);
      if (signal.aborted) {
        throw new Error('Pipeline cancelled by user');
      }

      const modelId = settings?.asrModel || 'sensevoice-fsmn-vad';
      const bgmVolPct = clampBgmVolumePct(settings?.ttsBgmVolume);
      const shouldPreseparateBgm = Boolean(
        video.hasAudio &&
          bgmVolPct > 0 &&
          settings?.ttsRemoveVocals !== false &&
          !(project?.separatedAudioPath && fs.existsSync(project.separatedAudioPath))
      );

      let bgTrackPromise = null;
      const startBgSeparationAsync = () => {
        if (bgTrackPromise || !shouldPreseparateBgm) return;
        bgTrackPromise = this.gpuSepSemaphore
          .run(
            () =>
              ensureCleanBackgroundTrack({
                appRoot: this.appRoot,
                tempDir: this.storage.tempDir,
                video,
                project,
                removeVocals: true,
                onLog: this.onLog,
                signal
              }),
            signal
          )
          .catch(() => null);
      };

      let workingSubtitles = Array.isArray(project.subtitles) ? [...project.subtitles] : [];

      // Pre-separate clean vocals BEFORE ASR only in audio ASR mode; Screen OCR Only mode ignores audio completely
      if (!screenTextOnlyMode && workingSubtitles.length === 0 && shouldPreseparateBgm) {
        startBgSeparationAsync();
        if (bgTrackPromise) {
          this.onLog('info', '[Stage 2/6 Transcribe] Waiting for isolated vocals before ASR so BGM/SFX cannot drop speech...');
          await bgTrackPromise;
          if (signal.aborted) {
            throw new Error('Pipeline cancelled by user');
          }
        }
      }

      // STAGE 2: Screen OCR Only OR Audio ASR
      this.emitStage(video.id, 'transcribe', 20);

      if (workingSubtitles.length === 0) {
        if (screenTextOnlyMode) {
          // Overlap GPU Demucs vocal separation with Stage 2 PyAV decode + Vision OCR network wait
          if (settings?.ttsEngine !== 'mms-offline') {
            startBgSeparationAsync();
          }
          this.onLog('info', `[Stage 2/6 Screen OCR Only] Extracting text strictly from ${safeOcrRegions.length} selected region(s) (audio ASR skipped)...`);
          this.emitStage(video.id, 'transcribe', 35);
          const ocrRes = await extractAndTranslateScreenText({
            videoPath: video.filePath,
            regions: safeOcrRegions,
            appRoot: this.appRoot,
            tempDir: this.storage.tempDir,
            settings: this._nextRotatedSettings(settings),
            onLog: this.onLog,
            onGeminiKeyStatus: this.onGeminiKeyStatus,
            geminiRouterManager: this.geminiRouterManager,
            signal,
            onProgress: (done, total) => {
              const pct = 35 + Math.round((done / Math.max(1, total)) * 60);
              this.emitStage(video.id, 'transcribe', pct);
            }
          });
          if (signal.aborted) {
            throw new Error('Pipeline cancelled by user');
          }
          workingSubtitles = Array.isArray(ocrRes?.cues) ? ocrRes.cues : [];
          this.onLog('info', `[Stage 2/6 Screen OCR Only] Captured ${workingSubtitles.length} on-screen text cue(s).`);
        } else if (video.hasAudio) {
          this.onLog('info', `[Stage 2/6 Transcribe] Running ASR model "${modelId}"...`);
          this.emitStage(video.id, 'transcribe', 35);
          const asrSettings = this._nextAsrSettings(settings);
          const preferBackend = modelId === HYBRID_ASR_MODEL_ID ? this._pickHybridAsrBackend(settings) : 'auto';
          const trackGroqSlot = modelId === HYBRID_ASR_MODEL_ID && preferBackend === 'groq';
          if (trackGroqSlot) this.groqAsrInFlight++;
          let asrRes;
          try {
            asrRes = await runLocalTranscript({
              appRoot: this.appRoot,
              video,
              modelId,
              tempDir: this.storage.tempDir,
              settings: asrSettings,
              onLog: this.onLog,
              onGroqKeyStatus: this.onGroqKeyStatus,
              signal,
              preferBackend,
              localWrapper: (fn) => this.localAsrSemaphore.run(fn, signal)
            });
          } finally {
            if (trackGroqSlot) {
              this.groqAsrInFlight = Math.max(0, this.groqAsrInFlight - 1);
            }
          }
          if (signal.aborted) {
            throw new Error('Pipeline cancelled by user');
          }
          workingSubtitles = Array.isArray(asrRes?.cues) ? asrRes.cues : [];
          this.onLog('info', `[Stage 2/6 Transcribe] Generated ${workingSubtitles.length} speech segment cues.`);
        } else {
          this.onLog('warn', `[Stage 2/6 Transcribe] Silent video; skipping ASR transcription.`);
        }
      } else {
        this.onLog('info', `[Stage 2/6 Transcribe] Using ${workingSubtitles.length} existing subtitle cues from project.`);
      }
      this.emitStage(video.id, 'transcribe', 100, 'processing', { subtitles: workingSubtitles });
      if (signal.aborted) {
        throw new Error('Pipeline cancelled by user');
      }

      // Start GPU vocal separation now (while network translation + Edge-TTS run) if ASR was local
      if (settings?.ttsEngine !== 'mms-offline') {
        startBgSeparationAsync();
      }

      // STAGE 3: Gender Detection (skip audio vocal F0 scan when Screen OCR Only mode is ON)
      this.emitStage(video.id, 'gender', 25);
      let detectedGenders = workingSubtitles.map((cue) => ({ gender: normalizeSpeakerGender(cue.speakerGender) || 'Unknown', echoPct: 0 }));
      if (screenTextOnlyMode) {
        this.onLog('info', '[Stage 3/6 Gender] Screen OCR Only mode — keeping visual/text speaker gender (no audio analysis).');
      } else {
        if (bgTrackPromise) {
          this.onLog('info', '[Stage 3/6 Gender] Waiting for isolated vocals before acoustic gender & echo analysis...');
          await bgTrackPromise;
          if (signal.aborted) {
            throw new Error('Pipeline cancelled by user');
          }
        }
        detectedGenders = await detectAudioGendersForCues(
          workingSubtitles,
          { video, appRoot: this.appRoot, tempDir: this.storage.tempDir },
          this.onLog
        );
        if (signal.aborted) {
          throw new Error('Pipeline cancelled by user');
        }
      }
      workingSubtitles = workingSubtitles.map((cue, idx) => {
        const lockedGender = cue._genderLocked ? normalizeSpeakerGender(cue.speakerGender) : '';
        const existingGender = cue.speakerGender && cue.speakerGender !== 'Unknown' ? cue.speakerGender : '';
        const autoEcho = !screenTextOnlyMode && settings?.autoDetectEcho === true ? (Number(detectedGenders[idx]?.echoPct) || 0) : 0;
        const resolvedEcho = cue._echoLocked ? (Number(cue.echoPct) || 0) : autoEcho;
        return {
          ...cue,
          speakerGender: lockedGender || detectedGenders[idx]?.gender || existingGender || 'Unknown',
          echoPct: resolvedEcho
        };
      });
      this.emitStage(video.id, 'gender', 100, 'processing', { subtitles: workingSubtitles });
      this.storage.saveProject(video.id, { ...project, subtitles: workingSubtitles });

      // STAGE 4: Translate (CN -> KM, reusing precomputed genders and preserving completed Khmer lines)
      this.emitStage(video.id, 'translate', 20);
      const allAlreadyTranslated =
        workingSubtitles.length > 0 &&
        workingSubtitles.every((cue) => {
          const orig = String(cue.text || '').trim();
          const km = String(cue.kmText || '').trim();
          return shouldSkipCueTranslation(orig) || (Boolean(km) && containsKhmer(km) && !hasForeignScriptLeak(km));
        });

      if (allAlreadyTranslated) {
        this.onLog('info', `[Stage 4/6 Translate] Reusing ${workingSubtitles.length} already-translated Khmer subtitle lines.`);
        if (!screenTextOnlyMode && workingSubtitles.some((cue) => !cue._genderLocked && !shouldSkipCueTranslation(cue.text))) {
          workingSubtitles = await refineSpeakerGendersWithAi(
            workingSubtitles,
            this._nextRotatedSettings(settings),
            this.onLog,
            this.onGeminiKeyStatus,
            {
              appRoot: this.appRoot,
              tempDir: this.storage.tempDir,
              video,
              geminiRouterManager: this.geminiRouterManager,
              onGroqKeyStatus: this.onGroqKeyStatus,
              precomputedGenders: detectedGenders,
              signal
            }
          );
        }
      } else if (workingSubtitles.length > 0) {
        const rotatedTranslateSettings = this._nextRotatedSettings(
          screenTextOnlyMode ? { ...settings, visionHardsubVerify: false } : settings
        );
        workingSubtitles = await translateLinesCnToKm(
          workingSubtitles,
          rotatedTranslateSettings,
          this.onLog,
          this.onGeminiKeyStatus,
          {
            appRoot: this.appRoot,
            tempDir: this.storage.tempDir,
            video,
            geminiRouterManager: this.geminiRouterManager,
            onGroqKeyStatus: this.onGroqKeyStatus,
            precomputedGenders: detectedGenders,
            signal,
            onProgress: (done, total) => {
              const pct = 20 + Math.round((done / Math.max(1, total)) * 75);
              this.emitStage(video.id, 'translate', pct);
            }
          }
        );
      }
      if (signal.aborted) {
        throw new Error('Pipeline cancelled by user');
      }
      this.emitStage(video.id, 'translate', 100, 'processing', { subtitles: workingSubtitles });
      this.storage.saveProject(video.id, { ...project, subtitles: workingSubtitles });
      this.onLog('success', `[Stage 4/6 Translate] Ready with ${workingSubtitles.length} Khmer subtitle lines.`);

      // STAGE 5: Speech (Khmer Neural TTS Dub Audio + BGM Mix)
      this.emitStage(video.id, 'speech', 25);
      let dubAudioForExport = null;
      let separatedAudioPath = project.separatedAudioPath || '';
      let separatedAudioUrl = project.separatedAudioUrl || '';
      const hasSpokenKm = workingSubtitles.some((c) => /[\u1780-\u17b3\u17e0-\u17e9A-Za-z0-9]/.test(String(c.kmText || '')));
      if (hasSpokenKm) {
        try {
          const ttsSem = settings?.ttsEngine === 'mms-offline' ? this.ttsSemaphore : this.onlineTtsSemaphore;
          const ttsRes = await ttsSem.run(
            () =>
              generateKhmerDubForProject({
                appRoot: this.appRoot,
                tempDir: this.storage.tempDir,
                video,
                project: {
                  ...project,
                  subtitles: workingSubtitles,
                  separatedAudioPath:
                    project.separatedAudioPath && fs.existsSync(project.separatedAudioPath)
                      ? project.separatedAudioPath
                      : fs.existsSync(bgmWavPath)
                        ? bgmWavPath
                        : ''
                },
                settings,
                onLog: this.onLog,
                preseparatedBgPromise: bgTrackPromise,
                onProgressPct: (pct) => this.emitStage(video.id, 'speech', pct),
                precomputedEchoReady: Boolean(settings?.autoDetectEcho === true),
                skipSingleEchoPreviews: true,
                signal
              }),
            signal
          );
          dubAudioForExport = ttsRes.dubAudioPath;
          if (ttsRes.separatedAudioPath) {
            separatedAudioPath = ttsRes.separatedAudioPath;
            separatedAudioUrl = ttsRes.separatedAudioUrl || '';
          }
          if (ttsRes.alignedStarts && Object.keys(ttsRes.alignedStarts).length > 0) {
            workingSubtitles = workingSubtitles.map((cue) => {
              const snappedStart = ttsRes.alignedStarts[cue.id];
              if (typeof snappedStart === 'number' && snappedStart < cue.end - 0.15) {
                return { ...cue, start: snappedStart };
              }
              return cue;
            });
          }
          if (ttsRes.updatedEchoPcts || ttsRes.cueAudios) {
            workingSubtitles = workingSubtitles.map((cue) => {
              const hasUpdatedEcho = Boolean(
                ttsRes.updatedEchoPcts && Object.prototype.hasOwnProperty.call(ttsRes.updatedEchoPcts, cue.id)
              );
              return {
                ...cue,
                ...(hasUpdatedEcho ? { echoPct: ttsRes.updatedEchoPcts[cue.id] } : {}),
                ...(ttsRes.cueAudios?.[cue.id]
                  ? { ttsAudioUrl: ttsRes.cueAudios[cue.id] }
                  : hasUpdatedEcho
                    ? { ttsAudioUrl: '' }
                    : {}),
                ...(ttsRes.cueDryPaths?.[cue.id] ? { ttsDryPath: ttsRes.cueDryPaths[cue.id] } : {}),
                ...(ttsRes.cueDryMetas?.[cue.id] ? { ttsDryMeta: ttsRes.cueDryMetas[cue.id] } : {})
              };
            });
          }
        } catch (ttsErr) {
          if (settings?.ttsEngine === 'edge-online') {
            throw ttsErr;
          }
          this.onLog('warn', `[Stage 5/6 Speech] Khmer TTS failed (${ttsErr.message}); falling back to BGM bed mix.`);
        }
      }
      if (signal.aborted) {
        throw new Error('Pipeline cancelled by user');
      }
      const fallbackRawAudio = fs.existsSync(audioWavPath) ? audioWavPath : source44kPath;
      if (!dubAudioForExport && video.hasAudio && fs.existsSync(fallbackRawAudio)) {
        const bgRes = bgTrackPromise ? await bgTrackPromise : null;
        const bgmSource =
          (bgRes?.bgmPath && fs.existsSync(bgRes.bgmPath) && bgRes.bgmPath) ||
          (fs.existsSync(bgmWavPath) ? bgmWavPath : fallbackRawAudio);
        this.onLog('command', `[Stage 5/6 Speech] Preparing balanced dub audio master (BGM ducking + vocal EQ)...`);
        await runFFmpeg(
          [
            '-y',
            '-i',
            fallbackRawAudio,
            '-i',
            bgmSource,
            '-filter_complex',
            '[0:a]volume=0.35[orig_ducked];[1:a]volume=0.75[bgm_bed];[orig_ducked][bgm_bed]amix=inputs=2:duration=first:normalize=0[a_dub]',
            '-map',
            '[a_dub]',
            '-acodec',
            'pcm_s16le',
            '-ar',
            '44100',
            '-ac',
            '2',
            mixedAudioPath
          ],
          null,
          signal
        );
        dubAudioForExport = mixedAudioPath;
        this.onLog('success', `[Stage 5/6 Speech] Audio track mixed -> "${mixedAudioPath}"`);
      } else if (!dubAudioForExport) {
        this.onLog('info', `[Stage 5/6 Speech] Silent source video; audio mix skipped.`);
      }
      const dubbedAudioUrl = dubAudioForExport
        ? `media://audio?path=${encodeURIComponent(dubAudioForExport)}`
        : '';
      this.emitStage(video.id, 'speech', 100, 'processing', {
        ...(dubAudioForExport ? { dubbedAudioPath: dubAudioForExport, dubbedAudioUrl } : {}),
        ...(separatedAudioPath ? { separatedAudioPath, separatedAudioUrl } : {})
      });
      if (signal.aborted) {
        throw new Error('Pipeline cancelled by user');
      }

      // STAGE 6: Export (Hardware NVENC if available, else fast libx264)
      const exportRes = await this.runExportOnly({
        video,
        project: { ...project, subtitles: workingSubtitles },
        settings,
        dubAudioPath: dubAudioForExport,
        outputPath,
        assPath,
        fontsDir,
        signal
      });
      const finalOutputPath = exportRes?.outputPath || outputPath;

      const cleanSubsForStorage = workingSubtitles.map((cue) => {
        const nextCue = { ...cue };
        if (nextCue.ttsDryPath && this._isInsideTempDir(nextCue.ttsDryPath)) {
          delete nextCue.ttsDryPath;
          delete nextCue.ttsDryMeta;
        }
        if (nextCue.ttsAudioUrl && String(nextCue.ttsAudioUrl).includes('tts_')) {
          nextCue.ttsAudioUrl = '';
        }
        return nextCue;
      });
      const keepSepOutsideTemp = separatedAudioPath && !this._isInsideTempDir(separatedAudioPath);
      const savedDubPath = dubAudioForExport && !this._isInsideTempDir(dubAudioForExport) ? dubAudioForExport : '';
      const savedDubUrl = savedDubPath ? dubbedAudioUrl : '';
      const savedSepPath = keepSepOutsideTemp ? separatedAudioPath : '';
      const savedSepUrl = keepSepOutsideTemp ? separatedAudioUrl : '';

      const updatedProject = {
        ...project,
        subtitles: cleanSubsForStorage,
        dubbedAudioPath: savedDubPath,
        dubbedAudioUrl: savedDubUrl,
        useDubbedAudio: Boolean(savedDubPath),
        separatedAudioPath: savedSepPath,
        separatedAudioUrl: savedSepUrl,
        useSeparatedAudio: keepSepOutsideTemp ? Boolean(project?.useSeparatedAudio) : false,
        outputPath: finalOutputPath
      };
      this.storage.saveProject(video.id, updatedProject);

      this.abortControllers.delete(video.id);
      await this._cleanupAfterVideoExport(video.id);

      this.emitStage(video.id, 'export', 100, 'successful', {
        outputPath: finalOutputPath,
        subtitles: cleanSubsForStorage,
        dubbedAudioPath: savedDubPath,
        dubbedAudioUrl: savedDubUrl,
        separatedAudioPath: savedSepPath,
        separatedAudioUrl: savedSepUrl,
        clearTempAudio: !savedDubPath
      });
      this.onLog('success', `=== Pipeline Successful! Exported: "${finalOutputPath}" ===`);
      return {
        outputPath: finalOutputPath,
        subtitles: cleanSubsForStorage,
        dubbedAudioPath: savedDubPath,
        dubbedAudioUrl: savedDubUrl,
        separatedAudioPath: savedSepPath,
        separatedAudioUrl: savedSepUrl,
        clearTempAudio: !savedDubPath
      };
    } catch (err) {
      if (err.message === 'Pipeline cancelled by user') {
        this.onLog('warn', `Pipeline cancelled for "${video.name}".`);
        this.emitStage(video.id, null, 0, 'queued');
      } else {
        this.onLog('error', `Pipeline error for "${video.name}": ${err.message}`);
        this.emitStage(video.id, 'export', 0, 'error', { error: err.message });
      }
      throw err;
    } finally {
      this.abortControllers.delete(video.id);
    }
  }

  async runExportOnly({ video, project, settings, dubAudioPath = null, outputPath = null, assPath = null, fontsDir = null, signal = null }) {
    const ownController = signal ? null : new AbortController();
    const activeSignal = signal || ownController.signal;
    if (ownController) {
      this.abortControllers.set(video.id, ownController);
    }

    const workDir = path.join(this.storage.tempDir, `job_${video.id}`);
    fs.mkdirSync(workDir, { recursive: true });
    const targetAss = assPath || path.join(workDir, 'overlays_subs.ass');
    const targetFontsDir = fontsDir || path.join(this.appRoot, 'assets', 'fonts');

    const exportDir = resolveExportDir(settings, video, this.storage.buildsDir);
    fs.mkdirSync(exportDir, { recursive: true });

    const targetOut = outputPath || buildExportVideoPath(exportDir, video.name);
    const resolvedInput = path.resolve(String(video.filePath || ''));
    const resolvedTarget = path.resolve(targetOut);
    const sameAsInput =
      process.platform === 'win32'
        ? resolvedInput.toLowerCase() === resolvedTarget.toLowerCase()
        : resolvedInput === resolvedTarget;
    const renderOut = sameAsInput
      ? path.join(workDir, `${path.basename(targetOut, '.mp4')}_staged.mp4`)
      : targetOut;

    try {
      let resolvedVideo = video || {};
      if (!(Number(resolvedVideo.width) > 0 && Number(resolvedVideo.height) > 0) && resolvedVideo.filePath && fs.existsSync(resolvedVideo.filePath)) {
        const probed = await probeVideo(resolvedVideo.filePath);
        if (probed) {
          resolvedVideo = { ...resolvedVideo, ...probed };
        }
      }

      const resolution = getTargetResolution(project.aspectRatio || 'original', resolvedVideo);
      const exportSubsEnabled = settings?.exportSubtitles !== false;
      const baseVis = project.trackVisibility || {};
      const effectiveVis = {
        ...baseVis,
        subtitles: exportSubsEnabled && baseVis.subtitles !== false
      };
      const effectiveProject = {
        ...project,
        trackVisibility: effectiveVis
      };
      const hasVisibleSubs = effectiveVis.subtitles && (effectiveProject.subtitles || []).length > 0;
      const hasVisibleText = effectiveVis.overlay !== false && (effectiveProject.textOverlays || []).length > 0;
      const hasSubsOrText = hasVisibleSubs || hasVisibleText;
      if (hasSubsOrText) {
        const assContent = generateAssContent({ ...effectiveProject, duration: resolvedVideo.duration || 3600 }, resolution);
        fs.writeFileSync(targetAss, assContent, 'utf8');
        this.onLog('info', `[Stage 6/6 Export] Generated ASS subtitle & Khmer text script -> "${targetAss}"`);
      }

      const effectiveDubAudio =
        dubAudioPath ||
        (effectiveProject.useDubbedAudio && effectiveProject.dubbedAudioPath && fs.existsSync(effectiveProject.dubbedAudioPath)
          ? effectiveProject.dubbedAudioPath
          : effectiveProject.useSeparatedAudio && effectiveProject.separatedAudioPath && fs.existsSync(effectiveProject.separatedAudioPath)
            ? effectiveProject.separatedAudioPath
            : null);

      const runRenderWithCmd = async (forceCpuEncoder = false, disableStreamCopy = false) => {
        const cmd = buildFFmpegExportCommand({
          ffmpegPath: getFFmpegPath(),
          inputVideoPath: resolvedVideo.filePath,
          outputPath: renderOut,
          dubAudioPath: effectiveDubAudio,
          hasSourceAudio: Boolean(resolvedVideo.hasAudio),
          fps: resolvedVideo.fps || 30,
          sourceWidth: resolvedVideo.width,
          sourceHeight: resolvedVideo.height,
          project: effectiveProject,
          assFilePath: hasSubsOrText ? targetAss : null,
          fontsDir: targetFontsDir,
          forceCpuEncoder,
          disableStreamCopy
        });

        this.onLog('command', `[Stage 6/6 Export] (${cmd.encoder}) ${cmd.executable} ${cmd.args.join(' ')}`);
        this.emitStage(resolvedVideo.id, 'export', 2, 'processing');

        const introExtra = project.introThumb?.enabled ? Number(project.introThumb.duration) || 0.25 : 0;
        const totalExpectedSec = Math.max(0.5, (Number(resolvedVideo.duration) || 10) + introExtra);

        await runFFmpeg(
          cmd.args,
          (line, isStdout) => {
            if (isStdout && line.startsWith('out_time_us=')) {
              const us = Number(line.split('=')[1]);
              if (Number.isFinite(us) && us >= 0) {
                const pct = Math.min(98, Math.max(2, (us / 1_000_000 / totalExpectedSec) * 100));
                this.emitStage(resolvedVideo.id, 'export', pct, 'processing');
              }
            }
          },
          activeSignal
        );

        return cmd;
      };

      const canFastCopy =
        resolvedVideo.width > 0 &&
        resolvedVideo.height > 0 &&
        buildFFmpegExportCommand({
          ffmpegPath: getFFmpegPath(),
          inputVideoPath: resolvedVideo.filePath,
          outputPath: renderOut,
          dubAudioPath: effectiveDubAudio,
          hasSourceAudio: Boolean(resolvedVideo.hasAudio),
          fps: resolvedVideo.fps || 30,
          sourceWidth: resolvedVideo.width,
          sourceHeight: resolvedVideo.height,
          project: effectiveProject,
          assFilePath: hasSubsOrText ? targetAss : null,
          fontsDir: targetFontsDir,
          forceCpuEncoder: false
        }).isStreamCopy === true;

      let cmd;
      try {
        cmd = canFastCopy
          ? await this.exportCopySemaphore.run(() => runRenderWithCmd(false, false), activeSignal)
          : await this.nvencSemaphore.run(() => runRenderWithCmd(false, true), activeSignal);
      } catch (encodeErr) {
        if (encodeErr.message === 'Pipeline cancelled by user') {
          throw encodeErr;
        }
        if (canFastCopy) {
          this.onLog('warn', `[Stage 6/6 Export] Fast stream-copy fallback (${encodeErr.message}); retrying full encoder...`);
          try {
            cmd = await this.nvencSemaphore.run(() => runRenderWithCmd(false, true), activeSignal);
          } catch (nvencErr) {
            if (nvencErr.message === 'Pipeline cancelled by user') throw nvencErr;
            this.onLog('warn', `[Stage 6/6 Export] Primary encoder failed (${nvencErr.message}); retrying with CPU libx264...`);
            cmd = await runRenderWithCmd(true, true);
          }
        } else {
          this.onLog('warn', `[Stage 6/6 Export] Primary encoder failed (${encodeErr.message}); retrying with CPU libx264...`);
          cmd = await runRenderWithCmd(true, true);
        }
      }

      let finalOut = targetOut;
      if (sameAsInput && fs.existsSync(renderOut)) {
        try {
          fs.copyFileSync(renderOut, targetOut);
          fs.unlinkSync(renderOut);
        } catch (replaceErr) {
          finalOut = path.join(path.dirname(targetOut), `${path.basename(targetOut, '.mp4')}_exported.mp4`);
          fs.copyFileSync(renderOut, finalOut);
          fs.unlinkSync(renderOut);
          this.onLog('warn', `[Stage 6/6 Export] Source video is locked (${replaceErr.message}); saved export to "${finalOut}"`);
        }
      }

      if (ownController) {
        this.abortControllers.delete(video.id);
        await this._cleanupAfterVideoExport(video.id);
      }
      this.emitStage(video.id, 'export', 100, 'successful', {
        outputPath: finalOut,
        ...(ownController ? { clearTempAudio: true } : {})
      });
      return { outputPath: finalOut, command: `${cmd.executable} ${cmd.args.join(' ')}` };
    } catch (err) {
      if (err.message === 'Pipeline cancelled by user') {
        this.emitStage(video.id, null, 0, 'queued');
      } else {
        this.emitStage(video.id, 'export', 0, 'error', { error: err.message });
      }
      throw err;
    } finally {
      if (ownController) {
        this.abortControllers.delete(video.id);
      }
    }
  }
}

async function verifyMergedVideoFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  let stat = null;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return null;
  }
  if (!stat || stat.size <= 1024) return null;
  const probed = await probeVideo(filePath);
  if (!probed || !(Number(probed.duration) > 0)) return null;
  return { ...probed, size: stat.size };
}

function normComparePath(filePath) {
  const resolved = path.resolve(String(filePath || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function escapeConcatListPath(filePath) {
  const normalized = path.resolve(String(filePath || '')).replace(/\\/g, '/').replace(/'/g, "'\\''");
  return `file '${normalized}'`;
}

function mapWithConcurrency(items, concurrency, workerFn) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return Promise.resolve([]);
  const limit = Math.max(1, Math.min(Number(concurrency) || 1, list.length));
  const results = new Array(list.length);
  let cursor = 0;

  const workers = Array.from({ length: limit }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= list.length) return;
      results[idx] = await workerFn(list[idx], idx);
    }
  });

  return Promise.all(workers).then(() => results);
}

function normalizeSar(rawSar) {
  const val = String(rawSar || '').trim();
  if (!val || val === '0:1' || val.toUpperCase() === 'N/A') return '1:1';
  return val;
}

function channelLayoutForCount(channels) {
  const ch = Number(channels) || 2;
  if (ch === 1) return 'mono';
  if (ch === 6) return '5.1';
  if (ch === 8) return '7.1';
  return 'stereo';
}

function areUniformForStreamCopy(probes) {
  if (!Array.isArray(probes) || probes.length < 2) return false;
  const first = probes[0];
  if (!first || !first.videoCodec || first.videoCodec === 'unknown') return false;
  const vCodec0 = String(first.videoCodec).toLowerCase();
  const w0 = Number(first.width) || 0;
  const h0 = Number(first.height) || 0;
  const fps0 = Number(first.fps) || 30;
  const pixFmt0 = String(first.pixFmt || 'yuv420p').toLowerCase();
  const sar0 = normalizeSar(first.sampleAspectRatio);
  const tb0 = String(first.videoTimeBase || '');
  const hasAudio0 = Boolean(first.hasAudio);
  const aCodec0 = String(first.audioCodec || 'none').toLowerCase();
  const aRate0 = Number(first.audioSampleRate) || 0;
  const aCh0 = Number(first.audioChannels) || 0;
  if (w0 <= 0 || h0 <= 0) return false;
  return probes.every((p) => {
    if (!p) return false;
    if (String(p.videoCodec || '').toLowerCase() !== vCodec0) return false;
    if ((Number(p.width) || 0) !== w0 || (Number(p.height) || 0) !== h0) return false;
    if (Math.abs((Number(p.fps) || 30) - fps0) > 0.25) return false;
    if (String(p.pixFmt || 'yuv420p').toLowerCase() !== pixFmt0) return false;
    if (normalizeSar(p.sampleAspectRatio) !== sar0) return false;
    if (tb0 && String(p.videoTimeBase || '') !== tb0) return false;
    if (Boolean(p.hasAudio) !== hasAudio0) return false;
    if (hasAudio0) {
      if (String(p.audioCodec || 'none').toLowerCase() !== aCodec0) return false;
      if (aRate0 > 0 && Number(p.audioSampleRate || 0) !== aRate0) return false;
      if (aCh0 > 0 && Number(p.audioChannels || 0) !== aCh0) return false;
    }
    return true;
  });
}

function isMergedDurationSane(verified, probes) {
  if (!verified || !(Number(verified.duration) > 0)) return false;
  const expectedDur = probes.reduce((acc, p) => acc + Math.max(0, Number(p?.duration) || 0), 0);
  if (expectedDur <= 0) return true;
  const toleranceSec = Math.max(5, expectedDur * 0.08, probes.length * 0.08);
  return Math.abs(Number(verified.duration) - expectedDur) <= toleranceSec;
}

function resolveTimescaleFromProbe(probe) {
  const explicit = Number(probe?.videoTimescale) || 0;
  if (explicit > 0) return explicit;
  const m = /^1\/(\d+)$/.exec(String(probe?.videoTimeBase || ''));
  return m ? Number(m[1]) || 0 : 0;
}

function pickMajorityCopyPlan(probes) {
  if (!Array.isArray(probes) || probes.length < 3) return null;
  const anyAudio = probes.some((p) => Boolean(p?.hasAudio));
  const totalDuration = probes.reduce((sum, p) => sum + Math.max(0.1, Number(p?.duration) || 0.1), 0);

  const buckets = new Map();
  for (let i = 0; i < probes.length; i++) {
    const p = probes[i];
    if (!p) continue;
    const vCodec = String(p.videoCodec || '').toLowerCase();
    const pixFmt = String(p.pixFmt || 'unknown').toLowerCase();
    const w = Number(p.width) || 0;
    const h = Number(p.height) || 0;
    const fps = Math.round((Number(p.fps) || 30) * 100) / 100;
    const sar = normalizeSar(p.sampleAspectRatio);
    const tb = String(p.videoTimeBase || '');
    const ts = resolveTimescaleFromProbe(p);
    const hasAudio = Boolean(p.hasAudio);
    const aCodec = hasAudio ? String(p.audioCodec || 'none').toLowerCase() : 'none';
    const aRate = hasAudio ? Number(p.audioSampleRate) || 0 : 0;
    const aCh = hasAudio ? Number(p.audioChannels) || 0 : 0;

    if (vCodec !== 'h264' || pixFmt !== 'yuv420p' || w < 2 || h < 2 || ts <= 0 || sar !== '1:1') continue;
    if (anyAudio && (!hasAudio || aCodec !== 'aac' || aRate <= 0 || aCh <= 0)) continue;

    const fpsKey = (Math.round(fps * 20) / 20).toFixed(2);
    const key = `${vCodec}|${w}x${h}|${fpsKey}|${pixFmt}|${sar}|${tb}|${aCodec}:${aRate}:${aCh}`;
    if (!buckets.has(key)) {
      buckets.set(key, {
        key,
        target: {
          vCodec,
          width: w & ~1,
          height: h & ~1,
          exactWidth: w,
          exactHeight: h,
          fps: Number(p.fps) || 30,
          rawFrameRate: p.rawFrameRate || '',
          pixFmt,
          sar,
          videoTimeBase: tb,
          videoTimescale: ts,
          hasAudio: anyAudio,
          audioCodec: anyAudio ? aCodec : 'none',
          audioSampleRate: anyAudio ? aRate : 0,
          audioChannels: anyAudio ? aCh : 0
        },
        exactCount: 0,
        exactDuration: 0
      });
    }
    const entry = buckets.get(key);
    entry.exactCount += 1;
    entry.exactDuration += Math.max(0.1, Number(p.duration) || 0.1);
  }

  let bestPlan = null;
  for (const candidate of buckets.values()) {
    const t = candidate.target;
    const actions = new Array(probes.length);
    let savedDuration = 0;
    let reencodeCount = 0;
    let remuxCount = 0;

    for (let i = 0; i < probes.length; i++) {
      const p = probes[i];
      const dur = Math.max(0.1, Number(p?.duration) || 0.1);
      const pCodec = String(p?.videoCodec || '').toLowerCase();
      const pPix = String(p?.pixFmt || 'unknown').toLowerCase();
      const pSar = normalizeSar(p?.sampleAspectRatio);
      const pW = Number(p?.width) || 0;
      const pH = Number(p?.height) || 0;
      const pFps = Number(p?.fps) || 30;
      const pHasAudio = Boolean(p?.hasAudio);
      const pACodec = String(p?.audioCodec || 'none').toLowerCase();
      const pARate = Number(p?.audioSampleRate) || 0;
      const pACh = Number(p?.audioChannels) || 0;

      const matchesCore =
        pCodec === t.vCodec &&
        pPix === t.pixFmt &&
        pSar === t.sar &&
        pW === t.exactWidth &&
        pH === t.exactHeight &&
        Math.abs(pFps - t.fps) <= 0.15 &&
        pHasAudio === t.hasAudio &&
        (!t.hasAudio || (pACodec === t.audioCodec && pARate === t.audioSampleRate && pACh === t.audioChannels));

      if (matchesCore && String(p?.videoTimeBase || '') === t.videoTimeBase) {
        actions[i] = 'keep';
        savedDuration += dur;
      } else if (matchesCore) {
        actions[i] = 'remux-tb';
        remuxCount += 1;
        savedDuration += dur;
      } else {
        actions[i] = 'reencode';
        reencodeCount += 1;
      }
    }

    const keepOrRemuxCount = probes.length - reencodeCount;
    if (keepOrRemuxCount < 2) continue;
    if (savedDuration < totalDuration * 0.25 && reencodeCount > Math.floor(probes.length * 0.65)) continue;

    if (!bestPlan || savedDuration > bestPlan.savedDuration || (savedDuration === bestPlan.savedDuration && reencodeCount < bestPlan.reencodeCount)) {
      bestPlan = {
        target: t,
        actions,
        reencodeCount,
        remuxCount,
        keepCount: probes.length - reencodeCount - remuxCount,
        savedDuration,
        totalDuration
      };
    }
  }

  return bestPlan;
}

async function remuxClipTimescale({ inputPath, timescale, outputPath }) {
  await runFFmpeg(
    [
      '-y', '-i', inputPath,
      '-c', 'copy',
      '-video_track_timescale', String(timescale),
      outputPath
    ],
    null,
    null
  );
  return outputPath;
}

async function normalizeOutlierClip({ ffmpegPath, inputPath, probe, target, outputPath }) {
  const fpsExpr = target.rawFrameRate && /^\d+\/\d+$/.test(target.rawFrameRate)
    ? target.rawFrameRate
    : String(Math.max(12, Math.min(60, Math.round(target.fps * 1000) / 1000)));
  const vf = `scale=${target.width}:${target.height}:force_original_aspect_ratio=decrease,pad=${target.width}:${target.height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${fpsExpr},format=yuv420p`;

  const buildArgs = (useNvenc) => {
    const args = ['-y', '-i', inputPath];
    const filterParts = [`[0:v]${vf}[vout]`];
    if (target.hasAudio) {
      const chLayout = channelLayoutForCount(target.audioChannels);
      if (probe?.hasAudio) {
        filterParts.push(`[0:a]aformat=sample_fmts=fltp:sample_rates=${target.audioSampleRate}:channel_layouts=${chLayout}[aout]`);
      } else {
        const durSec = Math.max(0.1, Number(probe?.duration) || 1);
        filterParts.push(`anullsrc=channel_layout=${chLayout}:sample_rate=${target.audioSampleRate},atrim=duration=${durSec.toFixed(3)}[aout]`);
      }
      args.push('-filter_complex', filterParts.join(';'), '-map', '[vout]', '-map', '[aout]', '-c:a', 'aac', '-b:a', '192k');
    } else {
      args.push('-vf', vf, '-an');
    }

    if (useNvenc) {
      args.push(
        '-c:v', 'h264_nvenc', '-preset', 'p1', '-rc', 'vbr', '-cq', '23',
        '-b:v', '0', '-maxrate', '6M', '-bufsize', '12M', '-pix_fmt', 'yuv420p'
      );
    } else {
      args.push('-c:v', 'libx264', '-preset', 'faster', '-crf', '19', '-pix_fmt', 'yuv420p');
    }
    if (target.videoTimescale > 0) {
      args.push('-video_track_timescale', String(target.videoTimescale));
    }
    args.push(outputPath);
    return args;
  };

  const tryNvenc = isNvencAvailable(ffmpegPath);
  if (tryNvenc) {
    try {
      await runFFmpeg(buildArgs(true), null, null);
      return outputPath;
    } catch {
      try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch {}
    }
  }
  await runFFmpeg(buildArgs(false), null, null);
  return outputPath;
}

function pruneEmptyExportSubdirs(dirs, rootDir) {
  const normRoot = normComparePath(rootDir);
  for (const dir of dirs) {
    let cur = path.resolve(String(dir || ''));
    while (normComparePath(cur) !== normRoot) {
      const rel = path.relative(rootDir, cur);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) break;
      try {
        if (!fs.existsSync(cur)) break;
        const entries = fs.readdirSync(cur);
        if (entries.length > 0) break;
        fs.rmdirSync(cur);
        cur = path.dirname(cur);
      } catch {
        break;
      }
    }
  }
}

function pickMajorityResolution(probes) {
  const counts = new Map();
  let best = { width: 1080, height: 1920, fps: 30, score: -1 };
  for (const p of probes) {
    const w = Math.max(2, Math.round(Number(p?.width) || 0) & ~1);
    const h = Math.max(2, Math.round(Number(p?.height) || 0) & ~1);
    if (w < 2 || h < 2) continue;
    const rawFps = Number(p?.fps) || 30;
    const fps = Math.max(12, Math.min(60, Math.round(rawFps * 1000) / 1000));
    const key = `${w}x${h}`;
    const dur = Math.max(0.1, Number(p?.duration) || 0.1);
    const prev = counts.get(key) || { width: w, height: h, fps, score: 0 };
    prev.score += dur;
    counts.set(key, prev);
    if (prev.score > best.score) best = prev;
  }
  return best;
}

async function runNormalizedConcatEncode({ ffmpegPath, validItems, probes, workDir, outputPath, log }) {
  const target = pickMajorityResolution(probes);
  const targetW = target.width;
  const targetH = target.height;
  const targetFps = target.fps;
  const anyAudio = probes.some((p) => Boolean(p?.hasAudio));
  const nvencReady = isNvencAvailable(ffmpegPath);

  const encodeSlice = async (sliceItems, sliceProbes, sliceOut, { forceCpu = false, withFaststart = true } = {}) => {
    const args = ['-y'];
    const filterLines = [];
    sliceItems.forEach((it, idx) => {
      args.push('-i', it.outputPath);
      filterLines.push(
        `[${idx}:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${targetFps},format=yuv420p[v${idx}]`
      );
      if (anyAudio) {
        if (sliceProbes[idx]?.hasAudio) {
          filterLines.push(
            `[${idx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a${idx}]`
          );
        } else {
          const durSec = Math.max(0.1, Number(sliceProbes[idx]?.duration) || 1);
          filterLines.push(
            `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=duration=${durSec.toFixed(3)}[a${idx}]`
          );
        }
      }
    });
    const concatInputs = sliceItems
      .map((_, idx) => (anyAudio ? `[v${idx}][a${idx}]` : `[v${idx}]`))
      .join('');
    filterLines.push(
      `${concatInputs}concat=n=${sliceItems.length}:v=1:a=${anyAudio ? 1 : 0}${anyAudio ? '[vout][aout]' : '[vout]'}`
    );

    const scriptPath = path.join(workDir, `concat_filter_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.txt`);
    fs.writeFileSync(scriptPath, filterLines.join(';\n'), 'utf8');

    args.push('-filter_complex_script', scriptPath, '-map', '[vout]');
    if (anyAudio) {
      args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '192k');
    } else {
      args.push('-an');
    }

    const useNvenc = !forceCpu && nvencReady;
    if (useNvenc) {
      args.push(
        '-c:v', 'h264_nvenc', '-preset', 'p1', '-rc', 'vbr', '-cq', '22',
        '-b:v', '0', '-maxrate', '8M', '-bufsize', '16M', '-pix_fmt', 'yuv420p'
      );
    } else {
      args.push('-c:v', 'libx264', '-preset', 'faster', '-crf', '19', '-pix_fmt', 'yuv420p');
    }
    if (withFaststart) {
      args.push('-movflags', '+faststart');
    }
    args.push(sliceOut);
    await runFFmpeg(args, null, null);
  };

  const CHUNK_SIZE = 20;
  if (validItems.length <= CHUNK_SIZE) {
    try {
      await encodeSlice(validItems, probes, outputPath, { forceCpu: false, withFaststart: true });
    } catch (err) {
      log?.('warn', `[Merge] GPU/primary concat re-encode failed (${err.message}); retrying with CPU libx264...`);
      await encodeSlice(validItems, probes, outputPath, { forceCpu: true, withFaststart: true });
    }
    return;
  }

  const slices = [];
  for (let start = 0; start < validItems.length; start += CHUNK_SIZE) {
    slices.push({
      chunkIndex: slices.length,
      items: validItems.slice(start, start + CHUNK_SIZE),
      probes: probes.slice(start, start + CHUNK_SIZE),
      chunkPath: path.join(workDir, `chunk_${slices.length}.mp4`)
    });
  }

  const totalChunks = slices.length;
  let doneChunks = 0;
  const chunkPaths = await mapWithConcurrency(slices, 2, async (slice) => {
    try {
      await encodeSlice(slice.items, slice.probes, slice.chunkPath, { forceCpu: false, withFaststart: false });
    } catch (nvErr) {
      log?.('warn', `[Merge] Chunk ${slice.chunkIndex + 1}/${totalChunks} NVENC failed (${nvErr.message}); retrying with x264...`);
      await encodeSlice(slice.items, slice.probes, slice.chunkPath, { forceCpu: true, withFaststart: false });
    }
    doneChunks += 1;
    if (doneChunks === 1 || doneChunks === totalChunks || doneChunks % Math.max(1, Math.floor(totalChunks / 4)) === 0) {
      log?.('info', `[Merge] Normalized chunk ${doneChunks}/${totalChunks}...`);
    }
    return slice.chunkPath;
  });

  const chunkListFile = path.join(workDir, 'chunks_concat.txt');
  fs.writeFileSync(chunkListFile, chunkPaths.map(escapeConcatListPath).join('\n'), 'utf8');
  await runFFmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', chunkListFile, '-c', 'copy', '-movflags', '+faststart', outputPath], null, null);
}

async function mergeExportedVideos({
  items = [],
  settings = {},
  fallbackExportDir,
  tempDir,
  deleteParts = true,
  onLog
} = {}) {
  const log = typeof onLog === 'function' ? onLog : () => {};
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) {
    return { mergedGroups: [], skippedGroups: [], deletedPaths: [] };
  }

  const resolvedBaseDir = path.resolve(
    settings?.exportDir && fs.existsSync(settings.exportDir)
      ? settings.exportDir
      : fallbackExportDir
  );
  fs.mkdirSync(resolvedBaseDir, { recursive: true });
  const resolvedTempRoot = path.resolve(tempDir || os.tmpdir());
  fs.mkdirSync(resolvedTempRoot, { recursive: true });
  const ffmpegPath = getFFmpegPath();

  const sourceNormSet = new Set(
    list
      .map((it) => (it?.sourceFilePath ? normComparePath(it.sourceFilePath) : ''))
      .filter(Boolean)
  );

  // Preserve exact queue insertion order per folder group
  const groupsMap = new Map();
  for (const item of list) {
    if (!item || !item.outputPath) continue;
    const key = String(item.relativeFolder || item.folderGroup || '').trim();
    if (!groupsMap.has(key)) groupsMap.set(key, []);
    groupsMap.get(key).push(item);
  }

  const mergedGroups = [];
  const skippedGroups = [];
  const deletedPaths = [];
  let groupIdx = 0;

  for (const [groupKey, groupItems] of groupsMap.entries()) {
    groupIdx += 1;
    const seenOutNorms = new Set();
    const valid = [];
    for (const it of groupItems) {
      const outPath = String(it.outputPath || '').trim();
      if (!outPath || !fs.existsSync(outPath)) continue;
      let st = null;
      try {
        st = fs.statSync(outPath);
      } catch {
        st = null;
      }
      if (!st || st.size <= 1024) continue;
      const outNorm = normComparePath(outPath);
      if (seenOutNorms.has(outNorm)) continue;
      seenOutNorms.add(outNorm);
      valid.push({ ...it, outputPath: path.resolve(outPath) });
    }

    if (valid.length < 2) {
      skippedGroups.push({ groupKey, reason: valid.length === 1 ? 'single-video' : 'missing-files', count: valid.length });
      continue;
    }

    const relSegs = groupKey
      .split(/[\\/]+/)
      .map(sanitizePathSegment)
      .filter(Boolean);
    const firstCleanStem = sanitizePathSegment(
      path.basename(String(valid[0].name || 'Merged'), path.extname(String(valid[0].name || '')))
    ) || 'Merged';
    const rawStem = relSegs.length > 0 ? relSegs.join('_') : `${firstCleanStem}_Merged`;

    const partNormSet = new Set(valid.map((it) => normComparePath(it.outputPath)));
    let mergedOutPath = path.join(resolvedBaseDir, `${rawStem}.mp4`);
    if (sourceNormSet.has(normComparePath(mergedOutPath)) || partNormSet.has(normComparePath(mergedOutPath))) {
      mergedOutPath = path.join(resolvedBaseDir, `${rawStem}_Merged.mp4`);
    }

    const workDir = path.join(resolvedTempRoot, `merge_${Date.now()}_${groupIdx}`);
    const stagedOut = path.join(resolvedBaseDir, `.merging_${Date.now()}_${groupIdx}.mp4`);
    fs.mkdirSync(workDir, { recursive: true });

    try {
      log('info', `[Merge] (${relSegs.join('/') || 'Queue'}) Probing ${valid.length} video(s) in exact order -> "${path.basename(mergedOutPath)}"...`);
      const probes = await mapWithConcurrency(valid, 16, (it) => probeVideo(it.outputPath));
      let mode = 'copy';

      const tryStreamCopy = areUniformForStreamCopy(probes);
      let stagedVerified = null;

      if (tryStreamCopy) {
        const concatListPath = path.join(workDir, 'concat_list.txt');
        fs.writeFileSync(concatListPath, valid.map((it) => escapeConcatListPath(it.outputPath)).join('\n'), 'utf8');
        log('command', `[Merge] Fast lossless concat (-c copy) x${valid.length} -> "${path.basename(mergedOutPath)}"`);
        try {
          await runFFmpeg(
            ['-y', '-f', 'concat', '-safe', '0', '-i', concatListPath, '-c', 'copy', '-movflags', '+faststart', stagedOut],
            null,
            null
          );
          const probedOut = await verifyMergedVideoFile(stagedOut);
          if (isMergedDurationSane(probedOut, probes)) {
            stagedVerified = probedOut;
          } else {
            log('warn', '[Merge] Fast concat duration check failed; trying fallback...');
            if (fs.existsSync(stagedOut)) {
              try { fs.unlinkSync(stagedOut); } catch {}
            }
          }
        } catch (copyErr) {
          log('warn', `[Merge] Fast concat failed (${copyErr.message}); switching to outlier/normalized merge...`);
          stagedVerified = null;
          if (fs.existsSync(stagedOut)) {
            try { fs.unlinkSync(stagedOut); } catch {}
          }
        }
      }

      if (!stagedVerified) {
        const majorityPlan = pickMajorityCopyPlan(probes);
        if (majorityPlan) {
          mode = 'copy+outliers';
          const { target, actions, reencodeCount, remuxCount, keepCount } = majorityPlan;
          log(
            'info',
            `[Merge] Smart majority match ${target.width}x${target.height}: keep=${keepCount}, remux=${remuxCount}, reencode=${reencodeCount} (skipping full re-encode)...`
          );
          try {
            const alignJobs = actions
              .map((action, idx) => ({ action, idx, item: valid[idx], probe: probes[idx] }))
              .filter((entry) => entry.action !== 'keep');

            const resolvedInputs = valid.map((it) => it.outputPath);
            const outlierConc = isNvencAvailable(ffmpegPath) ? 4 : Math.min(4, Math.max(2, Math.floor(os.cpus().length / 4)));
            let alignedDone = 0;

            await mapWithConcurrency(alignJobs, outlierConc, async (job) => {
              const alignedOut = path.join(workDir, `aligned_${job.idx}.mp4`);
              if (job.action === 'remux-tb') {
                try {
                  await remuxClipTimescale({
                    inputPath: job.item.outputPath,
                    timescale: target.videoTimescale,
                    outputPath: alignedOut
                  });
                } catch {
                  try { if (fs.existsSync(alignedOut)) fs.unlinkSync(alignedOut); } catch {}
                  await normalizeOutlierClip({
                    ffmpegPath,
                    inputPath: job.item.outputPath,
                    probe: job.probe,
                    target,
                    outputPath: alignedOut
                  });
                }
              } else {
                await normalizeOutlierClip({
                  ffmpegPath,
                  inputPath: job.item.outputPath,
                  probe: job.probe,
                  target,
                  outputPath: alignedOut
                });
              }
              resolvedInputs[job.idx] = alignedOut;
              alignedDone += 1;
              if (alignedDone === 1 || alignedDone === alignJobs.length || alignedDone % 10 === 0) {
                log('info', `[Merge] Aligned outlier ${alignedDone}/${alignJobs.length}...`);
              }
            });

            const hybridListPath = path.join(workDir, 'concat_hybrid_list.txt');
            fs.writeFileSync(hybridListPath, resolvedInputs.map(escapeConcatListPath).join('\n'), 'utf8');
            log('command', `[Merge] Fast lossless concat (-c copy) x${resolvedInputs.length} after outlier alignment -> "${path.basename(mergedOutPath)}"`);
            await runFFmpeg(
              ['-y', '-f', 'concat', '-safe', '0', '-i', hybridListPath, '-c', 'copy', '-movflags', '+faststart', stagedOut],
              null,
              null
            );
            const probedOut = await verifyMergedVideoFile(stagedOut);
            if (isMergedDurationSane(probedOut, probes)) {
              stagedVerified = probedOut;
            } else {
              log('warn', '[Merge] Hybrid concat duration check failed; switching to full normalized re-encode...');
              stagedVerified = null;
              if (fs.existsSync(stagedOut)) {
                try { fs.unlinkSync(stagedOut); } catch {}
              }
            }
          } catch (hybridErr) {
            log('warn', `[Merge] Hybrid outlier merge failed (${hybridErr.message}); switching to full normalized re-encode...`);
            stagedVerified = null;
            if (fs.existsSync(stagedOut)) {
              try { fs.unlinkSync(stagedOut); } catch {}
            }
          }
        }
      }

      if (!stagedVerified) {
        mode = 'reencode';
        log('info', `[Merge] Normalizing resolution/codec in parallel chunks for ${valid.length} clips...`);
        await runNormalizedConcatEncode({
          ffmpegPath,
          validItems: valid,
          probes,
          workDir,
          outputPath: stagedOut,
          log
        });
        stagedVerified = await verifyMergedVideoFile(stagedOut);
      }

      if (!stagedVerified) {
        throw new Error(`Merged video output failed verification: "${mergedOutPath}"`);
      }

      if (fs.existsSync(mergedOutPath)) {
        fs.unlinkSync(mergedOutPath);
      }
      fs.renameSync(stagedOut, mergedOutPath);

      let renamedStat = null;
      try {
        renamedStat = fs.statSync(mergedOutPath);
      } catch {
        renamedStat = null;
      }
      if (!renamedStat || renamedStat.size <= 1024) {
        throw new Error(`Final merged file missing after rename: "${mergedOutPath}"`);
      }
      const finalVerified = { ...stagedVerified, size: renamedStat.size };

      const mergedNorm = normComparePath(mergedOutPath);
      const groupDeleted = [];
      const dirsToPrune = new Set();

      if (deleteParts !== false) {
        for (const it of valid) {
          const outNorm = normComparePath(it.outputPath);
          if (outNorm === mergedNorm) continue;
          if (sourceNormSet.has(outNorm)) {
            log('warn', `[Merge] Skipped deleting source-protected file: "${it.outputPath}"`);
            continue;
          }
          try {
            if (fs.existsSync(it.outputPath)) {
              fs.unlinkSync(it.outputPath);
              groupDeleted.push(it.outputPath);
              deletedPaths.push(it.outputPath);
              dirsToPrune.add(path.dirname(it.outputPath));
            }
          } catch (delErr) {
            log('warn', `[Merge] Could not delete part "${it.outputPath}": ${delErr.message}`);
          }
        }
        pruneEmptyExportSubdirs(dirsToPrune, resolvedBaseDir);
      }

      log(
        'success',
        `[Merge] Completed "${path.basename(mergedOutPath)}" (${valid.length} parts, ${finalVerified.duration.toFixed(1)}s, mode=${mode}) • deleted ${groupDeleted.length} part(s)`
      );

      mergedGroups.push({
        groupKey,
        outputPath: mergedOutPath,
        videoIds: valid.map((it) => it.videoId).filter(Boolean),
        partCount: valid.length,
        duration: finalVerified.duration,
        size: finalVerified.size,
        mode,
        deletedCount: groupDeleted.length,
        deletedPaths: groupDeleted
      });
    } finally {
      try {
        if (fs.existsSync(stagedOut)) fs.unlinkSync(stagedOut);
      } catch {}
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {}
    }
  }

  return { mergedGroups, skippedGroups, deletedPaths };
}

module.exports = { PipelineRunner, buildExportVideoPath, resolveExportDir, mergeExportedVideos };
