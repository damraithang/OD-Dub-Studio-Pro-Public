const fs = require('fs');
const path = require('path');
const { resolvePythonExecutable, runCommandWithLogs } = require('./asrRunner');
const {
  isQuotaOrRateLimitError,
  isInvalidKeyError,
  isModelUnavailableError,
  normalizeGroqChatModel,
  maskKeySuffix,
  dedupeKeyList,
  resolveGroqKeys,
  fetchAvailableGroqChatModels,
  runWithGroqKeyRotation
} = require('./groqClient');

function resolveGeminiKeys(settings = {}) {
  return dedupeKeyList(settings.geminiKeys, settings.activeGeminiKeyIndex).keys;
}
const {
  normalizeSpeakerGender,
  detectLexicalGenderHint,
  formatVoiceHint,
  detectAudioGendersForCues
} = require('./genderDetector');
const { extractBatchSubtitleBoards } = require('./visionSubtitles');

const DRAMA_PHRASE_MAP = [
  ['你好', 'សួស្តី'],
  ['谢谢', 'អរគុណ'],
  ['对不起', 'សុំទោស'],
  ['没关系', 'មិនអីទេ'],
  ['我爱你', 'បងស្រឡាញ់អូន'],
  ['我喜欢你', 'ខ្ញុំចូលចិត្តអ្នក'],
  ['不要走', 'កុំទៅអី'],
  ['快点', 'ឆាប់ឡើង'],
  ['小心', 'ប្រយ័ត្ន'],
  ['怎么了', 'មានរឿងអ្វីមែនទេ?'],
  ['为什么', 'ហេតុអ្វី'],
  ['真的吗', 'ពិតមែនឬ?'],
  ['相信我', 'ជឿខ្ញុំទៅ'],
  ['救命', 'ជួយផង'],
  ['回家', 'ត្រឡប់ទៅផ្ទះ'],
  ['知道', 'ដឹង'],
  ['不知道', 'មិនដឹងទេ']
];

const FALLBACK_DRAMA_LINES_KM = [
  'តើអ្នកគិតថាខ្ញុំមិនដឹងរឿងទាំងអស់នេះមែនទេ?',
  'សូមជឿជាក់លើខ្ញុំម្តងទៀត ខ្ញុំនឹងមិនធ្វើឱ្យអ្នកខកចិត្តឡើយ។',
  'ពេលវេលាមិនរង់ចាំនរណាម្នាក់ទេ យើងត្រូវតែសម្រេចចិត្តឥឡូវនេះ។'
];

const SYSTEM_TRANSLATION_PROMPT =
  'You are a professional Chinese-to-Khmer short-drama subtitle translator. ' +
  'Translate each item into natural, idiomatic, spoken Khmer suitable for Chinese drama dubbing/subtitles. ' +
  'CRITICAL CONTEXT RULES: ' +
  '1) Adjacent cues are often split fragments of one sentence—use neighboring cues for context while keeping each line aligned to its own index! ' +
  '2) Understand Chinese internet/drama slang & ASR homophones naturally (never translate literally): ' +
  'colloquial exclamations -> (អូហូ!/យីស!/ចុម!), slang praise -> awesome/amazing (ពូកែមែន!/អស្ចារ្យមែន!), ' +
  '腿粗/抱大腿 -> powerful backing/connections (ខ្នងក្រាស់/មានខ្នងធំ/តោងខ្នង), 误闯天家 -> stumbled into powerful/elite circles, 呸呸呸 -> self-correction (ទេៗៗ), ' +
  '心脏没那么大 -> I dare not/do not have the guts (មិនហ៊ានដល់ថ្នាក់ហ្នឹងទេ), 一口唾沫一个钉 -> a person of my word (និយាយម៉ាត់ណាម៉ាត់ហ្នឹង). ' +
  '3) Detect speaker gender ("Male" or "Female") using BOTH Chinese dialogue context (names, pronouns, relationships, timestamp spans "t", continuous multi-cue sentences/lists by one speaker) AND acoustic voice clues ("spk" cluster ID of the same voice timbre, "voice" F0 pitch/clarity note). In Chinese dramas/donghua, young male leads often speak emotionally at 160-215Hz ("Overlap"); do NOT mislabel an expressive male monologue as Female. Keep speaker gender consistent across continuous sentences/turns and same "spk" cluster, trusting "Clear Female"/"Clear Male" only when consistent with context. Match spoken Khmer pronouns/particles naturally—NEVER place ចាស/បាទ after "។" or "?". ' +
  '4) CRITICAL SCRIPT RULE: Write "km" 100% in pure Khmer script (អក្សរខ្មែរ), standard punctuation, and numbers ONLY—no Chinese, English, Devanagari, Georgian, Thai, Lao, Cyrillic, Japanese/Chinese comma "、", or unnecessary zero-width spaces. ' +
  '5) For punctuation-only items like "。", return "。". ' +
  'Return ONLY valid JSON: an array of objects [{"i": number, "gender": "Male"|"Female", "km": string}] (or {"items": [...]}) matching every input index.';

const VISION_HARDSUB_ADDENDUM =
  ' VISION HARDSUB VERIFICATION: Attached is a storyboard image with cropped strips strictly from user-selected screen regions labeled [0]..[N-1] matching input cue index "i". ' +
  'When text is visible in strip [i], use it alongside "text" to fix character/homophone errors and speaker identity from visual context. ' +
  'CRITICAL ALIGNMENT RULE: Do NOT duplicate a full screen subtitle across two adjacent indices—keep each "km" strictly aligned to index "i". ' +
  'Include corrected source text in "zh" when applicable: [{"i": number, "zh": string, "gender": "Male"|"Female", "km": string}].';

const SPEAKER_CLASSIFY_PROMPT =
  'You are an expert Chinese drama & donghua dialogue analyst. Identify the TRUE speaker gender ("Male" or "Female") for EVERY subtitle line index. ' +
  'CRITICAL RULES: ' +
  '1) Use the full Chinese story dialogue flow, 1st-person self-references (我是皇子/本王/本官/老子/本少爷 -> Male; 妾身/奴婢/本宫/小女子/臣妾 -> Female), relationships, and timestamp gaps "t" to tell who is speaking each line. ' +
  '2) Adjacent lines with tiny gaps continuing one thought belong to the SAME speaker—never flip Male<->Female mid-sentence or mid-monologue! ' +
  '3) Acoustic "spk" clusters and "voice" hints are helper clues: in Chinese dramas/donghua, young or excited men often reach 165-215Hz ("Overlap"), so prioritize dialogue identity & speaker turn continuity over pitch alone. ' +
  'Return ONLY a valid JSON array [{"i": number, "gender": "Male"|"Female"}] matching every input index.';

const FOREIGN_SCRIPT_REGEX =
  /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af\u0900-\u097f\u10a0-\u10ff\u0e00-\u0eff\u0400-\u04ff\u0600-\u06ff]|[A-Za-z]{2,}/;

const FOREIGN_SCRIPT_STRIP_GLOBAL =
  /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af\u0900-\u097f\u10a0-\u10ff\u0e00-\u0eff\u0400-\u04ff\u0600-\u06ff]+/g;

function containsChinese(text) {
  return /[\u4e00-\u9fff]/.test(String(text || ''));
}

function containsKhmer(text) {
  return /[\u1780-\u17b3\u17e0-\u17e9]/.test(String(text || ''));
}

function hasForeignScriptLeak(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return FOREIGN_SCRIPT_REGEX.test(s);
}

function hasRepetitionLoop(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return /(\S+)(?:\s+\1){4,}/u.test(s) || /([^\s។?!.,]{1,6})\1{5,}/u.test(s);
}

function sanitizeKhmerText(text) {
  return String(text || '')
    .replace(/\u200b/g, '')
    .replace(/\u3001/g, ', ')
    .replace(FOREIGN_SCRIPT_STRIP_GLOBAL, ' ')
    .replace(/(\S+)(?:\s+\1){3,}/gu, '$1')
    .replace(/([^\s។?!.,]{1,6})\1{4,}/gu, '$1')
    .replace(/([!?])\s*,+/g, '$1')
    .replace(/\s+([។៕?!,.:;])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function shouldSkipCueTranslation(text) {
  const s = String(text || '').trim();
  if (!s) return true;
  const withoutPunct = s.replace(/[\s\d.,!?;:'"()\[\]{}\-_/\\~@#$%^&*+=<>|。，！？；：「」『』（）【】…—·។៕៖ៗ៘៙៚]+/g, '');
  if (withoutPunct.length === 0) return true;
  if (containsKhmer(s) && !containsChinese(s)) return true;
  return false;
}

function decodeHtmlEntities(text) {
  return String(text || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)));
}

function localTranslateCnToKm(text, index = 0) {
  const source = String(text || '').trim();
  if (!source) return '';
  if (!containsChinese(source)) return source;

  let working = source;
  let replacedCount = 0;
  const sorted = [...DRAMA_PHRASE_MAP].sort((a, b) => b[0].length - a[0].length);
  for (const [cn, km] of sorted) {
    if (working.includes(cn)) {
      working = working.split(cn).join(` ${km} `);
      replacedCount++;
    }
  }
  if (replacedCount > 0 && !containsChinese(working)) {
    return working.replace(/\s+/g, ' ').trim();
  }
  if (replacedCount > 0) {
    const cleanedKm = working.replace(/[\u4e00-\u9fff]+/g, '').replace(/\s+/g, ' ').trim();
    if (cleanedKm) return `${cleanedKm} (${source})`;
  }
  return FALLBACK_DRAMA_LINES_KM[index % FALLBACK_DRAMA_LINES_KM.length];
}

function isQuotaOrRateLimitErrorLocal(status, message = '') {
  return isQuotaOrRateLimitError(status, message);
}

function isInvalidKeyErrorLocal(status, message = '') {
  return isInvalidKeyError(status, message);
}

function isNonJsonFormatError(err) {
  return Boolean(err?.isNonJson || /non-json|empty response|incomplete translation/i.test(String(err?.message || '')));
}

function assertBatchCompleteness(items, resultMap, genderOnly = false) {
  if (!Array.isArray(items) || items.length === 0) return;
  let expectedCount = 0;
  let missingCount = 0;
  for (let idx = 0; idx < items.length; idx++) {
    if (shouldSkipCueTranslation(items[idx]?.text)) continue;
    expectedCount += 1;
    const entry = resultMap.get(idx);
    if (genderOnly) {
      if (!normalizeSpeakerGender(entry?.gender)) missingCount += 1;
    } else {
      const kmVal = String(entry?.km || '').trim();
      if (!kmVal || !containsKhmer(kmVal)) missingCount += 1;
    }
  }
  if (expectedCount === 0) return;
  const tooManyMissing = genderOnly
    ? (expectedCount >= 4 && missingCount >= Math.max(3, Math.ceil(expectedCount * 0.25)))
    : (
        missingCount === expectedCount ||
        (expectedCount <= 3 ? missingCount >= 2 : missingCount >= Math.max(2, Math.ceil(expectedCount * 0.15)))
      );
  if (tooManyMissing) {
    const err = new Error(
      `AI translator returned incomplete ${genderOnly ? 'speaker labels' : 'translation'} (${expectedCount - missingCount}/${expectedCount} lines)`
    );
    err.isNonJson = true;
    err.isIncomplete = true;
    throw err;
  }
}

async function repairBadTranslationIndices({ output, rawOutputs = null, badIndices = [], repairBatchFn, tag = 'Translate Guard', onLog }) {
  if (!Array.isArray(badIndices) || badIndices.length === 0) return;
  onLog?.('warn', `[${tag}] Re-translating ${badIndices.length} missing/invalid line(s) into pure Khmer...`);
  const chunkLimit = 15;
  for (let start = 0; start < badIndices.length; start += chunkLimit) {
    const sliceIndices = badIndices.slice(start, start + chunkLimit);
    const retryBatch = sliceIndices.map((idx) => output[idx]);
    try {
      const repairedLines = await repairBatchFn(retryBatch, sliceIndices);
      sliceIndices.forEach((origIdx, j) => {
        const repairedRow = repairedLines?.[j];
        const km = String(repairedRow?.kmText || '').trim();
        if (km && containsKhmer(km)) {
          output[origIdx] = {
            ...output[origIdx],
            kmText: km,
            speakerGender: resolveCueGender(
              output[origIdx],
              repairedRow.speakerGender || output[origIdx].speakerGender
            )
          };
          if (Array.isArray(rawOutputs)) {
            rawOutputs[origIdx] = km;
          }
        }
      });
    } catch (err) {
      onLog?.('warn', `[${tag}] Repair chunk (${sliceIndices.length} lines) failed: ${err.message}`);
    }
  }
}

function extractBalancedCandidates(cleaned) {
  const candidates = [cleaned, cleaned.replace(/,\s*([\]}])/g, '$1')];
  const patterns = [
    /\[\s*\{[\s\S]*\}\s*\]/,
    /\{\s*"items"\s*:\s*\[[\s\S]*\]\s*\}/,
    /\[[\s\S]*\]/,
    /\{[\s\S]*\}/
  ];
  for (const pat of patterns) {
    const m = cleaned.match(pat);
    if (m && m[0]) {
      candidates.push(m[0]);
      candidates.push(m[0].replace(/,\s*([\]}])/g, '$1'));
    }
  }
  return candidates;
}

