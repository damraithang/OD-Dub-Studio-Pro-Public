const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('odApi', {
  getPathsFromFiles: (fileList) => {
    const paths = [];
    for (const file of fileList) {
      try {
        const resolved = webUtils.getPathForFile(file);
        if (resolved) paths.push(resolved);
      } catch {
        if (file.path) paths.push(file.path);
      }
    }
    return paths;
  },

  openVideosDialog: (activeVideoIds = []) => ipcRenderer.invoke('dialog:open-videos', activeVideoIds),
  openFolderDialog: (activeVideoIds = []) => ipcRenderer.invoke('dialog:open-folder', activeVideoIds),
  ingestPaths: (paths, activeVideoIds = []) => ipcRenderer.invoke('media:ingest-paths', { paths, activeVideoIds }),
  ensurePreviewProxy: (videoId) => ipcRenderer.invoke('media:ensure-proxy', videoId),
  openImageDialog: (title) => ipcRenderer.invoke('dialog:open-image', title),
  openImagesDialog: (title) => ipcRenderer.invoke('dialog:open-images', title),
  selectImageOutputDir: (defaultDir) => ipcRenderer.invoke('dialog:select-image-output-dir', defaultDir),
  openSubtitleDialog: () => ipcRenderer.invoke('dialog:open-subtitle'),
  selectExportDir: () => ipcRenderer.invoke('dialog:select-export-dir'),

  saveProject: (videoId, project) => ipcRenderer.invoke('project:save', { videoId, project }),
  loadProject: (videoId) => ipcRenderer.invoke('project:load', videoId),
  resetProject: (videoId) => ipcRenderer.invoke('project:reset', videoId),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  readClipboardText: () => ipcRenderer.invoke('clipboard:read-text'),

  translateSubtitles: (lines, video = null) => ipcRenderer.invoke('ai:translate-subtitles', { lines, video }),
  translateWithGemini: (lines, video = null) => ipcRenderer.invoke('ai:translate-gemini', { lines, video }),
  translateWithGeminiRouter: (lines, video = null) => ipcRenderer.invoke('ai:translate-gemini-router', { lines, video }),
  translateImage: (payload) => ipcRenderer.invoke('ai:translate-image', payload),
  resizeImage: (payload) => ipcRenderer.invoke('ai:resize-image', payload),
  getGeminiRouterStatus: () => ipcRenderer.invoke('gemini-router:status'),
  startGeminiRouter: () => ipcRenderer.invoke('gemini-router:start'),
  stopGeminiRouter: () => ipcRenderer.invoke('gemini-router:stop'),
  loginGeminiRouterAccount: (label = '') => ipcRenderer.invoke('gemini-router:login', label),
  addGeminiRouterCookie: (payload) => ipcRenderer.invoke('gemini-router:add-cookie', payload),
  removeGeminiRouterAccount: (email) => ipcRenderer.invoke('gemini-router:remove-account', email),
  reloadGeminiRouterPool: () => ipcRenderer.invoke('gemini-router:reload'),
  clearGeminiRouterErrors: (email = '') => ipcRenderer.invoke('gemini-router:clear-errors', email),
  refreshGeminiRouterQuota: (email = '') => ipcRenderer.invoke('gemini-router:refresh-quota', email),
  getGroqChatModels: () => ipcRenderer.invoke('groq:list-models'),
  checkProviderKeys: () => ipcRenderer.invoke('ai:check-provider-keys'),
  getTranslateStatus: () => ipcRenderer.invoke('translate:status'),
  setupNllbModel: () => ipcRenderer.invoke('translate:setup-nllb'),
  getAsrStatus: () => ipcRenderer.invoke('asr:status'),
  setupAsrModels: () => ipcRenderer.invoke('asr:setup-models'),
  ensureAsrStartup: () => ipcRenderer.invoke('asr:ensure-startup'),
  transcribeVideo: (video, modelId) => ipcRenderer.invoke('asr:transcribe', { video, modelId }),
  exportSrtFile: (videoName, cues, mode) => ipcRenderer.invoke('subtitle:export-srt', { videoName, cues, mode }),
  getTtsStatus: () => ipcRenderer.invoke('tts:status'),
  setupOfflineTts: () => ipcRenderer.invoke('tts:setup-offline'),
  generateKhmerVoice: (video, project) => ipcRenderer.invoke('tts:generate', { video, project }),
  generateSingleCueVoice: (video, cue) => ipcRenderer.invoke('tts:generate-cue', { video, cue }),
  remixKhmerBgm: (video, project, bgmVolume) => ipcRenderer.invoke('tts:remix-bgm', { video, project, bgmVolume }),
  exportDubAudio: (videoName, audioPath) => ipcRenderer.invoke('tts:export-audio', { videoName, audioPath }),

  runPipeline: (video, project) => ipcRenderer.invoke('pipeline:run-video', { video, project }),
  separateAudio: (video) => ipcRenderer.invoke('pipeline:separate-audio', { video }),
  exportVideo: (video, project) => ipcRenderer.invoke('pipeline:export-video', { video, project }),
  mergeVideos: (payload) => ipcRenderer.invoke('pipeline:merge-videos', payload),
  previewFFmpegCommand: (video, project) => ipcRenderer.invoke('pipeline:preview-command', { video, project }),
  cancelPipeline: (videoId) => ipcRenderer.invoke('pipeline:cancel', videoId),
  cleanStudio: () => ipcRenderer.invoke('studio:clean'),

  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  showInFolder: (filePath) => ipcRenderer.invoke('shell:show-in-folder', filePath),
  openExportDir: () => ipcRenderer.invoke('shell:open-export-dir'),

  getWindowState: () => ipcRenderer.invoke('window:get-state'),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window:toggle-maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),

  onWindowState: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('window:state', listener);
    return () => ipcRenderer.removeListener('window:state', listener);
  },

  onLog: (callback) => {
    const listener = (_event, entry) => callback(entry);
    ipcRenderer.on('studio:log', listener);
    return () => ipcRenderer.removeListener('studio:log', listener);
  },

  onPipelineProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('pipeline:progress', listener);
    return () => ipcRenderer.removeListener('pipeline:progress', listener);
  },

  onGeminiKeyStatus: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('gemini:key-status', listener);
    return () => ipcRenderer.removeListener('gemini:key-status', listener);
  },

  onGroqKeyStatus: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('groq:key-status', listener);
    return () => ipcRenderer.removeListener('groq:key-status', listener);
  },

  onGeminiRouterAccountEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('gemini-router:account-event', listener);
    return () => ipcRenderer.removeListener('gemini-router:account-event', listener);
  },

  onMediaMetaReady: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('media:meta-ready', listener);
    return () => ipcRenderer.removeListener('media:meta-ready', listener);
  },

  onProxyReady: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('media:proxy-ready', listener);
    return () => ipcRenderer.removeListener('media:proxy-ready', listener);
  }
});
