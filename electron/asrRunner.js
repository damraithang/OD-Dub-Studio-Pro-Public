const { spawn, execFile, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { getFFmpegPath, probeVideo } = require('./ffprobe');
const {
  isQuotaOrRateLimitError,
  isInvalidKeyError,
  resolveGroqKeys,
  runWithGroqKeyRotation
} = require('./groqClient');

const GROQ_STT_MODELS = {
  'groq-whisper-large-v3': 'whisper-large-v3',
  'groq-whisper-large-v3-turbo': 'whisper-large-v3-turbo'
};

const HYBRID_ASR_MODEL_ID = 'groq-local-hybrid';
const HYBRID_GROQ_MODEL_ID = 'groq-whisper-large-v3-turbo';
const HYBRID_LOCAL_MODEL_ID = 'sensevoice-fsmn-vad';
let hybridGroqCooldownUntil = 0;

const ASR_MODELS = [
  {
    id: 'sensevoice-small',
    label: 'SenseVoice-Small (local transcribe)',
    desc: 'Fast multilingual/Chinese ASR by FunAudioLLM'
  },
  {
    id: 'paraformer-zh',
    label: 'Paraformer-zh (local transcribe)',
    desc: 'High-accuracy Mandarin ASR with punctuation & timestamps'
  },
  {
    id: 'fsmn-vad',
    label: 'FSMN_VAD (local)',
    desc: 'Breath-based short speech cutter with accurate timestamps'
  },
  {
    id: 'sensevoice-fsmn-vad',
    label: 'SenseVoice + fsmn_vad',
    desc: 'Recommended: fast VAD segmentation + SenseVoice without missing words'
  },
  {
    id: 'groq-whisper-large-v3',
    label: 'Groq: Whisper Large v3 (Cloud)',
    desc: 'Groq Free API Speech-to-Text (High Accuracy Multilingual/Chinese)'
  },
  {
    id: 'groq-whisper-large-v3-turbo',
    label: 'Groq: Whisper Large v3 Turbo (Cloud)',
    desc: 'Groq Free API Speech-to-Text (Ultra-Fast Cloud Transcription)'
  },
  {
    id: 'groq-local-hybrid',
    label: 'Hybrid: Groq + Local (Auto)',
    desc: 'Parallel Groq Whisper + Local SenseVoice/fsmn_vad with automatic Local fallback'
  }
];

function resolvePythonExecutable(appRoot) {
  const venvPython = path.join(appRoot, '.venv', 'Scripts', 'python.exe');
  if (fs.existsSync(venvPython)) return venvPython;

  const winPython310 = 'C:\\Program Files\\Python310\\python.exe';
  if (fs.existsSync(winPython310)) return winPython310;

  return 'python';
}

function killChildTree(child, forceSync = false) {
  if (!child) return;
  try {
    child.stdin?.end?.();
  } catch {
    // ignore
  }
  try {
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  } catch {
    // ignore
  }
  if (process.platform === 'win32' && child.pid) {
    const args = ['/PID', String(child.pid), '/T', '/F'];
    try {
      if (forceSync) {
        execFileSync('taskkill', args, { windowsHide: true, timeout: 1500, stdio: 'ignore' });
      } else {
        execFile('taskkill', args, { windowsHide: true }, () => {});
      }
    } catch {
      // process may already have exited
    }
  }
}

function runCommandWithLogs(exe, args, onLog, envPatch = {}, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Pipeline cancelled by user'));
      return;
    }

    const child = spawn(exe, args, {
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', ...envPatch }
    });
    let stdout = '';
    let stderr = '';
    let aborted = false;

    const onAbort = () => {
      aborted = true;
      killChildTree(child);
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      stdout += text;
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) onLog?.('info', line.trim());
      }
    });

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderr += text;
      for (const line of text.split(/\r?\n/)) {
        const clean = line.trim();
        if (clean && !clean.startsWith('WARNING:')) {
          onLog?.('info', clean);
        }
      }
    });

    child.on('error', (err) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (aborted || signal?.aborted) {
        reject(new Error('Pipeline cancelled by user'));
        return;
      }
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const cleanErr = stderr.trim();
        const snippet =
          cleanErr.length <= 1600
            ? cleanErr
            : `${cleanErr.slice(0, 800)}\n...\n${cleanErr.slice(-800)}`;
        reject(new Error(`Process exited with code ${code}: ${snippet}`));
      }
    });
  });
}

function inspectCachedModels(appRoot) {
  const modelsRoot = path.join(appRoot, 'models', 'asr');
  const hasDir = (name, extraFiles = []) => {
    const dir = path.join(modelsRoot, name);
    if (!fs.existsSync(dir)) return false;
    try {
      if (fs.readdirSync(dir).some((f) => f.endsWith('.part'))) return false;
    } catch {
      return false;
    }
    const pt = path.join(dir, 'model.pt');
    const baseOk =
      fs.existsSync(path.join(dir, 'config.yaml')) &&
      fs.existsSync(pt) &&
      fs.statSync(pt).size > 100_000;
    if (!baseOk) return false;
    return extraFiles.every((rel) => fs.existsSync(path.join(dir, rel)));
  };

  const hasSenseVoice = hasDir('SenseVoiceSmall', ['tokens.json']);
  const hasParaformer = hasDir('paraformer-zh', ['tokens.json']) && hasDir('ct-punc', ['tokens.json']);
  const hasFsmnVad = hasDir('fsmn-vad');

  return {
    'sensevoice-small': hasSenseVoice,
    'paraformer-zh': hasParaformer,
    'fsmn-vad': hasFsmnVad,
    'sensevoice-fsmn-vad': hasSenseVoice && hasFsmnVad,
    'groq-whisper-large-v3': true,
    'groq-whisper-large-v3-turbo': true,
    'groq-local-hybrid': hasSenseVoice && hasFsmnVad
  };
}