function recoverObjectsFromMalformedJson(cleaned, allowGenderOnly = false) {
  const rows = [];
  const objRegex = /\{[^{}]*"i"\s*:\s*\d+[^{}]*\}/g;
  let match;
  while ((match = objRegex.exec(cleaned)) !== null) {
    try {
      const obj = JSON.parse(match[0].replace(/,\s*\}/g, '}'));
      if (
        typeof obj?.i === 'number' &&
        (typeof obj?.km === 'string' || (allowGenderOnly && typeof obj?.gender === 'string'))
      ) {
        rows.push(obj);
      }
    } catch {
      const idxM = match[0].match(/"i"\s*:\s*(\d+)/);
      const kmM = match[0].match(/"km"\s*:\s*"((?:[^"\\]|\\.)*)"/);
      const gM = match[0].match(/"gender"\s*:\s*"([^"]*)"/);
      if (idxM && (kmM || (allowGenderOnly && gM))) {
        try {
          rows.push({
            i: Number(idxM[1]),
            km: kmM ? JSON.parse(`"${kmM[1]}"`) : '',
            gender: gM ? gM[1] : ''
          });
        } catch {
          rows.push({ i: Number(idxM[1]), km: kmM ? kmM[1] : '', gender: gM ? gM[1] : '' });
        }
      }
    }
  }
  return rows;
}

function parseJsonTranslationArray(rawText, allowGenderOnly = false) {
  const cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?/gi, '')
    .trim();

  let parsed = null;
  for (const candidate of extractBalancedCandidates(cleaned)) {
    try {
      const obj = JSON.parse(candidate);
      if (obj && !Array.isArray(obj) && Array.isArray(obj.items)) {
        parsed = obj.items;
        break;
      }
      if (Array.isArray(obj)) {
        parsed = obj;
        break;
      }
    } catch {
      // try next candidate
    }
  }

  if (!Array.isArray(parsed)) {
    const recovered = recoverObjectsFromMalformedJson(cleaned, allowGenderOnly);
    if (recovered.length > 0) {
      parsed = recovered;
    }
  }

  if (!Array.isArray(parsed)) {
    const snippet = cleaned.slice(0, 140).replace(/\s+/g, ' ');
    const err = new Error(snippet ? `AI translator returned non-JSON response (${snippet})` : 'AI translator returned non-JSON response');
    err.isNonJson = true;
    throw err;
  }

  const resultMap = new Map();
  for (const row of parsed) {
    if (
      typeof row?.i === 'number' &&
      (typeof row?.km === 'string' || (allowGenderOnly && typeof row?.gender === 'string'))
    ) {
      resultMap.set(row.i, {
        km: typeof row.km === 'string' ? row.km.trim() : '',
        zh: typeof row.zh === 'string' ? row.zh.trim() : '',
        gender: normalizeSpeakerGender(row.gender)
      });
    } else if (typeof row === 'string' && !allowGenderOnly) {
      resultMap.set(resultMap.size, { km: row.trim(), zh: '', gender: '' });
    }
  }
  return resultMap;
}

function resolveVerifiedSourceText(origText, verifiedZh) {
  const rawOrig = String(origText || '');
  const cleanZh = String(verifiedZh || '').trim();
  if (!cleanZh || shouldSkipCueTranslation(rawOrig) || !containsChinese(cleanZh)) {
    return rawOrig;
  }
  if (cleanZh.length > Math.max(24, rawOrig.trim().length * 2.2)) {
    return rawOrig;
  }
  return cleanZh;
}

function resolveCueGender(orig, aiGender = '') {
  if (orig?._genderLocked) {
    const locked = normalizeSpeakerGender(orig.speakerGender);
    if (locked) return locked;
  }
  const lexical = detectLexicalGenderHint(orig.text);
  if (lexical) return lexical;
  const fromAi = normalizeSpeakerGender(aiGender);
  if (fromAi) return fromAi;
  const existing = normalizeSpeakerGender(orig.speakerGender);
  if (existing) return existing;
  return 'Unknown';
}

function buildPromptPayload(items) {
  return items.map((it, idx) => {
    const row = {
      i: idx,
      t: `${(Number(it.start) || 0).toFixed(1)}-${(Number(it.end) || 0).toFixed(1)}`,
      text: it.text || ''
    };
    if (it._speakerCluster) row.spk = it._speakerCluster;
    if (it._voiceHint && it._voiceHint !== 'Unknown') row.voice = it._voiceHint;
    return row;
  });
}

async function callGeminiBatch({ apiKey, model, items, returnRaw = false, systemPrompt = SYSTEM_TRANSLATION_PROMPT, genderOnly = false, visionBoard = null }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const promptPayload = buildPromptPayload(items);
  const useVision = Boolean(!genderOnly && visionBoard?.base64);
  const effectiveSystemPrompt = useVision ? `${systemPrompt}${VISION_HARDSUB_ADDENDUM}` : systemPrompt;
  const userParts = useVision
    ? [
        { inlineData: { mimeType: visionBoard.mimeType || 'image/jpeg', data: visionBoard.base64 } },
        { text: JSON.stringify(promptPayload) }
      ]
    : [{ text: JSON.stringify(promptPayload) }];

  const body = {
    systemInstruction: {
      parts: [{ text: effectiveSystemPrompt }]
    },
    contents: [
      {
        role: 'user',
        parts: userParts
      }
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json'
    }
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(useVision ? 75000 : 45000),
    body: JSON.stringify(body)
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
    err.isQuota = isQuotaOrRateLimitErrorLocal(response.status, errMsg);
    err.isInvalidKey = isInvalidKeyErrorLocal(response.status, errMsg);
    throw err;
  }

  const candidateText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const resultMap = parseJsonTranslationArray(candidateText, genderOnly);
  assertBatchCompleteness(items, resultMap, genderOnly);
  const rawOutputs = [];

  const lines = items.map((it, idx) => {
    const entry = resultMap.get(idx);
    const verifiedText = useVision ? resolveVerifiedSourceText(it.text, entry?.zh) : it.text;
    const speakerGender = shouldSkipCueTranslation(it.text)
      ? 'Unknown'
      : resolveCueGender({ ...it, text: verifiedText }, entry?.gender);
    if (genderOnly) {
      rawOutputs.push(it.kmText || '');
      return {
        ...it,
        speakerGender
      };
    }
    const km = entry?.km;
    const rawOut = km || (shouldSkipCueTranslation(it.text) ? String(it.text || '').trim() : it.kmText || '');
    rawOutputs.push(rawOut);
    const kmText = shouldSkipCueTranslation(it.text) ? rawOut : sanitizeKhmerText(rawOut) || rawOut;
    return {
      ...it,
      text: verifiedText,
      kmText,
      speakerGender
    };
  });
  return returnRaw ? { lines, rawOutputs } : lines;
}

function buildChunks(items, batchSize) {
  const chunks = [];
  for (let start = 0; start < items.length; start += batchSize) {
    chunks.push({ start, batch: items.slice(start, start + batchSize) });
  }
  return chunks;
}

async function runPreparedChunksConcurrently(chunks, concurrency, onProgress, worker) {
  if (chunks.length === 0) return [];
  const chunkResults = new Array(chunks.length);
  let cursor = 0;
  let done = 0;
  const workerCount = Math.min(Math.max(1, Number(concurrency) || 1), chunks.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < chunks.length) {
        const idx = cursor++;
        const { start, batch } = chunks[idx];
        chunkResults[idx] = await worker(batch, start, idx, chunks.length);
        done += 1;
        onProgress?.(done, chunks.length);
      }
    })
  );
  return chunkResults;
}

async function runBatchesConcurrently(items, batchSize, concurrency, onProgress, worker) {
  return runPreparedChunksConcurrently(buildChunks(items, batchSize), concurrency, onProgress, worker);
}

async function maybePrepareVisionBoards({ chunks, lines, settings = {}, runtimeCtx = {}, onLog = null }) {
  const noop = { boardMap: new Map(), cleanup: () => {} };
  if (runtimeCtx.genderOnly || !settings?.visionHardsubVerify) {
    return noop;
  }
  const ocrRegions = Array.isArray(settings?.ocrRegions) ? settings.ocrRegions : [];
  if (ocrRegions.length === 0) {
    onLog?.('info', '[Vision OCR] Skipping storyboard verification because no OCR region is selected.');
    return noop;
  }
  const videoPath = runtimeCtx.video?.filePath;
  if (!videoPath || !fs.existsSync(videoPath)) {
    return noop;
  }
  if (!Array.isArray(lines) || !lines.some((l) => !shouldSkipCueTranslation(l.text))) {
    return noop;
  }
  const appRoot = runtimeCtx.appRoot || path.resolve(__dirname, '..');
  const tempDir = runtimeCtx.tempDir || path.join(appRoot, 'temp');
  return extractBatchSubtitleBoards({
    videoPath,
    chunks,
    appRoot,
    tempDir,
    regions: ocrRegions,
    requireRegions: true,
    onLog,
    signal: runtimeCtx.signal || null
  });
}

async function translateWithGeminiKeyRotation(lines, settings = {}, onLog, onKeyStatus, runtimeCtx = {}) {
  const keys = resolveGeminiKeys(settings);
  const model = (settings.geminiModel || 'gemini-2.5-flash').trim();
  const genderOnly = Boolean(runtimeCtx.genderOnly);
  const systemPrompt = runtimeCtx.systemPrompt || (genderOnly ? SPEAKER_CLASSIFY_PROMPT : SYSTEM_TRANSLATION_PROMPT);

  if (keys.length === 0) {
    throw new Error('No Gemini API Keys configured. Please add Gemini API Key(s) in "កំណត់ Model".');
  }

  const chunks = buildChunks(lines, 24);
  let activeKeyIdx = Math.max(0, Math.min(keys.length - 1, Number(settings.activeGeminiKeyIndex) || 0));
  const concurrency = Math.max(1, Math.min(3, keys.length));
  const { boardMap, cleanup } = await maybePrepareVisionBoards({ chunks, lines, settings, runtimeCtx, onLog });

  let chunkResults;
  try {
    chunkResults = await runPreparedChunksConcurrently(
      chunks,
      concurrency,
      runtimeCtx.onProgress,
      async (batch, start, chunkIdx) => {
        let localKeyIdx = (activeKeyIdx + chunkIdx) % keys.length;
        let attempts = 0;
        let lastKeyError = null;
        let visionBoard = boardMap.get(chunkIdx) || null;
        while (attempts < keys.length) {
          const key = keys[localKeyIdx];
          const keyLabel = `Key #${localKeyIdx + 1} (...${key.slice(-4)})`;
          try {
            onLog?.('info', `[Gemini Translate] Using ${keyLabel} (${model}${visionBoard ? ' + Vision' : ''}) for cues ${start + 1}..${start + batch.length}`);
            onKeyStatus?.({ keyIndex: localKeyIdx, key, status: 'active' });
            const translatedBatch = await callGeminiBatch({ apiKey: key, model, items: batch, systemPrompt, genderOnly, visionBoard });
            onKeyStatus?.({ keyIndex: localKeyIdx, key, status: 'ok', message: '' });
            activeKeyIdx = localKeyIdx;
            return translatedBatch;
          } catch (err) {
            if (err.isQuota) {
              lastKeyError = err;
              onLog?.('warn', `[Gemini Translate] ${keyLabel} reached Quota/Rate Limit (${err.httpStatus || 429}). Auto-switching to next API key...`);
              onKeyStatus?.({ keyIndex: localKeyIdx, key, status: 'quota_exhausted', message: err.message });
              localKeyIdx = (localKeyIdx + 1) % keys.length;
              attempts++;
              continue;
            }
            if (err.isInvalidKey) {
              lastKeyError = err;
              onLog?.('error', `[Gemini Translate] ${keyLabel} is invalid/unavailable (${err.message}). Switching to next API key...`);
              onKeyStatus?.({ keyIndex: localKeyIdx, key, status: 'invalid', message: err.message });
              localKeyIdx = (localKeyIdx + 1) % keys.length;
              attempts++;
              continue;
            }
            if (isNonJsonFormatError(err)) {
              lastKeyError = err;
              onLog?.('warn', `[Gemini Translate] ${keyLabel} returned non-JSON response (${err.message}). Rotating to next API key...`);
              localKeyIdx = (localKeyIdx + 1) % keys.length;
              attempts++;
              continue;
            }
            if (visionBoard) {
              onLog?.('warn', `[Gemini Translate] Vision batch failed (${err.message}); retrying text-only...`);
              visionBoard = null;
              continue;
            }
            onKeyStatus?.({ keyIndex: localKeyIdx, key, status: 'error', message: String(err?.message || 'Error') });
            throw err;
          }
        }
        const reason = lastKeyError?.message ? ` Last error: ${lastKeyError.message}` : '';
        throw new Error(`All ${keys.length} Gemini API Key(s) exhausted quota or failed validation.${reason}`);
      }
    );
  } finally {
    cleanup();
  }

  const output = chunkResults.flat();
  onLog?.('success', `[Gemini Translate] Translated ${output.length} lines into Khmer successfully.`);
  return {
    lines: output,
    activeKeyIndex: activeKeyIdx,
    provider: 'gemini'
  };
}

