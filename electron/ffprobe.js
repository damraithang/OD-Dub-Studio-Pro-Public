const { execFile, execFileSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const SUPPORTED_VIDEO_EXTENSIONS = new Set(['.mp4', '.mkv', '.mov', '.avi', '.webm']);

function resolveBinary(name) {
  const envKey = name.toUpperCase() + '_PATH';
  if (process.env[envKey] && fs.existsSync(process.env[envKey])) {
    return process.env[envKey];
  }
  const winDefaults = [
    path.join('C:\\Program Files\\FFmpeg', `${name}.exe`),
    path.join('C:\\ffmpeg\\bin', `${name}.exe`)
  ];
  for (const candidate of winDefaults) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return name;
}

function getFFmpegPath() {
  return resolveBinary('ffmpeg');
}

function getFFprobePath() {
  return resolveBinary('ffprobe');
}

function isSupportedVideoFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return SUPPORTED_VIDEO_EXTENSIONS.has(ext);
}

function scanMediaEntries(inputPaths, maxDepth = 6) {
  const rawCollected = [];
  const seen = new Set();
  const rootStats = new Map();

  function walk(targetPath, depth, rootDirInfo) {
    if (!targetPath || depth > maxDepth) return;
    let stat;
    try {
      stat = fs.lstatSync(targetPath);
    } catch {
      return;
    }

    if (stat.isSymbolicLink()) {
      try {
        stat = fs.statSync(targetPath);
      } catch {
        return;
      }
    }

    if (stat.isDirectory()) {
      const resolvedDir = path.resolve(targetPath);
      const nextRoot = rootDirInfo || { rootPath: resolvedDir, rootName: path.basename(resolvedDir) || 'folder' };
      if (!rootStats.has(nextRoot.rootPath)) {
        rootStats.set(nextRoot.rootPath, { hasRootFile: false, hasNestedFile: false, topSubdirs: new Set() });
      }
      let entries;
      try {
        entries = fs.readdirSync(targetPath, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
      for (const entry of entries) {
        walk(path.join(targetPath, entry.name), depth + 1, nextRoot);
      }
      return;
    }

    if (stat.isFile() && isSupportedVideoFile(targetPath)) {
      const normalized = path.resolve(targetPath);
      if (!seen.has(normalized)) {
        seen.add(normalized);
        let rel = '';
        if (rootDirInfo) {
          const parentDir = path.dirname(normalized);
          const candidate = path.relative(rootDirInfo.rootPath, parentDir);
          if (candidate && !candidate.startsWith('..') && !path.isAbsolute(candidate)) {
            rel = candidate;
          }
          const st = rootStats.get(rootDirInfo.rootPath);
          if (st) {
            if (rel) {
              st.hasNestedFile = true;
              const firstSeg = rel.split(/[\\/]+/).filter(Boolean)[0];
              if (firstSeg) st.topSubdirs.add(firstSeg);
            } else {
              st.hasRootFile = true;
            }
          }
        }
        rawCollected.push({ filePath: normalized, rootDirInfo, rel });
      }
    }
  }

  for (const p of inputPaths || []) {
    walk(p, 0, null);
  }

  const inputDirCount = rootStats.size;
  return rawCollected.map(({ filePath, rootDirInfo, rel }) => {
    if (!rootDirInfo) {
      return { filePath, relativeFolder: '', folderGroup: '' };
    }
    const st = rootStats.get(rootDirInfo.rootPath);
    const stripSingleContainer =
      inputDirCount === 1 && st && !st.hasRootFile && st.topSubdirs.size > 1;
    const relativeFolder = rel
      ? (stripSingleContainer ? rel : path.join(rootDirInfo.rootName, rel))
      : rootDirInfo.rootName;
    const folderGroup = relativeFolder.split(/[\\/]+/).filter(Boolean)[0] || rootDirInfo.rootName;
    return {
      filePath,
      relativeFolder: relativeFolder.replace(/\\/g, '/'),
      folderGroup
    };
  });
}

function scanMediaPaths(inputPaths, maxDepth = 6) {
  return scanMediaEntries(inputPaths, maxDepth).map((entry) => entry.filePath);
}

function parseFrameRate(rateStr) {
  if (!rateStr || rateStr === '0/0') return 30;
  if (rateStr.includes('/')) {
    const [num, den] = rateStr.split('/').map(Number);
    if (den && Number.isFinite(num / den) && num / den > 0) {
      return Math.round((num / den) * 1000) / 1000;
    }
  }
  const n = Number(rateStr);
  return Number.isFinite(n) && n > 0 ? n : 30;
}

function resolveDisplayDimensions(videoStream) {
  const rawRot =
    videoStream?.tags?.rotate ??
    (Array.isArray(videoStream?.side_data_list)
      ? videoStream.side_data_list.find((d) => Number.isFinite(Number(d?.rotation)))?.rotation
      : 0);
  const rotNorm = Math.abs(Math.round(Number(rawRot) || 0)) % 360;
  const isQuarterRotated = rotNorm === 90 || rotNorm === 270;
  const codedW = Math.round(Number(videoStream?.width) || 0);
  const codedH = Math.round(Number(videoStream?.height) || 0);
  const width = isQuarterRotated ? codedH : codedW;
  const height = isQuarterRotated ? codedW : codedH;
  return {
    width: width > 0 ? width : 1280,
    height: height > 0 ? height : 720
  };
}

function probeVideoDimensionsSync(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const stdout = execFileSync(
      getFFprobePath(),
      [
        '-v', 'quiet',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height,side_data_list:stream_tags=rotate',
        '-of', 'json',
        filePath
      ],
      { encoding: 'utf8', timeout: 5000, windowsHide: true }
    );
    const parsed = JSON.parse(stdout || '{}');
    const vs = Array.isArray(parsed.streams) ? parsed.streams[0] : null;
    if (!vs) return null;
    const dims = resolveDisplayDimensions(vs);
    if (Number(vs.width) > 0 && Number(vs.height) > 0) {
      return {
        width: Math.max(2, dims.width % 2 === 0 ? dims.width : dims.width - 1),
        height: Math.max(2, dims.height % 2 === 0 ? dims.height : dims.height - 1)
      };
    }
  } catch {
    // ignore sync probe failure
  }
  return null;
}

function probeVideo(filePath) {
  return new Promise((resolve) => {
    let stat = null;
    try {
      stat = fs.statSync(filePath);
    } catch {
      stat = null;
    }
    const fallback = {
      filePath,
      name: path.basename(filePath),
      size: stat ? stat.size : 0,
      duration: 0,
      width: 1280,
      height: 720,
      fps: 30,
      rawFrameRate: '30/1',
      pixFmt: 'yuv420p',
      sampleAspectRatio: '1:1',
      videoTimeBase: '',
      videoTimescale: 0,
      videoCodec: 'unknown',
      audioCodec: 'unknown',
      audioSampleRate: 0,
      audioChannels: 0,
      audioTimeBase: '',
      hasAudio: false,
      needsPreviewProxy: false
    };

    const ffprobe = getFFprobePath();
    execFile(
      ffprobe,
      ['-v', 'quiet', '-probesize', '1000000', '-analyzeduration', '1000000', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { windowsHide: true, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(fallback);
          return;
        }
        try {
          const data = JSON.parse(stdout);
          const streams = Array.isArray(data.streams) ? data.streams : [];
          const videoStream = streams.find((s) => s.codec_type === 'video');
          const audioStream = streams.find((s) => s.codec_type === 'audio');
          const duration = Number(data.format?.duration || videoStream?.duration || 0) || 0;
          const size = Number(data.format?.size || stat?.size || 0) || 0;
          const ext = path.extname(filePath).toLowerCase();
          const vCodec = (videoStream?.codec_name || 'unknown').toLowerCase();
          const aCodec = (audioStream?.codec_name || 'none').toLowerCase();
          const dims = resolveDisplayDimensions(videoStream);
          const nativeWebCodecs = new Set(['h264', 'vp8', 'vp9', 'av1']);
          const nativeWebContainers = new Set(['.mp4', '.webm', '.mov']);
          const needsPreviewProxy = !nativeWebContainers.has(ext) || !nativeWebCodecs.has(vCodec);
          const canFastRemux = vCodec === 'h264' && (ext === '.mkv' || ext === '.mov');
          const pixFmt = String(videoStream?.pix_fmt || 'unknown').toLowerCase();
          const rawSar = String(videoStream?.sample_aspect_ratio || '').trim();
          const sampleAspectRatio = !rawSar || rawSar === '0:1' || rawSar.toUpperCase() === 'N/A' ? '1:1' : rawSar;
          const videoTimeBase = String(videoStream?.time_base || '');
          const tbMatch = /^1\/(\d+)$/.exec(videoTimeBase);
          const videoTimescale = tbMatch ? Number(tbMatch[1]) || 0 : 0;
          const rawRateCandidate = String(videoStream?.avg_frame_rate || videoStream?.r_frame_rate || '');
          const rawFrameRate = /^\d+\/\d+$/.test(rawRateCandidate) && !rawRateCandidate.endsWith('/0')
            ? rawRateCandidate
            : '';

          resolve({
            filePath,
            name: path.basename(filePath),
            size,
            duration,
            width: dims.width,
            height: dims.height,
            fps: parseFrameRate(videoStream?.avg_frame_rate || videoStream?.r_frame_rate),
            rawFrameRate,
            pixFmt,
            sampleAspectRatio,
            videoTimeBase,
            videoTimescale,
            videoCodec: vCodec,
            audioCodec: aCodec,
            audioSampleRate: audioStream ? Number(audioStream.sample_rate) || 0 : 0,
            audioChannels: audioStream ? Number(audioStream.channels) || 0 : 0,
            audioTimeBase: audioStream ? String(audioStream.time_base || '') : '',
            hasAudio: Boolean(audioStream),
            needsPreviewProxy,
            canFastRemux
          });
        } catch {
          resolve(fallback);
        }
      }
    );
  });
}

function generateThumbnail(filePath, _tempDir, _itemId, duration = 0) {
  const ffmpeg = getFFmpegPath();
  const extractJpeg = (seekSec, keyframeOnly) =>
    new Promise((resolve) => {
      const args = [
        '-v',
        'error',
        ...(seekSec > 0 ? ['-ss', seekSec.toFixed(2)] : []),
        ...(keyframeOnly ? ['-skip_frame', 'nokey'] : []),
        '-i',
        filePath,
        '-an',
        '-sn',
        '-dn',
        '-vframes',
        '1',
        '-vf',
        'scale=120:-2',
        '-q:v',
        '7',
        '-f',
        'image2pipe',
        '-vcodec',
        'mjpeg',
        'pipe:1'
      ];
      execFile(
        ffmpeg,
        args,
        { windowsHide: true, timeout: 10000, encoding: 'buffer', maxBuffer: 4 * 1024 * 1024 },
        (err, stdout) => {
          if (err || !Buffer.isBuffer(stdout) || stdout.length < 64) {
            resolve(null);
            return;
          }
          resolve(`data:image/jpeg;base64,${stdout.toString('base64')}`);
        }
      );
    });

  const seekSec = duration > 2 ? Math.min(2, duration * 0.15) : duration > 0 ? 0 : 0.5;
  return extractJpeg(seekSec, true).then((img) => img || extractJpeg(0, false));
}

const pendingPreviewProxies = new Map();

function createPreviewProxy(filePath, cacheDir, itemId, onLog, meta = null) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const proxyPath = path.join(cacheDir, `proxy_${itemId}.mp4`);
  if (fs.existsSync(proxyPath) && fs.statSync(proxyPath).size > 0) {
    return Promise.resolve(proxyPath);
  }
  if (pendingPreviewProxies.has(itemId)) {
    return pendingPreviewProxies.get(itemId);
  }

  const job = new Promise((resolve, reject) => {
    const tempPartPath = path.join(cacheDir, `proxy_${itemId}.part.mp4`);
    try {
      if (fs.existsSync(tempPartPath)) fs.unlinkSync(tempPartPath);
    } catch {
      // ignore stale part cleanup error
    }

    const ffmpeg = getFFmpegPath();
    const canRemux = Boolean(meta?.canFastRemux);
    const audioCodec = String(meta?.audioCodec || '').toLowerCase();
    const canCopyAudio = audioCodec === 'aac' || audioCodec === 'mp3' || audioCodec === 'none';

    const args = canRemux
      ? [
          '-y',
          '-i',
          filePath,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-c:v',
          'copy',
          '-c:a',
          canCopyAudio ? 'copy' : 'aac',
          ...(canCopyAudio ? [] : ['-b:a', '128k']),
          '-movflags',
          '+faststart',
          tempPartPath
        ]
      : [
          '-y',
          '-i',
          filePath,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '27',
          '-threads',
          '0',
          '-pix_fmt',
          'yuv420p',
          '-vf',
          "scale='if(gt(iw,ih),min(1280,trunc(iw/2)*2),min(720,trunc(iw/2)*2))':-2",
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          tempPartPath
        ];

    onLog?.(
      'info',
      canRemux
        ? `[Preview Proxy] Fast remuxing ${path.basename(filePath)} (stream copy)...`
        : `[Preview Proxy] Creating 720p preview proxy for ${path.basename(filePath)} in background...`
    );

    const child = spawn(ffmpeg, args, { windowsHide: true });
    let stderrTail = '';
    child.stderr.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-1200);
    });
    child.on('error', (err) => {
      reject(err);
    });
    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(tempPartPath) && fs.statSync(tempPartPath).size > 0) {
        try {
          fs.renameSync(tempPartPath, proxyPath);
          onLog?.('success', `[Preview Proxy] Ready: ${proxyPath}`);
          resolve(proxyPath);
          return;
        } catch (renameErr) {
          reject(renameErr);
          return;
        }
      }
      try {
        if (fs.existsSync(tempPartPath)) fs.unlinkSync(tempPartPath);
      } catch {
        // ignore cleanup error
      }
      onLog?.('error', `[Preview Proxy] Failed (code ${code}): ${stderrTail}`);
      reject(new Error(`Preview proxy failed with exit code ${code}`));
    });
  }).finally(() => {
    pendingPreviewProxies.delete(itemId);
  });

  pendingPreviewProxies.set(itemId, job);
  return job;
}

module.exports = {
  SUPPORTED_VIDEO_EXTENSIONS,
  getFFmpegPath,
  getFFprobePath,
  isSupportedVideoFile,
  scanMediaEntries,
  scanMediaPaths,
  probeVideo,
  probeVideoDimensionsSync,
  resolveDisplayDimensions,
  generateThumbnail,
  createPreviewProxy
};
