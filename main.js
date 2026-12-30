const electron = require('electron');
const path = require('path');

if (typeof electron === 'string' || !electron || !electron.protocol) {
  if (typeof electron !== 'string') {
    console.error('Electron main-process API is unavailable.');
    process.exit(1);
  }
  if (process.env.OD_ELECTRON_BOOTSTRAPPED === '1') {
    console.error('Electron runtime failed to initialize (ELECTRON_RUN_AS_NODE is active).');
    process.exit(1);
  }

  const { spawn } = require('child_process');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.OD_ELECTRON_BOOTSTRAPPED = '1';

  const extraArgs = process.argv.slice(1).filter((arg) => {
    if (!arg) return false;
    if (arg.startsWith('-')) return true;
    const resolved = path.resolve(arg);
    return resolved !== __filename && resolved !== __dirname;
  });

  const hasInspector = Boolean(process.env.VSCODE_INSPECTOR_OPTIONS);
  const child = spawn(electron, [__dirname, ...extraArgs], {
    cwd: __dirname,
    env,
    stdio: hasInspector ? 'inherit' : ['inherit', 'pipe', 'pipe']
  });

  if (!hasInspector) {
    const forwardStream = (stream, logFn) => {
      let buffer = '';
      stream.on('data', (chunk) => {
        buffer += chunk.toString();
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.length > 0) logFn(line);
        }
      });
      stream.on('end', () => {
        if (buffer.length > 0) logFn(buffer);
      });
    };

    if (child.stdout) forwardStream(child.stdout, console.log);
    if (child.stderr) forwardStream(child.stderr, console.error);
  }

  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
    process.on(sig, () => {
      try {
        const { killChildTree } = require('./electron/asrRunner');
        killChildTree(child, true);
      } catch {
        if (!child.killed) {
          try { child.kill('SIGTERM'); } catch {}
        }
      }
      try {
        const { emptyDirectory } = require('./electron/storage');
        emptyDirectory(path.join(__dirname, 'temp'));
      } catch {}
    });
  }

  process.once('exit', () => {
    try {
      const { emptyDirectory } = require('./electron/storage');
      emptyDirectory(path.join(__dirname, 'temp'));
    } catch {}
  });

  child.on('error', (err) => {
    console.error('Failed to launch Electron:', err);
    process.exit(1);
  });

  child.on('close', (code, signal) => {
    try {
      const { emptyDirectory } = require('./electron/storage');
      emptyDirectory(path.join(__dirname, 'temp'));
    } catch {}
    process.exit(code ?? (signal ? 1 : 0));
  });
  return;
}

const { app, BrowserWindow, ipcMain, dialog, shell, protocol, Menu, clipboard } = electron;
const fs = require('fs');
const crypto = require('crypto');

const {
  scanMediaEntries,
  scanMediaPaths,
  probeVideo,
  generateThumbnail,
  createPreviewProxy,
  getFFmpegPath,
  getFFprobePath
} = require('./electron/ffprobe');
const { StudioStorage, emptyDirectory, cleanVideoTempFolders } = require('./electron/storage');
const { PipelineRunner, buildExportVideoPath, resolveExportDir, mergeExportedVideos } = require('./electron/pipeline');
const {
  translateLinesCnToKm,
  translateWithAutoFallback,
  checkConfiguredProviderKeys,
  getTranslateEnvironmentStatus,
  setupLocalNllbModel
} = require('./electron/translator');
const { GeminiRouterManager } = require('./electron/geminiRouterManager');
const { translateImageToKhmer, resizeImageToOutputPreset } = require('./electron/imageTranslator');
const { extractAndTranslateScreenText, sanitizeOcrRegions } = require('./electron/visionSubtitles');
const { resolveGroqKeys, fetchAvailableGroqChatModels } = require('./electron/groqClient');
const { buildFFmpegExportCommand } = require('./electron/ffmpegBuilder');
const {
  getAsrEnvironmentStatus,
  setupAllAsrModels,
  ensureAsrReadyOnStartup,
  runLocalTranscript,
  buildSrtText
} = require('./electron/asrRunner');
const {
  generateKhmerDubForProject,
  generateSingleCueVoice,
  remixKhmerDubBgm,
  exportDubAudioFile,
  getTtsEnvironmentStatus,
  setupOfflineTtsModel
} = require('./electron/ttsRunner');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true
    }
  }
]);

const MIME_MAP = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg'
};

let mainWindow = null;
let storage = null;
let pipelineRunner = null;
let geminiRouterManager = null;

function sendLog(level, message, skipConsole = false) {
  const entry = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toLocaleTimeString('en-GB', { hour12: false }),
    level,
    message: String(message)
  };
  if (!skipConsole) {
    const formatted = `[${entry.timestamp}] [${String(level || 'info').toUpperCase()}] ${entry.message}`;
    if (level === 'error') {
      console.error(formatted);
    } else if (level === 'warn') {
      console.warn(formatted);
    } else {
      console.log(formatted);
    }
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('studio:log', entry);
  }
}

function handleIpc(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return await handler(event, ...args);
    } catch (err) {
      const detail = err?.stack || err?.message || String(err);
      console.error(`[IPC:${channel}]`, detail);
      sendLog('error', `[IPC:${channel}] ${err?.message || detail}`, true);
      throw err;
    }
  });
}

const pendingVideoMeta = new Map();
const resolvedVideoMeta = new Map();
const ingestedPathsById = new Map();
let ingestEpoch = 0;
let proxyQueueTail = Promise.resolve();