function buildOpenAICompatEndpoint(rawUrl) {
  const clean = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (clean.endsWith('/chat/completions')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

function buildOpenAICompatModelsEndpoint(rawUrl) {
  const clean = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (clean.endsWith('/chat/completions')) {
    return `${clean.slice(0, -'/chat/completions'.length)}/models`;
  }
  if (clean.endsWith('/models')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/models`;
  return `${clean}/v1/models`;
}

function isLocalEndpoint(url) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:|\/|$)/i.test(String(url || '').trim());
}

async function callOpenAICompatBatch({ endpoint, apiKey, model, batch, returnRaw = false, systemPrompt = SYSTEM_TRANSLATION_PROMPT, signal = null, timeoutMs = 65000, genderOnly = false, visionBoard = null }) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const promptPayload = buildPromptPayload(batch);
  const useVision = Boolean(!genderOnly && visionBoard?.dataUrl);
  const effectiveSystemPrompt = useVision ? `${systemPrompt}${VISION_HARDSUB_ADDENDUM}` : systemPrompt;
  const userContent = useVision
    ? [
        { type: 'text', text: JSON.stringify(promptPayload) },
        { type: 'image_url', image_url: { url: visionBoard.dataUrl } }
      ]
    : JSON.stringify(promptPayload);
  const timeoutSig = AbortSignal.timeout(Math.max(15000, Number(timeoutMs) || 65000));
  const fetchSig = signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSig]) : timeoutSig;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    signal: fetchSig,
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: effectiveSystemPrompt },
        { role: 'user', content: userContent }
      ]
    })
  });

  const rawText = await response.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    json = null;
  }

  if (!response.ok) {
    const errMsg = json?.detail || json?.error?.message || rawText || `HTTP ${response.status}`;
    const err = new Error(errMsg);
    err.httpStatus = response.status;
    err.isQuota = isQuotaOrRateLimitError(response.status, errMsg);
    err.isInvalidKey = isInvalidKeyError(response.status, errMsg);
    err.isModelMissing = isModelUnavailableError(response.status, errMsg);
    throw err;
  }

  const content = json?.choices?.[0]?.message?.content || '';
  const resultMap = parseJsonTranslationArray(content, genderOnly);
  assertBatchCompleteness(batch, resultMap, genderOnly);
  const rawOutputs = [];
  const lines = batch.map((orig, idx) => {
    const entry = resultMap.get(idx);
    const verifiedText = useVision ? resolveVerifiedSourceText(orig.text, entry?.zh) : orig.text;
    const speakerGender = shouldSkipCueTranslation(orig.text)
      ? 'Unknown'
      : resolveCueGender({ ...orig, text: verifiedText }, entry?.gender);
    if (genderOnly) {
      rawOutputs.push(orig.kmText || '');
      return {
        ...orig,
        speakerGender
      };
    }
    const km = entry?.km;
    const rawOut = km || (shouldSkipCueTranslation(orig.text) ? String(orig.text || '').trim() : orig.kmText || '');
    rawOutputs.push(rawOut);
    return {
      ...orig,
      text: verifiedText,
      kmText: shouldSkipCueTranslation(orig.text) ? rawOut : sanitizeKhmerText(rawOut) || rawOut,
      speakerGender
    };
  });
  return returnRaw ? { lines, rawOutputs } : lines;
}

async function callGroqBatchWithFallbackModel({
  apiKey,
  model,
  batch,
  returnRaw = false,
  systemPrompt = SYSTEM_TRANSLATION_PROMPT,
  signal = null,
  tag = 'Groq Translate',
  onLog,
  genderOnly = false
}) {
  const endpoint = 'https://api.groq.com/openai/v1/chat/completions';
  try {
    const res = await callOpenAICompatBatch({ endpoint, apiKey, model, batch, returnRaw, systemPrompt, signal, genderOnly });
    return { res, resolvedModel: null };
  } catch (err) {
    if (isNonJsonFormatError(err)) {
      const strictPrompt = genderOnly
        ? `${systemPrompt} STRICT REMINDER: Return ONLY a valid JSON array [{"i":0,"gender":"Male"}] with NO markdown or commentary.`
        : `${systemPrompt} STRICT REMINDER: Return ONLY a valid JSON array [{"i":0,"gender":"Male","km":"..."}] with NO markdown or commentary.`;
      const res = await callOpenAICompatBatch({ endpoint, apiKey, model, batch, returnRaw, systemPrompt: strictPrompt, signal, genderOnly });
      return { res, resolvedModel: null };
    }
    if (!err.isModelMissing) throw err;
    const available = await fetchAvailableGroqChatModels(apiKey);
    const fallbackModel = available.find((m) => m !== model);
    if (!fallbackModel) throw err;
    onLog?.('warn', `[${tag}] Model "${model}" unavailable — auto-switched to "${fallbackModel}".`);
    const res = await callOpenAICompatBatch({
      endpoint,
      apiKey,
      model: fallbackModel,
      batch,
      returnRaw,
      systemPrompt,
      signal,
      genderOnly
    });
    return { res, resolvedModel: fallbackModel };
  }
}

async function translateWithGroqKeyRotation(lines, settings = {}, onLog, onGroqKeyStatus, runtimeCtx = {}) {
  const keys = resolveGroqKeys(settings);
  let model = normalizeGroqChatModel(settings.groqModel);
  const genderOnly = Boolean(runtimeCtx.genderOnly);
  const systemPrompt = runtimeCtx.systemPrompt || (genderOnly ? SPEAKER_CLASSIFY_PROMPT : SYSTEM_TRANSLATION_PROMPT);

  if (keys.length === 0) {
    throw new Error('No Groq API Keys configured. Please add your free Groq API Key in "កំណត់ Model".');
  }

  const batchSize = 40;
  let activeKeyIdx = Math.max(0, Math.min(keys.length - 1, Number(settings.activeGroqKeyIndex) || 0));
  let switchedModel = null;
  const concurrency = Math.max(1, Math.min(3, keys.length));

  const chunkResults = await runBatchesConcurrently(
    lines,
    batchSize,
    concurrency,
    runtimeCtx.onProgress,
    async (batch, start, chunkIdx) => {
      const rotated = await runWithGroqKeyRotation(
        {
          keys,
          activeKeyIndex: (activeKeyIdx + chunkIdx) % keys.length,
          tag: 'Groq Translate',
          onLog,
          onKeyStatus: onGroqKeyStatus
        },
        async (key, _idx, keyLabel) => {
          onLog?.('info', `[Groq ${genderOnly ? 'Speaker' : 'Translate'}] Using ${keyLabel} (${model}) for cues ${start + 1}..${start + batch.length}`);
          const out = await callGroqBatchWithFallbackModel({
            apiKey: key,
            model,
            batch,
            systemPrompt,
            genderOnly,
            tag: 'Groq Translate',
            onLog
          });
          if (out.resolvedModel) {
            model = out.resolvedModel;
            switchedModel = out.resolvedModel;
          }
          return out.res;
        }
      );
      activeKeyIdx = rotated.activeKeyIndex;
      return rotated.result;
    }
  );

  const output = chunkResults.flat();
  onLog?.('success', `[Groq Translate] Translated ${output.length} lines into Khmer (${model}).`);
  return {
    lines: output,
    activeGroqKeyIndex: activeKeyIdx,
    ...(switchedModel ? { resolvedGroqModel: switchedModel } : {}),
    provider: 'groq'
  };
}

let routerActiveInFlight = 0;
const routerWaitQueue = [];

async function runWithGlobalRouterLimit(maxConcurrent, task) {
  const limit = Math.max(1, Number(maxConcurrent) || 1);
  if (routerActiveInFlight >= limit) {
    await new Promise((resolve) => routerWaitQueue.push(resolve));
  }
  routerActiveInFlight += 1;
  try {
    return await task();
  } finally {
    routerActiveInFlight = Math.max(0, routerActiveInFlight - 1);
    const next = routerWaitQueue.shift();
    if (next) next();
  }
}

function isRetryableRouterError(err) {
  if (!err) return false;
  if (err.isNonJson || err.isQuota) return true;
  if ([429, 502, 503, 504].includes(Number(err.httpStatus))) return true;
  const msg = String(err.message || '').toLowerCase();
  return /non-json|empty response|cooling down|timeout|timed out|fetch failed|econnreset|econnrefused|temporarily|rate limit/.test(msg);
}

async function waitWithSignal(ms, signal = null) {
  if (!ms || ms <= 0) return;
  if (signal?.aborted) throw new Error('Pipeline cancelled by user');
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new Error('Pipeline cancelled by user'));
    };
    const cleanup = () => {
      signal?.removeEventListener?.('abort', onAbort);
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

async function callRouterBatchWithRetry({
  endpoint,
  model,
  batch,
  systemPrompt = SYSTEM_TRANSLATION_PROMPT,
  routerLimit = 1,
  onLog,
  signal = null,
  genderOnly = false,
  visionBoard = null
}) {
  const strictPrompt = genderOnly
    ? `${systemPrompt} STRICT REMINDER: Return ONLY a valid JSON array [{"i":0,"gender":"Male"}] with NO markdown or commentary.`
    : `${systemPrompt} STRICT REMINDER: Return ONLY a valid JSON array [{"i":0,"gender":"Male","km":"..."}] with NO markdown or commentary.`;
  const runOnce = (subBatch, promptOverride, activeBoard) =>
    runWithGlobalRouterLimit(routerLimit, async () => {
      if (signal?.aborted) throw new Error('Pipeline cancelled by user');
      return callOpenAICompatBatch({
        endpoint,
        apiKey: '',
        model,
        batch: subBatch,
        returnRaw: true,
        systemPrompt: promptOverride || systemPrompt,
        signal,
        timeoutMs: activeBoard ? 58000 : 42000,
        genderOnly,
        visionBoard: activeBoard
      });
    });

  const retryDelaysMs = [350, 1000];
  let lastErr = null;
  let activeBoard = visionBoard;
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
    try {
      return await runOnce(batch, attempt > 0 ? strictPrompt : systemPrompt, activeBoard);
    } catch (err) {
      if (signal?.aborted || String(err?.message || '').toLowerCase().includes('cancelled')) {
        throw new Error('Pipeline cancelled by user');
      }
      lastErr = err;
      if (activeBoard && attempt >= 1) {
        onLog?.('warn', `[Gemini Router] Vision upload/parse failed (${err.message}); dropping image for retry...`);
        activeBoard = null;
      }
      if (!isRetryableRouterError(err) || attempt === retryDelaysMs.length) {
        break;
      }
      const waitMs = retryDelaysMs[attempt];
      onLog?.(
        'warn',
        `[Gemini Router] Retrying batch (${batch.length} cues, attempt ${attempt + 2}/${retryDelaysMs.length + 1}) after: ${err.message}`
      );
      await waitWithSignal(waitMs, signal);
    }
  }

  if (batch.length > 8 && isRetryableRouterError(lastErr)) {
    const mid = Math.ceil(batch.length / 2);
    onLog?.(
      'warn',
      `[Gemini Router] Splitting tricky batch (${batch.length} cues) into 2 smaller chunks (${mid} + ${batch.length - mid})...`
    );
    const leftRes = await callRouterBatchWithRetry({
      endpoint,
      model,
      batch: batch.slice(0, mid),
      systemPrompt,
      routerLimit,
      onLog,
      signal,
      genderOnly,
      visionBoard: null
    });
    const rightRes = await callRouterBatchWithRetry({
      endpoint,
      model,
      batch: batch.slice(mid),
      systemPrompt,
      routerLimit,
      onLog,
      signal,
      genderOnly,
      visionBoard: null
    });
    return {
      lines: [...leftRes.lines, ...rightRes.lines],
      rawOutputs: [...leftRes.rawOutputs, ...rightRes.rawOutputs]
    };
  }

  throw lastErr;
}

async function translateWithGeminiRouter(lines, settings = {}, onLog, runtimeCtx = {}) {
  const genderOnly = Boolean(runtimeCtx.genderOnly);
  const systemPrompt = runtimeCtx.systemPrompt || (genderOnly ? SPEAKER_CLASSIFY_PROMPT : SYSTEM_TRANSLATION_PROMPT);
  let port = Number.isInteger(Number(settings.geminiRouterPort))
    ? Number(settings.geminiRouterPort)
    : 8000;
  const model = String(settings.geminiRouterModel || 'gemini-3-flash').trim() || 'gemini-3-flash';

  let readyAccounts = 1;
  if (runtimeCtx.geminiRouterManager) {
    const routerStatus = await runtimeCtx.geminiRouterManager.ensureRunning({ port });
    if (Number.isInteger(Number(routerStatus?.port))) {
      port = Number(routerStatus.port);
    }
    readyAccounts = Math.max(1, Number(routerStatus?.ready) || 1);
  }
  const endpoint = `http://127.0.0.1:${port}/v1/chat/completions`;

  const chunks = buildChunks(lines, 30);
  const concurrency = Math.max(1, Math.min(4, readyAccounts));
  const routerGlobalLimit = Math.max(1, Math.min(16, readyAccounts));
  const groqKeys = resolveGroqKeys(settings);
  let groqModel = normalizeGroqChatModel(settings.groqModel);
  let groqKeyCursor = Math.max(0, Math.min(groqKeys.length - 1, Number(settings.activeGroqKeyIndex) || 0));
  const rawOutputs = new Array(lines.length).fill('');
  const { boardMap, cleanup } = await maybePrepareVisionBoards({ chunks, lines, settings, runtimeCtx, onLog });

  let chunkResults;
  try {
    chunkResults = await runPreparedChunksConcurrently(
      chunks,
      concurrency,
      runtimeCtx.onProgress,
      async (batch, start, chunkIdx) => {
        const visionBoard = boardMap.get(chunkIdx) || null;
        onLog?.(
          'info',
          `[Gemini Router] Translating cues ${start + 1}..${start + batch.length} via Web Account Pool (${model}${visionBoard ? ' + Vision' : ''}, ${concurrency}x parallel)...`
        );
        try {
          const { lines: translated, rawOutputs: batchRaw } = await callRouterBatchWithRetry({
            endpoint,
            model,
            batch,
            systemPrompt,
            routerLimit: routerGlobalLimit,
            onLog,
            signal: runtimeCtx.signal || null,
            genderOnly,
            visionBoard
          });
          batchRaw.forEach((rawStr, idx) => {
            rawOutputs[start + idx] = String(rawStr || '').trim();
          });
          return translated;
        } catch (routerErr) {
          const isCancelled =
            runtimeCtx.signal?.aborted ||
            String(routerErr?.message || '').toLowerCase().includes('cancelled');
          if (isCancelled || groqKeys.length === 0) {
            throw routerErr;
          }
          onLog?.(
            'warn',
            `[Gemini Router] Cues ${start + 1}..${start + batch.length} rejected/stalled (${routerErr.message}); rescuing batch via Groq API...`
          );
          const rotated = await runWithGroqKeyRotation(
            {
              keys: groqKeys,
              activeKeyIndex: (groqKeyCursor + chunkIdx) % groqKeys.length,
              tag: 'Router->Groq Batch Rescue',
              onLog,
              onKeyStatus: runtimeCtx.onGroqKeyStatus
            },
            async (apiKey) => {
              const out = await callGroqBatchWithFallbackModel({
                apiKey,
                model: groqModel,
                batch,
                returnRaw: true,
                systemPrompt,
                genderOnly,
                signal: runtimeCtx.signal || null,
                tag: 'Router->Groq Batch Rescue',
                onLog
              });
              if (out.resolvedModel) groqModel = out.resolvedModel;
              return out.res;
            }
          );
          groqKeyCursor = rotated.activeKeyIndex;
          rotated.result.rawOutputs.forEach((rawStr, idx) => {
            rawOutputs[start + idx] = String(rawStr || '').trim();
          });
          return rotated.result.lines;
        }
      }
    );
  } finally {
    cleanup();
  }

  const output = chunkResults.flat();

  // Quality repair pass for any cues that missed Khmer or leaked foreign script
  const badIndices = [];
  if (!genderOnly) {
    for (let i = 0; i < output.length; i++) {
      const origText = String(output[i].text || '').trim();
      const km = rawOutputs[i] || '';
      if (
        !shouldSkipCueTranslation(origText) &&
        (!km || !containsKhmer(km) || hasForeignScriptLeak(km) || hasRepetitionLoop(km))
      ) {
        badIndices.push(i);
      }
    }
  }

  if (badIndices.length > 0) {
    const repairPrompt = `${SYSTEM_TRANSLATION_PROMPT} Previous output missed Khmer or leaked non-Khmer characters. Rewrite strictly in 100% pure Khmer script only.`;
    await repairBadTranslationIndices({
      output,
      rawOutputs,
      badIndices,
      tag: 'Gemini Router Guard',
      onLog,
      repairBatchFn: async (retryBatch) => {
        try {
          const { lines: repairedLines } = await callRouterBatchWithRetry({
            endpoint,
            model,
            batch: retryBatch,
            routerLimit: routerGlobalLimit,
            onLog,
            signal: runtimeCtx.signal || null,
            systemPrompt: repairPrompt
          });
          return repairedLines;
        } catch (routerErr) {
          if (groqKeys.length === 0) throw routerErr;
          const rotated = await runWithGroqKeyRotation(
            {
              keys: groqKeys,
              activeKeyIndex: groqKeyCursor % groqKeys.length,
              tag: 'Router->Groq Guard Rescue',
              onLog,
              onKeyStatus: runtimeCtx.onGroqKeyStatus
            },
            async (apiKey) => {
              const out = await callGroqBatchWithFallbackModel({
                apiKey,
                model: groqModel,
                batch: retryBatch,
                returnRaw: true,
                systemPrompt: repairPrompt,
                signal: runtimeCtx.signal || null,
                tag: 'Router->Groq Guard Rescue',
                onLog
              });
              if (out.resolvedModel) groqModel = out.resolvedModel;
              return out.res;
            }
          );
          groqKeyCursor = rotated.activeKeyIndex;
          return rotated.result.lines;
        }
      }
    });
  }

  onLog?.('success', `[Gemini Router] Translated ${output.length} lines into Khmer without API Key (${model}).`);
  return {
    lines: output,
    provider: 'gemini-router'
  };
}

const crossPoolState = {
  cursor: 0,
  cooldowns: new Map()
};

function buildInterleavedRotationSlots({ geminiKeys, groqKeys, routerReadyAccounts, routerPort }) {
  const rCount = Math.min(16, Math.max(0, Number(routerReadyAccounts) || 0));
  const rSlots = Array.from({ length: rCount }, (_, idx) => ({
    id: `router:${routerPort}:${idx}`,
    kind: 'router',
    slotIndex: idx,
    label: `Gemini Router #${idx + 1}`
  }));
  const qSlots = groqKeys.map((apiKey, idx) => ({
    id: `groq:${apiKey}`,
    kind: 'groq',
    apiKey,
    keyIndex: idx,
    label: `Groq Key #${idx + 1} (...${apiKey.slice(-4)})`
  }));
  const gSlots = geminiKeys.map((apiKey, idx) => ({
    id: `gemini:${apiKey}`,
    kind: 'gemini',
    apiKey,
    keyIndex: idx,
    label: `Gemini Key #${idx + 1} (...${apiKey.slice(-4)})`
  }));

  const groups = [rSlots, qSlots, gSlots].filter((g) => g.length > 0);
  const interleaved = [];
  const maxLen = groups.reduce((m, g) => Math.max(m, g.length), 0);
  for (let i = 0; i < maxLen; i++) {
    for (const g of groups) {
      if (i < g.length) interleaved.push(g[i]);
    }
  }
  return interleaved;
}

function pickNextCrossPoolSlot(slots, triedIds, routerLimit) {
  if (!slots.length) return null;
  const now = Date.now();
  const startIdx = crossPoolState.cursor % slots.length;
  crossPoolState.cursor = (crossPoolState.cursor + 1) % 1_000_000_000;

  const isAvailable = (s) => !triedIds.has(s.id) && (crossPoolState.cooldowns.get(s.id) || 0) <= now;
  const hasFreeDirectApi = slots.some((s) => s.kind !== 'router' && isAvailable(s));

  for (let offset = 0; offset < slots.length; offset++) {
    const cand = slots[(startIdx + offset) % slots.length];
    if (!isAvailable(cand)) continue;
    if (cand.kind === 'router' && routerActiveInFlight >= routerLimit && hasFreeDirectApi) {
      continue;
    }
    return cand;
  }

  for (let offset = 0; offset < slots.length; offset++) {
    const cand = slots[(startIdx + offset) % slots.length];
    if (isAvailable(cand)) return cand;
  }

  let best = null;
  let soonest = Infinity;
  for (let offset = 0; offset < slots.length; offset++) {
    const cand = slots[(startIdx + offset) % slots.length];
    if (triedIds.has(cand.id)) continue;
    const until = crossPoolState.cooldowns.get(cand.id) || 0;
    if (until < soonest) {
      soonest = until;
      best = cand;
    }
  }
  return best;
}

function markCrossPoolCooldown(slot, err, slots, { onKeyStatus, onGroqKeyStatus }) {
  const now = Date.now();
  const msg = String(err?.message || 'Error');
  if (slot.kind === 'gemini' || slot.kind === 'groq') {
    const notify = slot.kind === 'gemini' ? onKeyStatus : onGroqKeyStatus;
    if (err?.isQuota) {
      let cooldownMs = 14_000;
      const retryMatch = msg.match(/try again in\s+([\d.]+)\s*(ms|s)/i);
      if (retryMatch) {
        const rawVal = Number(retryMatch[1]) || 0;
        const parsedMs = retryMatch[2].toLowerCase() === 'ms' ? rawVal : rawVal * 1000;
        if (parsedMs > 0) {
          cooldownMs = Math.max(3_000, Math.min(25_000, Math.ceil(parsedMs + 800)));
        }
      }
      crossPoolState.cooldowns.set(slot.id, now + cooldownMs);
      notify?.({ keyIndex: slot.keyIndex, key: slot.apiKey, status: 'quota_exhausted', message: msg });
    } else if (err?.isInvalidKey) {
      crossPoolState.cooldowns.set(slot.id, now + 600_000);
      notify?.({ keyIndex: slot.keyIndex, key: slot.apiKey, status: 'invalid', message: msg });
    } else if (isNonJsonFormatError(err)) {
      crossPoolState.cooldowns.set(slot.id, now + 2_000);
      notify?.({ keyIndex: slot.keyIndex, key: slot.apiKey, status: 'ok', message: '' });
    } else {
      crossPoolState.cooldowns.set(slot.id, now + 10_000);
      notify?.({ keyIndex: slot.keyIndex, key: slot.apiKey, status: 'error', message: msg });
    }
    return;
  }

  for (const s of slots) {
    if (s.kind === 'router') {
      const siblingDelay = s.id === slot.id ? 4_000 : 1_500;
      crossPoolState.cooldowns.set(s.id, now + siblingDelay);
    }
  }
}

async function translateWithCrossPoolRotation(lines, settings = {}, onLog, onKeyStatus, runtimeCtx = {}) {
  const geminiKeys = resolveGeminiKeys(settings);
  const groqKeys = resolveGroqKeys(settings);
  const geminiModel = String(settings.geminiModel || 'gemini-2.5-flash').trim();
  let routerPort = Number.isInteger(Number(settings.geminiRouterPort))
    ? Number(settings.geminiRouterPort)
    : 8000;
  const routerModel = String(settings.geminiRouterModel || 'gemini-3-flash').trim() || 'gemini-3-flash';
  const groqEndpoint = 'https://api.groq.com/openai/v1/chat/completions';
  const onGroqKeyStatus = runtimeCtx.onGroqKeyStatus;

  let groqModel = normalizeGroqChatModel(settings.groqModel);
  let switchedGroqModel = null;

  let routerReadyAccounts = Math.max(0, Number(runtimeCtx.routerReadyCount) || 0);
  if (runtimeCtx.geminiRouterManager) {
    try {
      const st = await runtimeCtx.geminiRouterManager.getStatus(routerPort);
      if (Number.isInteger(Number(st?.port))) {
        routerPort = Number(st.port);
      }
      if ((st?.ready || 0) > 0 || (st?.savedCount || 0) > 0) {
        const runningSt = (st?.ready || 0) > 0 && st?.running
          ? st
          : await runtimeCtx.geminiRouterManager.ensureRunning({ port: routerPort });
        if (Number.isInteger(Number(runningSt?.port))) {
          routerPort = Number(runningSt.port);
        }
        routerReadyAccounts = Math.max(0, Number(runningSt?.ready) || 0);
      }
    } catch (err) {
      onLog?.('warn', `[Rotate Pool] Gemini Router unavailable (${err.message}); rotating API keys only.`);
      routerReadyAccounts = 0;
    }
  }
  const routerEndpoint = `http://127.0.0.1:${routerPort}/v1/chat/completions`;

  const slots = buildInterleavedRotationSlots({
    geminiKeys,
    groqKeys,
    routerReadyAccounts,
    routerPort
  });

  if (slots.length === 0) {
    throw new Error('No Gemini API keys, Gemini Router accounts, or Groq API keys configured.');
  }

  const routerGlobalLimit = Math.max(
    1,
    Math.min(24, Math.max(10, Math.floor((routerReadyAccounts || 1) * 0.80)), routerReadyAccounts || 1)
  );
  const batchSize = (geminiKeys.length > 0 || routerReadyAccounts > 0) ? 30 : 44;
  const chunks = buildChunks(lines, batchSize);
  const concurrency = Math.max(1, Math.min(12, slots.length));
  const rawOutputs = new Array(lines.length).fill('');
  const usedProviders = new Set();
  let activeGeminiIdx = Number(settings.activeGeminiKeyIndex) || 0;
  let activeGroqIdx = Number(settings.activeGroqKeyIndex) || 0;

  const genderOnly = Boolean(runtimeCtx.genderOnly);
  const defaultSystemPrompt = runtimeCtx.systemPrompt || (genderOnly ? SPEAKER_CLASSIFY_PROMPT : SYSTEM_TRANSLATION_PROMPT);
  const { boardMap, cleanup } = (geminiKeys.length > 0 || routerReadyAccounts > 0)
    ? await maybePrepareVisionBoards({ chunks, lines, settings, runtimeCtx, onLog })
    : { boardMap: new Map(), cleanup: () => {} };

  const runBatchAcrossPool = async (batch, labelPrefix, systemPrompt = defaultSystemPrompt, visionBoard = null) => {
    const sig = runtimeCtx.signal || null;
    const maxWaves = 3;
    let lastErr = null;

    for (let wave = 0; wave < maxWaves; wave++) {
      if (sig?.aborted) throw new Error('Pipeline cancelled by user');
      const triedIds = new Set();
      let waveAllPermanentInvalid = true;

      while (triedIds.size < slots.length) {
        if (sig?.aborted) throw new Error('Pipeline cancelled by user');
        const slot = pickNextCrossPoolSlot(slots, triedIds, routerGlobalLimit);
        if (!slot) break;
        triedIds.add(slot.id);

        try {
          if (slot.kind === 'gemini') {
            onLog?.('info', `[Rotate Pool] ${labelPrefix} -> ${slot.label} (${geminiModel}${visionBoard ? ' + Vision' : ''})`);
            onKeyStatus?.({ keyIndex: slot.keyIndex, key: slot.apiKey, status: 'active' });
            const res = await callGeminiBatch({
              apiKey: slot.apiKey,
              model: geminiModel,
              items: batch,
              returnRaw: true,
              systemPrompt,
              genderOnly,
              visionBoard
            });
            onKeyStatus?.({ keyIndex: slot.keyIndex, key: slot.apiKey, status: 'ok', message: '' });
            activeGeminiIdx = slot.keyIndex;
            usedProviders.add('gemini');
            return res;
          }

          if (slot.kind === 'groq') {
            onLog?.('info', `[Rotate Pool] ${labelPrefix} -> ${slot.label} (${groqModel})`);
            onGroqKeyStatus?.({ keyIndex: slot.keyIndex, key: slot.apiKey, status: 'active' });
            let res;
            try {
              res = await callOpenAICompatBatch({
                endpoint: groqEndpoint,
                apiKey: slot.apiKey,
                model: groqModel,
                batch,
                returnRaw: true,
                systemPrompt,
                signal: sig,
                genderOnly
              });
            } catch (groqErr) {
              if (!groqErr?.isModelMissing) throw groqErr;
              const available = await fetchAvailableGroqChatModels(slot.apiKey);
              const fallbackModel = available.find((m) => m !== groqModel);
              if (!fallbackModel) throw groqErr;
              onLog?.('warn', `[Rotate Pool] Groq model "${groqModel}" unavailable — auto-switched to "${fallbackModel}".`);
              groqModel = fallbackModel;
              switchedGroqModel = fallbackModel;
              res = await callOpenAICompatBatch({
                endpoint: groqEndpoint,
                apiKey: slot.apiKey,
                model: groqModel,
                batch,
                returnRaw: true,
                systemPrompt,
                signal: sig,
                genderOnly
              });
            }
            activeGroqIdx = slot.keyIndex;
            onGroqKeyStatus?.({ keyIndex: slot.keyIndex, key: slot.apiKey, status: 'ok', message: '' });
            usedProviders.add('groq');
            return res;
          }

          onLog?.('info', `[Rotate Pool] ${labelPrefix} -> Gemini Router (${routerModel}${visionBoard ? ' + Vision' : ''})`);
          const res = await callRouterBatchWithRetry({
            endpoint: routerEndpoint,
            model: routerModel,
            batch,
            systemPrompt,
            routerLimit: routerGlobalLimit,
            onLog,
            signal: sig,
            genderOnly,
            visionBoard
          });
          usedProviders.add('gemini-router');
          return res;
        } catch (err) {
          if (sig?.aborted || String(err?.message || '').toLowerCase().includes('cancelled')) {
            throw new Error('Pipeline cancelled by user');
          }
          lastErr = err;
          if (!err?.isInvalidKey) {
            waveAllPermanentInvalid = false;
          }
          markCrossPoolCooldown(slot, err, slots, { onKeyStatus, onGroqKeyStatus });
          if (slot.kind === 'router') {
            for (const s of slots) {
              if (s.kind === 'router') triedIds.add(s.id);
            }
          }
          onLog?.('warn', `[Rotate Pool] ${slot.label} failed (${err.message}). Switching immediately...`);
        }
      }

      if (waveAllPermanentInvalid || wave === maxWaves - 1) {
        break;
      }
      const now = Date.now();
      const soonestUntil = Math.min(
        ...slots.map((s) => crossPoolState.cooldowns.get(s.id) || now)
      );
      const waitMs = Math.max(2500, Math.min(12000, soonestUntil - now + 400));
      onLog?.(
        'warn',
        `[Rotate Pool] ${labelPrefix}: all slots cooling/busy; waiting ${Math.ceil(waitMs / 1000)}s and retrying (wave ${wave + 2}/${maxWaves})...`
      );
      await waitWithSignal(waitMs, sig);
    }

    throw lastErr || new Error('All rotating translation providers/keys failed.');
  };

  let chunkResults;
  try {
    chunkResults = await runPreparedChunksConcurrently(
      chunks,
      concurrency,
      runtimeCtx.onProgress,
      async (batch, start, chunkIdx) => {
        const { lines: translated, rawOutputs: batchRaw } = await runBatchAcrossPool(
          batch,
          `Cues ${start + 1}..${start + batch.length}`,
          defaultSystemPrompt,
          boardMap.get(chunkIdx) || null
        );
        batchRaw.forEach((rawStr, idx) => {
          rawOutputs[start + idx] = String(rawStr || '').trim();
        });
        return translated;
      }
    );
  } finally {
    cleanup();
  }

  const output = chunkResults.flat();

  const badIndices = [];
  if (!genderOnly) {
    for (let i = 0; i < output.length; i++) {
      const origText = String(output[i].text || '').trim();
      const km = rawOutputs[i] || '';
      if (
        !shouldSkipCueTranslation(origText) &&
        (!km || !containsKhmer(km) || hasForeignScriptLeak(km) || hasRepetitionLoop(km))
      ) {
        badIndices.push(i);
      }
    }
  }

  if (badIndices.length > 0) {
    const repairPrompt = `${SYSTEM_TRANSLATION_PROMPT} Previous output missed Khmer or leaked non-Khmer characters. Rewrite strictly in 100% pure Khmer script only.`;
    await repairBadTranslationIndices({
      output,
      rawOutputs,
      badIndices,
      tag: 'Rotate Pool Guard',
      onLog,
      repairBatchFn: async (retryBatch) => {
        const { lines: repairedLines } = await runBatchAcrossPool(
          retryBatch,
          `Repair ${retryBatch.length} cue(s)`,
          repairPrompt
        );
        return repairedLines;
      }
    });
  }

  const usedList = [...usedProviders];
  const providerTag = usedList.length === 1 ? usedList[0] : 'rotate-all';
  onLog?.(
    'success',
    `[Rotate Pool] Translated ${output.length} lines via [${usedList.join(' ↔ ') || 'pool'}].`
  );
  return {
    lines: output,
    provider: providerTag,
    usedProviders: usedList,
    ...(geminiKeys.length > 0 ? { activeKeyIndex: activeGeminiIdx } : {}),
    ...(groqKeys.length > 0 ? { activeGroqKeyIndex: activeGroqIdx } : {}),
    ...(switchedGroqModel ? { resolvedGroqModel: switchedGroqModel } : {})
  };
}

async function translateWithOpenAICompat(lines, settings = {}, onLog, runtimeCtx = {}) {
  const endpoint = buildOpenAICompatEndpoint(settings.openaiApiUrl);
  const apiKey = String(settings.openaiApiKey || '').trim();
  const model = String(settings.openaiModel || 'llama-3.3-70b-versatile').trim();
  const genderOnly = Boolean(runtimeCtx.genderOnly);
  const systemPrompt = runtimeCtx.systemPrompt || (genderOnly ? SPEAKER_CLASSIFY_PROMPT : SYSTEM_TRANSLATION_PROMPT);

  if (!endpoint) {
    throw new Error('OpenAI-compatible Base URL is not configured.');
  }
  if (!apiKey && !isLocalEndpoint(endpoint)) {
    throw new Error('API Key is required for non-local OpenAI-compatible endpoints.');
  }

  const supportsVision = /(gemini|claude|gpt-4o|gpt-4\.1|gpt-5|qwen.*vl|vision)/i.test(model);
  const chunks = buildChunks(lines, supportsVision ? 24 : 40);
  const { boardMap, cleanup } = supportsVision
    ? await maybePrepareVisionBoards({ chunks, lines, settings, runtimeCtx, onLog })
    : { boardMap: new Map(), cleanup: () => {} };

  let chunkResults;
  try {
    chunkResults = await runPreparedChunksConcurrently(
      chunks,
      2,
      runtimeCtx.onProgress,
      async (batch, start, chunkIdx) => {
        const visionBoard = boardMap.get(chunkIdx) || null;
        onLog?.('info', `[AI Fallback API] ${genderOnly ? 'Analyzing speakers' : 'Translating cues'} ${start + 1}..${start + batch.length} using ${model}${visionBoard ? ' + Vision' : ''}...`);
        try {
          return await callOpenAICompatBatch({ endpoint, apiKey, model, batch, systemPrompt, genderOnly, visionBoard, timeoutMs: visionBoard ? 95000 : 65000 });
        } catch (err) {
          if (visionBoard && !err.isInvalidKey && !err.isQuota) {
            onLog?.('warn', `[AI Fallback API] Vision rejected (${err.message}); retrying text-only...`);
            return callOpenAICompatBatch({ endpoint, apiKey, model, batch, systemPrompt, genderOnly });
          }
          throw err;
        }
      }
    );
  } finally {
    cleanup();
  }
  const output = chunkResults.flat();

  onLog?.('success', `[AI Fallback API] Translated ${output.length} lines into Khmer (${model}).`);
  return {
    lines: output,
    provider: 'openai-compat'
  };
}

async function callPollinationsBatch(batch, extraInstruction = '') {
  const promptPayload = buildPromptPayload(batch);
  const sysContent = extraInstruction
    ? `${SYSTEM_TRANSLATION_PROMPT} ${extraInstruction}`
    : SYSTEM_TRANSLATION_PROMPT;

  const response = await fetch('https://text.pollinations.ai/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'openai',
      jsonMode: true,
      seed: 42,
      messages: [
        { role: 'system', content: sysContent },
        { role: 'user', content: JSON.stringify(promptPayload) }
      ]
    })
  });

  const rawText = await response.text();
  if (!response.ok) {
    let errJson = null;
    try {
      errJson = JSON.parse(rawText);
    } catch {
      errJson = null;
    }
    const errMsg = errJson?.error?.message || rawText || `HTTP ${response.status}`;
    const err = new Error(errMsg);
    err.httpStatus = response.status;
    const retryMatch = errMsg.match(/retry after\s+(\d+)\s*s/i);
    if (retryMatch) {
      err.retryAfterSec = Number(retryMatch[1]);
    }
    throw err;
  }

  return parseJsonTranslationArray(rawText);
}

