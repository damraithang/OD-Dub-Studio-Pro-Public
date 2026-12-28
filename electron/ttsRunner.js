const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { getFFmpegPath } = require('./ffprobe');
const { resolvePythonExecutable, runCommandWithLogs, killChildTree } = require('./asrRunner');
const { detectAudioEchoForCues } = require('./genderDetector');

const DEMUCS_ENABLE_CPU_HYBRID = os.cpus().length >= 16;

class PersistentDemucsWorker {
  constructor({ appRoot, device = 'auto', model = 'htdemucs', idleTimeoutMs = 90000 }) {
    this.appRoot = appRoot;
    this.requestedDevice = device;
    this.model = model;
    this.idleTimeoutMs = idleTimeoutMs;
    this.device = null;
    this.proc = null;
    this.startPromise = null;
    this.busy = false;
    this.nextId = 1;
    this.stdoutBuf = '';
    this.pendingJob = null;
    this.onReadyChange = null;
    this.idleTimer = null;
  }

  _clearIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  _scheduleIdleStop() {
    this._clearIdleTimer();
    if (!this.proc || this.busy || this.idleTimeoutMs <= 0) return;
    this.idleTimer = setTimeout(() => {
      if (!this.busy && !this.pendingJob) {
        this.stop();
      }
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
    this._clearIdleTimer();
    if (this.pendingJob) {
      const reject = this.pendingJob.reject;
      this.pendingJob = null;
      reject(err || new Error(`Demucs (${this.requestedDevice}) worker exited unexpectedly.`));
    }
    this.proc = null;
    this.startPromise = null;
    this.stdoutBuf = '';
  }

  async ensureReady() {
    this._clearIdleTimer();
    if (this.proc && this.device) return this.device;
    if (this.startPromise) return this.startPromise;

    this.startPromise = new Promise((resolve, reject) => {
      const pythonExe = resolvePythonExecutable(this.appRoot);
      const workerScript = path.join(this.appRoot, 'scripts', 'separate_worker.py');
      const child = spawn(
        pythonExe,
        ['-u', workerScript, '--serve', '--model', this.model, '--device', this.requestedDevice, '--overlap', '0.08'],
        { cwd: this.appRoot, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
      );
      this.proc = child;
      this._setHandlesActive(true);
      this.stdoutBuf = '';
      let settledReady = false;
      let errTail = '';

      child.stderr.on('data', (chunk) => {
        errTail = (errTail + chunk.toString('utf8')).slice(-600);
      });

      child.stdout.on('data', (chunk) => {
        this.stdoutBuf += chunk.toString('utf8');
        let nlIdx;
        while ((nlIdx = this.stdoutBuf.indexOf('\n')) !== -1) {
          const line = this.stdoutBuf.slice(0, nlIdx).trim();
          this.stdoutBuf = this.stdoutBuf.slice(nlIdx + 1);
          if (!line) continue;
          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            continue;
          }
          if (!settledReady && msg.ready) {
            settledReady = true;
            this.device = msg.device || this.requestedDevice;
            if (!this.pendingJob) this._setHandlesActive(false);
            this.onReadyChange?.(this.device);
            resolve(this.device);
            continue;
          }
          if (this.pendingJob && msg.id === this.pendingJob.id) {
            const pending = this.pendingJob;
            this.pendingJob = null;
            this._setHandlesActive(false);
            if (msg.ok) {
              pending.resolve(msg);
            } else {
              pending.reject(new Error(msg.error || 'Demucs separation failed'));
            }
          }
        }
      });

      child.on('error', (err) => {
        if (!settledReady) {
          settledReady = true;
          reject(err);
        }
        this._cleanup(err);
      });

      child.on('close', (code) => {
        const err = new Error(`Demucs worker (${this.requestedDevice}) exited (${code}): ${errTail}`);
        if (!settledReady) {
          settledReady = true;
          reject(err);
        }
        this._cleanup(err);
      });
    });

    return this.startPromise;
  }

  async runJob({ audio, out, vocalsOut = '', meta, overlap = 0.08 }) {
    this._clearIdleTimer();
    await this.ensureReady();
    if (!this.proc || !this.proc.stdin || this.proc.stdin.destroyed) {
      throw new Error('Demucs worker stdin unavailable');
    }
    this._setHandlesActive(true);
    const id = this.nextId++;
    try {
      return await new Promise((resolve, reject) => {
        this.pendingJob = { id, resolve, reject };
        try {
          this.proc.stdin.write(`${JSON.stringify({ id, audio, out, vocals_out: vocalsOut || '', meta, overlap })}\n`);
        } catch (err) {
          this.pendingJob = null;
          this._setHandlesActive(false);
          reject(err);
        }
      });
    } finally {
      if (!this.pendingJob) {
        this._setHandlesActive(false);
        this._scheduleIdleStop();
      }
    }
  }

  stop() {
    const child = this.proc;
    this._cleanup(new Error('Demucs worker stopped'));
    if (child) {
      killChildTree(child);
    }
  }
}

const demucsPool = {
  appRoot: null,
  gpuWorker: null,
  cpuWorker: null,
  cpuWorker2: null,
  cpuWorker3: null,
  gpuHasCuda: null,
  waiters: []
};

function _cleanupExtraDemucsWorker() {
  for (const key of ['cpuWorker2', 'cpuWorker3']) {
    if (demucsPool[key]) {
      try {
        demucsPool[key].stop();
      } catch {
        // ignore
      }
      demucsPool[key] = null;
    }
  }
}

process.once('exit', _cleanupExtraDemucsWorker);

function notifyDemucsWaiters() {
  while (demucsPool.waiters.length > 0) {
    const w = demucsPool.waiters[0];
    const picked = tryReserveDemucsWorker(w.appRoot);
    if (!picked) break;
    demucsPool.waiters.shift();
    w.resolve(picked);
  }
}

function tryReserveDemucsWorker(appRoot) {
  if (!demucsPool.gpuWorker || demucsPool.appRoot !== appRoot) {
    if (demucsPool.gpuWorker) demucsPool.gpuWorker.stop();
    if (demucsPool.cpuWorker) demucsPool.cpuWorker.stop();
    _cleanupExtraDemucsWorker();
    demucsPool.appRoot = appRoot;
    demucsPool.gpuHasCuda = null;
    demucsPool.gpuWorker = new PersistentDemucsWorker({ appRoot, device: 'auto', model: 'htdemucs' });
    demucsPool.gpuWorker.onReadyChange = (dev) => {
      demucsPool.gpuHasCuda = dev === 'cuda';
      notifyDemucsWaiters();
    };
    demucsPool.cpuWorker = null;
  }

  if (!demucsPool.gpuWorker.busy) {
    demucsPool.gpuWorker.busy = true;
    return demucsPool.gpuWorker;
  }

  if (DEMUCS_ENABLE_CPU_HYBRID && demucsPool.gpuHasCuda !== false) {
    if (!demucsPool.cpuWorker) {
      demucsPool.cpuWorker = new PersistentDemucsWorker({ appRoot, device: 'cpu', model: 'htdemucs' });
    }
    if (!demucsPool.cpuWorker.busy) {
      demucsPool.cpuWorker.busy = true;
      return demucsPool.cpuWorker;
    }
    if (os.cpus().length >= 32) {
      if (!demucsPool.cpuWorker2) {
        demucsPool.cpuWorker2 = new PersistentDemucsWorker({
          appRoot,
          device: 'cpu',
          model: 'htdemucs',
          idleTimeoutMs: 60000
        });
      }
      if (!demucsPool.cpuWorker2.busy) {
        demucsPool.cpuWorker2.busy = true;
        return demucsPool.cpuWorker2;
      }
    }
    if (os.cpus().length >= 48) {
      if (!demucsPool.cpuWorker3) {
        demucsPool.cpuWorker3 = new PersistentDemucsWorker({
          appRoot,
          device: 'cpu',
          model: 'htdemucs',
          idleTimeoutMs: 60000
        });
      }
      if (!demucsPool.cpuWorker3.busy) {
        demucsPool.cpuWorker3.busy = true;
        return demucsPool.cpuWorker3;
      }
    }
  }
  return null;
}

async function runPersistentDemucs({ appRoot, sourceWav, outWav, vocalsOutWav = '', metaJson }) {
  let worker = tryReserveDemucsWorker(appRoot);
  if (!worker) {
    worker = await new Promise((resolve, reject) => {
      demucsPool.waiters.push({ appRoot, resolve, reject });
    });
  }
  try {
    return await worker.runJob({ audio: sourceWav, out: outWav, vocalsOut: vocalsOutWav, meta: metaJson, overlap: 0.08 });
  } finally {
    worker.busy = false;
    worker._scheduleIdleStop();
    notifyDemucsWaiters();
  }
}

function shutdownDemucsWorkers() {
  while (demucsPool.waiters.length > 0) {
    const w = demucsPool.waiters.shift();
    try {
      w?.reject?.(new Error('Demucs pool shut down'));
    } catch {}
  }
  if (demucsPool.gpuWorker) {
    demucsPool.gpuWorker.stop();
    demucsPool.gpuWorker = null;
  }
  if (demucsPool.cpuWorker) {
    demucsPool.cpuWorker.stop();
    demucsPool.cpuWorker = null;
  }
  _cleanupExtraDemucsWorker();
  demucsPool.gpuHasCuda = null;
}

if (typeof process !== 'undefined' && process.once) {
  process.once('exit', () => {
    shutdownDemucsWorkers();
  });
}

function clampBgmVolumePct(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 55;
  return Math.max(0, Math.min(150, Math.round(num)));
}

function normalizeEchoPct(raw) {
  const num = Math.round(Number(raw) || 0);
  if (num <= 0) return 0;
  return 10;
}

function computeEchoMixGains(echoPct) {
  const pct = normalizeEchoPct(echoPct);
  if (pct < 10) return { dryGain: 1.0, wetGain: 0.0 };
  const w = pct / 100;
  return {
    dryGain: Math.max(0.86, 1.0 - w * 0.16),
    wetGain: 0.16 + w * 1.15
  };
}

function applyBiquadFilter(x, coeffs) {
  const [b0, b1, b2, a1, a2] = coeffs;
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    y[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return y;
}

function biquadLowpassCoeffs(sr, fc, q = 0.7071) {
  const w0 = (2 * Math.PI * fc) / sr;
  const alpha = Math.sin(w0) / (2 * q);
  const cosw = Math.cos(w0);
  const a0 = 1 + alpha;
  return [(1 - cosw) / (2 * a0), (1 - cosw) / a0, (1 - cosw) / (2 * a0), (-2 * cosw) / a0, (1 - alpha) / a0];
}

function biquadHighpassCoeffs(sr, fc, q = 0.7071) {
  const w0 = (2 * Math.PI * fc) / sr;
  const alpha = Math.sin(w0) / (2 * q);
  const cosw = Math.cos(w0);
  const a0 = 1 + alpha;
  return [(1 + cosw) / (2 * a0), -(1 + cosw) / a0, (1 + cosw) / (2 * a0), (-2 * cosw) / a0, (1 - alpha) / a0];
}

function ensureDramaEchoIrWav(targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  const irPath = path.join(targetDir, 'drama_echo_ir_v2.wav');
  if (fs.existsSync(irPath) && fs.statSync(irPath).size > 44000) {
    return irPath;
  }

  const sr = 44100;
  const dur = 1.45;
  const n = Math.floor(sr * dur);
  const preSamples = Math.floor(0.026 * sr);
  let seed = 20261211 >>> 0;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };

  const buildTailBranch = (decayScale) => {
    const bw = new Float32Array(n);
    const ba = new Float32Array(n);
    for (let i = preSamples; i < n; i++) {
      const t = (i - preSamples) / sr;
      const ramp = Math.min(1, t / 0.032);
      const r = (nextRand() + nextRand() + nextRand()) * 0.577;
      bw[i] = r * ramp * Math.exp(-3.45 * decayScale * t);
      ba[i] = r * ramp * Math.exp(-9.5 * decayScale * t);
    }
    const w = applyBiquadFilter(applyBiquadFilter(bw, biquadHighpassCoeffs(sr, 220)), biquadLowpassCoeffs(sr, 2200));
    const a = applyBiquadFilter(applyBiquadFilter(ba, biquadHighpassCoeffs(sr, 360)), biquadLowpassCoeffs(sr, 4000));
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = 0.8 * w[i] + 0.32 * a[i];
    }
    return out;
  };

  // Correlated Mid room + decorrelated Side width ensures stereo richness without mono phase drop
  const mid = buildTailBranch(1.0);
  const side = buildTailBranch(1.08);

  const earlyMs = [28, 46, 67, 92];
  const earlyGains = [0.22, 0.17, 0.13, 0.1];
  earlyMs.forEach((ms, idx) => {
    const center = Math.floor((ms / 1000) * sr);
    const half = Math.floor(0.004 * sr);
    const bm = new Float32Array(n);
    const bs = new Float32Array(n);
    const lo = Math.max(0, center - half);
    const hi = Math.min(n, center + half);
    for (let j = lo; j < hi; j++) {
      const win = 0.5 * (1 - Math.cos((2 * Math.PI * (j - lo)) / Math.max(1, hi - lo)));
      bm[j] = nextRand() * win;
      bs[j] = nextRand() * win;
    }
    const fm = applyBiquadFilter(applyBiquadFilter(bm, biquadHighpassCoeffs(sr, 260)), biquadLowpassCoeffs(sr, 3200));
    const fsSig = applyBiquadFilter(applyBiquadFilter(bs, biquadHighpassCoeffs(sr, 320)), biquadLowpassCoeffs(sr, 3400));
    for (let j = 0; j < n; j++) {
      mid[j] += fm[j] * earlyGains[idx] * 2.0;
      side[j] += fsSig[j] * earlyGains[idx] * 1.3;
    }
  });

  const swells = [
    { ms: 140, durMs: 26, fc: 2450, gm: 0.34, gs: 0.16 },
    { ms: 285, durMs: 30, fc: 1900, gm: 0.24, gs: -0.15 },
    { ms: 450, durMs: 34, fc: 1500, gm: 0.15, gs: 0.1 },
    { ms: 640, durMs: 38, fc: 1200, gm: 0.08, gs: -0.06 }
  ];
  for (const sw of swells) {
    const center = Math.floor((sw.ms / 1000) * sr);
    const half = Math.floor(((sw.durMs / 1000) * sr) / 2);
    const bm = new Float32Array(n);
    const bs = new Float32Array(n);
    const lo = Math.max(0, center - half);
    const hi = Math.min(n, center + half);
    for (let j = lo; j < hi; j++) {
      const win = 0.5 * (1 - Math.cos((2 * Math.PI * (j - lo)) / Math.max(1, hi - lo)));
      bm[j] = (nextRand() + nextRand()) * 0.7 * win;
      bs[j] = (nextRand() + nextRand()) * 0.7 * win;
    }
    const fm = applyBiquadFilter(applyBiquadFilter(bm, biquadHighpassCoeffs(sr, 240)), biquadLowpassCoeffs(sr, sw.fc));
    const fsSig = applyBiquadFilter(applyBiquadFilter(bs, biquadHighpassCoeffs(sr, 280)), biquadLowpassCoeffs(sr, sw.fc));
    for (let j = 0; j < n; j++) {
      mid[j] += fm[j] * sw.gm * 2.6;
      side[j] += fsSig[j] * sw.gs * 2.2;
    }
  }

  const hL = new Float32Array(n);
  const hR = new Float32Array(n);
  const fadeStart = Math.floor(1.27 * sr);
  let eL = 0;
  let eR = 0;
  for (let i = 0; i < n; i++) {
    let fade = 1.0;
    if (i >= fadeStart) {
      const u = (i - fadeStart) / Math.max(1, n - fadeStart);
      fade = 0.5 * (1 + Math.cos(Math.PI * u));
    }
    const l = (0.8 * mid[i] + 0.55 * side[i]) * fade;
    const r = (0.8 * mid[i] - 0.55 * side[i]) * fade;
    hL[i] = l;
    hR[i] = r;
    eL += l * l;
    eR += r * r;
  }
  const norm = Math.sqrt((eL + eR) / 2) || 1;

  const dataBytes = n * 8;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(3, 20); // IEEE float 32-bit
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 8, 28);
  buf.writeUInt16LE(8, 32);
  buf.writeUInt16LE(32, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < n; i++) {
    buf.writeFloatLE(hL[i] / norm, 44 + i * 8);
    buf.writeFloatLE(hR[i] / norm, 44 + i * 8 + 4);
  }