function queuePreviewProxyGeneration(filePath, id, meta) {
  proxyQueueTail = proxyQueueTail
    .catch(() => {})
    .then(async () => {
      const readyPath = await createPreviewProxy(filePath, storage.proxyDir, id, sendLog, meta);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('media:proxy-ready', {
          videoId: id,
          previewUrl: `media://video?path=${encodeURIComponent(readyPath)}`
        });
      }
      return readyPath;
    });
  return proxyQueueTail;
}

function createWebFileStream(filePath, options = {}) {
  const nodeStream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024, ...options });
  let closed = false;
  return new ReadableStream({
    start(controller) {
      nodeStream.on('data', (chunk) => {
        if (closed) return;
        controller.enqueue(chunk);
        if (controller.desiredSize !== null && controller.desiredSize <= 0) {
          nodeStream.pause();
        }
      });
      nodeStream.on('end', () => {
        if (!closed) {
          closed = true;
          controller.close();
        }
      });
      nodeStream.on('error', (err) => {
        if (!closed) {
          closed = true;
          controller.error(err);
        }
      });
    },
    pull() {
      if (!closed) nodeStream.resume();
    },
    cancel() {
      closed = true;
      nodeStream.destroy();
    }
  });
}

function registerMediaProtocol() {
  protocol.handle('media', async (request) => {
    try {
      const parsed = new URL(request.url);
      const rawPath = parsed.searchParams.get('path');
      if (!rawPath) {
        return new Response('Missing media path', { status: 400 });
      }
      const filePath = path.resolve(rawPath);
      let stat;
      try {
        stat = fs.statSync(filePath);
      } catch {
        return new Response('File not found', { status: 404 });
      }

      const totalSize = stat.size;
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_MAP[ext] || 'application/octet-stream';
      const rangeHeader = request.headers.get('range');

      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
        if (!match) {
          return new Response('Invalid Range', { status: 416 });
        }
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
        if (start >= totalSize || start > end) {
          return new Response('Range Not Satisfiable', {
            status: 416,
            headers: { 'Content-Range': `bytes */${totalSize}` }
          });
        }
        const chunkSize = end - start + 1;
        const stream = createWebFileStream(filePath, { start, end });
        request.signal?.addEventListener('abort', () => { stream.cancel().catch(() => {}); }, { once: true });
        return new Response(stream, {
          status: 206,
          headers: {
            'Content-Range': `bytes ${start}-${end}/${totalSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunkSize),
            'Content-Type': contentType
          }
        });
      }

      const fullStream = createWebFileStream(filePath);
      request.signal?.addEventListener('abort', () => { fullStream.cancel().catch(() => {}); }, { once: true });
      return new Response(fullStream, {
        status: 200,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(totalSize),
          'Content-Type': contentType
        }
      });
    } catch (err) {
      console.error('[Media Protocol Error]', err?.stack || err);
      return new Response(`Media protocol error: ${err.message}`, { status: 500 });
    }
  });
}

function getWindowStatePayload() {
  return {
    isMaximized: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized()),
    isFocused: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
    platform: process.platform
  };
}

function sendWindowState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('window:state', getWindowStatePayload());
  }
}

function resolveAppIconPath() {
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(__dirname, 'assets', 'app-icon.ico'),
          path.join(__dirname, 'assets', 'app-icon.png'),
          path.join(__dirname, 'public', 'app-icon.png')
        ]
      : [
          path.join(__dirname, 'assets', 'app-icon.png'),
          path.join(__dirname, 'public', 'app-icon.png')
        ];
  return candidates.find((p) => fs.existsSync(p)) || '';
}

function createWindow() {
  const isMac = process.platform === 'darwin';
  const appIconPath = resolveAppIconPath();
  if (isMac && appIconPath && app.dock?.setIcon) {
    try {
      app.dock.setIcon(appIconPath);
    } catch {}
  }
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 880,
    minWidth: 1280,
    minHeight: 760,
    backgroundColor: '#141416',
    title: 'OD Dub Studio Pro',
    ...(appIconPath ? { icon: appIconPath } : {}),
    autoHideMenuBar: true,
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset',
          trafficLightPosition: { x: 14, y: 15 },
          vibrancy: 'under-window',
          visualEffectState: 'active'
        }
      : {
          frame: false,
          roundedCorners: true
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.on('maximize', sendWindowState);
  mainWindow.on('unmaximize', sendWindowState);
  mainWindow.on('focus', sendWindowState);
  mainWindow.on('blur', sendWindowState);

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, 'dist', 'index.html'));
  }

  mainWindow.webContents.on('context-menu', (_event, params) => {
    if (params.isEditable) {
      const menu = Menu.buildFromTemplate([
        { role: 'undo', enabled: params.editFlags?.canUndo !== false },
        { role: 'redo', enabled: params.editFlags?.canRedo !== false },
        { type: 'separator' },
        { role: 'cut', enabled: Boolean(params.editFlags?.canCut) },
        { role: 'copy', enabled: Boolean(params.editFlags?.canCopy) },
        { role: 'paste', enabled: params.editFlags?.canPaste !== false },
        { role: 'selectAll', enabled: params.editFlags?.canSelectAll !== false }
      ]);
      menu.popup({ window: mainWindow });
    } else if (params.selectionText && params.selectionText.trim()) {
      Menu.buildFromTemplate([{ role: 'copy' }]).popup({ window: mainWindow });
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    sendLog('info', `OD Dub Studio Pro initialized. FFmpeg: ${getFFmpegPath()} | FFprobe: ${getFFprobePath()}`);
  });

  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    const msgLevel = typeof event?.level === 'number' ? event.level : level;
    const msgText = typeof event?.message === 'string' ? event.message : message;
    const msgLine = typeof event?.lineNumber === 'number' ? event.lineNumber : line;
    const msgSource = typeof event?.sourceId === 'string' ? event.sourceId : sourceId;
    if (msgLevel >= 2) {
      const loc = msgSource ? ` (${msgSource}:${msgLine})` : '';
      if (msgLevel >= 3) {
        console.error(`[Renderer Error]${loc}:`, msgText);
      } else {
        console.warn(`[Renderer Warn]${loc}:`, msgText);
      }
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    const msg = `[Renderer Load Failed] (${errorCode}) ${errorDescription} -> ${validatedURL}`;
    console.error(msg);
    sendLog('error', msg, true);
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    const msg = `[Renderer Gone] reason=${details?.reason || 'unknown'} exitCode=${details?.exitCode ?? 'n/a'}`;
    console.error(msg);
    sendLog('error', msg, true);
  });
}

function makeVideoId(filePath) {
  return crypto.createHash('sha1').update(path.resolve(filePath)).digest('hex').slice(0, 12);
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const count = Math.min(Math.max(1, limit), items.length);
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        results[idx] = await worker(items[idx], idx);
      }
    })
  );
  return results;
}

function getFileStamp(filePath) {
  try {
    const st = fs.statSync(filePath);
    return { size: st.size, stamp: `${st.size}:${Math.trunc(st.mtimeMs)}` };
  } catch {
    return { size: 0, stamp: '0:0' };
  }
}

async function ensureVideoMetadata(video) {
  if (!video || !video.filePath) return video;
  const { stamp } = getFileStamp(video.filePath);
  const cached = resolvedVideoMeta.get(video.id);
  const hasValidDims = Number(video.width) > 0 && Number(video.height) > 0;
  if (video.metaReady && hasValidDims && (!cached || cached.cacheStamp === stamp)) return video;
  if (cached && cached.cacheStamp === stamp && Number(cached.width) > 0 && Number(cached.height) > 0) {
    return { ...video, ...cached, metaReady: true };
  }
  const pending = pendingVideoMeta.get(video.id);
  const meta = pending ? await pending : await probeVideo(video.filePath);
  if (meta) {
    resolvedVideoMeta.set(video.id, { ...meta, cacheStamp: stamp });
  }
  return { ...video, ...(meta || {}), metaReady: true };
}

async function ingestVideoFiles(rawPaths, activeVideoIds = []) {
  const entries = scanMediaEntries(rawPaths);
  if (entries.length === 0) {
    sendLog('warn', 'No supported video files (.mp4, .mkv, .mov, .avi, .webm) found in selection.');
    return [];
  }
  const files = entries.map((e) => e.filePath);

  const currentEpoch = ingestEpoch;
  const isBatchIngest = entries.length > 12;
  sendLog('info', `Adding ${entries.length} video file(s) instantly...`);

  const activeIdSet = new Set(Array.isArray(activeVideoIds) ? activeVideoIds : []);
  let existingProxyFiles = new Set();
  try {
    existingProxyFiles = new Set(fs.readdirSync(storage.proxyDir));
  } catch {}

  const fileStamps = new Map();
  let resetCount = 0;
  const initialItems = entries.map(({ filePath, relativeFolder, folderGroup }) => {
    const id = makeVideoId(filePath);
    ingestedPathsById.set(id, filePath);
    const isAlreadyActive = activeIdSet.has(id) || Boolean(pipelineRunner?.abortControllers?.has(id));
    if (!isAlreadyActive) {
      if (fs.existsSync(storage.getProjectFile(id))) {
        resetCount += 1;
      }
      storage.resetVideoArtifacts(id);
    }
    const { size, stamp } = getFileStamp(filePath);
    fileStamps.set(id, stamp);
    const cachedRaw = resolvedVideoMeta.get(id);
    const cachedMeta = cachedRaw && cachedRaw.cacheStamp === stamp ? cachedRaw : null;
    const proxyName = `proxy_${id}.mp4`;
    const cachedProxyPath = path.join(storage.proxyDir, proxyName);
    let previewPath = filePath;
    let proxyPreviewUrl = '';
    if (existingProxyFiles.has(proxyName)) {
      previewPath = cachedProxyPath;
      proxyPreviewUrl = `media://video?path=${encodeURIComponent(cachedProxyPath)}`;
    }
    return {
      filePath,
      relativeFolder,
      folderGroup,
      name: path.basename(filePath),
      size,
      duration: cachedMeta?.duration || 0,
      width: cachedMeta?.width || 0,
      height: cachedMeta?.height || 0,
      fps: cachedMeta?.fps || 30,
      videoCodec: cachedMeta?.videoCodec || 'probing',
      audioCodec: cachedMeta?.audioCodec || 'unknown',
      hasAudio: cachedMeta ? cachedMeta.hasAudio : true,
      needsPreviewProxy: Boolean(cachedMeta?.needsPreviewProxy),
      canFastRemux: Boolean(cachedMeta?.canFastRemux),
      metaReady: Boolean(cachedMeta),
      id,
      ext: path.extname(filePath).replace('.', '').toUpperCase() || 'MP4',
      thumbnail: cachedMeta?.thumbnail || null,
      previewUrl: `media://video?path=${encodeURIComponent(previewPath)}`,
      proxyPreviewUrl,
      savedProject: null
    };
  });
  if (resetCount > 0) {
    sendLog('info', `[Ingest] Cleared previous subtitles/dub cache for ${resetCount} re-imported video(s) -> starting fresh.`);
  }

  const metaFlushQueue = [];
  let flushTimer = null;
  const flushMetaBatch = () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (metaFlushQueue.length === 0 || currentEpoch !== ingestEpoch) {
      metaFlushQueue.length = 0;
      return;
    }
    const batch = metaFlushQueue.splice(0, metaFlushQueue.length);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('media:meta-ready', batch);
    }
  };
  const scheduleMetaUpdate = (entry) => {
    metaFlushQueue.push(entry);
    if (metaFlushQueue.length >= 12) {
      flushMetaBatch();
    } else if (!flushTimer) {
      flushTimer = setTimeout(flushMetaBatch, 180);
    }
  };

  let probedCount = 0;
  // Probe metadata first then extract thumbnail with low worker concurrency (3) + batched IPC so 220+ videos never freeze UI
  void runWithConcurrency(files, 3, async (filePath) => {
    if (currentEpoch !== ingestEpoch) return null;
    const id = makeVideoId(filePath);
    const stamp = fileStamps.get(id) || getFileStamp(filePath).stamp;
    const cached = resolvedVideoMeta.get(id);
    if (cached && cached.cacheStamp === stamp && cached.thumbnail) {
      probedCount += 1;
      return cached;
    }
    const job = (async () => {
      if (currentEpoch !== ingestEpoch) return null;
      const meta = await probeVideo(filePath);
      if (currentEpoch !== ingestEpoch) return null;
      const thumbnail = await generateThumbnail(filePath, storage.tempDir, id, meta.duration || 0);
      if (currentEpoch !== ingestEpoch) return null;

      const payload = { ...meta, thumbnail, cacheStamp: stamp, metaReady: true };
      resolvedVideoMeta.set(id, payload);
      probedCount += 1;

      scheduleMetaUpdate({ videoId: id, ...payload });

      if (!isBatchIngest) {
        sendLog(
          'success',
          `Loaded "${meta.name}" (${meta.width}x${meta.height}, ${meta.duration.toFixed(2)}s, ${meta.videoCodec})`
        );
      }

      if (meta.needsPreviewProxy && files.length <= 10) {
        const proxyName = `proxy_${id}.mp4`;
        const cachedProxyPath = path.join(storage.proxyDir, proxyName);
        if (existingProxyFiles.has(proxyName)) {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('media:proxy-ready', {
              videoId: id,
              previewUrl: `media://video?path=${encodeURIComponent(cachedProxyPath)}`
            });
          }
        } else {
          void queuePreviewProxyGeneration(filePath, id, meta).catch(() => {});
        }
      }
      return payload;
    })().finally(() => {
      pendingVideoMeta.delete(id);
    });

    pendingVideoMeta.set(id, job);
    return job;
  }).then(() => {
    flushMetaBatch();
    if (isBatchIngest && currentEpoch === ingestEpoch) {
      sendLog('success', `[Ingest] Metadata & thumbnails ready for ${probedCount}/${files.length} video(s).`);
    }
  });

  return initialItems;
}