async function translateWithPollinations(lines, onLog) {
  // Larger batch fits typical short dramas in 1 single request within Pollinations' 45s per-IP window
  const batchSize = 60;
  const output = [];

  const rawResults = new Array(lines.length).fill('');
  for (let start = 0; start < lines.length; start += batchSize) {
    const batch = lines.slice(start, start + batchSize);
    let resultMap = null;
    let attempts = 0;

    while (attempts < 3) {
      try {
        onLog?.('info', `[Pollinations AI] Translating cues ${start + 1}..${start + batch.length} into pure Khmer (no key required)...`);
        resultMap = await callPollinationsBatch(batch);
        break;
      } catch (err) {
        const waitSec = err.retryAfterSec ? Math.min(55, err.retryAfterSec + 2) : 0;
        if ((err.httpStatus === 402 || err.httpStatus === 429) && waitSec > 0 && attempts < 2) {
          onLog?.('warn', `[Pollinations AI] Cooldown active — waiting ${waitSec}s before next batch...`);
          await new Promise((r) => setTimeout(r, waitSec * 1000));
          attempts++;
          continue;
        }
        throw err;
      }
    }

    if (!resultMap) {
      throw new Error('Pollinations AI did not return translations.');
    }

    for (let idx = 0; idx < batch.length; idx++) {
      const globalIdx = start + idx;
      const orig = batch[idx];
      const origText = String(orig.text || '').trim();
      if (shouldSkipCueTranslation(origText)) {
        output.push({ ...orig, kmText: origText, speakerGender: 'Unknown' });
        rawResults[globalIdx] = origText;
        continue;
      }
      const entry = resultMap.get(idx);
      const rawKm = String(entry?.km || '').trim();
      rawResults[globalIdx] = rawKm;
      const cleaned = sanitizeKhmerText(rawKm);
      output.push({
        ...orig,
        kmText: cleaned || rawKm,
        speakerGender: resolveCueGender(orig, entry?.gender)
      });
    }
  }

  // Quality repair check: detect leaks or repetition loops on raw output so affected cues get re-translated cleanly
  const badIndices = [];
  for (let i = 0; i < output.length; i++) {
    const origText = String(output[i].text || '').trim();
    const rawKm = rawResults[i] || '';
    if (
      !shouldSkipCueTranslation(origText) &&
      (!rawKm || !containsKhmer(rawKm) || hasForeignScriptLeak(rawKm) || hasRepetitionLoop(rawKm))
    ) {
      badIndices.push(i);
    }
  }

  if (badIndices.length > 0) {
    await repairBadTranslationIndices({
      output,
      rawOutputs: rawResults,
      badIndices,
      tag: 'Quality Guard',
      onLog,
      repairBatchFn: async (retryBatch) => {
        const retryMap = await callPollinationsBatch(
          retryBatch,
          'Previous output leaked non-Khmer characters or missed lines. Rewrite strictly in 100% pure Khmer script only.'
        );
        return retryBatch.map((orig, j) => {
          const entry = retryMap.get(j);
          const repaired = sanitizeKhmerText(entry?.km || '');
          return {
            ...orig,
            kmText: repaired,
            speakerGender: resolveCueGender(orig, entry?.gender || orig.speakerGender)
          };
        });
      }
    });
  }

  onLog?.('success', `[Pollinations AI] Translated ${output.length} lines into pure Khmer successfully.`);
  return {
    lines: output,
    provider: 'pollinations'
  };
}