function areAllLocalAsrModelsCached(cachedModels) {
  return Boolean(
    cachedModels?.['sensevoice-small'] &&
      cachedModels?.['paraformer-zh'] &&
      cachedModels?.['fsmn-vad'] &&
      cachedModels?.['sensevoice-fsmn-vad']
  );
}

async function getAsrEnvironmentStatus(appRoot) {
  const pythonExe = resolvePythonExecutable(appRoot);
  const workerScript = path.join(appRoot, 'scripts', 'transcribe_worker.py');
  const cachedModels = inspectCachedModels(appRoot);

  try {
    const res = await runCommandWithLogs(pythonExe, [workerScript, '--mode', 'status']);
    const parsed = JSON.parse(res.stdout.trim());
    return {
      ...parsed,
      pythonExe,
      cachedModels
    };
  } catch (err) {
    return {
      ok: false,
      error: err.message,
      pythonExe,
      cachedModels
    };
  }
}

let _pendingAsrSetupPromise = null;

async function setupAllAsrModels(appRoot, tempDir, onLog) {
  if (_pendingAsrSetupPromise) {
    return _pendingAsrSetupPromise;
  }
  _pendingAsrSetupPromise = (async () => {
    const pythonExe = resolvePythonExecutable(appRoot);
    const workerScript = path.join(appRoot, 'scripts', 'transcribe_worker.py');
    const outJson = path.join(tempDir, 'asr_setup_status.json');
    fs.mkdirSync(tempDir, { recursive: true });

    onLog?.('info', `[ASR Setup] Checking & downloading local models using ${pythonExe}...`);
    await runCommandWithLogs(
      pythonExe,
      [workerScript, '--mode', 'setup', '--out', outJson],
      onLog
    );

    const cachedModels = inspectCachedModels(appRoot);
    onLog?.('success', `[ASR Setup] All 4 local models are ready.`);
    return { ok: areAllLocalAsrModelsCached(cachedModels), cachedModels };
  })().finally(() => {
    _pendingAsrSetupPromise = null;
  });
  return _pendingAsrSetupPromise;
}

async function ensureAsrReadyOnStartup(appRoot, tempDir, onLog) {
  let status = await getAsrEnvironmentStatus(appRoot);
  let installedMissing = false;
  let error = status?.ok ? '' : String(status?.error || 'Local FunASR runtime unavailable');

  if (status?.ok && !areAllLocalAsrModelsCached(status.cachedModels)) {
    try {
      await setupAllAsrModels(appRoot, tempDir, onLog);
      installedMissing = true;
      status = await getAsrEnvironmentStatus(appRoot);
    } catch (err) {
      error = err?.message || 'Failed to download/verify Local FunASR models';
      status = await getAsrEnvironmentStatus(appRoot);
    }
  }

  const localReady = Boolean(status?.ok && areAllLocalAsrModelsCached(status?.cachedModels));
  if (localReady && error && !installedMissing) {
    error = '';
  } else if (!localReady && !error) {
    error = 'One or more Local FunASR models are missing or incomplete.';
  }

  return {
    ok: localReady,
    installedMissing,
    status,
    error
  };
}

const WHISPER_HALLUCINATION_PATTERNS = [
  /请完整转录每一句/,
  /保留标点符号/,
  /以下是中文短剧/,
  /优优独播剧场|優優獨播劇場|优酷独播剧场|優酷獨播劇場/,
  /yoyo\s*television\s*series|television\s*series\s*exclusive/i,
  /^(?:(?:yo\s*)?yo\s*televis\w*|ion\s*series|exclusive|television\s*series)$/i,
  /请不吝点赞|請不吝點讚|不吝点赞|不吝點讚|点赞\s*订阅|點讚\s*訂閱/,
  /转发\s*打赏|轉發\s*打賞|打赏支持|打賞支持/,
  /明镜与点点|明鏡與點點/,
  /字幕由.*(?:提供|制作|製作)|字幕志愿者|字幕志願者|(?:^|\s)(?:中文字幕|双语字幕|雙語字幕|字幕组|字幕組|后期制作|後期製作)(?:\s|$)/,
  /感谢(?:您的|大家)?观看|感謝(?:您的|大家)?觀看|谢谢(?:大家)?观看|謝謝(?:大家)?觀看|欢迎订阅|歡迎訂閱|订阅我的频道|訂閱我的頻道|记得订阅|記得訂閱|点个关注|點個關注/,
  /amara\.org|subtitles\s+by/i
];

