const fs = require('fs');
const path = require('path');
const { resolvePythonExecutable, runCommandWithLogs } = require('./asrRunner');

function sanitizeFilenamePart(name, fallback = 'translated_image') {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[ .]+|[ .]+$/g, '')
    .slice(0, 110)
    .trim();
  return cleaned || fallback;
}

function resolveUniqueOutputPath(outDir, stem, ext, sourcePath = '') {
  let safeStem = sanitizeFilenamePart(stem, 'translated_image');
  const safeExt = ext && ext.startsWith('.') ? ext : `.${ext || 'jpg'}`;
  let cand = path.join(outDir, `${safeStem}${safeExt}`);
  const normSource = sourcePath ? path.resolve(sourcePath) : '';
  if (normSource && path.resolve(cand) === normSource) {
    safeStem = `${safeStem}_kh`;
    cand = path.join(outDir, `${safeStem}${safeExt}`);
  }
  let idx = 2;
  while (fs.existsSync(cand)) {
    cand = path.join(outDir, `${safeStem} (${idx})${safeExt}`);
    idx += 1;
  }
  return cand;
}

async function applyThumbnailPreset(filePath, outputSize, onLog = null) {
  const preset = String(outputSize || 'fb_reels_1080x1920').trim().toLowerCase();
  if (!preset || preset === 'original') return { width: 0, height: 0, preset: 'original' };
  const appRoot = path.resolve(__dirname, '..');
  const scriptPath = path.join(appRoot, 'scripts', 'resize_thumbnail.py');
  if (!fs.existsSync(scriptPath)) return { width: 0, height: 0, preset };
  try {
    const pyExe = resolvePythonExecutable(appRoot);
    const res = await runCommandWithLogs(pyExe, [scriptPath, '--in', filePath, '--out', filePath, '--preset', preset]);
    const lines = String(res.stdout || '').trim().split(/\r?\n/).filter(Boolean);
    const parsed = JSON.parse(lines[lines.length - 1] || '{}');
    return {
      width: Number(parsed.width) || 0,
      height: Number(parsed.height) || 0,
      preset: parsed.preset || preset
    };
  } catch (err) {
    onLog?.('warn', `[Image Translate] Thumbnail resize skipped (${err.message}).`);
    return { width: 0, height: 0, preset };
  }
}