function inspectNllbModelFiles(appRoot) {
  const modelDir = path.join(appRoot, 'models', 'translate', 'nllb-200-ct2-int8');
  const modelBin = path.join(modelDir, 'model.bin');
  const tokJson = path.join(modelDir, 'tokenizer.json');
  const spmModel = path.join(modelDir, 'sentencepiece.bpe.model');
  const ready =
    fs.existsSync(modelBin) &&
    fs.statSync(modelBin).size > 100_000_000 &&
    fs.existsSync(tokJson) &&
    fs.existsSync(spmModel);

  return { ready, modelDir };
}

async function getTranslateEnvironmentStatus(appRoot) {
  const pythonExe = resolvePythonExecutable(appRoot);
  const workerScript = path.join(appRoot, 'scripts', 'translate_worker.py');
  const fileCheck = inspectNllbModelFiles(appRoot);

  try {
    const res = await runCommandWithLogs(pythonExe, [workerScript, '--mode', 'status']);
    const parsed = JSON.parse(res.stdout.trim());
    return {
      ...parsed,
      pythonExe
    };
  } catch (err) {
    return {
      ok: false,
      ready: fileCheck.ready,
      modelDir: fileCheck.modelDir,
      pythonExe,
      error: err.message
    };
  }
}

async function setupLocalNllbModel(appRoot, tempDir, onLog) {
  const pythonExe = resolvePythonExecutable(appRoot);
  const workerScript = path.join(appRoot, 'scripts', 'translate_worker.py');
  const outJson = path.join(tempDir, 'nllb_setup_status.json');
  fs.mkdirSync(tempDir, { recursive: true });

  onLog?.('info', `[NLLB-200 Setup] Checking & downloading offline Khmer model via ${pythonExe}...`);
  await runCommandWithLogs(
    pythonExe,
    [workerScript, '--mode', 'setup', '--out', outJson],
    onLog
  );

  const fileCheck = inspectNllbModelFiles(appRoot);
  if (!fileCheck.ready) {
    throw new Error('NLLB-200 setup completed without valid model files.');
  }
  onLog?.('success', `[NLLB-200 Setup] Offline Khmer translation model is ready.`);
  return { ok: true, ...fileCheck };
}