function isWhisperHallucinationText(text) {
  const s = String(text || '').trim();
  if (!s) return true;
  const compact = s.replace(/[\s，,。？！?!、：:；;「」『』()（）\[\]"']/g, '');
  if (!compact) return true;
  return WHISPER_HALLUCINATION_PATTERNS.some((re) => re.test(s) || re.test(compact));
}

function isLowConfidenceWhisperSegment(seg) {
  if (!seg || typeof seg !== 'object') return false;
  const noSpeech = Number(seg.no_speech_prob);
  const avgLogProb = Number(seg.avg_logprob);
  if (Number.isFinite(noSpeech) && noSpeech >= 0.88 && (!Number.isFinite(avgLogProb) || avgLogProb < -0.95)) {
    return true;
  }
  return false;
}

async function callGroqWhisperChunk({ apiKey, groqModel, audioFilePath, signal = null }) {
  const audioBuffer = fs.readFileSync(audioFilePath);
  const form = new FormData();
  form.append('file', new Blob([audioBuffer], { type: 'audio/mpeg' }), path.basename(audioFilePath));
  form.append('model', groqModel);
  form.append('language', 'zh');
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'segment');
  form.append('timestamp_granularities[]', 'word');
  form.append('temperature', '0');

  const timeoutSig = AbortSignal.timeout(90000);
  const fetchSig = signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSig]) : timeoutSig;

  const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`
    },
    signal: fetchSig,
    body: form
  });

  const rawText = await response.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    json = null;
  }

  if (!response.ok) {
    const errMsg = json?.error?.message || rawText || `HTTP ${response.status}`;
    const err = new Error(errMsg);
    err.httpStatus = response.status;
    err.isQuota = isQuotaOrRateLimitError(response.status, errMsg);
    err.isInvalidKey = isInvalidKeyError(response.status, errMsg);
    throw err;
  }

  return json || {};
}

function splitLongAsrCue(absStart, absEnd, text, matchedWords = [], offsetSec = 0) {
  const cleanPunct = (s) => String(s || '').replace(/[\s.,!?;:'"()\[\]{}，。？！、：；「」『』]/g, '');
  const cleanedTotal = cleanPunct(text).length;
  const dur = absEnd - absStart;
  if (cleanedTotal < 18 && dur <= 4.8) {
    return [{ start: absStart, end: absEnd, text }];
  }

  // Prefer punctuation clause boundaries if available
  const clauses = String(text || '')
    .split(/(?<=[。？！?!，,；;：:\n])\s*/u)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks = [];
  if (clauses.length >= 2) {
    let cur = '';
    for (const cl of clauses) {
      if (cur && cleanPunct(cur + cl).length > 14) {
        chunks.push(cur.trim());
        cur = cl;
      } else {
        cur = cur ? `${cur}${cl}` : cl;
      }
    }
    if (cur.trim()) chunks.push(cur.trim());
  }

  // Fallback character-balanced split when Whisper omitted punctuation on a long run-on speech segment
  if (chunks.length <= 1) {
    const chars = Array.from(String(text || '').trim());
    const nParts = Math.max(2, Math.ceil(chars.length / 11));
    const perPart = Math.ceil(chars.length / nParts);
    chunks.length = 0;
    for (let i = 0; i < chars.length; i += perPart) {
      const piece = chars.slice(i, i + perPart).join('').trim();
      if (piece) chunks.push(piece);
    }
  }

  if (chunks.length <= 1) {
    return [{ start: absStart, end: absEnd, text }];
  }

  // Check if word-level timestamps cleanly cover >= 60% of the cue duration without collapsing onto one token
  const wordTexts = matchedWords.map((w) => ({
    len: cleanPunct(w.word).length,
    s: offsetSec + (Number(w.start) || 0),
    e: offsetSec + (Number(w.end) || 0)
  }));
  const usableWords =
    wordTexts.length >= chunks.length * 2 &&
    wordTexts.every((w) => w.e - w.s <= 2.2) &&
    wordTexts[wordTexts.length - 1].e - wordTexts[0].s >= dur * 0.6;

  if (usableWords) {
    const out = [];
    let wi = 0;
    let cursorStart = absStart;
    for (let ci = 0; ci < chunks.length; ci++) {
      const piece = chunks[ci];
      const needLen = Math.max(1, cleanPunct(piece).length);
      let got = 0;
      const pieceWords = [];
      while (wi < wordTexts.length && (got < needLen || ci === chunks.length - 1)) {
        pieceWords.push(wordTexts[wi]);
        got += wordTexts[wi].len;
        wi++;
        if (ci < chunks.length - 1 && got >= needLen) break;
      }
      const wStart = pieceWords.length > 0 ? Math.max(cursorStart, pieceWords[0].s) : cursorStart;
      const wEnd =
        ci === chunks.length - 1
          ? Math.max(wStart + 0.35, absEnd)
          : pieceWords.length > 0
            ? Math.max(wStart + 0.35, Math.min(absEnd - 0.35, pieceWords[pieceWords.length - 1].e))
            : Math.min(absEnd, cursorStart + Math.max(0.5, dur / chunks.length));
      out.push({
        start: Number(wStart.toFixed(2)),
        end: Number(wEnd.toFixed(2)),
        text: piece
      });
      cursorStart = wEnd;
    }
    return out;
  }

  // Proportional timing fallback across [absStart, absEnd]
  const weights = chunks.map((c) => Math.max(1, cleanPunct(c).length));
  const totalW = weights.reduce((a, b) => a + b, 0) || 1;
  const out = [];
  let cursor = absStart;
  for (let i = 0; i < chunks.length; i++) {
    const share = (weights[i] / totalW) * dur;
    const end = i === chunks.length - 1 ? absEnd : Number(Math.min(absEnd, cursor + Math.max(0.45, share)).toFixed(2));
    out.push({
      start: Number(cursor.toFixed(2)),
      end: Number(Math.max(cursor + 0.25, end).toFixed(2)),
      text: chunks[i]
    });
    cursor = Math.max(cursor + 0.25, end);
  }
  return out;
}

function alignGroqSegmentsWithWords(segments, words, offsetSec) {
  let wIdx = 0;
  let prevEnd = 0;
  const aligned = [];
  const cleanPunct = (s) => String(s || '').replace(/[\s.,!?;:'"()\[\]{}，。？！、：；「」『』]/g, '');
  const segList = Array.isArray(segments) ? segments : [];
  const wordList = Array.isArray(words) ? words : [];

  for (let sIdx = 0; sIdx < segList.length; sIdx++) {
    const seg = segList[sIdx];
    const text = String(seg.text || '').trim();
    if (!text || isWhisperHallucinationText(text) || isLowConfidenceWhisperSegment(seg)) continue;

    const segRawStart = Number(seg.start) || 0;
    const segRawEnd = Number(seg.end) || segRawStart + 1.5;
    const nextSegStart = sIdx + 1 < segList.length ? Number(segList[sIdx + 1]?.start) : Infinity;

    while (wIdx < wordList.length && (Number(wordList[wIdx].end) || 0) < segRawStart - 0.6) {
      wIdx++;
    }

    const targetLen = cleanPunct(text).length;
    const matched = [];
    let accLen = 0;
    const maxWordStart = Math.min(segRawEnd + 0.45, Number.isFinite(nextSegStart) ? nextSegStart + 0.2 : segRawEnd + 0.45);

    while (wIdx < wordList.length && (accLen < targetLen || matched.length === 0)) {
      const w = wordList[wIdx];
      const ws = Number(w.start) || 0;
      if (ws > maxWordStart) {
        if (matched.length === 0) break;
        break;
      }
      matched.push(w);
      accLen += cleanPunct(w.word).length;
      wIdx++;
    }

    let segStart = segRawStart;
    let segEnd = segRawEnd;

    if (matched.length > 0) {
      const first = matched[0];
      const last = matched[matched.length - 1];
      const fStart = Number(first.start) || 0;
      const fEnd = Number(first.end) || fStart + 0.3;
      const lStart = Number(last.start) || fStart;
      const lEnd = Number(last.end) || lStart + 0.3;

      // Whisper stretches the first token's start back across silence; clamp oversized single-word spans
      // ONLY when remaining duration still covers spoken character rate (~0.16s/char).
      const clampedStart = fEnd - fStart > 0.75 ? Math.max(fStart, fEnd - 0.55) : fStart;
      const clampedEnd = lEnd - lStart > 0.9 ? Math.min(lEnd, lStart + 0.65) : lEnd;
      const minSpeechDur = Math.min(Math.max(0.45, segRawEnd - segRawStart), Math.max(0.45, targetLen * 0.16));

      segEnd = Math.max(segRawStart + 0.25, clampedEnd);
      if (segEnd - clampedStart >= minSpeechDur) {
        segStart = clampedStart;
      } else {
        const recoveredStart = Math.min(fStart, segRawStart);
        segStart = segEnd - recoveredStart >= minSpeechDur ? recoveredStart : segRawStart;
      }
    }

    const absStart = Math.max(prevEnd, Number((offsetSec + segStart).toFixed(2)));
    const absEnd = Math.max(absStart + 0.25, Number((offsetSec + segEnd).toFixed(2)));
    const splitCues = splitLongAsrCue(absStart, absEnd, text, matched, offsetSec);
    for (const c of splitCues) {
      const s = Math.max(prevEnd, c.start);
      const e = Math.max(s + 0.25, c.end);
      prevEnd = e;
      aligned.push({ start: s, end: e, text: c.text });
    }
  }
  return aligned;
}

async function runGroqWhisperTranscript({ video, modelId, tempDir, settings = {}, onLog, onGroqKeyStatus, signal = null }) {
  if (signal?.aborted) {
    throw new Error('Pipeline cancelled by user');
  }
  const groqModel = GROQ_STT_MODELS[modelId];
  const keys = resolveGroqKeys(settings);
  if (keys.length === 0) {
    throw new Error('No Groq API Key configured. Please add your free Groq API Key in "កំណត់ Model".');
  }

  const workDir = path.join(tempDir, `asr_${video.id}`);
  fs.mkdirSync(workDir, { recursive: true });
  const mp3Path = path.join(workDir, 'audio_16k_mono.mp3');
  const ffmpeg = getFFmpegPath();

  const cleanVocalsWav = path.join(tempDir, `sep_${video.id}`, 'vocals_16k.wav');
  const audioInput = fs.existsSync(cleanVocalsWav) && fs.statSync(cleanVocalsWav).size > 1024
    ? cleanVocalsWav
    : video.filePath;
  const usingCleanVocals = audioInput === cleanVocalsWav;

  onLog?.('command', `[Groq STT] Extracting ${usingCleanVocals ? 'clean vocals' : '16kHz mono'} MP3 -> "${mp3Path}"`);
  await runCommandWithLogs(
    ffmpeg,
    [
      '-y', '-i', audioInput, '-vn',
      ...(usingCleanVocals ? [] : ['-af', 'highpass=f=85']),
      '-ac', '1', '-ar', '16000', '-b:a', '48k', mp3Path
    ],
    null,
    {},
    signal
  );

  if (!fs.existsSync(mp3Path)) {
    throw new Error('Failed to extract audio MP3 for Groq Whisper.');
  }

  const maxChunkBytes = 23 * 1024 * 1024;
  const stat = fs.statSync(mp3Path);
  let chunkPaths = [mp3Path];

  if (stat.size > maxChunkBytes) {
    const segDir = path.join(workDir, 'groq_chunks');
    fs.rmSync(segDir, { recursive: true, force: true });
    fs.mkdirSync(segDir, { recursive: true });
    const pattern = path.join(segDir, 'part_%03d.mp3');
    onLog?.('info', `[Groq STT] Audio exceeds 23 MB (${(stat.size / (1024 * 1024)).toFixed(1)} MB) — splitting cleanly...`);
    await runCommandWithLogs(
      ffmpeg,
      ['-y', '-i', mp3Path, '-f', 'segment', '-segment_time', '2400', '-c', 'copy', pattern],
      null,
      {},
      signal
    );
    chunkPaths = fs
      .readdirSync(segDir)
      .filter((f) => f.endsWith('.mp3'))
      .sort()
      .map((f) => path.join(segDir, f));
  }

  let activeKeyIdx = Math.max(0, Math.min(keys.length - 1, Number(settings.activeGroqKeyIndex) || 0));
  let offsetSec = 0;
  const cues = [];
  const baseStamp = Date.now();

  for (let cIdx = 0; cIdx < chunkPaths.length; cIdx++) {
    if (signal?.aborted) {
      throw new Error('Pipeline cancelled by user');
    }
    const chunkPath = chunkPaths[cIdx];
    const meta = await probeVideo(chunkPath);
    const chunkDur = Number(meta?.duration) || 0;

    const rotated = await runWithGroqKeyRotation(
      {
        keys,
        activeKeyIndex: activeKeyIdx,
        tag: `Groq STT (${groqModel})`,
        onLog,
        onKeyStatus: onGroqKeyStatus
      },
      async (apiKey, _idx, keyLabel) => {
        if (signal?.aborted) {
          throw new Error('Pipeline cancelled by user');
        }
        onLog?.(
          'info',
          `[Groq STT] Transcribing ${chunkPaths.length > 1 ? `part ${cIdx + 1}/${chunkPaths.length} ` : ''}with ${keyLabel} (${groqModel})...`
        );
        return callGroqWhisperChunk({ apiKey, groqModel, audioFilePath: chunkPath, signal });
      }
    );

    activeKeyIdx = rotated.activeKeyIndex;
    const payload = rotated.result;
    const segments = Array.isArray(payload.segments) ? payload.segments : [];
    const words = Array.isArray(payload.words) ? payload.words : [];

    if (segments.length > 0) {
      const synced = alignGroqSegmentsWithWords(segments, words, offsetSec);
      for (const item of synced) {
        cues.push({
          id: `asr_${baseStamp}_${cues.length}`,
          start: item.start,
          end: item.end,
          text: item.text,
          kmText: ''
        });
      }
    } else if (String(payload.text || '').trim() && !isWhisperHallucinationText(payload.text)) {
      const start = Number(offsetSec.toFixed(2));
      const end = Number(Math.max(start + 1.0, offsetSec + (chunkDur || 5)).toFixed(2));
      cues.push({
        id: `asr_${baseStamp}_${cues.length}`,
        start,
        end,
        text: String(payload.text).trim(),
        kmText: ''
      });
    }

    offsetSec += chunkDur;
  }

  onLog?.('success', `[Groq STT] Model "${groqModel}" generated ${cues.length} subtitle cues.`);
  return {
    model: modelId,
    device: 'groq-cloud',
    activeGroqKeyIndex: activeKeyIdx,
    cues
  };
}

class PersistentAsrWorker {
  constructor({ appRoot, device = 'cuda', defaultModel = 'sensevoice-fsmn-vad', idleTimeoutMs = 90000 }) {
    this.appRoot = appRoot;
    this.device = device;
    this.defaultModel = defaultModel;
    this.idleTimeoutMs = idleTimeoutMs;
    this.proc = null;
    this.ready = false;
    this.busy = false;
    this.hasCuda = false;
    this.resolvedDevice = device;
    this.reqSeq = 0;
    this.buffer = '';
    this.pending = new Map();
    this.startPromise = null;
    this.idleTimer = null;
    this.activeOnLog = null;
  }

  refreshIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (!this.busy && this.idleTimeoutMs > 0) {
      this.idleTimer = setTimeout(() => {
        if (!this.busy && this.pending.size === 0) {
          this.stop();
        }
      }, this.idleTimeoutMs);
      this.idleTimer.unref?.();
    }
  }

  async start() {
    if (this.ready && this.proc && !this.proc.killed) return;
    if (this.startPromise) return this.startPromise;

    const pythonExe = resolvePythonExecutable(this.appRoot);
    const workerScript = path.join(this.appRoot, 'scripts', 'transcribe_worker.py');

    this.startPromise = new Promise((resolve, reject) => {
      const child = spawn(
        pythonExe,
        [workerScript, '--mode', 'transcribe', '--model', this.defaultModel, '--device', this.device, '--serve'],
        {
          windowsHide: true,
          env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
        }
      );

      this.proc = child;
      this.ready = false;
      this.buffer = '';
      let settled = false;

      const finishStartErr = (err) => {
        if (!settled) {
          settled = true;
          this.startPromise = null;
          reject(err);
        }
      };

      const startupTimer = setTimeout(() => {
        finishStartErr(new Error(`ASR worker (${this.device}) startup timed out after 120s`));
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
      }, 120000);

      child.stdout.on('data', (chunk) => {
        this.buffer += chunk.toString();
        let nl = this.buffer.indexOf('\n');
        while (nl >= 0) {
          const line = this.buffer.slice(0, nl).trim();
          this.buffer = this.buffer.slice(nl + 1);
          nl = this.buffer.indexOf('\n');
          if (!line) continue;

          let parsed = null;
          if (line.startsWith('{')) {
            try {
              parsed = JSON.parse(line);
            } catch {
              parsed = null;
            }
          }

          if (parsed && parsed.ready) {
            this.ready = true;
            this.hasCuda = Boolean(parsed.cuda);
            this.resolvedDevice = parsed.device || this.device;
            clearTimeout(startupTimer);
            if (!settled) {
              settled = true;
              resolve();
            }
            continue;
          }

          if (parsed && parsed.id !== undefined && parsed.id !== null) {
            const waiter = this.pending.get(parsed.id);
            if (waiter) {
              this.pending.delete(parsed.id);
              clearTimeout(waiter.timer);
              if (parsed.ok) waiter.resolve(parsed);
              else waiter.reject(new Error(parsed.error || 'ASR worker job failed'));
            }
            continue;
          }

          this.activeOnLog?.('info', line);
        }
      });

      child.stderr.on('data', (chunk) => {
        const text = chunk.toString();
        for (const line of text.split(/\r?\n/)) {
          const clean = line.trim();
          if (clean && !clean.startsWith('WARNING:')) {
            this.activeOnLog?.('info', clean);
          }
        }
      });

      child.on('error', (err) => {
        clearTimeout(startupTimer);
        this.cleanupAfterExit(err);
        finishStartErr(err);
      });

      child.on('close', (code) => {
        clearTimeout(startupTimer);
        const err = new Error(`ASR worker (${this.device}) exited unexpectedly (code ${code})`);
        this.cleanupAfterExit(err);
        finishStartErr(err);
      });
    });

    return this.startPromise;
  }

  cleanupAfterExit(err) {
    this.ready = false;
    this.proc = null;
    this.startPromise = null;
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    for (const [, waiter] of this.pending.entries()) {
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
    this.pending.clear();
  }

  async runJob({ audioPath, modelId, outJson, onLog, signal, timeoutMs = 45 * 60 * 1000 }) {
    if (signal?.aborted) throw new Error('Pipeline cancelled by user');
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }

    await this.start();
    if (!this.proc || !this.proc.stdin || this.proc.stdin.destroyed) {
      throw new Error(`ASR worker (${this.device}) stdin is unavailable`);
    }

    this.activeOnLog = onLog || null;
    const id = ++this.reqSeq;

    try {
      return await new Promise((resolve, reject) => {
        let onAbort = null;
        const cleanup = () => {
          if (signal && onAbort) {
            signal.removeEventListener('abort', onAbort);
          }
        };

        const timer = setTimeout(() => {
          this.pending.delete(id);
          cleanup();
          this.stop();
          reject(new Error(`ASR worker (${this.device}) timed out after ${Math.round(timeoutMs / 1000)}s`));
        }, timeoutMs);

        onAbort = () => {
          this.pending.delete(id);
          clearTimeout(timer);
          cleanup();
          this.stop();
          reject(new Error('Pipeline cancelled by user'));
        };
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }

        this.pending.set(id, {
          resolve: (val) => {
            cleanup();
            resolve(val);
          },
          reject: (err) => {
            cleanup();
            reject(err);
          },
          timer
        });

        const payload = {
          id,
          audio: audioPath,
          model: modelId,
          out: outJson
        };
        this.proc.stdin.write(`${JSON.stringify(payload)}\n`);
      });
    } finally {
      this.activeOnLog = null;
      this.refreshIdleTimer();
    }
  }

  stop() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.proc && !this.proc.killed) {
      killChildTree(this.proc);
    }
    this.cleanupAfterExit(new Error('ASR worker stopped'));
  }
}

const asrPool = {
  appRoot: null,
  gpuWorker: null,
  cpuWorkers: [],
  gpuHasCuda: null,
  waiters: []
};

function getTargetCpuAsrCount(hasCuda) {
  const cpus = os.cpus().length;
  if (hasCuda === false) {
    return cpus >= 48 ? 4 : (cpus >= 32 ? 3 : (cpus >= 16 ? 2 : 1));
  }
  return cpus >= 48 ? 3 : (cpus >= 32 ? 2 : (cpus >= 16 ? 1 : 0));
}

function tryReserveAsrWorker(appRoot, defaultModel) {
  if (asrPool.appRoot && asrPool.appRoot !== appRoot) {
    shutdownAsrWorkers();
  }
  asrPool.appRoot = appRoot;

  if (asrPool.gpuHasCuda !== false) {
    if (!asrPool.gpuWorker) {
      asrPool.gpuWorker = new PersistentAsrWorker({
        appRoot,
        device: 'cuda',
        defaultModel
      });
    }
    if (!asrPool.gpuWorker.busy) {
      asrPool.gpuWorker.busy = true;
      return asrPool.gpuWorker;
    }
  }

  const maxCpu = getTargetCpuAsrCount(asrPool.gpuHasCuda);
  for (let i = 0; i < maxCpu; i++) {
    if (!asrPool.cpuWorkers[i]) {
      asrPool.cpuWorkers[i] = new PersistentAsrWorker({
        appRoot,
        device: 'cpu',
        defaultModel
      });
    }
    if (!asrPool.cpuWorkers[i].busy) {
      asrPool.cpuWorkers[i].busy = true;
      return asrPool.cpuWorkers[i];
    }
  }

  return null;
}

function drainAsrWaiters() {
  while (asrPool.waiters.length > 0) {
    const next = asrPool.waiters[0];
    const worker = tryReserveAsrWorker(next.appRoot, next.defaultModel);
    if (!worker) break;
    asrPool.waiters.shift();
    if (next.onAbort && next.signal) {
      next.signal.removeEventListener('abort', next.onAbort);
    }
    next.resolve(worker);
  }
}

async function acquireAsrWorker(appRoot, defaultModel, signal) {
  if (signal?.aborted) throw new Error('Pipeline cancelled by user');
  const direct = tryReserveAsrWorker(appRoot, defaultModel);
  if (direct) return direct;

  return new Promise((resolve, reject) => {
    const entry = { appRoot, defaultModel, signal, resolve, reject, onAbort: null };
    if (signal) {
      entry.onAbort = () => {
        const idx = asrPool.waiters.indexOf(entry);
        if (idx >= 0) asrPool.waiters.splice(idx, 1);
        reject(new Error('Pipeline cancelled by user'));
      };
      signal.addEventListener('abort', entry.onAbort, { once: true });
    }
    asrPool.waiters.push(entry);
  });
}

async function runPersistentAsr({ appRoot, audioPath, modelId, outJson, onLog, signal }) {
  const worker = await acquireAsrWorker(appRoot, modelId, signal);
  try {
    if (worker === asrPool.gpuWorker && !worker.ready) {
      await worker.start();
      asrPool.gpuHasCuda = worker.hasCuda;
      if (worker.hasCuda) {
        drainAsrWaiters();
      }
    }
    onLog?.('info', `[Transcript] Running persistent FunASR (${worker.resolvedDevice || worker.device}) for "${modelId}"...`);
    return await worker.runJob({ audioPath, modelId, outJson, onLog, signal });
  } finally {
    worker.busy = false;
    drainAsrWaiters();
  }
}

function shutdownAsrWorkers() {
  for (const w of [asrPool.gpuWorker, ...asrPool.cpuWorkers]) {
    if (w) {
      try {
        w.stop();
      } catch {
        // ignore
      }
    }
  }
  asrPool.gpuWorker = null;
  asrPool.cpuWorkers = [];
  asrPool.gpuHasCuda = null;
  while (asrPool.waiters.length > 0) {
    const w = asrPool.waiters.shift();
    w.reject?.(new Error('ASR worker pool shut down'));
  }
}

async function runLocalFunAsr({
  appRoot,
  video,
  modelId = HYBRID_LOCAL_MODEL_ID,
  tempDir,
  onLog,
  signal = null
}) {
  const workDir = path.join(tempDir, `asr_${video.id}`);
  fs.mkdirSync(workDir, { recursive: true });

  let wavPath = path.join(workDir, 'audio_16k_mono.wav');
  const outJson = path.join(workDir, `transcript_${modelId}.json`);
  const ffmpeg = getFFmpegPath();
  const pythonExe = resolvePythonExecutable(appRoot);
  const workerScript = path.join(appRoot, 'scripts', 'transcribe_worker.py');
  const cleanVocalsWav = path.join(tempDir, `sep_${video.id}`, 'vocals_16k.wav');
  const hasCleanVocals = fs.existsSync(cleanVocalsWav) && fs.statSync(cleanVocalsWav).size > 1024;

  if (hasCleanVocals) {
    wavPath = cleanVocalsWav;
    onLog?.('info', `[Transcript] Reusing 16kHz isolated vocals directly -> "${wavPath}"`);
  } else {
    onLog?.('command', `[Transcript] Extracting 16kHz mono audio -> "${wavPath}"`);
    await runCommandWithLogs(
      ffmpeg,
      ['-y', '-i', video.filePath, '-vn', '-acodec', 'pcm_s16le', '-ar', '16000', '-ac', '1', wavPath],
      null,
      {},
      signal
    );
  }

  try {
    await runPersistentAsr({
      appRoot,
      audioPath: wavPath,
      modelId,
      outJson,
      onLog,
      signal
    });
  } catch (serveErr) {
    if (signal?.aborted || String(serveErr?.message || '').includes('cancelled')) {
      throw serveErr;
    }
    onLog?.('warn', `[Transcript] Persistent ASR fallback to one-shot: ${serveErr.message}`);
    await runCommandWithLogs(
      pythonExe,
      [workerScript, '--mode', 'transcribe', '--audio', wavPath, '--model', modelId, '--out', outJson],
      onLog,
      {},
      signal
    );
  }

  if (!fs.existsSync(outJson)) {
    throw new Error('ASR worker completed without generating output JSON');
  }

  const parsed = JSON.parse(fs.readFileSync(outJson, 'utf8'));
  const cues = (parsed.cues || [])
    .filter((cue) => {
      const txt = String(cue?.text || '').trim();
      return txt && !isWhisperHallucinationText(txt);
    })
    .map((cue, idx) => ({
      id: `asr_${Date.now()}_${idx}`,
      start: Number(cue.start) || 0,
      end: Number(cue.end) || (Number(cue.start) || 0) + 1.5,
      text: String(cue.text || '').trim(),
      kmText: ''
    }));

  onLog?.('success', `[Transcript] Model "${modelId}" generated ${cues.length} subtitle cues (device: ${parsed.device}).`);
  return {
    model: parsed.model,
    device: parsed.device,
    cues
  };
}

async function runHybridGroqLocalTranscript({
  appRoot,
  video,
  tempDir,
  settings = {},
  onLog,
  onGroqKeyStatus,
  signal = null,
  preferBackend = 'auto',
  localWrapper = (fn) => fn()
}) {
  const groqKeys = resolveGroqKeys(settings);
  const runLocal = () =>
    localWrapper(() =>
      runLocalFunAsr({
        appRoot,
        video,
        modelId: HYBRID_LOCAL_MODEL_ID,
        tempDir,
        onLog,
        signal
      })
    );

  const now = Date.now();
  const skipGroq =
    preferBackend === 'local' ||
    groqKeys.length === 0 ||
    (preferBackend !== 'groq' && now < hybridGroqCooldownUntil);

  if (skipGroq) {
    if (groqKeys.length === 0) {
      onLog?.('info', `[Hybrid ASR] No Groq API Key configured — running Local "${HYBRID_LOCAL_MODEL_ID}" directly.`);
    } else if (preferBackend === 'local') {
      onLog?.('info', `[Hybrid ASR] Balancing "${video.name}" -> Local "${HYBRID_LOCAL_MODEL_ID}"...`);
    } else {
      const waitSec = Math.max(1, Math.ceil((hybridGroqCooldownUntil - now) / 1000));
      onLog?.('info', `[Hybrid ASR] Groq STT cooling (${waitSec}s) — running Local "${HYBRID_LOCAL_MODEL_ID}" directly.`);
    }
    return runLocal();
  }

  try {
    onLog?.('info', `[Hybrid ASR] Running "${video.name}" via Groq Cloud (${HYBRID_GROQ_MODEL_ID}) with Local fallback ready...`);
    return await runGroqWhisperTranscript({
      video,
      modelId: HYBRID_GROQ_MODEL_ID,
      tempDir,
      settings,
      onLog,
      onGroqKeyStatus,
      signal
    });
  } catch (groqErr) {
    if (signal?.aborted || String(groqErr?.message || '').toLowerCase().includes('cancelled')) {
      throw groqErr;
    }
    hybridGroqCooldownUntil = Date.now() + 45_000;
    onLog?.(
      'warn',
      `[Hybrid ASR] Groq STT unavailable (${groqErr.message}); auto-falling back to Local "${HYBRID_LOCAL_MODEL_ID}"...`
    );
    return runLocal();
  }
}

async function runLocalTranscript({
  appRoot,
  video,
  modelId = 'sensevoice-fsmn-vad',
  tempDir,
  settings = {},
  onLog,
  onGroqKeyStatus,
  signal = null,
  preferBackend = 'auto',
  localWrapper = (fn) => fn()
}) {
  if (modelId === HYBRID_ASR_MODEL_ID) {
    return runHybridGroqLocalTranscript({
      appRoot,
      video,
      tempDir,
      settings,
      onLog,
      onGroqKeyStatus,
      signal,
      preferBackend,
      localWrapper
    });
  }
  if (GROQ_STT_MODELS[modelId]) {
    return runGroqWhisperTranscript({
      video,
      modelId,
      tempDir,
      settings,
      onLog,
      onGroqKeyStatus,
      signal
    });
  }
  return localWrapper(() =>
    runLocalFunAsr({
      appRoot,
      video,
      modelId,
      tempDir,
      onLog,
      signal
    })
  );
}

function formatSrtTimestamp(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function buildSrtText(cues, mode = 'bilingual') {
  const blocks = [];
  (cues || []).forEach((cue, idx) => {
    const startStr = formatSrtTimestamp(cue.start);
    const endStr = formatSrtTimestamp(Math.max(cue.start + 0.1, cue.end));
    let content = '';
    if (mode === 'km') {
      content = cue.kmText?.trim() || cue.text?.trim() || '';
    } else if (mode === 'cn') {
      content = cue.text?.trim() || '';
    } else {
      content = cue.kmText?.trim() || cue.text?.trim() || '';
    }
    if (!content) return;
    blocks.push(`${idx + 1}\n${startStr} --> ${endStr}\n${content}`);
  });
  return blocks.join('\n\n') + '\n';
}

module.exports = {
  ASR_MODELS,
  GROQ_STT_MODELS,
  HYBRID_ASR_MODEL_ID,
  HYBRID_GROQ_MODEL_ID,
  HYBRID_LOCAL_MODEL_ID,
  resolvePythonExecutable,
  runCommandWithLogs,
  inspectCachedModels,
  areAllLocalAsrModelsCached,
  getAsrEnvironmentStatus,
  setupAllAsrModels,
  ensureAsrReadyOnStartup,
  callGroqWhisperChunk,
  isWhisperHallucinationText,
  alignGroqSegmentsWithWords,
  runGroqWhisperTranscript,
  runLocalTranscript,
  shutdownAsrWorkers,
  killChildTree,
  buildSrtText
};