  const tmpPath = `${irPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, buf);
  try {
    fs.renameSync(tmpPath, irPath);
  } catch {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
  }
  return irPath;
}

async function applyDramaEchoToWavFile({ ffmpeg, srcWav, outWav, echoPct, irPath }) {
  const { dryGain, wetGain } = computeEchoMixGains(echoPct);
  const filter = [
    '[0:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,apad=pad_dur=1.50,asplit=2[d][w_in]',
    '[1:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[ir]',
    '[w_in][ir]afir=dry=1.0:wet=1.0:irnorm=-1:irfmt=input[wet]',
    `[d]volume=${dryGain.toFixed(3)}[dg]`,
    `[wet]volume=${wetGain.toFixed(3)}[wg]`,
    '[dg][wg]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.96:attack=3:release=50:level=disabled[a_out]'
  ].join(';');
  await runCommandWithLogs(
    ffmpeg,
    ['-y', '-i', srcWav, '-i', irPath, '-filter_complex', filter, '-map', '[a_out]', '-acodec', 'pcm_s16le', '-ar', '44100', '-ac', '2', outWav],
    null
  );
  return outWav;
}

function cleanupOldDubMixes(workDir, keepPath) {
  if (!fs.existsSync(workDir)) return;
  for (const name of fs.readdirSync(workDir)) {
    if (name.startsWith('khmer_dub_mix') && name.endsWith('.wav')) {
      const full = path.join(workDir, name);
      if (path.resolve(full) !== path.resolve(keepPath)) {
        try { fs.unlinkSync(full); } catch {}
      }
    }
  }
}

async function ensureCleanBackgroundTrack({ appRoot, tempDir, video, project, removeVocals = true, onLog, signal = null }) {
  if (signal?.aborted) {
    throw new Error('Pipeline cancelled by user');
  }
  if (!video?.hasAudio || !video?.filePath || !fs.existsSync(video.filePath)) {
    return { bgmPath: null, separatedAudioPath: '', separatedAudioUrl: '' };
  }

  const existingSep = project?.separatedAudioPath;
  if (existingSep && fs.existsSync(existingSep)) {
    return {
      bgmPath: existingSep,
      separatedAudioPath: existingSep,
      separatedAudioUrl: project?.separatedAudioUrl || `media://audio?path=${encodeURIComponent(existingSep)}`
    };
  }

  if (!removeVocals) {
    return { bgmPath: video.filePath, separatedAudioPath: '', separatedAudioUrl: '' };
  }

  const sepDir = path.join(tempDir, `sep_${video.id}`);
  fs.mkdirSync(sepDir, { recursive: true });
  const noVocalsWav = path.join(sepDir, 'no_vocals_bgm.wav');
  const vocalsCleanWav = path.join(sepDir, 'vocals_16k.wav');

  if (fs.existsSync(noVocalsWav) && fs.statSync(noVocalsWav).size > 1024) {
    onLog?.('info', `[Khmer Voice] Reusing cached no-vocals background track -> "${noVocalsWav}"`);
    return {
      bgmPath: noVocalsWav,
      vocalsPath: fs.existsSync(vocalsCleanWav) && fs.statSync(vocalsCleanWav).size > 1024 ? vocalsCleanWav : '',
      separatedAudioPath: noVocalsWav,
      separatedAudioUrl: `media://audio?path=${encodeURIComponent(noVocalsWav)}`
    };
  }

  const ffmpeg = getFFmpegPath();
  const sourceWav = path.join(sepDir, 'source_44k.wav');
  const metaJson = path.join(sepDir, 'separate_meta.json');
  const pythonExe = resolvePythonExecutable(appRoot);
  const workerScript = path.join(appRoot, 'scripts', 'separate_worker.py');

  try {
    onLog?.('info', `[Khmer Voice] Removing original vocals (htdemucs warm pool) to keep clean background...`);
    if (!fs.existsSync(sourceWav) || fs.statSync(sourceWav).size <= 1024) {
      await runCommandWithLogs(
        ffmpeg,
        ['-y', '-i', video.filePath, '-vn', '-acodec', 'pcm_s16le', '-ar', '44100', '-ac', '2', sourceWav],
        null,
        {},
        signal
      );
    }
    if (signal?.aborted) {
      throw new Error('Pipeline cancelled by user');
    }
    try {
      const sepRes = await runPersistentDemucs({ appRoot, sourceWav, outWav: noVocalsWav, vocalsOutWav: vocalsCleanWav, metaJson });
      if (signal?.aborted) {
        throw new Error('Pipeline cancelled by user');
      }
      if (fs.existsSync(noVocalsWav) && fs.statSync(noVocalsWav).size > 1024) {
        onLog?.('success', `[Khmer Voice] Original vocals removed (${sepRes?.device || 'auto'}) -> clean BGM ready.`);
        return {
          bgmPath: noVocalsWav,
          vocalsPath: fs.existsSync(vocalsCleanWav) && fs.statSync(vocalsCleanWav).size > 1024 ? vocalsCleanWav : '',
          separatedAudioPath: noVocalsWav,
          separatedAudioUrl: `media://audio?path=${encodeURIComponent(noVocalsWav)}`
        };
      }
    } catch (workerErr) {
      if (signal?.aborted || workerErr?.message === 'Pipeline cancelled by user') {
        throw new Error('Pipeline cancelled by user');
      }
      onLog?.('warn', `[Khmer Voice] Warm Demucs pool retry via one-shot (${workerErr.message})...`);
    }

    await runCommandWithLogs(
      pythonExe,
      [workerScript, '--model', 'htdemucs', '--overlap', '0.08', '--audio', sourceWav, '--out', noVocalsWav, '--vocals-out', vocalsCleanWav, '--meta', metaJson],
      onLog,
      {},
      signal
    );
    if (fs.existsSync(noVocalsWav) && fs.statSync(noVocalsWav).size > 1024) {
      onLog?.('success', `[Khmer Voice] Original vocals removed -> clean BGM ready.`);
      return {
        bgmPath: noVocalsWav,
        vocalsPath: fs.existsSync(vocalsCleanWav) && fs.statSync(vocalsCleanWav).size > 1024 ? vocalsCleanWav : '',
        separatedAudioPath: noVocalsWav,
        separatedAudioUrl: `media://audio?path=${encodeURIComponent(noVocalsWav)}`
      };
    }
  } catch (err) {
    if (signal?.aborted || err?.message === 'Pipeline cancelled by user') {
      throw new Error('Pipeline cancelled by user');
    }
    onLog?.('warn', `[Khmer Voice] Demucs failed (${err.message}); using FFmpeg center-vocal suppression fallback.`);
  }

  // Fallback if Demucs is unavailable: attenuate center-panned speech while preserving stereo music
  const fallbackNoVocals = path.join(sepDir, 'no_vocals_ffmpeg_fallback.wav');
  try {
    await runCommandWithLogs(
      ffmpeg,
      ['-y', '-i', video.filePath, '-vn', '-af', 'pan=stereo|c0=c0-0.85*c1|c1=c1-0.85*c0,highpass=f=85', '-acodec', 'pcm_s16le', '-ar', '44100', '-ac', '2', fallbackNoVocals],
      null,
      {},
      signal
    );
    return { bgmPath: fallbackNoVocals, separatedAudioPath: fallbackNoVocals, separatedAudioUrl: `media://audio?path=${encodeURIComponent(fallbackNoVocals)}` };
  } catch (fallbackErr) {
    if (signal?.aborted || fallbackErr?.message === 'Pipeline cancelled by user') {
      throw new Error('Pipeline cancelled by user');
    }
    return { bgmPath: video.filePath, separatedAudioPath: '', separatedAudioUrl: '' };
  }
}