async function translateWithLocalNllb(lines, { appRoot, tempDir }, onLog) {
  const fileCheck = inspectNllbModelFiles(appRoot);
  if (!fileCheck.ready) {
    throw new Error('Offline NLLB-200 model is not installed yet.');
  }

  const pythonExe = resolvePythonExecutable(appRoot);
  const workerScript = path.join(appRoot, 'scripts', 'translate_worker.py');
  const workDir = path.join(tempDir, `nllb_job_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const inJson = path.join(workDir, 'input.json');
  const outJson = path.join(workDir, 'output.json');

  fs.mkdirSync(workDir, { recursive: true });
  try {
    fs.writeFileSync(
      inJson,
      JSON.stringify({ items: lines.map((l) => ({ text: l.text || '' })) }, null, 2),
      'utf8'
    );

    await runCommandWithLogs(
      pythonExe,
      [workerScript, '--mode', 'translate', '--in', inJson, '--out', outJson],
      onLog
    );

    if (!fs.existsSync(outJson)) {
      throw new Error('NLLB-200 worker finished without writing output JSON.');
    }

    const parsed = JSON.parse(fs.readFileSync(outJson, 'utf8'));
    const translations = Array.isArray(parsed.translations) ? parsed.translations : [];
    const output = lines.map((line, idx) => {
      const origText = String(line.text || '').trim();
      if (shouldSkipCueTranslation(origText)) {
        return { ...line, kmText: origText };
      }
      const rawOut = String(translations[idx] || line.kmText || '').trim();
      const cleaned = sanitizeKhmerText(rawOut);
      return {
        ...line,
        kmText: cleaned || rawOut || origText
      };
    });

    onLog?.('success', `[NLLB-200 Offline] Translated ${output.length} lines into Khmer (${parsed.device || 'cpu'}).`);
    return {
      lines: output,
      provider: 'local-nllb',
      device: parsed.device
    };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  }
}

function detectMyMemorySourceLang(text) {
  const s = String(text || '');
  if (containsChinese(s)) return 'zh-CN';
  if (/[\u3040-\u30ff]/.test(s)) return 'ja';
  if (/[\uac00-\ud7af]/.test(s)) return 'ko';
  if (/[A-Za-z]/.test(s)) return 'en';
  return 'zh-CN';
}

async function fetchMyMemoryPair(text, sl, tl) {
  const url = new URL('https://api.mymemory.translated.net/get');
  url.searchParams.set('q', text);
  url.searchParams.set('langpair', `${sl}|${tl}`);

  const response = await fetch(url, {
    headers: { Accept: 'application/json' }
  });

  const rawText = await response.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    json = null;
  }

  if (!response.ok) {
    throw new Error(json?.responseDetails || `MyMemory HTTP ${response.status}`);
  }

  const translated = decodeHtmlEntities(json?.responseData?.translatedText || '').trim();
  if (/MYMEMORY WARNING:/i.test(translated) || Number(json?.responseStatus) === 429) {
    throw new Error(translated || 'MyMemory daily free limit reached');
  }
  if (!translated) {
    throw new Error(json?.responseDetails || 'MyMemory returned empty translation');
  }
  return translated;
}

async function translateSingleMyMemory(text) {
  const source = String(text || '').trim();
  if (shouldSkipCueTranslation(source)) {
    return source;
  }

  const sl = detectMyMemorySourceLang(source);
  const direct = await fetchMyMemoryPair(source, sl, 'km');
  if (!hasForeignScriptLeak(direct)) {
    return direct;
  }

  // If direct zh-CN -> km leaked Chinese or Devanagari, try English pivot and strip stray foreign scripts
  if (sl !== 'en') {
    try {
      const enText = await fetchMyMemoryPair(source, sl, 'en');
      const pivotKm = await fetchMyMemoryPair(enText, 'en', 'km');
      const cleanedPivot = sanitizeKhmerText(pivotKm);
      if (cleanedPivot && containsKhmer(cleanedPivot)) {
        return cleanedPivot;
      }
    } catch {
      // fall through to sanitized direct output
    }
  }

  const cleanedDirect = sanitizeKhmerText(direct);
  return cleanedDirect || direct;
}

async function translateWithMyMemory(lines, onLog) {
  onLog?.('info', `[MyMemory Fallback] Translating ${lines.length} lines into Khmer online...`);

  const output = new Array(lines.length);
  const concurrency = 3;
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < lines.length) {
      const idx = nextIdx++;
      const line = lines[idx];
      const text = String(line.text || '').trim();

      if (shouldSkipCueTranslation(text)) {
        output[idx] = { ...line, kmText: text };
        continue;
      }

      let kmText = '';
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          kmText = await translateSingleMyMemory(text);
          break;
        } catch (err) {
          lastErr = err;
          if (/MYMEMORY WARNING|limit/i.test(err.message)) {
            throw err;
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      }
      if (!kmText && lastErr) {
        throw lastErr;
      }
      output[idx] = { ...line, kmText };
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, lines.length)) }, () => worker());
  await Promise.all(workers);

  onLog?.('success', `[MyMemory Fallback] Translated ${output.length} lines into Khmer.`);
  return {
    lines: output,
    provider: 'mymemory'
  };
}

function finalizeTranslatedResult(res, onLog) {
  const rawLines = Array.isArray(res.lines) ? res.lines : [];
  const prelim = rawLines.map((line) => ({
    line,
    gender: shouldSkipCueTranslation(line.text) ? 'Unknown' : resolveCueGender(line, line.speakerGender),
    cluster: line._speakerCluster || ''
  }));

  // Majority vote per acoustic speaker cluster: fill Unknown cues AND stabilize minority outlier flips
  const clusterVotes = new Map();
  for (const item of prelim) {
    if (!item.cluster || item.gender === 'Unknown') continue;
    const entry = clusterVotes.get(item.cluster) || { Male: 0, Female: 0 };
    entry[item.gender] = (entry[item.gender] || 0) + 1;
    clusterVotes.set(item.cluster, entry);
  }
  for (const item of prelim) {
    if (shouldSkipCueTranslation(item.line.text)) continue;
    const lexical = detectLexicalGenderHint(item.line.text);
    if (item.line?._genderLocked || lexical) continue;
    if (item.cluster && clusterVotes.has(item.cluster)) {
      const v = clusterVotes.get(item.cluster);
      if (item.gender === 'Unknown') {
        if (v.Male > v.Female) item.gender = 'Male';
        else if (v.Female > v.Male) item.gender = 'Female';
      } else {
        const total = v.Male + v.Female;
        const dom =
          v.Male >= v.Female * 2.5 && v.Male >= 3
            ? 'Male'
            : v.Female >= v.Male * 2.5 && v.Female >= 3
              ? 'Female'
              : '';
        if (dom && total >= 3 && item.gender !== dom && item.line._acousticConf !== 'high') {
          item.gender = dom;
        }
      }
    }
  }
  for (let i = 0; i < prelim.length; i++) {
    if (prelim[i].gender !== 'Unknown' || shouldSkipCueTranslation(prelim[i].line.text)) continue;
    const curStart = Number(prelim[i].line.start) || 0;
    const curEnd = Number(prelim[i].line.end) || curStart;
    if (i > 0 && prelim[i - 1].gender !== 'Unknown' && curStart - (Number(prelim[i - 1].line.end) || 0) <= 0.85) {
      prelim[i].gender = prelim[i - 1].gender;
    } else if (i + 1 < prelim.length && prelim[i + 1].gender !== 'Unknown' && (Number(prelim[i + 1].line.start) || 0) - curEnd <= 0.85) {
      prelim[i].gender = prelim[i + 1].gender;
    }
  }

  let maleCount = 0;
  let femaleCount = 0;
  const cleanedLines = prelim.map(({ line, gender }) => {
    const { _voiceHint, _speakerCluster, _acousticGender, _acousticConf, ...rest } = line;
    if (gender === 'Male') maleCount++;
    if (gender === 'Female') femaleCount++;
    return {
      ...rest,
      speakerGender: gender
    };
  });
  onLog?.('info', `[Gender Detect] Speaker summary: ${maleCount} Male (ប្រុស), ${femaleCount} Female (ស្រី).`);
  return {
    ...res,
    lines: cleanedLines,
    genderSummary: { maleCount, femaleCount }
  };
}

async function prepareLinesWithAcousticGenders(lines, settings = {}, onLog, runtimeCtx = {}) {
  const appRoot = runtimeCtx.appRoot || path.resolve(__dirname, '..');
  const tempDir = runtimeCtx.tempDir || path.join(appRoot, 'temp');
  const detectedGenders =
    Array.isArray(runtimeCtx.precomputedGenders) && runtimeCtx.precomputedGenders.length === lines.length
      ? runtimeCtx.precomputedGenders
      : await detectAudioGendersForCues(
          lines,
          { video: runtimeCtx.video, appRoot, tempDir },
          onLog
        );
  return lines.map((line, idx) => {
    const acoustic = detectedGenders[idx] || { gender: 'Unknown', confidence: 'low' };
    const acousticGender = normalizeSpeakerGender(acoustic.gender);
    const locked = line._genderLocked ? normalizeSpeakerGender(line.speakerGender) : '';
    const existing = normalizeSpeakerGender(line.speakerGender);
    const hintGender = locked || acousticGender || existing || 'Unknown';
    const rawEcho = line._echoLocked
      ? (Number(line.echoPct) || 0)
      : (settings?.autoDetectEcho === true ? (Number(acoustic.echoPct) || Number(line.echoPct) || 0) : 0);
    return {
      ...line,
      speakerGender: shouldSkipCueTranslation(line.text) ? 'Unknown' : hintGender,
      echoPct: shouldSkipCueTranslation(line.text) ? 0 : rawEcho,
      _speakerCluster: acoustic.speakerCluster || '',
      _acousticGender: acousticGender,
      _acousticConf: acoustic.confidence || 'low',
      _voiceHint: shouldSkipCueTranslation(line.text) ? '' : formatVoiceHint({ ...acoustic, gender: acousticGender || hintGender })
    };
  });
}

async function refineSpeakerGendersWithAi(lines, settings = {}, onLog, onKeyStatus, runtimeCtx = {}) {
  if (!Array.isArray(lines) || lines.length === 0) return lines;
  const preparedLines = await prepareLinesWithAcousticGenders(lines, settings, onLog, runtimeCtx);
  const mode = String(settings.translateMode || 'auto').trim();
  const keys = resolveGeminiKeys(settings);
  const groqKeys = resolveGroqKeys(settings);
  const compatUrl = String(settings.openaiApiUrl || '').trim();
  const hasNonGroqOpenAi =
    Boolean(compatUrl) &&
    !compatUrl.toLowerCase().includes('groq.com') &&
    (Boolean(String(settings.openaiApiKey || '').trim()) || isLocalEndpoint(compatUrl));
  const onGroqKeyStatus = runtimeCtx.onGroqKeyStatus;
  const llmCtx = { ...runtimeCtx, genderOnly: true, systemPrompt: SPEAKER_CLASSIFY_PROMPT };

  const tryFinish = (res) => finalizeTranslatedResult(res, onLog).lines;

  if (mode === 'rotate-all') {
    try {
      return tryFinish(await translateWithCrossPoolRotation(preparedLines, settings, onLog, onKeyStatus, llmCtx));
    } catch (err) {
      onLog?.('warn', `[Gender Refine] Rotate pool skipped (${err.message}); using acoustic + dialogue hints.`);
    }
  }
  if ((mode === 'gemini' || mode === 'auto' || mode === 'rotate-all') && keys.length > 0) {
    try {
      return tryFinish(await translateWithGeminiKeyRotation(preparedLines, settings, onLog, onKeyStatus, llmCtx));
    } catch (err) {
      if (mode === 'gemini') {
        onLog?.('warn', `[Gender Refine] Gemini skipped (${err.message}); using acoustic + dialogue hints.`);
      }
    }
  }
  if ((mode === 'gemini-router' || mode === 'auto') && runtimeCtx.geminiRouterManager) {
    try {
      const st = await runtimeCtx.geminiRouterManager.getStatus(settings.geminiRouterPort);
      if ((st?.ready || 0) > 0 || (st?.savedCount || 0) > 0) {
        return tryFinish(await translateWithGeminiRouter(preparedLines, settings, onLog, llmCtx));
      }
    } catch (err) {
      onLog?.('warn', `[Gender Refine] Gemini Router skipped (${err.message}).`);
    }
  }
  if ((mode === 'groq' || mode === 'auto' || mode === 'gemini-router' || mode === 'rotate-all') && groqKeys.length > 0) {
    try {
      return tryFinish(await translateWithGroqKeyRotation(preparedLines, settings, onLog, onGroqKeyStatus, llmCtx));
    } catch (err) {
      onLog?.('warn', `[Gender Refine] Groq skipped (${err.message}).`);
    }
  }
  if (hasNonGroqOpenAi) {
    try {
      return tryFinish(await translateWithOpenAICompat(preparedLines, settings, onLog, llmCtx));
    } catch (err) {
      onLog?.('warn', `[Gender Refine] OpenAI-compat skipped (${err.message}).`);
    }
  }

  return tryFinish({ lines: preparedLines, provider: 'acoustic-cluster' });
}

async function ensureAllCuesTranslated(res, settings = {}, onLog, onKeyStatus, runtimeCtx = {}) {
  const lines = Array.isArray(res?.lines) ? [...res.lines] : [];
  const findMissing = () => {
    const idxs = [];
    for (let i = 0; i < lines.length; i++) {
      const orig = String(lines[i]?.text || '').trim();
      const km = String(lines[i]?.kmText || '').trim();
      if (!shouldSkipCueTranslation(orig) && (!km || !containsKhmer(km))) {
        idxs.push(i);
      }
    }
    return idxs;
  };

  let missing = findMissing();
  if (missing.length === 0) return res;

  const mode = String(settings.translateMode || 'auto').trim();
  const keys = resolveGeminiKeys(settings);
  const groqKeys = resolveGroqKeys(settings);
  const compatUrl = String(settings.openaiApiUrl || '').trim();
  const hasNonGroqOpenAi =
    Boolean(compatUrl) &&
    !compatUrl.toLowerCase().includes('groq.com') &&
    (Boolean(String(settings.openaiApiKey || '').trim()) || isLocalEndpoint(compatUrl));
  const appRoot = runtimeCtx.appRoot || path.resolve(__dirname, '..');
  const tempDir = runtimeCtx.tempDir || path.join(appRoot, 'temp');
  const nllbFiles = inspectNllbModelFiles(appRoot);

  onLog?.('warn', `[Translate Completeness Guard] ${missing.length} cue(s) still missing Khmer translation; running fallback rescue...`);

  const rescueSteps = [];
  if (mode !== 'local-nllb') {
    if (groqKeys.length > 0 && res?.provider !== 'groq') {
      rescueSteps.push(() => translateWithGroqKeyRotation(missing.map((i) => lines[i]), settings, onLog, runtimeCtx.onGroqKeyStatus, runtimeCtx));
    }
    if (keys.length > 0 && res?.provider !== 'gemini') {
      rescueSteps.push(() => translateWithGeminiKeyRotation(missing.map((i) => lines[i]), settings, onLog, onKeyStatus, runtimeCtx));
    }
    if (hasNonGroqOpenAi && res?.provider !== 'openai-compat') {
      rescueSteps.push(() => translateWithOpenAICompat(missing.map((i) => lines[i]), settings, onLog, runtimeCtx));
    }
    if (res?.provider !== 'pollinations') {
      rescueSteps.push(() => translateWithPollinations(missing.map((i) => lines[i]), onLog));
    }
    if (nllbFiles.ready) {
      rescueSteps.push(() => translateWithLocalNllb(missing.map((i) => lines[i]), { appRoot, tempDir }, onLog));
    }
    if (res?.provider !== 'mymemory') {
      rescueSteps.push(() => translateWithMyMemory(missing.map((i) => lines[i]), onLog));
    }
  } else if (nllbFiles.ready) {
    rescueSteps.push(() => translateWithLocalNllb(missing.map((i) => lines[i]), { appRoot, tempDir }, onLog));
  }

  for (const runStep of rescueSteps) {
    if (missing.length === 0) break;
    try {
      const rescued = await runStep();
      const rescuedLines = Array.isArray(rescued?.lines) ? rescued.lines : [];
      missing.forEach((origIdx, j) => {
        const cand = rescuedLines[j];
        const km = String(cand?.kmText || '').trim();
        if (km && containsKhmer(km)) {
          lines[origIdx] = {
            ...lines[origIdx],
            kmText: km,
            speakerGender: resolveCueGender(lines[origIdx], cand.speakerGender || lines[origIdx].speakerGender)
          };
        }
      });
      missing = findMissing();
    } catch (err) {
      onLog?.('warn', `[Translate Completeness Guard] Rescue step failed: ${err.message}`);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Translation incomplete: ${missing.length} line(s) still missing Khmer text (starting at cue #${missing[0] + 1}).`
    );
  }
  return { ...res, lines };
}

