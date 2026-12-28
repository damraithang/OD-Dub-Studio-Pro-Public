const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { getFFmpegPath } = require('./ffprobe');
const { resolvePythonExecutable, runCommandWithLogs, killChildTree } = require('./asrRunner');

class PersistentGenderWorker {
  constructor(appRoot, idleTimeoutMs = 90000) {
    this.appRoot = appRoot;
    this.idleTimeoutMs = idleTimeoutMs;
    this.proc = null;
    this.startPromise = null;
    this.busy = false;
    this.nextId = 1;
    this.stdoutBuf = '';
    this.pendingJob = null;
    this.idleTimer = null;
  }

  _clearIdle() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  _scheduleIdle() {
    this._clearIdle();
    if (!this.proc || this.busy || this.idleTimeoutMs <= 0) return;
    this.idleTimer = setTimeout(() => {
      if (!this.busy && !this.pendingJob) this.stop();
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  _setHandlesActive(active) {
    const child = this.proc;
    if (!child) return;
    const method = active ? 'ref' : 'unref';
    try { child[method]?.(); } catch {}
    for (const stream of [child.stdin, child.stdout, child.stderr]) {
      try { stream?.[method]?.(); } catch {}
    }
  }

  _cleanup(err = null) {
    this._clearIdle();
    if (this.pendingJob) {
      const reject = this.pendingJob.reject;
      this.pendingJob = null;
      reject(err || new Error('Gender worker exited unexpectedly'));
    }
    this.proc = null;
    this.startPromise = null;
    this.stdoutBuf = '';
  }

  async ensureReady() {
    this._clearIdle();
    if (this.proc) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = new Promise((resolve, reject) => {
      const pythonExe = resolvePythonExecutable(this.appRoot);
      const workerScript = path.join(this.appRoot, 'scripts', 'gender_worker.py');
      const child = spawn(pythonExe, ['-u', workerScript, '--serve'], {
        cwd: this.appRoot,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
      this.proc = child;
      this._setHandlesActive(true);
      this.stdoutBuf = '';
      let settled = false;
      let errTail = '';
      child.stderr.on('data', (c) => {
        errTail = (errTail + c.toString('utf8')).slice(-400);
      });
      child.stdout.on('data', (chunk) => {
        this.stdoutBuf += chunk.toString('utf8');
        let nl;
        while ((nl = this.stdoutBuf.indexOf('\n')) !== -1) {
          const line = this.stdoutBuf.slice(0, nl).trim();
          this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
          if (!line) continue;
          let msg;
          try { msg = JSON.parse(line); } catch { continue; }
          if (!settled && msg.ready) {
            settled = true;
            if (!this.pendingJob) this._setHandlesActive(false);
            resolve();
            continue;
          }
          if (this.pendingJob && msg.id === this.pendingJob.id) {
            const p = this.pendingJob;
            this.pendingJob = null;
            this._setHandlesActive(false);
            if (msg.ok) p.resolve(msg);
            else p.reject(new Error(msg.error || 'Gender worker job failed'));
          }
        }
      });
      child.on('error', (err) => {
        if (!settled) { settled = true; reject(err); }
        this._cleanup(err);
      });
      child.on('close', (code) => {
        const err = new Error(`Gender worker exited (${code}): ${errTail}`);
        if (!settled) { settled = true; reject(err); }
        this._cleanup(err);
      });
    });
    return this.startPromise;
  }

  async runJob(payload) {
    this._clearIdle();
    await this.ensureReady();
    if (!this.proc?.stdin || this.proc.stdin.destroyed) {
      throw new Error('Gender worker stdin unavailable');
    }
    this._setHandlesActive(true);
    const id = this.nextId++;
    try {
      return await new Promise((resolve, reject) => {
        this.pendingJob = { id, resolve, reject };
        try {
          this.proc.stdin.write(`${JSON.stringify({ id, ...payload })}\n`);
        } catch (err) {
          this.pendingJob = null;
          this._setHandlesActive(false);
          reject(err);
        }
      });
    } finally {
      if (!this.pendingJob) {
        this._setHandlesActive(false);
      }
    }
  }

  stop() {
    const child = this.proc;
    this._cleanup(new Error('Gender worker stopped'));
    if (child) killChildTree(child);
  }
}

const genderPool = {
  appRoot: null,
  maxWorkers: os.cpus().length >= 32 ? 3 : 2,
  workers: [],
  waiters: []
};

function shutdownGenderWorkers() {
  while (genderPool.waiters.length > 0) {
    const w = genderPool.waiters.shift();
    try { w?.reject?.(new Error('Gender worker pool shut down')); } catch {}
  }
  for (const w of genderPool.workers) {
    try { w.stop(); } catch {}
  }
  genderPool.workers = [];
}

if (typeof process !== 'undefined' && process.once) {
  process.once('exit', shutdownGenderWorkers);
}

async function runPersistentGenderJob(appRoot, payload) {
  if (genderPool.appRoot && genderPool.appRoot !== appRoot) {
    shutdownGenderWorkers();
  }
  genderPool.appRoot = appRoot;
  let worker = genderPool.workers.find((w) => !w.busy);
  if (!worker && genderPool.workers.length < genderPool.maxWorkers) {
    worker = new PersistentGenderWorker(appRoot);
    genderPool.workers.push(worker);
  }
  if (!worker) {
    worker = await new Promise((resolve, reject) => {
      genderPool.waiters.push({ resolve, reject });
    });
  } else {
    worker.busy = true;
  }
  try {
    return await worker.runJob(payload);
  } finally {
    const next = genderPool.waiters.shift();
    if (next) {
      next.resolve(worker);
    } else {
      worker.busy = false;
      worker._scheduleIdle();
    }
  }
}

function normalizeSpeakerGender(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'male' || s === 'm' || s === 'ប្រុស' || s === '男') return 'Male';
  if (s === 'female' || s === 'f' || s === 'ស្រី' || s === '女') return 'Female';
  return '';
}

function detectLexicalGenderHint(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  if (/(老子|本少爷|本大爷|本王|本官|本皇子|我是皇子|穿越成皇子|老夫|在下|寡人|贫僧|贫道|为兄|小弟|小老儿|你可别怪兄弟|我这当哥的|你这当哥的|哥们我)/.test(s)) {
    return 'Male';
  }
  if (/(老娘|本小姐|本姑娘|小女子|奴家|奴婢|老身|本宫|臣妾|哀家|妾身|我这当姐的)/.test(s)) {
    return 'Female';
  }
  return '';
}

function formatVoiceHint(acoustic = {}) {
  const g = normalizeSpeakerGender(acoustic.gender);
  const conf = String(acoustic.confidence || '').toLowerCase();
  const f0Val = Number(acoustic.f0Hz);
  const f0 = Number.isFinite(f0Val) ? `${Math.round(f0Val)}Hz` : '';
  const lowRatio = Number.isFinite(acoustic.lowRatio) ? acoustic.lowRatio : null;
  if (g === 'Male') {
    if (conf === 'high') return f0 ? `Clear Male (${f0})` : 'Clear Male';
    if (conf === 'medium') return f0 ? `Likely Male (${f0})` : 'Likely Male';
    return f0 ? `Leaning Male (${f0} - verify dialogue context)` : 'Leaning Male';
  }
  if (g === 'Female') {
    if (conf === 'high') return f0 ? `Clear Female (${f0})` : 'Clear Female';
    if (Number.isFinite(f0Val) && f0Val <= 215 && conf !== 'high') {
      return `Overlap ~${Math.round(f0Val)}Hz (expressive Male or Female - prioritize spk cluster & Chinese dialogue context)`;
    }
    if (conf === 'medium') return f0 ? `Likely Female (${f0})` : 'Likely Female';
    if (lowRatio !== null && lowRatio >= 0.22) {
      return f0
        ? `High-chest ~${f0} (ambiguous: Female or shouting Male — verify Chinese dialogue)`
        : 'High pitch (verify Chinese dialogue)';
    }
    return f0 ? `Leaning Female (${f0} - verify dialogue context)` : 'Leaning Female';
  }
  if (f0) return `Neutral pitch (${f0} - decide by dialogue & speaker cluster)`;
  return 'Unknown';
}

async function detectAudioGendersForCues(cues, { video, appRoot, tempDir }, onLog) {
  if (!Array.isArray(cues) || cues.length === 0) return [];
  if (!video || video.hasAudio === false || !video.filePath || !fs.existsSync(video.filePath)) {
    return cues.map((c) => ({
      gender: detectLexicalGenderHint(c.text) || normalizeSpeakerGender(c.speakerGender) || 'Unknown',
      f0Hz: null,
      lowRatio: null
    }));
  }

  const videoKey = video.id || 'default';
  const vocalsCleanWav = path.join(tempDir, `sep_${videoKey}`, 'vocals_16k.wav');
  const hasCleanVocals = fs.existsSync(vocalsCleanWav) && fs.statSync(vocalsCleanWav).size > 1024;
  const asrWorkDir = path.join(tempDir, `asr_${videoKey}`);
  fs.mkdirSync(asrWorkDir, { recursive: true });
  const wavPath = path.join(asrWorkDir, 'audio_16k_mono.wav');
  const mp3Path = path.join(asrWorkDir, 'audio_16k_mono.mp3');

  let analysisWav = hasCleanVocals ? vocalsCleanWav : wavPath;
  if (!hasCleanVocals && !fs.existsSync(wavPath)) {
    const srcInput = fs.existsSync(mp3Path) ? mp3Path : video.filePath;
    const ffmpeg = getFFmpegPath();
    try {
      await runCommandWithLogs(
        ffmpeg,
        ['-y', '-i', srcInput, '-vn', '-acodec', 'pcm_s16le', '-ar', '16000', '-ac', '1', wavPath],
        null
      );
    } catch (err) {
      onLog?.('warn', `[Gender Detect] Audio extract skipped (${err.message})`);
      return cues.map((c) => ({
        gender: detectLexicalGenderHint(c.text) || normalizeSpeakerGender(c.speakerGender) || 'Unknown',
        f0Hz: null,
        lowRatio: null
      }));
    }
  }

  const jobDir = path.join(tempDir, `gender_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const inJson = path.join(jobDir, 'cues.json');
  const outJson = path.join(jobDir, 'genders.json');
  const pythonExe = resolvePythonExecutable(appRoot);
  const workerScript = path.join(appRoot, 'scripts', 'gender_worker.py');

  fs.mkdirSync(jobDir, { recursive: true });
  try {
    fs.writeFileSync(
      inJson,
      JSON.stringify(cues.map((c) => ({ start: Number(c.start) || 0, end: Number(c.end) || 0 }))),
      'utf8'
    );
    const workerArgs = [workerScript, '--audio', analysisWav, '--in', inJson, '--out', outJson];
    if (hasCleanVocals) {
      workerArgs.push('--clean-vocals');
    }
    try {
      await runPersistentGenderJob(appRoot, {
        audio: analysisWav,
        in: inJson,
        out: outJson,
        clean_vocals: Boolean(hasCleanVocals),
        echo_only: false
      });
    } catch {
      await runCommandWithLogs(pythonExe, workerArgs, null);
    }

    if (!fs.existsSync(outJson)) {
      throw new Error('Gender worker did not produce output JSON');
    }
    const parsed = JSON.parse(fs.readFileSync(outJson, 'utf8'));
    const rawResults = Array.isArray(parsed.results) ? parsed.results : [];

    return cues.map((cue, idx) => {
      const acoustic = rawResults[idx] || {};
      const lexical = detectLexicalGenderHint(cue.text);
      const acousticGender = normalizeSpeakerGender(acoustic.gender);
      const resolved = lexical || acousticGender || normalizeSpeakerGender(cue.speakerGender) || 'Unknown';
      return {
        gender: resolved,
        confidence: lexical ? 'high' : (acoustic.confidence || 'low'),
        speakerCluster: acoustic.speakerCluster || '',
        echoPct: Number(acoustic.echoPct) || 0,
        score: acoustic.score ?? null,
        f0Hz: acoustic.f0Hz ?? null,
        f0LowHz: acoustic.f0LowHz ?? null,
        f3Hz: acoustic.f3Hz ?? null,
        lowRatio: acoustic.lowRatio ?? null
      };
    });
  } catch (err) {
    onLog?.('warn', `[Gender Detect] Acoustic detection skipped (${err.message})`);
    return cues.map((c) => ({
      gender: detectLexicalGenderHint(c.text) || normalizeSpeakerGender(c.speakerGender) || 'Unknown',
      echoPct: Number(c.echoPct) || 0,
      f0Hz: null,
      lowRatio: null
    }));
  } finally {
    try {
      fs.rmSync(jobDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup error
    }
  }
}

async function detectAudioEchoForCues(cues, { audioWavPath, cleanVocals = true, appRoot, tempDir }) {
  if (!Array.isArray(cues) || cues.length === 0 || !audioWavPath || !fs.existsSync(audioWavPath)) {
    return cues.map((c) => Number(c?.echoPct) || 0);
  }
  const jobDir = path.join(tempDir, `echo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const inJson = path.join(jobDir, 'cues.json');
  const outJson = path.join(jobDir, 'echo.json');
  const pythonExe = resolvePythonExecutable(appRoot);
  const workerScript = path.join(appRoot, 'scripts', 'gender_worker.py');

  fs.mkdirSync(jobDir, { recursive: true });
  try {
    fs.writeFileSync(
      inJson,
      JSON.stringify(cues.map((c) => ({ start: Number(c.start) || 0, end: Number(c.end) || 0 }))),
      'utf8'
    );
    const args = [workerScript, '--echo-only', '--audio', audioWavPath, '--in', inJson, '--out', outJson];
    if (cleanVocals) args.push('--clean-vocals');
    try {
      await runPersistentGenderJob(appRoot, {
        audio: audioWavPath,
        in: inJson,
        out: outJson,
        clean_vocals: Boolean(cleanVocals),
        echo_only: true
      });
    } catch {
      await runCommandWithLogs(pythonExe, args, null);
    }
    if (!fs.existsSync(outJson)) {
      return cues.map((c) => Number(c?.echoPct) || 0);
    }
    const parsed = JSON.parse(fs.readFileSync(outJson, 'utf8'));
    const rawResults = Array.isArray(parsed.results) ? parsed.results : [];
    return cues.map((c, idx) => Number(rawResults[idx]?.echoPct) || 0);
  } catch {
    return cues.map((c) => Number(c?.echoPct) || 0);
  } finally {
    try {
      fs.rmSync(jobDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup error
    }
  }
}

module.exports = {
  normalizeSpeakerGender,
  detectLexicalGenderHint,
  formatVoiceHint,
  detectAudioGendersForCues,
  detectAudioEchoForCues,
  shutdownGenderWorkers
};