function registerIpcHandlers() {
  handleIpc('dialog:open-videos', async (_event, activeVideoIds = []) => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'ជ្រើសរើសវីដេអូ (Select Chinese Drama / Video Files)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Video Files', extensions: ['mp4', 'mkv', 'mov', 'avi', 'webm'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    });
    if (res.canceled || res.filePaths.length === 0) return [];
    return ingestVideoFiles(res.filePaths, activeVideoIds);
  });

  handleIpc('dialog:open-folder', async (_event, activeVideoIds = []) => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'ជ្រើសរើស 1 ឬ ច្រើន Folder វីដេអូ (Select Video Folder(s))',
      properties: ['openDirectory', 'multiSelections']
    });
    if (res.canceled || res.filePaths.length === 0) return [];
    return ingestVideoFiles(res.filePaths, activeVideoIds);
  });

  handleIpc('media:ingest-paths', async (_event, payload) => {
    const pathsList = Array.isArray(payload) ? payload : (payload?.paths || []);
    const activeIds = Array.isArray(payload) ? [] : (payload?.activeVideoIds || []);
    return ingestVideoFiles(pathsList, activeIds);
  });

  handleIpc('media:ensure-proxy', async (_event, videoId) => {
    if (!videoId) return { ok: false };
    const filePath = ingestedPathsById.get(videoId);
    if (!filePath || !fs.existsSync(filePath)) return { ok: false };
    const meta = resolvedVideoMeta.get(videoId) || (await ensureVideoMetadata({ id: videoId, filePath }));
    if (!meta?.needsPreviewProxy) return { ok: false };
    const cachedProxyPath = path.join(storage.proxyDir, `proxy_${videoId}.mp4`);
    if (fs.existsSync(cachedProxyPath) && fs.statSync(cachedProxyPath).size > 0) {
      return { ok: true, previewUrl: `media://video?path=${encodeURIComponent(cachedProxyPath)}` };
    }
    const readyPath = await queuePreviewProxyGeneration(filePath, videoId, meta);
    return { ok: true, previewUrl: `media://video?path=${encodeURIComponent(readyPath)}` };
  });

  handleIpc('dialog:open-image', async (_event, title = 'Select Image') => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title,
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] }]
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const filePath = res.filePaths[0];
    return {
      filePath,
      name: path.basename(filePath),
      mediaUrl: `media://image?path=${encodeURIComponent(filePath)}`
    };
  });

  handleIpc('dialog:open-images', async (_event, title = 'ជ្រើសរើសរូបភាពសម្រាប់បកប្រែ') => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title,
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    });
    if (res.canceled || res.filePaths.length === 0) return [];
    return res.filePaths.map((filePath) => ({
      filePath,
      name: path.basename(filePath),
      mediaUrl: `media://image?path=${encodeURIComponent(filePath)}`
    }));
  });

  handleIpc('dialog:select-image-output-dir', async (_event, defaultDir = '') => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'ជ្រើសរើស Folder រក្សាទុករូបភាពបកប្រែរួច',
      ...(defaultDir && fs.existsSync(defaultDir) ? { defaultPath: defaultDir } : {}),
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  handleIpc('dialog:open-subtitle', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Open Subtitle File (.srt / .vtt)',
      properties: ['openFile'],
      filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt'] }]
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const filePath = res.filePaths[0];
    const content = fs.readFileSync(filePath, 'utf8');
    sendLog('info', `Loaded subtitle file "${path.basename(filePath)}" (${content.length} chars)`);
    return { filePath, name: path.basename(filePath), content };
  });

  handleIpc('dialog:select-export-dir', async () => {
    const current = storage.loadSettings().exportDir || storage.buildsDir;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Output Export Folder',
      ...(current && fs.existsSync(current) ? { defaultPath: current } : {}),
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const updated = storage.saveSettings({ exportDir: res.filePaths[0] });
    sendLog('info', `Export directory updated -> "${updated.exportDir}"`);
    return updated;
  });

  handleIpc('project:save', async (_event, { videoId, project }) => {
    const file = storage.saveProject(videoId, project);
    sendLog('success', `[Save All] Project state saved -> "${file}"`);
    return { ok: true, file };
  });

  handleIpc('project:load', async (_event, videoId) => {
    return storage.loadProject(videoId);
  });

  handleIpc('project:reset', async (_event, videoId) => {
    if (videoId && !pipelineRunner?.abortControllers?.has(videoId)) {
      storage.resetVideoArtifacts(videoId);
    }
    return { ok: true };
  });

  handleIpc('clipboard:read-text', async () => {
    return clipboard.readText();
  });

  handleIpc('settings:get', async () => {
    return storage.loadSettings();
  });

  handleIpc('settings:save', async (_event, patch) => {
    const saved = storage.saveSettings(patch);
    sendLog('info', `Studio settings updated.`);
    return saved;
  });

  handleIpc('ai:translate-subtitles', async (_event, { lines, video = null }) => {
    const settings = storage.loadSettings();
    return translateLinesCnToKm(
      lines || [],
      settings,
      sendLog,
      (keyUpdate) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('gemini:key-status', keyUpdate);
        }
      },
      {
        appRoot: __dirname,
        tempDir: storage.tempDir,
        video,
        geminiRouterManager,
        onGroqKeyStatus: (keyUpdate) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('groq:key-status', keyUpdate);
          }
        }
      }
    );
  });

  handleIpc('ai:translate-gemini', async (_event, { lines, video = null }) => {
    const settings = storage.loadSettings();
    const res = await translateWithAutoFallback(
      lines || [],
      settings,
      sendLog,
      (keyUpdate) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('gemini:key-status', keyUpdate);
        }
      },
      {
        appRoot: __dirname,
        tempDir: storage.tempDir,
        video,
        geminiRouterManager,
        onGroqKeyStatus: (keyUpdate) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('groq:key-status', keyUpdate);
          }
        }
      }
    );
    const settingsPatch = {};
    if (typeof res.activeKeyIndex === 'number') {
      settingsPatch.activeGeminiKeyIndex = res.activeKeyIndex;
    }
    if (typeof res.activeGroqKeyIndex === 'number') {
      settingsPatch.activeGroqKeyIndex = res.activeGroqKeyIndex;
    }
    if (res.resolvedGroqModel) {
      settingsPatch.groqModel = res.resolvedGroqModel;
    }
    if (Object.keys(settingsPatch).length > 0) {
      storage.saveSettings(settingsPatch);
    }
    return res;
  });

  handleIpc('ai:translate-gemini-router', async (_event, { lines, video = null }) => {
    const settings = storage.loadSettings();
    return translateWithAutoFallback(
      lines || [],
      { ...settings, translateMode: 'gemini-router' },
      sendLog,
      (keyUpdate) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('gemini:key-status', keyUpdate);
        }
      },
      {
        appRoot: __dirname,
        tempDir: storage.tempDir,
        video,
        geminiRouterManager,
        onGroqKeyStatus: (keyUpdate) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('groq:key-status', keyUpdate);
          }
        }
      }
    );
  });

  handleIpc('ai:translate-image', async (_event, payload = {}) => {
    const settings = storage.loadSettings();
    return translateImageToKhmer({
      imagePath: payload?.imagePath,
      outputDir: payload?.outputDir || '',
      outputFilename: payload?.outputFilename || '',
      customKhmerText: payload?.customKhmerText || '',
      outputSize: payload?.outputSize || 'fb_1280x720',
      settings,
      geminiRouterManager,
      onLog: sendLog
    });
  });

  handleIpc('ai:resize-image', async (_event, payload = {}) => {
    return resizeImageToOutputPreset({
      imagePath: payload?.imagePath,
      outputDir: payload?.outputDir || '',
      outputFilename: payload?.outputFilename || '',
      outputSize: payload?.outputSize || 'fb_1280x720',
      onLog: sendLog
    });
  });

  handleIpc('gemini-router:status', async () => {
    const settings = storage.loadSettings();
    return geminiRouterManager.getStatus(settings.geminiRouterPort);
  });

  handleIpc('gemini-router:start', async () => {
    const settings = storage.loadSettings();
    return geminiRouterManager.start({ port: settings.geminiRouterPort });
  });

  handleIpc('gemini-router:stop', async () => {
    await geminiRouterManager.stop();
    const settings = storage.loadSettings();
    return geminiRouterManager.getStatus(settings.geminiRouterPort);
  });

  handleIpc('gemini-router:login', async (_event, payload = '') => {
    const settings = storage.loadSettings();
    const opts =
      payload && typeof payload === 'object'
        ? {
            label: String(payload.label || '').trim(),
            mode: payload.mode === 'relogin' ? 'relogin' : 'add'
          }
        : {
            label: String(payload || '').trim(),
            mode: String(payload || '').trim() ? 'relogin' : 'add'
          };
    return geminiRouterManager.loginAccount({ ...opts, port: settings.geminiRouterPort });
  });

  handleIpc('gemini-router:add-cookie', async (_event, { email, psid, psidts }) => {
    const settings = storage.loadSettings();
    return geminiRouterManager.addCookieAccount({
      email,
      psid,
      psidts,
      port: settings.geminiRouterPort
    });
  });

  handleIpc('gemini-router:remove-account', async (_event, email) => {
    const settings = storage.loadSettings();
    return geminiRouterManager.removeAccount({ email, port: settings.geminiRouterPort });
  });

  handleIpc('gemini-router:reload', async () => {
    const settings = storage.loadSettings();
    return geminiRouterManager.reloadPool({ port: settings.geminiRouterPort });
  });

  handleIpc('gemini-router:clear-errors', async (_event, email = '') => {
    const settings = storage.loadSettings();
    return geminiRouterManager.clearErrors({ email, port: settings.geminiRouterPort });
  });

  handleIpc('gemini-router:refresh-quota', async (_event, email = '') => {
    const settings = storage.loadSettings();
    return geminiRouterManager.refreshQuota({ email, port: settings.geminiRouterPort });
  });

  handleIpc('groq:list-models', async () => {
    const settings = storage.loadSettings();
    const keys = resolveGroqKeys(settings);
    if (keys.length === 0) return [];
    const idx = Math.max(0, Math.min(keys.length - 1, Number(settings.activeGroqKeyIndex) || 0));
    return fetchAvailableGroqChatModels(keys[idx]);
  });

  handleIpc('ai:check-provider-keys', async () => {
    const rawSettings = storage.loadRawSettings();
    const res = await checkConfiguredProviderKeys(rawSettings, {
      onGeminiKeyStatus: (keyUpdate) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('gemini:key-status', keyUpdate);
        }
      },
      onGroqKeyStatus: (keyUpdate) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('groq:key-status', keyUpdate);
        }
      },
      onLog: sendLog
    });
    if (res?.duplicates?.some((d) => d.reason === 'duplicate_in_pool')) {
      res.cleanedSettings = storage.saveSettings({});
    }
    return res;
  });

  handleIpc('translate:status', async () => {
    return getTranslateEnvironmentStatus(__dirname);
  });

  handleIpc('translate:setup-nllb', async () => {
    return setupLocalNllbModel(__dirname, storage.tempDir, sendLog);
  });

  handleIpc('asr:status', async () => {
    return getAsrEnvironmentStatus(__dirname);
  });

  handleIpc('asr:setup-models', async () => {
    return setupAllAsrModels(__dirname, storage.tempDir, sendLog);
  });

  handleIpc('asr:ensure-startup', async () => {
    return ensureAsrReadyOnStartup(__dirname, storage.tempDir, sendLog);
  });

  handleIpc('asr:transcribe', async (_event, { video, modelId }) => {
    const settings = storage.loadSettings();
    const readyVideo = await ensureVideoMetadata(video);
    if (settings?.visionHardsubVerify) {
      const safeRegions = sanitizeOcrRegions(settings?.ocrRegions);
      if (safeRegions.length === 0) {
        throw new Error('សូមកំណត់ទីកន្លែងអក្សរលើអេក្រង់ (OCR Region) យ៉ាងហោចណាស់ 1 តំបន់ជាមុនសិន! (មិនយកសំឡេងមកបកប្រែឡើយ)');
      }
      return extractAndTranslateScreenText({
        videoPath: readyVideo.filePath,
        regions: safeRegions,
        appRoot: __dirname,
        tempDir: storage.tempDir,
        settings,
        onLog: sendLog,
        onGeminiKeyStatus: (keyUpdate) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('gemini:key-status', keyUpdate);
          }
        },
        geminiRouterManager
      });
    }
    const chosenModel = modelId || settings.asrModel || 'sensevoice-fsmn-vad';
    const res = await runLocalTranscript({
      appRoot: __dirname,
      video: readyVideo,
      modelId: chosenModel,
      tempDir: storage.tempDir,
      settings,
      onLog: sendLog,
      onGroqKeyStatus: (keyUpdate) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('groq:key-status', keyUpdate);
        }
      }
    });
    if (typeof res.activeGroqKeyIndex === 'number') {
      storage.saveSettings({ activeGroqKeyIndex: res.activeGroqKeyIndex });
    }
    return res;
  });

  handleIpc('subtitle:export-srt', async (_event, { videoName, cues, mode }) => {
    const base = path.basename(videoName || 'subtitles', path.extname(videoName || ''));
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Transcript / Translation (.srt)',
      defaultPath: path.join(storage.loadSettings().exportDir || storage.buildsDir, `${base}_${mode || 'km'}.srt`),
      filters: [{ name: 'SubRip Subtitle', extensions: ['srt'] }]
    });
    if (res.canceled || !res.filePath) return null;
    const srtText = buildSrtText(cues || [], mode);
    fs.writeFileSync(res.filePath, srtText, 'utf8');
    sendLog('success', `[SRT Export] Saved subtitle file -> "${res.filePath}"`);
    return { filePath: res.filePath };
  });

  handleIpc('tts:status', async () => getTtsEnvironmentStatus(__dirname));

  handleIpc('tts:setup-offline', async () => setupOfflineTtsModel(__dirname, sendLog));

  handleIpc('tts:generate', async (_event, { video, project }) => {
    const settings = storage.loadSettings();
    const readyVideo = await ensureVideoMetadata(video);
    return generateKhmerDubForProject({
      appRoot: __dirname,
      tempDir: storage.tempDir,
      video: readyVideo,
      project,
      settings,
      onLog: sendLog
    });
  });

  handleIpc('tts:generate-cue', async (_event, { video, cue }) => {
    const settings = storage.loadSettings();
    return generateSingleCueVoice({
      appRoot: __dirname,
      tempDir: storage.tempDir,
      video,
      cue,
      settings,
      onLog: sendLog
    });
  });

  handleIpc('tts:remix-bgm', async (_event, { video, project, bgmVolume }) => {
    const settings = storage.saveSettings({ ttsBgmVolume: Math.max(0, Math.min(150, Math.round(Number(bgmVolume) || 0))) });
    const readyVideo = await ensureVideoMetadata(video);
    return remixKhmerDubBgm({
      appRoot: __dirname,
      tempDir: storage.tempDir,
      video: readyVideo,
      project,
      settings,
      bgmVolume: settings.ttsBgmVolume,
      onLog: sendLog
    });
  });

  handleIpc('tts:export-audio', async (_event, { videoName, audioPath }) => {
    if (!audioPath || !fs.existsSync(audioPath)) {
      throw new Error('No generated Khmer voice audio found yet.');
    }
    const base = path.basename(videoName || 'khmer_voice', path.extname(videoName || ''));
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Save Generated Khmer Voice (.mp3 / .wav)',
      defaultPath: path.join(storage.loadSettings().exportDir || storage.buildsDir, `${base}_Khmer_Voice.mp3`),
      filters: [
        { name: 'MP3 Audio', extensions: ['mp3'] },
        { name: 'WAV Audio', extensions: ['wav'] }
      ]
    });
    if (res.canceled || !res.filePath) return null;
    await exportDubAudioFile(audioPath, res.filePath);
    sendLog('success', `[Khmer Voice] Saved audio -> "${res.filePath}"`);
    return { filePath: res.filePath };
  });

  handleIpc('pipeline:run-video', async (_event, { video, project }) => {
    const settings = storage.loadSettings();
    const readyVideo = await ensureVideoMetadata(video);
    return pipelineRunner.runFullPipeline({ video: readyVideo, project, settings });
  });

  handleIpc('pipeline:separate-audio', async (_event, { video }) => {
    const settings = storage.loadSettings();
    const readyVideo = await ensureVideoMetadata(video);
    return pipelineRunner.runSeparateOnly({ video: readyVideo, settings });
  });

  handleIpc('pipeline:export-video', async (_event, { video, project }) => {
    const settings = storage.loadSettings();
    const readyVideo = await ensureVideoMetadata(video);
    return pipelineRunner.runExportOnly({ video: readyVideo, project, settings });
  });

  handleIpc('pipeline:merge-videos', async (_event, { items, deleteParts }) => {
    const settings = storage.loadSettings();
    const res = await mergeExportedVideos({
      items,
      settings,
      fallbackExportDir: storage.buildsDir,
      tempDir: storage.tempDir,
      deleteParts: typeof deleteParts === 'boolean' ? deleteParts : settings?.deletePartsAfterMerge !== false,
      onLog: sendLog
    });
    if (pipelineRunner.abortControllers.size === 0) {
      await storage.cleanTempDirAsync({ keepProxyDir: false, attempts: 8, delayMs: 120 });
      sendLog('info', `[Temp] Merge finished — cleared all files in "${storage.tempDir}".`);
    }
    return res;
  });

  handleIpc('pipeline:preview-command', async (_event, { video, project }) => {
    const settings = storage.loadSettings();
    const readyVideo = await ensureVideoMetadata(video);
    const baseVis = project?.trackVisibility || {};
    const effectiveProject = {
      ...(project || {}),
      trackVisibility: {
        ...baseVis,
        subtitles: settings?.exportSubtitles !== false && baseVis.subtitles !== false
      }
    };
    const exportDir = resolveExportDir(settings, readyVideo, storage.buildsDir);
    const cmd = buildFFmpegExportCommand({
      ffmpegPath: getFFmpegPath(),
      inputVideoPath: readyVideo.filePath,
      outputPath: buildExportVideoPath(exportDir, readyVideo.name),
      hasSourceAudio: Boolean(readyVideo.hasAudio),
      fps: readyVideo.fps || 30,
      sourceWidth: readyVideo.width,
      sourceHeight: readyVideo.height,
      project: effectiveProject,
      assFilePath: path.join(storage.tempDir, `job_${readyVideo.id}`, 'overlays_subs.ass'),
      fontsDir: path.join(__dirname, 'assets', 'fonts')
    });
    const commandStr = `${cmd.executable} ${cmd.args.join(' ')}`;
    sendLog('command', `[FFmpeg Preview] ${commandStr}`);
    return commandStr;
  });

  handleIpc('pipeline:cancel', async (_event, videoId) => {
    if (videoId) {
      pipelineRunner.cancelVideo(videoId);
    } else {
      pipelineRunner.cancelAll();
    }
    if (!videoId || pipelineRunner.abortControllers.size === 0) {
      pipelineRunner.shutdownWorkers?.();
      await storage.cleanTempDirAsync({ keepProxyDir: false, attempts: 12, delayMs: 150 });
      sendLog('info', `[Temp] Cleared all files in "${storage.tempDir}".`);
    } else {
      await cleanVideoTempFolders(storage.tempDir, videoId);
      sendLog('info', `[Temp] Cleared temp files for cancelled video "${videoId}".`);
    }
    return { ok: true };
  });

  handleIpc('studio:clean', async () => {
    ingestEpoch += 1;
    pipelineRunner.cancelAll();
    pipelineRunner.shutdownWorkers?.();
    pendingVideoMeta.clear();
    resolvedVideoMeta.clear();
    ingestedPathsById.clear();
    storage.cleanTempAndQueue();
    await storage.cleanTempDirAsync({ keepProxyDir: false, attempts: 10, delayMs: 120 });
    sendLog('warn', '[Clean] Queue, preview stage, overlays, and temporary buffers cleared.');
    return { ok: true };
  });

  handleIpc('shell:open-external', async (_event, url) => {
    if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
      await shell.openExternal(url);
    }
  });

  handleIpc('shell:show-in-folder', async (_event, targetPath) => {
    if (targetPath && fs.existsSync(targetPath)) {
      shell.showItemInFolder(targetPath);
    }
  });

  handleIpc('shell:open-export-dir', async () => {
    const configured = storage.loadSettings().exportDir;
    const targetDir = configured || storage.buildsDir;
    fs.mkdirSync(targetDir, { recursive: true });
    const errMsg = await shell.openPath(targetDir);
    if (errMsg) {
      return { ok: false, path: targetDir, error: errMsg };
    }
    return { ok: true, path: targetDir };
  });

  handleIpc('window:get-state', async () => getWindowStatePayload());

  handleIpc('window:minimize', async () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.minimize();
    }
  });

  handleIpc('window:toggle-maximize', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return getWindowStatePayload();
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return getWindowStatePayload();
  });

  handleIpc('window:close', async () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.close();
    }
  });
}