async function translateWithAutoFallback(lines, settings = {}, onLog, onKeyStatus, runtimeCtx = {}) {
  const finish = async (res) => finalizeTranslatedResult(
    await ensureAllCuesTranslated(res, settings, onLog, onKeyStatus, runtimeCtx),
    onLog
  );
  const mode = String(settings.translateMode || 'auto').trim();
  const keys = resolveGeminiKeys(settings);
  const groqKeys = resolveGroqKeys(settings);
  const compatUrl = String(settings.openaiApiUrl || '').trim();
  const hasNonGroqOpenAi =
    Boolean(compatUrl) &&
    !compatUrl.toLowerCase().includes('groq.com') &&
    (Boolean(String(settings.openaiApiKey || '').trim()) || isLocalEndpoint(compatUrl));
  const appRoot = runtimeCtx.appRoot || path.resolve(__dirname, '..');
  const tempDir = runtimeCtx.tempDir || path.join(appRoot, 'temp');
  const onGroqKeyStatus = runtimeCtx.onGroqKeyStatus;

  const preparedLines = await prepareLinesWithAcousticGenders(lines, settings, onLog, runtimeCtx);

  let fallbackReason = '';
  const errors = [];

  if (mode === 'rotate-all') {
    try {
      const res = await translateWithCrossPoolRotation(preparedLines, settings, onLog, onKeyStatus, runtimeCtx);
      return finish(res);
    } catch (err) {
      fallbackReason = err.message;
      errors.push(`Rotate Pool: ${err.message}`);
      onLog?.('warn', `[Translate] Rotating pool failed (${err.message}). Continuing to fallback translators...`);
    }
  } else {
    if (mode === 'gemini') {
      const res = await translateWithGeminiKeyRotation(preparedLines, settings, onLog, onKeyStatus, runtimeCtx);
      return finish(res);
    }
    if (mode === 'gemini-router') {
      try {
        const res = await translateWithGeminiRouter(preparedLines, settings, onLog, runtimeCtx);
        return finish(res);
      } catch (routerErr) {
        if (groqKeys.length > 0) {
          onLog?.('warn', `[Translate] Gemini Router failed (${routerErr.message}). Auto-falling back to Groq...`);
          const res = await translateWithGroqKeyRotation(preparedLines, settings, onLog, onGroqKeyStatus, runtimeCtx);
          return finish({ ...res, fallbackReason: routerErr.message });
        }
        throw routerErr;
      }
    }
    if (mode === 'groq') {
      const res = await translateWithGroqKeyRotation(preparedLines, settings, onLog, onGroqKeyStatus, runtimeCtx);
      return finish(res);
    }
    if (mode === 'openai-compat') {
      const res = await translateWithOpenAICompat(preparedLines, settings, onLog, runtimeCtx);
      return finish(res);
    }
    if (mode === 'local-nllb') {
      const res = await translateWithLocalNllb(preparedLines, { appRoot, tempDir }, onLog);
      return finish(res);
    }
    if (mode === 'pollinations') {
      const res = await translateWithPollinations(preparedLines, onLog);
      return finish(res);
    }
    if (mode === 'mymemory') {
      const res = await translateWithMyMemory(preparedLines, onLog);
      return finish(res);
    }

    // Auto chain: Gemini API -> Gemini Router (if Google accounts pooled) -> Groq -> Other AI API -> Pollinations -> NLLB-200 -> MyMemory
    if (keys.length > 0) {
      try {
        const res = await translateWithGeminiKeyRotation(preparedLines, settings, onLog, onKeyStatus, runtimeCtx);
        return finish(res);
      } catch (err) {
        fallbackReason = err.message;
        errors.push(`Gemini: ${err.message}`);
        onLog?.('warn', `[Translate] Gemini failed (${err.message}). Switching to fallback translator...`);
      }
    } else {
      fallbackReason = 'No Gemini API keys configured';
      onLog?.('info', '[Translate] No Gemini API keys configured — checking Gemini Router & fallback translators.');
    }

    let hasGeminiRouterAccounts = false;
    if (runtimeCtx.geminiRouterManager) {
      try {
        const routerStatus = await runtimeCtx.geminiRouterManager.getStatus(settings.geminiRouterPort);
        hasGeminiRouterAccounts = routerStatus.ready > 0 || routerStatus.savedCount > 0;
      } catch {
        hasGeminiRouterAccounts = false;
      }
    }

    if (hasGeminiRouterAccounts) {
      try {
        const res = await translateWithGeminiRouter(preparedLines, settings, onLog, runtimeCtx);
        return finish({ ...res, fallbackReason: keys.length > 0 ? fallbackReason : '' });
      } catch (err) {
        errors.push(`Gemini Router: ${err.message}`);
        onLog?.('warn', `[Translate] Gemini Router failed (${err.message}). Continuing to next fallback...`);
      }
    }

    if (groqKeys.length > 0) {
      try {
        const res = await translateWithGroqKeyRotation(preparedLines, settings, onLog, onGroqKeyStatus, runtimeCtx);
        return finish({ ...res, fallbackReason });
      } catch (err) {
        errors.push(`Groq AI: ${err.message}`);
        onLog?.('warn', `[Translate] Groq fallback failed (${err.message}). Continuing...`);
      }
    }
  }

  if (hasNonGroqOpenAi) {
    try {
      const res = await translateWithOpenAICompat(preparedLines, settings, onLog, runtimeCtx);
      return finish({ ...res, fallbackReason });
    } catch (err) {
      errors.push(`AI Fallback API: ${err.message}`);
      onLog?.('warn', `[Translate] OpenAI-compatible fallback failed (${err.message}). Continuing...`);
    }
  }

  try {
    const res = await translateWithPollinations(preparedLines, onLog);
    return finish({ ...res, fallbackReason });
  } catch (err) {
    errors.push(`Pollinations AI: ${err.message}`);
    onLog?.('warn', `[Translate] Pollinations fallback failed (${err.message}). Continuing...`);
  }

  const nllbFiles = inspectNllbModelFiles(appRoot);
  if (nllbFiles.ready) {
    try {
      const res = await translateWithLocalNllb(preparedLines, { appRoot, tempDir }, onLog);
      return finish({ ...res, fallbackReason });
    } catch (err) {
      errors.push(`NLLB-200 Offline: ${err.message}`);
      onLog?.('warn', `[Translate] NLLB-200 offline fallback failed (${err.message}). Falling back to MyMemory...`);
    }
  }

  try {
    const res = await translateWithMyMemory(preparedLines, onLog);
    return finish({ ...res, fallbackReason });
  } catch (err) {
    errors.push(`MyMemory Online: ${err.message}`);
    onLog?.('error', `[Translate] MyMemory fallback failed: ${err.message}`);
  }

  throw new Error(
    `All translators failed (${errors.join(' | ')}). Install "NLLB-200 Offline" in Settings or add a working API key.`
  );
}