async function translateImageViaGeminiApi({
  imagePath,
  outputDir = '',
  outputFilename = '',
  customKhmerText = '',
  outputSize = 'fb_reels_1080x1920',
  apiKey,
  onLog
}) {
  const srcExt = path.extname(imagePath).toLowerCase() || '.jpg';
  const mime =
    srcExt === '.png'
      ? 'image/png'
      : srcExt === '.webp'
        ? 'image/webp'
        : 'image/jpeg';
  const b64 = fs.readFileSync(imagePath).toString('base64');

  const prompt = customKhmerText
    ? `Edit this poster/image: detect all non-Khmer text (Chinese/English/etc.) on the image, cleanly remove the original characters, and replace them with this exact Khmer translation: "${customKhmerText}". Render the Khmer Unicode text accurately with proper Khmer script and subscripts, matching the original 3D typography style, colors, glow/outline effect, layout, and position while keeping every character, face, background, and artwork identical. Also output JSON {"khmer_title": "..."} in text.`
    : 'Edit this poster image: detect all Chinese/foreign text on the poster, translate it naturally into Khmer script, cleanly remove the original non-Khmer characters, and render the Khmer translation in the EXACT same 3D typography style, colors, glow/outline effect, layout, and position while keeping every character, face, background, and artwork identical. Also output JSON {"khmer_title": "..."} in text.';

  const imageModels = ['gemini-2.5-flash-image', 'gemini-2.0-flash-exp-image-generation'];
  let lastErr = null;

  for (const model of imageModels) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(120000),
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType: mime, data: b64 } },
                { text: prompt }
              ]
            }
          ],
          generationConfig: {
            responseModalities: ['IMAGE', 'TEXT']
          }
        })
      });

      const json = await response.json().catch(() => ({}));
      if (!response.ok) {
        const msg = json?.error?.message || `HTTP ${response.status}`;
        throw new Error(msg);
      }

      const parts = json?.candidates?.[0]?.content?.parts || [];
      let imgPart = null;
      let textOut = '';
      for (const p of parts) {
        if (p?.inlineData?.data) imgPart = p.inlineData;
        if (typeof p?.text === 'string') textOut += p.text;
      }
      if (!imgPart?.data) {
        throw new Error(`${model} returned no edited image.`);
      }

      let khmerTitle = customKhmerText ? customKhmerText.replace(/\s+/g, ' ').trim() : '';
      if (!khmerTitle && textOut) {
        const m = textOut.match(/\{[\s\S]*\}/);
        if (m) {
          try {
            const parsed = JSON.parse(m[0]);
            khmerTitle = String(parsed?.khmer_title || '').trim();
          } catch {
            // ignore JSON parse failure
          }
        }
      }

      const outDir = outputDir || path.dirname(imagePath);
      fs.mkdirSync(outDir, { recursive: true });
      const outMime = String(imgPart.mimeType || '').toLowerCase();
      const outExt = outMime.includes('png') ? '.png' : outMime.includes('webp') ? '.webp' : '.jpg';
      const stem = outputFilename
        ? path.basename(outputFilename, path.extname(outputFilename))
        : khmerTitle && /[\u1780-\u17b3]/.test(khmerTitle)
          ? khmerTitle
          : `${path.basename(imagePath, srcExt)}_kh`;
      const finalPath = resolveUniqueOutputPath(outDir, stem, outExt, imagePath);
      fs.writeFileSync(finalPath, Buffer.from(imgPart.data, 'base64'));
      const resized = await applyThumbnailPreset(finalPath, outputSize, onLog);
      onLog?.('success', `[Image Translate API] Saved -> "${finalPath}"${resized.width ? ` (${resized.width}x${resized.height})` : ''}`);
      return {
        ok: true,
        outputPath: finalPath,
        filename: path.basename(finalPath),
        mediaUrl: `media://image?path=${encodeURIComponent(finalPath)}`,
        khmerTitle,
        detectedLines: [],
        width: resized.width || 0,
        height: resized.height || 0,
        outputSize: resized.preset || outputSize,
        provider: 'gemini-api',
        model
      };
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error('Gemini API image translation failed.');
}

async function translateImageToKhmer({
  imagePath,
  outputDir = '',
  outputFilename = '',
  customKhmerText = '',
  outputSize = 'fb_reels_1080x1920',
  settings = {},
  geminiRouterManager = null,
  onLog = null
}) {
  const cleanPath = String(imagePath || '').trim();
  if (!cleanPath || !fs.existsSync(cleanPath)) {
    throw new Error(`រកមិនឃើញឯកសាររូបភាព៖ ${cleanPath}`);
  }

  const cleanOutDir = String(outputDir || '').trim() || path.dirname(cleanPath);
  const routerModel = 'gemini-3-pro';
  const routerPort = Number.isInteger(Number(settings.geminiRouterPort))
    ? Number(settings.geminiRouterPort)
    : 8000;

  let routerErr = null;
  if (geminiRouterManager) {
    try {
      const savedAccounts = geminiRouterManager.readSavedAccounts?.() || [];
      const curStatus = await geminiRouterManager.getStatus(routerPort);
      if (savedAccounts.length > 0 || curStatus.running) {
        const runningStatus = curStatus.running && curStatus.ready > 0
          ? curStatus
          : await geminiRouterManager.ensureRunning({ port: routerPort });
        const endpoint = `${geminiRouterManager.getBaseUrl(runningStatus.port)}/v1/images/translate`;
        onLog?.('info', `[Image Translate] Translating "${path.basename(cleanPath)}" -> Khmer via Gemini Router...`);
        const res = await geminiRouterManager.fetchJson(
          endpoint,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              image_path: cleanPath,
              output_dir: cleanOutDir,
              output_filename: String(outputFilename || '').trim(),
              custom_khmer_text: String(customKhmerText || '').trim(),
              model: routerModel,
              output_size: String(outputSize || 'fb_reels_1080x1920').trim().toLowerCase(),
              auto_ocr_title: true
            })
          },
          270000
        );
        if (res?.ok && res?.output_path) {
          onLog?.('success', `[Image Translate] Saved -> "${res.output_path}"`);
          return {
            ok: true,
            outputPath: res.output_path,
            filename: res.filename || path.basename(res.output_path),
            mediaUrl: `media://image?path=${encodeURIComponent(res.output_path)}`,
            khmerTitle: res.khmer_title || '',
            detectedLines: Array.isArray(res.detected_lines) ? res.detected_lines : [],
            width: Number(res.width) || 0,
            height: Number(res.height) || 0,
            outputSize: res.output_size || outputSize,
            provider: 'gemini-router',
            model: res.model || routerModel
          };
        }
      }
    } catch (err) {
      routerErr = err;
      onLog?.('warn', `[Image Translate] Gemini Router failed (${err.message}); checking Gemini API fallback...`);
    }
  }

  const geminiKeys = Array.isArray(settings.geminiKeys)
    ? settings.geminiKeys.map((k) => String(k || '').trim()).filter(Boolean)
    : [];
  for (const key of geminiKeys) {
    try {
      return await translateImageViaGeminiApi({
        imagePath: cleanPath,
        outputDir: cleanOutDir,
        outputFilename,
        customKhmerText,
        outputSize,
        apiKey: key,
        onLog
      });
    } catch (err) {
      routerErr = err;
    }
  }

  throw new Error(
    routerErr?.message ||
      'មិនអាចបកប្រែរូបភាពបានទេ — សូមពិនិត្យថាមានគណនី Google ក្នុង Gemini Router (ឬ Gemini API Key) ដែលកំពុងដើរ។'
  );
}