async function mixVoiceWithBgm({ ffmpeg, voiceTrackWav, bgmPath, bgmVolumePct, dubMixWav, onLog, signal = null }) {
  const clampedPct = clampBgmVolumePct(bgmVolumePct);
  const bgmGain = clampedPct / 100;

  if (bgmGain <= 0.005 || !bgmPath || !fs.existsSync(bgmPath)) {
    onLog?.('info', `[Khmer Voice] Background volume = ${clampedPct}% -> generating Khmer speech track only.`);
    await runCommandWithLogs(
      ffmpeg,
      [
        '-y',
        '-i',
        voiceTrackWav,
        '-filter_complex',
        '[0:a]volume=1.05,alimiter=limit=0.96:attack=3:release=50:level=disabled[a_mix]',
        '-map',
        '[a_mix]',
        '-acodec',
        'pcm_s16le',
        '-ar',
        '44100',
        '-ac',
        '2',
        dubMixWav
      ],
      null,
      {},
      signal
    );
    return;
  }

  onLog?.('info', `[Khmer Voice] Mixing Khmer speech (105%) + clean background (${clampedPct}%)...`);
  await runCommandWithLogs(
    ffmpeg,
    [
      '-y',
      '-i',
      voiceTrackWav,
      '-i',
      bgmPath,
      '-filter_complex',
      `[0:a]volume=1.05[v];[1:a]volume=${bgmGain.toFixed(2)}[bgm];[v][bgm]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.96:attack=3:release=50:level=disabled[a_mix]`,
      '-map',
      '[a_mix]',
      '-acodec',
      'pcm_s16le',
      '-ar',
      '44100',
      '-ac',
      '2',
      dubMixWav
    ],
    null,
    {},
    signal
  );
}

