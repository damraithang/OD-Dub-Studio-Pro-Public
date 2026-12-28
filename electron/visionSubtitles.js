const fs = require('fs');
const path = require('path');
const { resolvePythonExecutable, runCommandWithLogs } = require('./asrRunner');

async function extractBatchSubtitleBoards({
  videoPath,
  chunks,
  appRoot,
  tempDir,
  onLog = null,
  signal = null
}) {
  const boardMap = new Map();
  if (!videoPath || !fs.existsSync(videoPath) || !Array.isArray(chunks) || chunks.length === 0) {
    return { boardMap, cleanup: () => {} };
  }

  const jobDir = path.join(tempDir || path.join(appRoot, 'temp'), `vis_board_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  const inJson = path.join(jobDir, 'batches.json');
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
    const pythonExe = resolvePythonExecutable(appRoot);
    const res = await runCommandWithLogs(
      pythonExe,
      [workerScript, '--video', videoPath, '--in', inJson, '--out-dir', outDir],
      null,
      {},
      signal
    );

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
      onLog?.('info', `[Vision OCR] Extracted ${boardMap.size} subtitle storyboard(s) from video frames to verify hardsubs.`);
    }
  } catch (err) {
    if (signal?.aborted || String(err?.message || '').toLowerCase().includes('cancelled')) {
      cleanup();
      throw err;
    }
    onLog?.('warn', `[Vision OCR] Storyboard extraction skipped (${err.message}); translating from ASR text.`);
  }

  return { boardMap, cleanup };
}

module.exports = {
  extractBatchSubtitleBoards
};