async function translateLinesCnToKm(lines, settings = {}, onLog, onKeyStatus, runtimeCtx = {}) {
  const res = await translateWithAutoFallback(lines, settings, onLog, onKeyStatus, runtimeCtx);
  return res.lines;
}

function isTransientKeyCheckFailure(httpStatus, errOrMessage) {
  const code = Number(httpStatus) || 0;
  if (code === 408 || code === 429 || code >= 500) {
    return true;
  }
  const msg = String(errOrMessage?.message || errOrMessage || '').toLowerCase();
  const name = String(errOrMessage?.name || '').toLowerCase();
  return (
    name === 'timeouterror' ||
    name === 'aborterror' ||
    /timeout|timed out|aborted|fetch failed|econnreset|econnrefused|etimedout|enotfound|eai_again|ehostunreach|und_err|socket hang up|network|tls|ssl|dns/.test(
      msg
    )
  );
}

async function checkProviderApiKey({ kind, provider, key, index, url, headers = {}, onKeyStatus, onLog }) {
  const maxAttempts = 4;
  const timeoutMs = 12000;
  onKeyStatus?.({ keyIndex: index, key, status: 'active', message: '' });

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(timeoutMs)
      });
      const json = await response.json().catch(() => ({}));
      if (response.ok) {
        onKeyStatus?.({ keyIndex: index, key, status: 'ok', message: '' });
        return { kind, provider, index, key, ok: true, status: 'ok', message: 'Ready' };
      }
      const msg = String(json?.error?.message || json?.message || `${provider} HTTP ${response.status}`).trim();
      const isInvalid = isInvalidKeyErrorLocal(response.status, msg);
      const isTransientHttp = !isInvalid && isTransientKeyCheckFailure(response.status, msg);
      if (isTransientHttp && attempt < maxAttempts) {
        const waitMs = 600 * attempt + Math.floor(Math.random() * 350);
        onLog?.('info', `[Startup Check] ${provider} #${index + 1} (...${key.slice(-4)}) transient HTTP ${response.status}, retrying (${attempt}/${maxAttempts})...`);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      const status = isInvalid
        ? 'invalid'
        : isQuotaOrRateLimitErrorLocal(response.status, msg)
          ? 'quota_exhausted'
          : 'error';
      onKeyStatus?.({ keyIndex: index, key, status, message: msg });
      onLog?.('warn', `[Startup Check] ${provider} #${index + 1} (...${key.slice(-4)}) ${status}: ${msg}`);
      return { kind, provider, index, key, ok: false, status, message: msg };
    } catch (err) {
      const msg = String(err?.message || 'Connection failed').trim();
      if (isTransientKeyCheckFailure(0, err) && attempt < maxAttempts) {
        const waitMs = 600 * attempt + Math.floor(Math.random() * 350);
        onLog?.('info', `[Startup Check] ${provider} #${index + 1} (...${key.slice(-4)}) timeout/network error, retrying (${attempt}/${maxAttempts})...`);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      onKeyStatus?.({ keyIndex: index, key, status: 'error', message: msg });
      onLog?.('warn', `[Startup Check] ${provider} #${index + 1} (...${key.slice(-4)}) error: ${msg}`);
      return { kind, provider, index, key, ok: false, status: 'error', message: msg };
    }
  }
  return { kind, provider, index, key, ok: false, status: 'error', message: 'Connection failed' };
}

async function checkOpenAICompatEndpoint(settings = {}, onLog) {
  const rawUrl = String(settings.openaiApiUrl || '').trim();
  if (!rawUrl) return null;
  const modelsUrl = buildOpenAICompatModelsEndpoint(rawUrl);
  const apiKey = String(settings.openaiApiKey || '').trim();
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  const maxAttempts = 4;
  const timeoutMs = 12000;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetch(modelsUrl, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(timeoutMs)
      });
      const json = await response.json().catch(() => ({}));
      if (response.ok || response.status === 404 || response.status === 405) {
        return {
          kind: 'openaiCompat',
          provider: 'OpenAI-Compat API',
          index: 0,
          key: rawUrl,
          ok: true,
          status: 'ok',
          message: response.ok ? 'Ready' : `Endpoint reachable (HTTP ${response.status})`
        };
      }
      const msg = String(json?.error?.message || json?.message || `HTTP ${response.status}`).trim();
      const isInvalid =
        response.status === 401 || response.status === 403 || isInvalidKeyErrorLocal(response.status, msg);
      if (!isInvalid && isTransientKeyCheckFailure(response.status, msg) && attempt < maxAttempts) {
        const waitMs = 600 * attempt + Math.floor(Math.random() * 350);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      const status = isInvalid
        ? 'invalid'
        : isQuotaOrRateLimitErrorLocal(response.status, msg)
          ? 'quota_exhausted'
          : 'error';
      onLog?.('warn', `[Startup Check] OpenAI-Compat (${rawUrl}) ${status}: ${msg}`);
      return { kind: 'openaiCompat', provider: 'OpenAI-Compat API', index: 0, key: rawUrl, ok: false, status, message: msg };
    } catch (err) {
      const msg = String(err?.message || 'Connection failed').trim();
      if (isTransientKeyCheckFailure(0, err) && attempt < maxAttempts) {
        const waitMs = 600 * attempt + Math.floor(Math.random() * 350);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      onLog?.('warn', `[Startup Check] OpenAI-Compat (${rawUrl}) error: ${msg}`);
      return { kind: 'openaiCompat', provider: 'OpenAI-Compat API', index: 0, key: rawUrl, ok: false, status: 'error', message: msg };
    }
  }
  return { kind: 'openaiCompat', provider: 'OpenAI-Compat API', index: 0, key: rawUrl, ok: false, status: 'error', message: 'Connection failed' };
}

async function checkConfiguredProviderKeys(settings = {}, { onGeminiKeyStatus, onGroqKeyStatus, onLog } = {}) {
  const geminiDedup = dedupeKeyList(settings.geminiKeys, settings.activeGeminiKeyIndex);
  const groqRawDedup = dedupeKeyList(settings.groqKeys, settings.activeGroqKeyIndex);
  const geminiList = geminiDedup.keys;
  const groqList = resolveGroqKeys(settings);

  const duplicates = [];
  for (const d of geminiDedup.duplicates) {
    duplicates.push({
      scope: 'geminiKey',
      reason: 'duplicate_in_pool',
      masked: d.masked,
      firstSlot: d.firstSlot,
      duplicateSlot: d.duplicateSlot,
      message: `Gemini API Key #${d.duplicateSlot} (${d.masked}) ជាន់គ្នាជាមួយ Key #${d.firstSlot}`
    });
  }
  for (const d of groqRawDedup.duplicates) {
    duplicates.push({
      scope: 'groqKey',
      reason: 'duplicate_in_pool',
      masked: d.masked,
      firstSlot: d.firstSlot,
      duplicateSlot: d.duplicateSlot,
      message: `Groq API Key #${d.duplicateSlot} (${d.masked}) ជាន់គ្នាជាមួយ Key #${d.firstSlot}`
    });
  }

  const groqSet = new Set(groqRawDedup.keys);
  const geminiSet = new Set(geminiList);
  for (const k of geminiList) {
    if (groqSet.has(k)) {
      const masked = maskKeySuffix(k);
      duplicates.push({
        scope: 'crossPool',
        reason: 'gemini_and_groq',
        masked,
        message: `API Key (${masked}) ជាន់គ្នានៅក្នុងទាំង Gemini API និង Groq API`
      });
    }
  }

  const compatUrl = String(settings.openaiApiUrl || '').trim();
  const compatKey = String(settings.openaiApiKey || '').trim();
  let skipDuplicateOpenAiCheck = false;
  if (compatKey) {
    const maskedCompat = maskKeySuffix(compatKey);
    if (groqSet.has(compatKey)) {
      duplicates.push({
        scope: 'openaiCompat',
        reason: 'duplicate_with_groq',
        masked: maskedCompat,
        message: `API Key (${maskedCompat}) ក្នុង Other AI API ជាន់គ្នាជាមួយ Groq API Key`
      });
      if (!compatUrl || compatUrl.toLowerCase().includes('groq.com')) {
        skipDuplicateOpenAiCheck = true;
      }
    } else if (geminiSet.has(compatKey)) {
      duplicates.push({
        scope: 'openaiCompat',
        reason: 'duplicate_with_gemini',
        masked: maskedCompat,
        message: `API Key (${maskedCompat}) ក្នុង Other AI API ជាន់គ្នាជាមួយ Gemini API Key`
      });
      if (!compatUrl || compatUrl.toLowerCase().includes('generativelanguage.googleapis.com')) {
        skipDuplicateOpenAiCheck = true;
      }
    }
  }

  for (const dup of duplicates) {
    onLog?.('warn', `[Duplicate Check] ${dup.message}`);
  }

  const runKeyChecksThrottled = async (items, concurrency, gapMs, worker) => {
    if (!Array.isArray(items) || items.length === 0) return [];
    const results = new Array(items.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        results[idx] = await worker(items[idx], idx);
        if (gapMs > 0 && cursor < items.length) {
          await new Promise((r) => setTimeout(r, gapMs));
        }
      }
    });
    await Promise.all(workers);
    return results;
  };

  const [geminiKeys, groqKeys, openaiCompat] = await Promise.all([
    runKeyChecksThrottled(geminiList, 4, 80, (key, index) =>
      checkProviderApiKey({
        kind: 'geminiKey',
        provider: 'Gemini API',
        key,
        index,
        url: `https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${encodeURIComponent(key)}`,
        onKeyStatus: onGeminiKeyStatus,
        onLog
      })
    ),
    runKeyChecksThrottled(groqList, 2, 150, (key, index) =>
      checkProviderApiKey({
        kind: 'groqKey',
        provider: 'Groq API',
        key,
        index,
        url: 'https://api.groq.com/openai/v1/models',
        headers: { Authorization: `Bearer ${key}` },
        onKeyStatus: onGroqKeyStatus,
        onLog
      })
    ),
    skipDuplicateOpenAiCheck ? Promise.resolve(null) : checkOpenAICompatEndpoint(settings, onLog)
  ]);

  const allItems = [...geminiKeys, ...groqKeys, ...(openaiCompat ? [openaiCompat] : [])];
  const readyCount = allItems.filter((item) => item.ok).length;
  const errorCount = allItems.length - readyCount;

  return {
    checkedAt: Date.now(),
    geminiKeys,
    groqKeys,
    openaiCompat,
    duplicates,
    duplicateCount: duplicates.length,
    totalChecked: allItems.length,
    readyCount,
    errorCount
  };
}

module.exports = {
  containsChinese,
  containsKhmer,
  hasForeignScriptLeak,
  hasRepetitionLoop,
  sanitizeKhmerText,
  shouldSkipCueTranslation,
  localTranslateCnToKm,
  callGeminiBatch,
  translateWithGeminiKeyRotation,
  translateWithGeminiRouter,
  translateWithGroqKeyRotation,
  translateWithCrossPoolRotation,
  translateWithOpenAICompat,
  translateWithPollinations,
  translateWithLocalNllb,
  translateWithMyMemory,
  translateWithAutoFallback,
  translateLinesCnToKm,
  refineSpeakerGendersWithAi,
  checkConfiguredProviderKeys,
  inspectNllbModelFiles,
  getTranslateEnvironmentStatus,
  setupLocalNllbModel
};