function buildAtempoChain(tempo) {
  let remaining = Math.max(0.5, Math.min(2.8, Number(tempo) || 1));
  const filters = [];
  while (remaining > 2.0) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  while (remaining < 0.5) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1.0) > 0.02) {
    filters.push(`atempo=${remaining.toFixed(3)}`);
  }
  return filters;
}

async function mixAudioGroup(ffmpeg, basePath, entries, totalDur, outPath, signal = null) {
  const args = ['-y'];
  const chains = [];
  const mixPads = [];
  let inputIdx = 0;

  if (basePath && fs.existsSync(basePath)) {
    args.push('-i', basePath);
    chains.push(`[${inputIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a_base]`);
    mixPads.push('[a_base]');
    inputIdx++;
  } else {
    args.push('-f', 'lavfi', '-t', totalDur.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
    chains.push(`[${inputIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a_base]`);
    mixPads.push('[a_base]');
    inputIdx++;
  }

  const echoedCount = entries.filter((e) => normalizeEchoPct(e.echoPct) >= 10).length;
  let irCursor = 0;
  if (echoedCount > 0) {
    const irPath = ensureDramaEchoIrWav(path.dirname(outPath));
    args.push('-i', irPath);
    const irInputIdx = inputIdx++;
    if (echoedCount === 1) {
      chains.push(`[${irInputIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[ir_0]`);
    } else {
      const irPads = Array.from({ length: echoedCount }, (_, k) => `[ir_${k}]`).join('');
      chains.push(`[${irInputIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,asplit=${echoedCount}${irPads}`);
    }
  }

  entries.forEach((entry, i) => {
    args.push('-i', entry.audioPath);
    const delayMs = Math.max(0, Math.round(entry.start * 1000));
    const echoPct = normalizeEchoPct(entry.echoPct);
    const baseFilters = [
      'aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo',
      ...buildAtempoChain(entry.tempo),
      `atrim=0:${entry.maxSlotDur.toFixed(3)}`,
      'asetpts=PTS-STARTPTS'
    ];
    if (echoPct >= 10) {
      if (entry.maxSlotDur > 0.12) {
        baseFilters.push(`afade=t=out:st=${Math.max(0.05, entry.maxSlotDur - 0.03).toFixed(3)}:d=0.03`);
      }
      baseFilters.push('apad=pad_dur=1.50', `asplit=2[dry_${i}][wet_in_${i}]`);
      chains.push(`[${inputIdx}:a]${baseFilters.join(',')}`);
      const { dryGain, wetGain } = computeEchoMixGains(echoPct);
      chains.push(`[wet_in_${i}][ir_${irCursor++}]afir=dry=1.0:wet=1.0:irnorm=-1:irfmt=input[wet_raw_${i}]`);
      chains.push(`[dry_${i}]volume=${dryGain.toFixed(3)}[dry_g_${i}]`);
      chains.push(`[wet_raw_${i}]volume=${wetGain.toFixed(3)}[wet_g_${i}]`);
      chains.push(`[dry_g_${i}][wet_g_${i}]amix=inputs=2:duration=first:normalize=0,adelay=${delayMs}|${delayMs}[c_${i}]`);
    } else {
      if (entry.maxSlotDur > 0.12) {
        baseFilters.push(`afade=t=out:st=${Math.max(0.05, entry.maxSlotDur - 0.04).toFixed(3)}:d=0.04`);
      }
      baseFilters.push(`adelay=${delayMs}|${delayMs}`);
      chains.push(`[${inputIdx}:a]${baseFilters.join(',')}[c_${i}]`);
    }
    mixPads.push(`[c_${i}]`);
    inputIdx++;
  });

  chains.push(`${mixPads.join('')}amix=inputs=${mixPads.length}:duration=first:normalize=0,alimiter=limit=0.96:attack=3:release=50:level=disabled[a_out]`);
  const filterScriptPath = `${outPath}.filter.txt`;
  fs.writeFileSync(filterScriptPath, chains.join(';'), 'utf8');
  args.push('-filter_complex_script', filterScriptPath, '-map', '[a_out]', '-acodec', 'pcm_s16le', '-ar', '44100', '-ac', '2', outPath);

  try {
    await runCommandWithLogs(ffmpeg, args, null, {}, signal);
  } finally {
    try {
      if (fs.existsSync(filterScriptPath)) fs.unlinkSync(filterScriptPath);
    } catch {
      // ignore temp script cleanup failure
    }
  }
}

async function generateKhmerDubForProject({
  appRoot,
  tempDir,
  video,
  project,
  settings = {},
  onLog,
  preseparatedBgPromise = null,
  onProgressPct = null,
  precomputedEchoReady = false,
  skipSingleEchoPreviews = false,
  signal = null
}) {
  if (signal?.aborted) {
    throw new Error('Pipeline cancelled by user');
  }
  const subtitles = Array.isArray(project?.subtitles) ? project.subtitles : [];
  if (subtitles.length === 0) {
    throw new Error('No subtitle lines to convert to Khmer speech.');
  }

  const workDir = path.join(tempDir, `tts_${video.id}`);
  const cuesDir = path.join(workDir, 'cues');
  fs.mkdirSync(cuesDir, { recursive: true });

  const stamp = Date.now();
  const inJson = path.join(workDir, 'tts_input.json');
  const outJson = path.join(workDir, 'tts_result.json');
  const voiceTrackWav = path.join(workDir, 'khmer_voice.wav');
  const dubMixWav = path.join(workDir, `khmer_dub_mix_${stamp}.wav`);

  const ttsEngine = String(settings.ttsEngine || 'auto').trim();
  const voiceMode = String(settings.ttsVoiceMode || 'auto').trim();
  const ttsRate = String(settings.ttsRate || '+5%').trim();
  const autoFit = settings.ttsAutoFit !== false;
  const removeVocals = settings.ttsRemoveVocals !== false;
  const bgmVolumePct = clampBgmVolumePct(settings.ttsBgmVolume);

  fs.writeFileSync(
    inJson,
    JSON.stringify(
      subtitles.map((c) => ({
        id: c.id,
        start: Number(c.start) || 0,
        end: Number(c.end) || 0,
        kmText: c.kmText || '',
        text: c.text || '',
        speakerGender: c.speakerGender || 'Male'
      })),
      null,
      2
    ),
    'utf8'
  );

  const pythonExe = resolvePythonExecutable(appRoot);
  const workerScript = path.join(appRoot, 'scripts', 'tts_worker.py');
  const offlineModelDir = path.join(appRoot, 'models', 'tts', 'mms-tts-khm');
  const ffmpeg = getFFmpegPath();

  // Ensure a 16kHz mono WAV exists so tts_worker can snap any Whisper-stretched cues to real speech onset
  const cachedSepVocalsWav = path.join(tempDir, `sep_${video.id}`, 'vocals_16k.wav');
  const asrWorkDir = path.join(tempDir, `asr_${video.id}`);
  fs.mkdirSync(asrWorkDir, { recursive: true });
  const alignWavPath = path.join(asrWorkDir, 'audio_16k_mono.wav');
  const alignMp3Path = path.join(asrWorkDir, 'audio_16k_mono.mp3');
  const hasSepVocalsForAlign =
    fs.existsSync(cachedSepVocalsWav) && fs.statSync(cachedSepVocalsWav).size > 1024;
  if (!hasSepVocalsForAlign && !fs.existsSync(alignWavPath)) {
    const srcForAlign = fs.existsSync(alignMp3Path)
      ? alignMp3Path
      : video?.hasAudio && video?.filePath && fs.existsSync(video.filePath)
        ? video.filePath
        : null;
    if (srcForAlign) {
      try {
        await runCommandWithLogs(
          ffmpeg,
          ['-y', '-i', srcForAlign, '-vn', '-acodec', 'pcm_s16le', '-ar', '16000', '-ac', '1', alignWavPath],
          null,
          {},
          signal
        );
      } catch {
        // optional alignment fallback
      }
    }
  }

  const workerArgs = [
    workerScript,
    '--mode',
    'batch',
    '--engine',
    ttsEngine,
    '--model-dir',
    offlineModelDir,
    '--in',
    inJson,
    '--out-dir',
    cuesDir,
    '--out',
    outJson,
    '--voice-mode',
    voiceMode,
    '--rate',
    ttsRate
  ];
  const resolvedAlignAudio = hasSepVocalsForAlign
    ? cachedSepVocalsWav
    : fs.existsSync(alignWavPath)
      ? alignWavPath
      : '';
  if (resolvedAlignAudio) {
    workerArgs.push('--align-audio', resolvedAlignAudio);
  }

  let activeBgPromise = preseparatedBgPromise;
  if (
    !activeBgPromise &&
    bgmVolumePct > 0 &&
    video?.hasAudio &&
    video?.filePath &&
    fs.existsSync(video.filePath) &&
    ttsEngine !== 'mms-offline'
  ) {
    activeBgPromise = ensureCleanBackgroundTrack({
      appRoot,
      tempDir,
      video,
      project,
      removeVocals,
      onLog,
      signal
    }).catch(() => null);
  }

  onLog?.('info', `[Khmer Voice] Synthesizing Khmer speech (engine=${ttsEngine}, voice=${voiceMode}, rate=${ttsRate})...`);
  onProgressPct?.(28);
  await runCommandWithLogs(
    pythonExe,
    workerArgs,
    (lvl, msg) => {
      onLog?.(lvl, msg);
      if (onProgressPct) {
        const m = String(msg || '').match(/Synthesized\s+(\d+)\/(\d+)\s+line/i);
        if (m) {
          const done = Number(m[1]);
          const total = Math.max(1, Number(m[2]));
          onProgressPct(28 + Math.round((done / total) * 52));
        }
      }
    },
    {},
    signal
  );

  if (!fs.existsSync(outJson)) {
    throw new Error('TTS worker completed without writing result JSON.');
  }

  const parsed = JSON.parse(fs.readFileSync(outJson, 'utf8'));
  const items = Array.isArray(parsed.items) ? parsed.items : [];
  const spokenItems = assertAllSpokenCuesSynthesized(subtitles, items);

  if (spokenItems.length === 0) {
    throw new Error('No Khmer subtitle text was spoken (all lines were empty or punctuation-only).');
  }

  let bgRes = {
    bgmPath: null,
    vocalsPath: '',
    separatedAudioPath: project?.separatedAudioPath || '',
    separatedAudioUrl: project?.separatedAudioUrl || ''
  };
  if (bgmVolumePct > 0 && video?.hasAudio && video?.filePath && fs.existsSync(video.filePath)) {
    const preRes = activeBgPromise ? await activeBgPromise.catch(() => null) : null;
    if (signal?.aborted) {
      throw new Error('Pipeline cancelled by user');
    }
    bgRes =
      preRes && preRes.bgmPath
        ? preRes
        : await ensureCleanBackgroundTrack({
            appRoot,
            tempDir,
            video,
            project,
            removeVocals,
            onLog,
            signal
          });
  }

  const autoDetectEcho = settings?.autoDetectEcho === true;
  const cachedVocalsWav = path.join(tempDir, `sep_${video.id}`, 'vocals_16k.wav');
  const cleanVocalsPath =
    (bgRes.vocalsPath && fs.existsSync(bgRes.vocalsPath) && bgRes.vocalsPath) ||
    (fs.existsSync(cachedVocalsWav) && fs.statSync(cachedVocalsWav).size > 1024 ? cachedVocalsWav : '');

  let detectedEchoByIdx = subtitles.map((c) => normalizeEchoPct(c.echoPct));
  if (autoDetectEcho && precomputedEchoReady) {
    detectedEchoByIdx = subtitles.map((c) => normalizeEchoPct(c.echoPct));
  } else if (autoDetectEcho && cleanVocalsPath) {
    const refined = await detectAudioEchoForCues(subtitles, {
      audioWavPath: cleanVocalsPath,
      cleanVocals: true,
      appRoot,
      tempDir
    });
    detectedEchoByIdx = subtitles.map((c, idx) =>
      c._echoLocked ? normalizeEchoPct(c.echoPct) : normalizeEchoPct(refined[idx])
    );
  } else if (autoDetectEcho) {
    const hasAnyEcho = detectedEchoByIdx.some((p) => p >= 10);
    if (!hasAnyEcho && fs.existsSync(alignWavPath)) {
      const prelim = await detectAudioEchoForCues(subtitles, {
        audioWavPath: alignWavPath,
        cleanVocals: false,
        appRoot,
        tempDir
      });
      detectedEchoByIdx = subtitles.map((c, idx) =>
        c._echoLocked ? normalizeEchoPct(c.echoPct) : normalizeEchoPct(prelim[idx])
      );
    }
  } else {
    detectedEchoByIdx = subtitles.map((c) => (c._echoLocked ? normalizeEchoPct(c.echoPct) : 0));
  }

  const maxCueEnd = subtitles.reduce((acc, c) => Math.max(acc, Number(c.end) || 0), 0);
  const totalDur = Math.max(2, Number(video?.duration) || 0, maxCueEnd + 0.8);

  const scheduled = spokenItems.map((it, idx) => {
    const cue = subtitles[it.index] || {};
    const start = Math.max(0, Number(it.playStart ?? cue.start) || 0);
    const end = Math.max(start + 0.3, Number(cue.end) || start + 1.5);
    const cueDur = end - start;
    const nextSpoken = spokenItems[idx + 1];
    const nextCue = nextSpoken ? subtitles[nextSpoken.index] : null;
    const nextStart = nextSpoken
      ? Math.max(start + 0.25, Number(nextSpoken.playStart ?? nextCue?.start) || totalDur)
      : totalDur;
    const maxSlotDur = Math.max(cueDur, Math.min(cueDur + 0.85, nextStart - start - 0.04));

    let tempo = 1.0;
    const rawDur = Number(it.duration) || cueDur;
    const effectiveBudget = Math.max(0.24, maxSlotDur - 0.03);
    if (autoFit && rawDur > effectiveBudget) {
      tempo = Math.min(2.8, (rawDur + 0.03) / effectiveBudget);
    }

    return {
      id: cue.id || it.id,
      audioPath: it.audioPath,
      start,
      snapped: Boolean(it.snapped),
      maxSlotDur: Math.max(0.25, maxSlotDur),
      tempo,
      echoPct: detectedEchoByIdx[it.index] || 0
    };
  });

  const echoedCues = scheduled.filter((s) => s.echoPct >= 10);
  if (echoedCues.length > 0) {
    const pctValues = echoedCues.map((s) => s.echoPct);
    const minE = Math.min(...pctValues);
    const maxE = Math.max(...pctValues);
    onLog?.(
      'info',
      `[Khmer Voice] Applying Echo (${minE === maxE ? `${minE}%` : `${minE}%-${maxE}%`}) on ${echoedCues.length} echoed cue(s)...`
    );
  }

  onLog?.('command', `[Khmer Voice] Timing & mixing ${scheduled.length} Khmer voice clip(s) onto timeline...`);
  onProgressPct?.(82);

  function spawnFFmpegAsync(args) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('Pipeline cancelled by user'));
        return;
      }
      const child = require('child_process').spawn(ffmpeg, args, { windowsHide: true });
      let stderr = '';
      let aborted = false;
      const onAbort = () => {
        aborted = true;
        killChildTree(child);
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      child.on('error', (err) => {
        if (signal) signal.removeEventListener('abort', onAbort);
        reject(err);
      });
      child.on('close', (code) => {
        if (signal) signal.removeEventListener('abort', onAbort);
        if (aborted || signal?.aborted) {
          reject(new Error('Pipeline cancelled by user'));
        } else if (code === 0) {
          resolve();
        } else {
          reject(new Error(`FFmpeg chunk mix exited with code ${code}: ${stderr.slice(-800)}`));
        }
      });
    });
  }

  async function combineAudioChunks(chunks, totalSeconds, finalOutPath) {
    const batchLimit = 28;
    let basePath = null;
    for (let i = 0; i < chunks.length; i += batchLimit) {
      const slice = chunks.slice(i, i + batchLimit);
      const isLast = i + batchLimit >= chunks.length;
      const target = isLast ? finalOutPath : path.join(workDir, `voice_combine_${i}.wav`);
      const args = ['-y'];
      if (basePath) {
        args.push('-i', basePath);
      } else {
        args.push('-f', 'lavfi', '-t', String(Math.max(1, totalSeconds)), '-i', 'anullsrc=r=44100:cl=stereo');
      }
      const filterParts = ['[0:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[base]'];
      const mixLabels = ['[base]'];
      slice.forEach((item, idx) => {
        args.push('-i', item.audioPath);
        const delayMs = Math.max(0, Math.round((Number(item.start) || 0) * 1000));
        const label = `c${idx}`;
        const delayExpr = delayMs > 0 ? `,adelay=${delayMs}|${delayMs}` : '';
        filterParts.push(`[${idx + 1}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${delayExpr}[${label}]`);
        mixLabels.push(`[${label}]`);
      });
      const limiter = isLast ? ',alimiter=limit=0.98' : '';
      filterParts.push(`${mixLabels.join('')}amix=inputs=${slice.length + 1}:duration=first:normalize=0${limiter}[outa]`);
      args.push('-filter_complex', filterParts.join(';'), '-map', '[outa]', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', target);
      await spawnFFmpegAsync(args);
      if (basePath && basePath !== finalOutPath && fs.existsSync(basePath)) {
        try { fs.unlinkSync(basePath); } catch {}
      }
      basePath = target;
    }
  }

  const groupSize = 64;
  if (scheduled.length <= groupSize) {
    await mixAudioGroup(ffmpeg, null, scheduled, totalDur, voiceTrackWav, signal);
  } else {
    const groups = [];
    for (let startIdx = 0; startIdx < scheduled.length; startIdx += groupSize) {
      groups.push({ startIdx, entries: scheduled.slice(startIdx, startIdx + groupSize) });
    }
    const chunkFiles = new Array(groups.length);
    let cursor = 0;
    const parallelChunks = Math.min(os.cpus().length >= 16 ? 4 : 3, groups.length);
    try {
      await Promise.all(
        Array.from({ length: parallelChunks }, async () => {
          while (true) {
            const idx = cursor++;
            if (idx >= groups.length) break;
            const { startIdx, entries } = groups[idx];
            const chunkStart = Math.max(
              0,
              Math.min(...entries.map((g) => Math.max(0, Number(g.start) || 0)))
            );
            const rawMaxEnd = Math.max(
              ...entries.map((g) => (Number(g.start) || 0) + Math.max(Number(g.maxSlotDur) || 6, 20) + 4)
            );
            const chunkEnd = Math.min(totalDur, Math.max(chunkStart + 2, rawMaxEnd));
            const chunkDur = Math.max(1, chunkEnd - chunkStart);
            const shifted = entries.map((g) => ({
              ...g,
              start: Math.max(0, (Number(g.start) || 0) - chunkStart)
            }));
            const chunkPath = path.join(workDir, `voice_chunk_${startIdx}.wav`);
            await mixAudioGroup(ffmpeg, null, shifted, chunkDur, chunkPath, signal);
            chunkFiles[idx] = { audioPath: chunkPath, start: chunkStart };
          }
        })
      );
      await combineAudioChunks(chunkFiles.filter(Boolean), totalDur, voiceTrackWav);
    } finally {
      for (const cf of chunkFiles) {
        if (cf?.audioPath && fs.existsSync(cf.audioPath)) {
          try { fs.unlinkSync(cf.audioPath); } catch {}
        }
      }
    }
  }

  onProgressPct?.(95);
  await mixVoiceWithBgm({
    ffmpeg,
    voiceTrackWav,
    bgmPath: bgRes.bgmPath,
    bgmVolumePct,
    dubMixWav,
    onLog,
    signal
  });
  cleanupOldDubMixes(workDir, dubMixWav);

  const cueAudios = {};
  const cueDryPaths = {};
  const cueDryMetas = {};
  const alignedStarts = {};
  const updatedEchoPcts = {};
  const singlePreviewDir = path.join(workDir, 'single');
  const hasAnyEchoedPreview = !skipSingleEchoPreviews && scheduled.some((item) => item.echoPct >= 10);
  const previewIrPath = hasAnyEchoedPreview ? ensureDramaEchoIrWav(workDir) : '';
  if (hasAnyEchoedPreview) {
    fs.mkdirSync(singlePreviewDir, { recursive: true });
  }
  subtitles.forEach((c, idx) => {
    if (c?.id) updatedEchoPcts[c.id] = detectedEchoByIdx[idx] || 0;
  });

  const echoPreviewJobs = [];
  for (const item of scheduled) {
    const cueObj = subtitles.find((c) => c.id === item.id);
    const cueGender = String(cueObj?.speakerGender || 'Male');
    const cueText = String(cueObj?.kmText || cueObj?.text || '').trim();
    cueDryPaths[item.id] = item.audioPath;
    cueDryMetas[item.id] = `${ttsEngine}|${voiceMode}|${ttsRate}|${cueGender}|${item.voice || ''}|${cueText}`;
    if (!skipSingleEchoPreviews && item.echoPct >= 10 && fs.existsSync(item.audioPath)) {
      const safeId = String(item.id || 'cue').replace(/[^a-zA-Z0-9_-]/g, '_');
      for (const oldName of fs.readdirSync(singlePreviewDir)) {
        if (oldName.startsWith(`${safeId}_echo`) && oldName.endsWith('.wav')) {
          try { fs.unlinkSync(path.join(singlePreviewDir, oldName)); } catch {}
        }
      }
      const echoPreviewWav = path.join(singlePreviewDir, `${safeId}_echo${item.echoPct}_${stamp}.wav`);
      echoPreviewJobs.push({ item, echoPreviewWav });
    } else {
      cueAudios[item.id] = `media://audio?path=${encodeURIComponent(item.audioPath)}&v=${stamp}`;
    }
    if (item.snapped) {
      alignedStarts[item.id] = Number(item.start.toFixed(2));
    }
  }

  if (echoPreviewJobs.length > 0) {
    let epCursor = 0;
    const epWorkers = Math.min(6, echoPreviewJobs.length);
    await Promise.all(
      Array.from({ length: epWorkers }, async () => {
        while (true) {
          const jobIdx = epCursor++;
          if (jobIdx >= echoPreviewJobs.length) break;
          const { item, echoPreviewWav } = echoPreviewJobs[jobIdx];
          try {
            await applyDramaEchoToWavFile({
              ffmpeg,
              srcWav: item.audioPath,
              outWav: echoPreviewWav,
              echoPct: item.echoPct,
              irPath: previewIrPath
            });
            cueAudios[item.id] = `media://audio?path=${encodeURIComponent(echoPreviewWav)}&v=${stamp}`;
          } catch {
            cueAudios[item.id] = `media://audio?path=${encodeURIComponent(item.audioPath)}&v=${stamp}`;
          }
        }
      })
    );
  }

  onLog?.('success', `[Khmer Voice] Generated synced Khmer dub track (BGM ${bgmVolumePct}%) -> "${dubMixWav}"`);
  return {
    dubAudioPath: dubMixWav,
    dubAudioUrl: `media://audio?path=${encodeURIComponent(dubMixWav)}&v=${stamp}`,
    voiceOnlyPath: voiceTrackWav,
    voiceOnlyUrl: `media://audio?path=${encodeURIComponent(voiceTrackWav)}&v=${stamp}`,
    separatedAudioPath: bgRes.separatedAudioPath || '',
    separatedAudioUrl: bgRes.separatedAudioUrl || '',
    bgmVolume: bgmVolumePct,
    cueAudios,
    cueDryPaths,
    cueDryMetas,
    alignedStarts,
    updatedEchoPcts,
    synthesizedCount: scheduled.length
  };
}

