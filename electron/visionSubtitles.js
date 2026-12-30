const fs = require('fs');
const path = require('path');
const { resolvePythonExecutable, runCommandWithLogs } = require('./asrRunner');

const SCREEN_OCR_TRANSLATE_PROMPT =
  'You are a precise on-screen video text OCR extractor and Chinese/multilingual-to-Khmer subtitle translator. ' +
  'Attached is a contact-sheet image containing strictly cropped rectangular strips labeled ABOVE each strip as [0], [1], ..., [N-1] matching each index "i" in the JSON input list. ' +
  'CRITICAL RULES: ' +
  '1) Read ONLY the visible subtitle/caption text strictly INSIDE strip [i]. IGNORE the yellow header label bar above the strip. ' +
  '2) If strip [i] contains NO readable subtitle or text (only background, face, scenery, or logo), return "text": "", "km": "", "gender": "Unknown". ' +
  '3) Preserve the exact visible original wording in "text" (fix blurry characters using natural context if needed, do NOT invent text that is not visible). ' +
  '4) Translate "text" into natural, idiomatic spoken Khmer strictly in pure Khmer script (អក្សរខ្មែរ ONLY — zero Chinese, English, Thai, or Lao letters) in "km". ' +
  '5) Detect speaker gender ("Male", "Female", or "Unknown") from visual character/dialogue context. ' +
  '6) Return ONLY a valid JSON array matching EVERY input index: [{"i": number, "text": string, "km": string, "gender": "Male"|"Female"|"Unknown"}]. No markdown fences or commentary.';

function sanitizeOcrRegions(rawRegions) {
  if (!Array.isArray(rawRegions)) return [];
  const cleaned = [];
  for (let i = 0; i < rawRegions.length; i++) {
    const r = rawRegions[i];
    if (!r || typeof r !== 'object') continue;
    const xRaw = Number(r.xPct);
    const yRaw = Number(r.yPct);
    const wRaw = Number(r.wPct);
    const hRaw = Number(r.hPct);
    if (![xRaw, yRaw, wRaw, hRaw].every(Number.isFinite)) continue;
    const xPct = Math.max(0, Math.min(98, xRaw));
    const yPct = Math.max(0, Math.min(98, yRaw));
    const wPct = Math.max(2, Math.min(100 - xPct, wRaw));
    const hPct = Math.max(2, Math.min(100 - yPct, hRaw));
    cleaned.push({
      id: String(r.id || `ocr_${i + 1}`),
      label: String(r.label || `OCR #${i + 1}`),
      xPct,
      yPct,
      wPct,
      hPct
    });
  }
  return cleaned;
}

function normalizeForDedup(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\s\u200b\ufeff.,!?;:'"“”‘’()[\]{}。，！？；：、…—\-·]+/g, '')
    .trim();
}

function stringSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length > b.length ? a : b;
  if (longer.length <= 2) return 0;
  if (longer.includes(shorter) && shorter.length / longer.length >= 0.78) return 0.9;
  const setA = new Set(a.split(''));
  const setB = new Set(b.split(''));
  let inter = 0;
  for (const ch of setA) {
    if (setB.has(ch)) inter++;
  }
  return inter / Math.max(1, setA.size + setB.size - inter);
}

function parseOcrJsonArray(rawText) {
  const cleaned = String(rawText || '')
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();
  const tryParse = (candidate) => {
    try {
      const parsed = JSON.parse(candidate);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && Array.isArray(parsed.items)) return parsed.items;
      if (parsed && Array.isArray(parsed.cues)) return parsed.cues;
      if (parsed && Array.isArray(parsed.results)) return parsed.results;
    } catch {
      return null;
    }
    return null;
  };

  let arr = tryParse(cleaned);
  if (!arr) {
    const startObj = cleaned.indexOf('[');
    const endObj = cleaned.lastIndexOf(']');
    if (startObj !== -1 && endObj > startObj) {
      arr = tryParse(cleaned.slice(startObj, endObj + 1));
    }
  }
  if (!arr) {
    const startBrace = cleaned.indexOf('{');
    const endBrace = cleaned.lastIndexOf('}');
    if (startBrace !== -1 && endBrace > startBrace) {
      arr = tryParse(cleaned.slice(startBrace, endBrace + 1));
    }
  }
  if (!arr) {
    throw new Error('Vision OCR did not return valid JSON array');
  }

  const map = new Map();
  const hasExplicitIndices = arr.some((entry) => entry && typeof entry === 'object' && entry.i !== undefined && Number.isInteger(Number(entry.i)));
  arr.forEach((entry, fallbackIdx) => {
    if (!entry || typeof entry !== 'object') return;
    if (hasExplicitIndices && (entry.i === undefined || !Number.isInteger(Number(entry.i)))) return;
    const idx = hasExplicitIndices ? Number(entry.i) : fallbackIdx;
    const text = String(entry.text ?? entry.orig ?? entry.source ?? '').trim();
    const km = String(entry.km ?? entry.kmText ?? entry.translation ?? '').trim();
    const gRaw = String(entry.gender || '').trim().toLowerCase();
    const gender = gRaw.startsWith('f') ? 'Female' : gRaw.startsWith('m') ? 'Male' : 'Unknown';
    map.set(idx, { text, km, gender });
  });
  return map;
}