async function resizeImageToOutputPreset({
  imagePath,
  outputDir = '',
  outputFilename = '',
  outputSize = 'fb_reels_1080x1920',
  onLog = null
}) {
  const cleanPath = String(imagePath || '').trim();
  if (!cleanPath || !fs.existsSync(cleanPath)) {
    throw new Error(`រកមិនឃើញឯកសាររូបភាព៖ ${cleanPath}`);
  }
  const preset = String(outputSize || 'fb_reels_1080x1920').trim().toLowerCase();
  const srcExt = path.extname(cleanPath).toLowerCase() || '.jpg';
  const targetExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(srcExt) ? srcExt : '.jpg';
  const outDir = String(outputDir || '').trim() || path.dirname(cleanPath);
  fs.mkdirSync(outDir, { recursive: true });
  const suffix = preset === 'original' ? '_copy' : `_${preset}`;
  const stem = outputFilename
    ? path.basename(outputFilename, path.extname(outputFilename))
    : `${path.basename(cleanPath, srcExt)}${suffix}`;
  const finalPath = resolveUniqueOutputPath(outDir, stem, targetExt, cleanPath);

  const appRoot = path.resolve(__dirname, '..');
  const scriptPath = path.join(appRoot, 'scripts', 'resize_thumbnail.py');
  const pyExe = resolvePythonExecutable(appRoot);
  const res = await runCommandWithLogs(pyExe, [scriptPath, '--in', cleanPath, '--out', finalPath, '--preset', preset]);
  const lines = String(res.stdout || '').trim().split(/\r?\n/).filter(Boolean);
  const parsed = JSON.parse(lines[lines.length - 1] || '{}');
  onLog?.('success', `[Image Resize] Saved -> "${finalPath}" (${parsed.width || 0}x${parsed.height || 0})`);
  return {
    ok: true,
    outputPath: finalPath,
    filename: path.basename(finalPath),
    mediaUrl: `media://image?path=${encodeURIComponent(finalPath)}`,
    khmerTitle: path.basename(cleanPath, srcExt),
    detectedLines: [],
    width: Number(parsed.width) || 0,
    height: Number(parsed.height) || 0,
    outputSize: parsed.preset || preset,
    provider: 'local-resize',
    model: 'resize-only'
  };
}

module.exports = {
  translateImageToKhmer,
  resizeImageToOutputPreset,
  sanitizeFilenamePart,
  resolveUniqueOutputPath
};