async function remixKhmerDubBgm({ appRoot, tempDir, video, project, settings = {}, bgmVolume, onLog }) {
  if (!video?.id) {
    throw new Error('No active video selected.');
  }
  const workDir = path.join(tempDir, `tts_${video.id}`);
  const voiceTrackWav =
    project?.voiceOnlyPath && fs.existsSync(project.voiceOnlyPath)
      ? project.voiceOnlyPath
      : path.join(workDir, 'khmer_voice.wav');

  if (!fs.existsSync(voiceTrackWav)) {
    throw new Error('No Khmer voice track found yet. Please generate Khmer speech first.');
  }

  const bgmVolumePct = clampBgmVolumePct(bgmVolume ?? settings?.ttsBgmVolume ?? 55);
  const removeVocals = settings?.ttsRemoveVocals !== false;
  const ffmpeg = getFFmpegPath();
  const stamp = Date.now();
  const dubMixWav = path.join(workDir, `khmer_dub_mix_${stamp}.wav`);

  let bgRes = {
    bgmPath: null,
    separatedAudioPath: project?.separatedAudioPath || '',
    separatedAudioUrl: project?.separatedAudioUrl || ''
  };
  if (bgmVolumePct > 0 && video?.hasAudio && video?.filePath && fs.existsSync(video.filePath)) {
    const preRes = preseparatedBgPromise ? await preseparatedBgPromise.catch(() => null) : null;
    bgRes =
      preRes && preRes.bgmPath
        ? preRes
        : await ensureCleanBackgroundTrack({
            appRoot,
            tempDir,
            video,
            project,
            removeVocals,
            onLog
          });
  }

  await mixVoiceWithBgm({
    ffmpeg,
    voiceTrackWav,
    bgmPath: bgRes.bgmPath,
    bgmVolumePct,
    dubMixWav,
    onLog
  });
  cleanupOldDubMixes(workDir, dubMixWav);

  onLog?.('success', `[Khmer Voice] Updated background volume -> ${bgmVolumePct}%`);
  return {
    dubAudioPath: dubMixWav,
    dubAudioUrl: `media://audio?path=${encodeURIComponent(dubMixWav)}&v=${stamp}`,
    separatedAudioPath: bgRes.separatedAudioPath || '',
    separatedAudioUrl: bgRes.separatedAudioUrl || '',
    bgmVolume: bgmVolumePct
  };
}