function mergeSequentialOcrCues(rawCues) {
  const sorted = [...rawCues]
    .filter((c) => c && String(c.text || '').trim().length > 0)
    .sort((a, b) => (Number(a.regionIndex) - Number(b.regionIndex)) || (a.start - b.start));

  const merged = [];
  for (const cue of sorted) {
    const norm = normalizeForDedup(cue.text);
    if (!norm) continue;
    const prev = merged[merged.length - 1];
    const sameRegion = prev && prev.regionIndex === cue.regionIndex;
    const closeGap = prev && cue.start <= prev.end + 0.85;
    const sim = prev ? stringSimilarity(prev._norm, norm) : 0;

    if (sameRegion && closeGap && sim >= 0.86) {
      prev.end = Math.max(prev.end, cue.end);
      if (cue.text.length > prev.text.length) {
        prev.text = cue.text;
        prev._norm = norm;
      }
      if ((!prev.kmText || prev.kmText.length < cue.kmText.length) && cue.kmText) {
        prev.kmText = cue.kmText;
      }
      if (prev.speakerGender === 'Unknown' && cue.speakerGender !== 'Unknown') {
        prev.speakerGender = cue.speakerGender;
      }
    } else {
      merged.push({
        regionIndex: cue.regionIndex,
        start: Number(cue.start),
        end: Math.max(Number(cue.start) + 0.35, Number(cue.end)),
        text: cue.text.trim(),
        kmText: String(cue.kmText || '').trim(),
        speakerGender: cue.speakerGender || 'Unknown',
        _norm: norm
      });
    }
  }

  merged.sort((a, b) => (a.start - b.start) || (a.regionIndex - b.regionIndex));
  return merged.map((cue, idx) => ({
    id: `ocr_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
    start: Number(cue.start.toFixed(2)),
    end: Number(cue.end.toFixed(2)),
    text: cue.text,
    kmText: cue.kmText,
    speakerGender: cue.speakerGender,
    source: 'screen-ocr'
  }));
}

async function callRouterVisionOcrBoard({ endpoint, model, boardDataUrl, items, signal = null }) {
  const timeoutSig = AbortSignal.timeout(95000);
  const fetchSig = signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSig]) : timeoutSig;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: fetchSig,
    body: JSON.stringify({
      model,
      temperature: 0.1,
      messages: [
        { role: 'system', content: SCREEN_OCR_TRANSLATE_PROMPT },
        {
          role: 'user',
          content: [
            { type: 'text', text: JSON.stringify(items) },
            { type: 'image_url', image_url: { url: boardDataUrl } }
          ]
        }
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
    throw new Error(json?.detail || json?.error?.message || rawText || `HTTP ${response.status}`);
  }
  const content = json?.choices?.[0]?.message?.content || '';
  return parseOcrJsonArray(content);
}

async function callGeminiApiVisionOcrBoard({ apiKey, model, base64, items, signal = null }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const timeoutSig = AbortSignal.timeout(95000);
  const fetchSig = signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeoutSig]) : timeoutSig;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: fetchSig,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SCREEN_OCR_TRANSLATE_PROMPT }] },
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'image/jpeg', data: base64 } },
            { text: JSON.stringify(items) }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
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
    throw new Error(json?.error?.message || rawText || `HTTP ${response.status}`);
  }
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return parseOcrJsonArray(text);
}

async function extractBatchSubtitleBoards({
  videoPath,
  chunks,
  appRoot,
  tempDir,
  regions = [],
  requireRegions = false,
  onLog = null,
  signal = null
}) {
  const boardMap = new Map();
  if (!videoPath || !fs.existsSync(videoPath) || !Array.isArray(chunks) || chunks.length === 0) {
    return { boardMap, cleanup: () => {} };
  }

  const safeRegions = sanitizeOcrRegions(regions);
  if (requireRegions && safeRegions.length === 0) {
    return { boardMap, cleanup: () => {} };
  }

  const jobDir = path.join(tempDir || path.join(appRoot, 'temp'), `vis_board_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const inJson = path.join(jobDir, 'batches.json');
  const regionsJson = path.join(jobDir, 'regions.json');
  const outDir = path.join(jobDir, 'boards');
  const workerScript = path.join(appRoot, 'scripts', 'subtitle_board.py');

  if (!fs.existsSync(workerScript)) {
    return { boardMap, cleanup: () => {} };
  }

  const batches = chunks.map((chunk, chunkIdx) => ({
    batchIndex: chunkIdx,
    cues: (chunk.batch || []).map((cue, localIdx) => ({
      i: localIdx,
      start: Number(cue.start) || 0,
      end: Math.max((Number(cue.start) || 0) + 0.1, Number(cue.end) || 0)
    }))
  }));

  fs.mkdirSync(outDir, { recursive: true });
  const cleanup = () => {
    try {
      fs.rmSync(jobDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  };

  try {
    fs.writeFileSync(inJson, JSON.stringify({ batches }), 'utf8');
    const args = [workerScript, '--video', videoPath, '--in', inJson, '--out-dir', outDir];
    if (safeRegions.length > 0) {
      fs.writeFileSync(regionsJson, JSON.stringify({ regions: safeRegions }), 'utf8');
      args.push('--regions', regionsJson);
    }
    const pythonExe = resolvePythonExecutable(appRoot);
    const res = await runCommandWithLogs(pythonExe, args, null, {}, signal);

    const lines = String(res.stdout || '').trim().split(/\r?\n/).filter(Boolean);
    const lastLine = lines[lines.length - 1] || '{}';
    const parsed = JSON.parse(lastLine);
    for (const b of parsed.boards || []) {
      if (b?.imagePath && fs.existsSync(b.imagePath)) {
        const buf = fs.readFileSync(b.imagePath);
        boardMap.set(Number(b.batchIndex), {
          imagePath: b.imagePath,
          mimeType: 'image/jpeg',
          base64: buf.toString('base64'),
          dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`,
          strips: Number(b.strips) || 0
        });
      }
    }
    if (boardMap.size > 0) {
      onLog?.(
        'info',
        `[Vision OCR] Extracted ${boardMap.size} subtitle storyboard(s) strictly from ${safeRegions.length > 0 ? `${safeRegions.length} selected region(s)` : 'video frames'}.`
      );
    }
  } catch (err) {
    if (signal?.aborted || String(err?.message || '').toLowerCase().includes('cancelled')) {
      cleanup();
      throw err;
    }
    onLog?.('warn', `[Vision OCR] Storyboard extraction skipped (${err.message}).`);
  }

  return { boardMap, cleanup };
}

async function extractAndTranslateScreenText({
  videoPath,
  regions = [],
  appRoot,
  tempDir,
  settings = {},
  onLog = null,
  onGeminiKeyStatus = null,
  geminiRouterManager = null,
  signal = null,
  onProgress = null
}) {
  const safeRegions = sanitizeOcrRegions(regions);
  if (safeRegions.length === 0) {
    throw new Error('សូមកំណត់ទីកន្លែងអក្សរលើអេក្រង់ (OCR Region) យ៉ាងហោចណាស់ 1 តំបន់ជាមុនសិន! (មិនយកសំឡេងមកបកប្រែឡើយ)');
  }
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new Error(`Video file not found: ${videoPath}`);
  }

  const workerScript = path.join(appRoot, 'scripts', 'ocr_region_extract.py');
  if (!fs.existsSync(workerScript)) {
    throw new Error('Missing OCR region extractor script (scripts/ocr_region_extract.py).');
  }

  const jobDir = path.join(
    tempDir || path.join(appRoot, 'temp'),
    `screen_ocr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  );
  const regionsJson = path.join(jobDir, 'regions.json');
  const outDir = path.join(jobDir, 'boards');
  fs.mkdirSync(outDir, { recursive: true });

  const cleanup = () => {
    try {
      fs.rmSync(jobDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  };

  try {
    fs.writeFileSync(regionsJson, JSON.stringify({ regions: safeRegions }), 'utf8');
    onLog?.(
      'info',
      `[Screen OCR Only] Scanning ONLY ${safeRegions.length} selected region(s) from video frames (audio ASR disabled)...`
    );

    const pythonExe = resolvePythonExecutable(appRoot);
    const pyRes = await runCommandWithLogs(
      pythonExe,
      [workerScript, '--video', videoPath, '--regions', regionsJson, '--out-dir', outDir, '--sample-fps', '2.0'],
      null,
      {},
      signal
    );

    if (signal?.aborted) throw new Error('Pipeline cancelled by user');

    const lines = String(pyRes.stdout || '').trim().split(/\r?\n/).filter(Boolean);
    const lastLine = lines[lines.length - 1] || '{}';
    const parsed = JSON.parse(lastLine);
    const events = Array.isArray(parsed.events) ? parsed.events : [];
    const boards = Array.isArray(parsed.boards) ? parsed.boards : [];

    if (events.length === 0 || boards.length === 0) {
      onLog?.('warn', '[Screen OCR Only] No text activity detected inside the selected region(s).');
      return {
        cues: [],
        mode: 'screen-ocr-only',
        modelId: 'screen-ocr-only',
        boardsCount: 0,
        regionsUsed: safeRegions.length
      };
    }

    onLog?.(
      'info',
      `[Screen OCR Only] Found ${events.length} unique frame strip(s) across ${boards.length} board(s) — reading text with Vision AI...`
    );

    // Prepare Vision backends: prefer Gemini Router (no API key needed), fallback to Gemini API Keys
    let routerEndpoint = '';
    let routerModel = String(settings?.geminiRouterModel || 'gemini-3-flash').trim() || 'gemini-3-flash';
    const geminiKeys = Array.isArray(settings?.geminiKeys)
      ? settings.geminiKeys.map((k) => String(k || '').trim()).filter(Boolean)
      : [];
    const geminiModel = String(settings?.geminiModel || 'gemini-2.5-flash').trim() || 'gemini-2.5-flash';

    let routerReadyCount = 0;
    if (geminiRouterManager) {
      try {
        const port = Number.isInteger(Number(settings?.geminiRouterPort))
          ? Number(settings.geminiRouterPort)
          : 8000;
        const st = await geminiRouterManager.ensureRunning({ port });
        if (st && st.ready > 0) {
          routerEndpoint = `http://127.0.0.1:${Number(st.port) || port}/v1/chat/completions`;
          routerReadyCount = Number(st.ready) || 1;
        }
      } catch (err) {
        onLog?.('warn', `[Screen OCR Only] Gemini Router unavailable (${err.message}); checking Gemini API keys...`);
      }
    }

    if (!routerEndpoint && geminiKeys.length === 0) {
      throw new Error(
        'មិនមាន Gemini Router ឬ Gemini API Key សម្រាប់អានអក្សរលើអេក្រង់ (Vision OCR) ទេ! សូម Login Gemini Router ឬបញ្ចូល Gemini API Key ក្នុង «កំណត់ Model»។'
      );
    }

    const eventsByBoard = new Map();
    for (const ev of events) {
      const bIdx = Number(ev.batchIndex);
      if (!eventsByBoard.has(bIdx)) eventsByBoard.set(bIdx, []);
      eventsByBoard.get(bIdx).push(ev);
    }

    const rawCues = [];
    let keyCursor = Math.max(0, Math.min(Math.max(0, geminiKeys.length - 1), Number(settings?.activeGeminiKeyIndex) || 0));
    let usedProvider = routerEndpoint ? 'gemini-router' : 'gemini-api';
    const concurrency = routerEndpoint
      ? Math.max(1, Math.min(6, routerReadyCount))
      : Math.max(1, Math.min(2, geminiKeys.length));
    let boardCursor = 0;
    let boardsDone = 0;

    const processOneBoard = async (bPos) => {
      if (signal?.aborted) throw new Error('Pipeline cancelled by user');
      const board = boards[bPos];
      const bIdx = Number(board.batchIndex);
      const bEvents = eventsByBoard.get(bIdx) || [];
      if (bEvents.length === 0 || !board.imagePath || !fs.existsSync(board.imagePath)) {
        boardsDone += 1;
        onProgress?.(boardsDone, boards.length);
        return;
      }

      const buf = fs.readFileSync(board.imagePath);
      const base64 = buf.toString('base64');
      const dataUrl = `data:image/jpeg;base64,${base64}`;
      const promptItems = bEvents.map((ev) => ({
        i: ev.i,
        r: `R${Number(ev.regionIndex) + 1}`,
        t: `${ev.start.toFixed(2)}s-${ev.end.toFixed(2)}s`
      }));

      let resultMap = null;
      let lastErr = null;

      if (routerEndpoint) {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const candidateMap = await callRouterVisionOcrBoard({
              endpoint: routerEndpoint,
              model: routerModel,
              boardDataUrl: dataUrl,
              items: promptItems,
              signal
            });
            if (bEvents.length >= 4 && candidateMap.size < Math.ceil(bEvents.length * 0.5) && attempt === 0) {
              lastErr = new Error(`Incomplete OCR indices (${candidateMap.size}/${bEvents.length})`);
              continue;
            }
            resultMap = candidateMap;
            usedProvider = 'gemini-router';
            break;
          } catch (err) {
            if (signal?.aborted) throw new Error('Pipeline cancelled by user');
            lastErr = err;
            onLog?.(
              'warn',
              `[Screen OCR Only] Board ${bPos + 1}/${boards.length} Router attempt ${attempt + 1} failed (${err.message}).`
            );
          }
        }
      }

      if (!resultMap && geminiKeys.length > 0) {
        for (let attempt = 0; attempt < geminiKeys.length; attempt++) {
          const kIdx = (keyCursor + attempt) % geminiKeys.length;
          const key = geminiKeys[kIdx];
          try {
            onGeminiKeyStatus?.({ keyIndex: kIdx, key, status: 'active' });
            resultMap = await callGeminiApiVisionOcrBoard({
              apiKey: key,
              model: geminiModel,
              base64,
              items: promptItems,
              signal
            });
            onGeminiKeyStatus?.({ keyIndex: kIdx, key, status: 'ok', message: '' });
            keyCursor = kIdx;
            usedProvider = 'gemini-api';
            break;
          } catch (err) {
            if (signal?.aborted) throw new Error('Pipeline cancelled by user');
            lastErr = err;
            onGeminiKeyStatus?.({ keyIndex: kIdx, key, status: 'error', message: err.message });
          }
        }
      }

      if (!resultMap) {
        throw new Error(`Vision OCR failed on board ${bPos + 1}/${boards.length}: ${lastErr?.message || 'No response'}`);
      }

      for (const ev of bEvents) {
        const entry = resultMap.get(ev.i);
        const visText = String(entry?.text || '').trim();
        if (!visText) continue;
        rawCues.push({
          regionIndex: Number(ev.regionIndex) || 0,
          start: Number(ev.start) || 0,
          end: Math.max((Number(ev.start) || 0) + 0.35, Number(ev.end) || 0),
          text: visText,
          kmText: String(entry?.km || '').trim(),
          speakerGender: entry?.gender || 'Unknown'
        });
      }

      boardsDone += 1;
      onProgress?.(boardsDone, boards.length);
      onLog?.(
        'info',
        `[Screen OCR Only] Board ${boardsDone}/${boards.length} processed (${rawCues.length} visible text cue(s) so far).`
      );
    };

    const workerCount = Math.min(concurrency, boards.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (boardCursor < boards.length) {
          const nextPos = boardCursor++;
          await processOneBoard(nextPos);
        }
      })
    );

    const mergedCues = mergeSequentialOcrCues(rawCues);
    onLog?.(
      'success',
      `[Screen OCR Only] Extracted & translated ${mergedCues.length} on-screen text cue(s) from ${safeRegions.length} selected region(s) (${usedProvider}, 0% audio ASR).`
    );

    return {
      cues: mergedCues,
      mode: 'screen-ocr-only',
      modelId: 'screen-ocr-only',
      provider: usedProvider,
      boardsCount: boards.length,
      regionsUsed: safeRegions.length
    };
  } finally {
    cleanup();
  }
}

module.exports = {
  sanitizeOcrRegions,
  extractBatchSubtitleBoards,
  extractAndTranslateScreenText,
  parseOcrJsonArray,
  mergeSequentialOcrCues
};
