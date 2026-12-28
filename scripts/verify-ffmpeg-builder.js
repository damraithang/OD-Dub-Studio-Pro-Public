const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const { getFFmpegPath, probeVideo, generateThumbnail, scanMediaPaths } = require('../electron/ffprobe');
const { StudioStorage } = require('../electron/storage');
const { PipelineRunner } = require('../electron/pipeline');

const rootDir = path.resolve(__dirname, '..');
const testTempRoot = path.join(rootDir, 'temp', 'verify_run');

function main() {
  fs.rmSync(testTempRoot, { recursive: true, force: true });
  fs.mkdirSync(testTempRoot, { recursive: true });

  const ffmpeg = getFFmpegPath();
  const sampleVideo = path.join(testTempRoot, 'sample_cn.mp4');
  const sampleLogo = path.join(testTempRoot, 'logo.png');
  const sampleThumb = path.join(testTempRoot, 'intro_thumb.png');

  console.log('1. Generating synthetic test video + PNG assets via FFmpeg...');
  execFileSync(ffmpeg, [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=1.5:size=1280x720:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    sampleVideo
  ], { stdio: 'ignore' });

  execFileSync(ffmpeg, [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=gold:s=200x100',
    '-frames:v', '1',
    sampleLogo
  ], { stdio: 'ignore' });

  execFileSync(ffmpeg, [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=cyan:s=720x1280',
    '-frames:v', '1',
    sampleThumb
  ], { stdio: 'ignore' });

  return runAsyncTests(sampleVideo, sampleLogo, sampleThumb);
}

async function runAsyncTests(sampleVideo, sampleLogo, sampleThumb) {
  console.log('2. Testing scanMediaPaths & probeVideo & generateThumbnail...');
  const found = scanMediaPaths([testTempRoot]);
  assert.strictEqual(found.length, 1, 'Expected 1 sample video in folder scan');

  const meta = await probeVideo(sampleVideo);
  assert.strictEqual(meta.hasAudio, true, 'Sample video must have audio');
  assert(meta.duration >= 1.4, `Expected duration >= 1.4s, got ${meta.duration}`);

  const thumbUrl = await generateThumbnail(sampleVideo, testTempRoot, 'test01', meta.duration);
  assert(thumbUrl && thumbUrl.startsWith('data:image/jpeg;base64,'), 'Thumbnail generation failed');

  console.log('3. Running full 6-Stage AI Pipeline + complex FFmpeg render...');
  const storage = new StudioStorage(testTempRoot);
  const stagesSeen = new Set();
  const logs = [];

  const runner = new PipelineRunner({
    storage,
    appRoot: rootDir,
    onProgress: (ev) => {
      if (ev.stage) stagesSeen.add(ev.stage);
    },
    onLog: (level, msg) => {
      logs.push(`[${level}] ${msg}`);
    }
  });

  const videoItem = { ...meta, id: 'test01' };
  const project = {
    aspectRatio: '9:16',
    fitMode: 'contain',
    color: { brightness: 106, contrast: 114, saturation: 120, hue: 5, sepia: 15, blur: 0 },
    blurBoxes: [{ id: 'b1', xPct: 10, yPct: 75, wPct: 80, hPct: 12, intensity: 14 }],
    mediaOverlays: [{ id: 'm1', name: 'logo.png', filePath: sampleLogo, xPct: 68, yPct: 5, wPct: 24, hPct: 14, opacity: 0.9 }],
    textOverlays: [{
      id: 't1',
      text: 'រឿងភាគចិននិយាយខ្មែរ',
      xPct: 10,
      yPct: 10,
      wPct: 80,
      hPct: 12,
      color: '#fde047',
      fontSize: 24,
      shadow: true,
      badge: true,
      badgeColor: '#0f172a'
    }],
    subtitles: [
      { id: 's1', start: 0.1, end: 1.3, text: '你好，相信我！', kmText: '' }
    ],
    subtitleStyle: { color: '#ffffff', bgColor: '#090d16', showBg: true, fontSize: 22 },
    introThumb: { enabled: true, filePath: sampleThumb, duration: 0.25 }
  };

  const result = await runner.runFullPipeline({
    video: videoItem,
    project,
    settings: storage.loadSettings()
  });

  assert(fs.existsSync(result.outputPath), 'Exported MP4 file missing');
  const outMeta = await probeVideo(result.outputPath);
  console.log(`4. Probed exported output: ${outMeta.width}x${outMeta.height}, duration=${outMeta.duration}s, hasAudio=${outMeta.hasAudio}`);

  assert.strictEqual(outMeta.width, 1080, 'Expected 9:16 width 1080');
  assert.strictEqual(outMeta.height, 1920, 'Expected 9:16 height 1920');
  assert.strictEqual(outMeta.hasAudio, true, 'Expected exported video to retain audio');
  assert(outMeta.duration >= 1.65, `Expected duration >= 1.65s (1.5s + 0.25s intro), got ${outMeta.duration}`);

  for (const s of ['separate', 'transcribe', 'gender', 'translate', 'speech', 'export']) {
    assert(stagesSeen.has(s), `Missing stage event: ${s}`);
  }
  assert(result.subtitles[0].kmText.length > 0, 'Expected CN -> KM translation output');

  console.log('ALL FFMPEG & 6-STAGE PIPELINE CHECKS PASSED!');
  fs.rmSync(testTempRoot, { recursive: true, force: true });
}

main().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});