async function generateSingleCueVoice({ appRoot, tempDir, video, cue, settings = {}, onLog }) {
  const workDir = path.join(tempDir, `tts_${video?.id || 'preview'}`);
  const singleDir = path.join(workDir, 'single');
  fs.mkdirSync(singleDir, { recursive: true });
  const safeId = String(cue?.id || 'cue').replace(/[^a-zA-Z0-9_-]/g, '_');
  const stamp = Date.now();

  const text = String(cue?.kmText || cue?.text || '').trim();
  const ttsEngine = String(settings.ttsEngine || 'auto').trim();
  const voiceMode = String(settings.ttsVoiceMode || 'auto').trim();
  const ttsRate = String(settings.ttsRate || '+5%').trim();
  const gender = String(cue?.speakerGender || 'Male');
  const isFemaleVoice = voiceMode === 'female' || (voiceMode !== 'male' && gender.toLowerCase() === 'female');
  const expectedVoice =
    ttsEngine === 'mms-offline'
      ? (isFemaleVoice ? 'mms-khm-offline-female' : 'mms-khm-offline-male')
      : (isFemaleVoice ? 'km-KH-SreymomNeural' : 'km-KH-PisethNeural');
  const dryMeta = `${ttsEngine}|${voiceMode}|${ttsRate}|${gender}|${expectedVoice}|${text}`;
  const reusableDryPath =
    cue?.ttsDryPath && cue?.ttsDryMeta === dryMeta && fs.existsSync(cue.ttsDryPath) ? cue.ttsDryPath : '';

  for (const name of fs.readdirSync(singleDir)) {
    if (name.startsWith(`${safeId}_`) && name.endsWith('.wav')) {
      const full = path.join(singleDir, name);
      if (!reusableDryPath || path.resolve(full) !== path.resolve(reusableDryPath)) {
        try { fs.unlinkSync(full); } catch {}
      }
    }
  }

  let dryWav = reusableDryPath;
  if (!dryWav) {
    dryWav = path.join(singleDir, `${safeId}_dry_${stamp}.wav`);
    const pythonExe = resolvePythonExecutable(appRoot);
    const workerScript = path.join(appRoot, 'scripts', 'tts_worker.py');
    const offlineModelDir = path.join(appRoot, 'models', 'tts', 'mms-tts-khm');

    onLog?.('info', `[Khmer Voice] Previewing cue (${gender}, engine=${ttsEngine}, mode=${voiceMode})...`);
    await runCommandWithLogs(
      pythonExe,
      [
        workerScript,
        '--mode',
        'single',
        '--engine',
        ttsEngine,
        '--model-dir',
        offlineModelDir,
        '--text',
        text,
        '--gender',
        gender,
        '--voice-mode',
        voiceMode,
        '--rate',
        ttsRate,
        '--out',
        dryWav
      ],
      null
    );
  }

  const allowEcho = settings?.autoDetectEcho === true || Boolean(cue?._echoLocked);
  const echoPct = allowEcho ? normalizeEchoPct(cue?.echoPct) : 0;
  let finalWav = dryWav;
  if (echoPct >= 10 && fs.existsSync(dryWav)) {
    const ffmpeg = getFFmpegPath();
    const irPath = ensureDramaEchoIrWav(workDir);
    const echoOutWav = path.join(singleDir, `${safeId}_echo${echoPct}_${stamp}.wav`);
    try {
      await applyDramaEchoToWavFile({
        ffmpeg,
        srcWav: dryWav,
        outWav: echoOutWav,
        echoPct,
        irPath
      });
      if (fs.existsSync(echoOutWav)) {
        finalWav = echoOutWav;
      }
    } catch {
      try { if (fs.existsSync(echoOutWav)) fs.unlinkSync(echoOutWav); } catch {}
    }
  }

  return {
    audioPath: finalWav,
    audioUrl: `media://audio?path=${encodeURIComponent(finalWav)}&v=${stamp}`,
    dryAudioPath: dryWav,
    dryMeta
  };
}