process.on('uncaughtException', (err) => {
  console.error('[Main Uncaught Exception]', err?.stack || err);
  sendLog('error', `[Main Uncaught] ${err?.message || err}`, true);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Main Unhandled Rejection]', reason?.stack || reason);
  sendLog('error', `[Main Rejection] ${reason?.message || reason}`, true);
});

app.whenReady().then(() => {
  const sendGeminiKeyStatus = (keyUpdate) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('gemini:key-status', keyUpdate);
    }
  };
  const sendGroqKeyStatus = (keyUpdate) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('groq:key-status', keyUpdate);
    }
  };

  storage = new StudioStorage(__dirname);
  storage.cleanTempDir({ keepProxyDir: false });
  geminiRouterManager = new GeminiRouterManager({
    appRoot: __dirname,
    onLog: sendLog,
    onAccountEvent: (evt) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('gemini-router:account-event', evt);
      }
    }
  });
  const progressLastSent = new Map();
  pipelineRunner = new PipelineRunner({
    storage,
    appRoot: __dirname,
    geminiRouterManager,
    onGeminiKeyStatus: sendGeminiKeyStatus,
    onGroqKeyStatus: sendGroqKeyStatus,
    onProgress: (payload) => {
      if (!mainWindow || mainWindow.isDestroyed() || !payload?.videoId) return;
      const isTransient =
        payload.status === 'processing' &&
        Number(payload.progress) > 0 &&
        Number(payload.progress) < 100 &&
        !payload.subtitles &&
        !payload.dubbedAudioPath &&
        !payload.outputPath;
      if (isTransient) {
        const key = `${payload.videoId}:${payload.stage || 'stage'}`;
        const now = Date.now();
        if (now - (progressLastSent.get(key) || 0) < 150) return;
        progressLastSent.set(key, now);
      }
      mainWindow.webContents.send('pipeline:progress', payload);
    },
    onLog: sendLog
  });

  registerMediaProtocol();
  registerIpcHandlers();
  createWindow();

  const bootSettings = storage.loadSettings();
  if (bootSettings.geminiRouterAutoStart !== false && geminiRouterManager.readSavedAccounts().length > 0) {
    geminiRouterManager.start({ port: bootSettings.geminiRouterPort }).catch((err) => {
      sendLog('warn', `[Gemini Router] Auto-start skipped: ${err.message}`);
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

let isQuitting = false;
let quitCleanupDone = false;

async function shutdownAppAndCleanTemp() {
  if (pipelineRunner) {
    pipelineRunner.cancelAll?.();
    pipelineRunner.shutdownWorkers?.();
  }
  await Promise.race([
    Promise.allSettled([
      geminiRouterManager ? geminiRouterManager.stop().catch(() => {}) : Promise.resolve(),
      storage ? storage.cleanTempDirAsync({ keepProxyDir: false, attempts: 12, delayMs: 120 }) : Promise.resolve()
    ]),
    new Promise((resolve) => setTimeout(resolve, 2600))
  ]);
  try {
    emptyDirectory(path.join(__dirname, 'temp'));
  } catch {}
}

app.on('before-quit', (event) => {
  if (quitCleanupDone) {
    storage?.cleanTempDir({ keepProxyDir: false });
    return;
  }
  event.preventDefault();
  if (isQuitting) return;
  isQuitting = true;
  shutdownAppAndCleanTemp().finally(() => {
    quitCleanupDone = true;
    app.quit();
  });
});

app.on('will-quit', () => {
  if (pipelineRunner) {
    pipelineRunner.cancelAll?.();
    pipelineRunner.shutdownWorkers?.();
  }
  storage?.cleanTempDir({ keepProxyDir: false });
});

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
  process.on(sig, () => {
    try {
      pipelineRunner?.cancelAll?.();
      pipelineRunner?.shutdownWorkers?.();
      storage?.cleanTempDir({ keepProxyDir: false });
      emptyDirectory(path.join(__dirname, 'temp'));
    } catch {
      // ignore shutdown cleanup error
    }
    app.quit();
  });
}

process.on('exit', () => {
  try {
    emptyDirectory(path.join(__dirname, 'temp'));
  } catch {}
});

app.on('window-all-closed', () => {
  if (pipelineRunner) {
    pipelineRunner.cancelAll();
    pipelineRunner.shutdownWorkers?.();
  }
  storage?.cleanTempDir({ keepProxyDir: false });
  if (process.platform !== 'darwin') {
    app.quit();
  } else if (geminiRouterManager) {
    geminiRouterManager.stop().catch(() => {});
  }
});