async function exportDubAudioFile(sourceWavPath, destPath) {
  const ffmpeg = getFFmpegPath();
  const ext = path.extname(destPath).toLowerCase();
  if (ext === '.wav') {
    fs.copyFileSync(sourceWavPath, destPath);
    return destPath;
  }
  await runCommandWithLogs(
    ffmpeg,
    ['-y', '-i', sourceWavPath, '-c:a', 'libmp3lame', '-b:a', '192k', destPath],
    null
  );
  return destPath;
}

function isOfflineTtsModelInstalled(appRoot) {
  const modelDir = path.join(appRoot, 'models', 'tts', 'mms-tts-khm');
  if (!fs.existsSync(path.join(modelDir, 'config.json')) || !fs.existsSync(path.join(modelDir, 'vocab.json'))) {
    return false;
  }
  const sf = path.join(modelDir, 'model.safetensors');
  const pt = path.join(modelDir, 'pytorch_model.bin');
  return (fs.existsSync(sf) && fs.statSync(sf).size > 1_000_000) || (fs.existsSync(pt) && fs.statSync(pt).size > 1_000_000);
}

async function getTtsEnvironmentStatus(appRoot) {
  const modelDir = path.join(appRoot, 'models', 'tts', 'mms-tts-khm');
  return {
    ok: true,
    offlineReady: isOfflineTtsModelInstalled(appRoot),
    modelDir
  };
}

async function setupOfflineTtsModel(appRoot, onLog) {
  const pythonExe = resolvePythonExecutable(appRoot);
  const workerScript = path.join(appRoot, 'scripts', 'tts_worker.py');
  const modelDir = path.join(appRoot, 'models', 'tts', 'mms-tts-khm');
  onLog?.('info', '[Offline TTS] Setting up facebook/mms-tts-khm for 100% offline Khmer speech...');
  await runCommandWithLogs(pythonExe, [workerScript, '--mode', 'setup', '--model-dir', modelDir], onLog);
  return getTtsEnvironmentStatus(appRoot);
}

function hasSpokenSubtitleText(cue) {
  const raw = String(cue?.kmText || cue?.text || '').replace(/[\u200b-\u200d\ufeff\u00ad]/g, '').trim();
  return /[\u1780-\u17b3\u17e0-\u17e9A-Za-z0-9]/.test(raw);
}

function assertAllSpokenCuesSynthesized(subtitles, items) {
  const list = Array.isArray(subtitles) ? subtitles : [];
  const itemList = Array.isArray(items) ? items : [];
  const byIndex = new Map();
  for (const it of itemList) {
    if (it && Number.isInteger(Number(it.index))) {
      byIndex.set(Number(it.index), it);
    }
  }
  const missing = [];
  const spokenItems = [];
  for (let idx = 0; idx < list.length; idx += 1) {
    const cue = list[idx] || {};
    if (!hasSpokenSubtitleText(cue)) continue;
    const item = byIndex.get(idx) ?? itemList[idx];
    const okFile =
      item &&
      !item.skipped &&
      item.audioPath &&
      fs.existsSync(item.audioPath) &&
      fs.statSync(item.audioPath).size > 256 &&
      Number(item.duration) > 0.04;
    if (!okFile) {
      const snippet = String(cue.kmText || cue.text || '').trim().slice(0, 24);
      const reason = item?.error || (item?.skipped ? 'skipped' : 'missing/empty wav');
      missing.push(`#${idx + 1} "${snippet}" (${reason})`);
      continue;
    }
    spokenItems.push({
      ...item,
      index: Number.isInteger(Number(item.index)) ? Number(item.index) : idx
    });
  }
  if (missing.length > 0) {
    throw new Error(
      `Missing synthesized Khmer voice for ${missing.length} subtitle cue(s): ${missing.slice(0, 6).join(', ')}`
    );
  }
  return spokenItems;
}

module.exports = {
  buildAtempoChain,
  clampBgmVolumePct,
  normalizeEchoPct,
  computeEchoMixGains,
  assertAllSpokenCuesSynthesized,
  ensureDramaEchoIrWav,
  applyDramaEchoToWavFile,
  mixAudioGroup,
  ensureCleanBackgroundTrack,
  generateKhmerDubForProject,
  remixKhmerDubBgm,
  generateSingleCueVoice,
  exportDubAudioFile,
  getTtsEnvironmentStatus,
  setupOfflineTtsModel,
  shutdownDemucsWorkers
};
