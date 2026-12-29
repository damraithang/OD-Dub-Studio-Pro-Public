const fs = require('fs');
const path = require('path');

const { normalizeGroqChatModel, dedupeKeyList } = require('./groqClient');

function normalizeOcrRegions(rawRegions) {
  if (!Array.isArray(rawRegions)) return [];
  const result = [];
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
    result.push({
      id: String(r.id || `ocr_${i + 1}`),
      label: String(r.label || `តំបន់ ${i + 1}`),
      xPct: Number(xPct.toFixed(2)),
      yPct: Number(yPct.toFixed(2)),
      wPct: Number(wPct.toFixed(2)),
      hPct: Number(hPct.toFixed(2))
    });
  }
  return result;
}

function normalizeSettingsPools(settingsObj) {
  const geminiDeduped = dedupeKeyList(settingsObj.geminiKeys, settingsObj.activeGeminiKeyIndex);
  const groqDeduped = dedupeKeyList(settingsObj.groqKeys, settingsObj.activeGroqKeyIndex);
  return {
    ...settingsObj,
    geminiKeys: geminiDeduped.keys,
    activeGeminiKeyIndex: geminiDeduped.activeIndex,
    groqKeys: groqDeduped.keys,
    activeGroqKeyIndex: groqDeduped.activeIndex,
    ocrRegions: normalizeOcrRegions(settingsObj.ocrRegions)
  };
}

function emptyDirectory(dirPath) {
  if (!dirPath) return true;
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
    return true;
  }
  let allCleared = true;
  let entries = [];
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    const target = path.join(dirPath, entry.name);
    try {
      fs.rmSync(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
    } catch {
      if (entry.isDirectory()) {
        const subOk = emptyDirectory(target);
        if (subOk) {
          try {
            fs.rmdirSync(target);
          } catch {
            allCleared = false;
          }
        } else {
          allCleared = false;
        }
      } else {
        allCleared = false;
      }
    }
  }
  return allCleared;
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function emptyDirectoryWithRetry(dirPath, { attempts = 12, delayMs = 150 } = {}) {
  for (let i = 0; i < attempts; i++) {
    const done = emptyDirectory(dirPath);
    if (done) return true;
    if (i < attempts - 1) {
      await sleepMs(delayMs);
    }
  }
  return emptyDirectory(dirPath);
}

async function cleanVideoTempFolders(tempDir, videoId, { attempts = 8, delayMs = 120 } = {}) {
  if (!tempDir || !videoId) return;
  const safeId = String(videoId).replace(/[^a-zA-Z0-9_-]/g, '_');
  const targets = ['asr_', 'sep_', 'tts_', 'job_'].map((p) => path.join(tempDir, `${p}${safeId}`));
  for (let i = 0; i < attempts; i++) {
    let remaining = 0;
    for (const dir of targets) {
      if (!fs.existsSync(dir)) continue;
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 40 });
      } catch {
        emptyDirectory(dir);
        if (fs.existsSync(dir)) remaining++;
      }
    }
    if (remaining === 0) break;
    if (i < attempts - 1) await sleepMs(delayMs);
  }
}

class StudioStorage {
  constructor(baseDir) {
    this.baseDir = baseDir;
    this.projectsDir = path.join(baseDir, 'projects');
    this.tempDir = path.join(baseDir, 'temp');
    this.buildsDir = path.join(baseDir, 'builds');
    this.proxyDir = path.join(this.tempDir, 'preview-cache');
    this.settingsFile = path.join(this.projectsDir, 'studio-settings.json');
    this.queueStateFile = path.join(this.projectsDir, 'queue-state.json');

    for (const dir of [this.projectsDir, this.tempDir, this.buildsDir]) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  getProjectFile(videoId) {
    const safeId = String(videoId).replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.projectsDir, `project_${safeId}.json`);
  }

  saveProject(videoId, projectData) {
    const file = this.getProjectFile(videoId);
    const payload = {
      ...projectData,
      updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
    return file;
  }

  loadProject(videoId) {
    const file = this.getProjectFile(videoId);
    if (!fs.existsSync(file)) return null;
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return null;
    }
  }

  resetVideoArtifacts(videoId) {
    if (!videoId) return;
    const file = this.getProjectFile(videoId);
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      // ignore project delete error
    }
    const safeId = String(videoId).replace(/[^a-zA-Z0-9_-]/g, '_');
    for (const prefix of ['asr_', 'sep_', 'tts_', 'job_']) {
      const dir = path.join(this.tempDir, `${prefix}${safeId}`);
      try {
        if (fs.existsSync(dir)) {
          fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 40 });
        }
      } catch {
        // ignore locked temp folder
      }
    }
  }

  saveQueueSnapshot(items) {
    fs.writeFileSync(this.queueStateFile, JSON.stringify(items || [], null, 2), 'utf8');
  }

  loadQueueSnapshot() {
    if (!fs.existsSync(this.queueStateFile)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.queueStateFile, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  saveSettings(settings) {
    const merged = normalizeSettingsPools({ ...this.loadSettings(), ...settings });
    fs.writeFileSync(this.settingsFile, JSON.stringify(merged, null, 2), 'utf8');
    return merged;
  }

  getDefaultSettings() {
    return {
      exportDir: this.buildsDir,
      theme: 'smoked-glass',
      asrModel: 'sensevoice-fsmn-vad',
      geminiModel: 'gemini-2.5-flash',
      geminiKeys: [],
      activeGeminiKeyIndex: 0,
      geminiRouterModel: 'gemini-3-flash',
      geminiRouterPort: 8000,
      geminiRouterAutoStart: true,
      visionHardsubVerify: false,
      ocrRegions: [],
      groqKeys: [],
      activeGroqKeyIndex: 0,
      groqModel: 'openai/gpt-oss-120b',
      translateMode: 'rotate-all',
      ttsEngine: 'auto',
      ttsVoiceMode: 'auto',
      ttsRate: '+5%',
      ttsAutoFit: true,
      ttsRemoveVocals: true,
      autoDetectEcho: false,
      ttsBgmVolume: 55,
      exportSubtitles: true,
      autoMergeAfterBatch: true,
      deletePartsAfterMerge: true,
      batchConcurrency: 4,
      openaiApiUrl: '',
      openaiApiKey: '',
      openaiModel: 'openai/gpt-oss-120b'
    };
  }

  loadRawSettings() {
    const defaults = this.getDefaultSettings();
    if (!fs.existsSync(this.settingsFile)) return defaults;
    try {
      const loaded = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8'));
      return {
        ...defaults,
        ...loaded,
        groqModel: normalizeGroqChatModel(loaded.groqModel),
        geminiKeys: Array.isArray(loaded.geminiKeys) ? loaded.geminiKeys : [],
        groqKeys: Array.isArray(loaded.groqKeys) ? loaded.groqKeys : []
      };
    } catch {
      return defaults;
    }
  }

  loadSettings() {
    return normalizeSettingsPools(this.loadRawSettings());
  }

  cleanTempDir({ keepProxyDir = false } = {}) {
    emptyDirectory(this.tempDir);
    if (keepProxyDir) {
      fs.mkdirSync(this.proxyDir, { recursive: true });
    }
  }

  async cleanTempDirAsync({ keepProxyDir = false, attempts = 12, delayMs = 150 } = {}) {
    const cleared = await emptyDirectoryWithRetry(this.tempDir, { attempts, delayMs });
    if (keepProxyDir) {
      fs.mkdirSync(this.proxyDir, { recursive: true });
    }
    return cleared;
  }

  cleanTempAndQueue() {
    if (fs.existsSync(this.queueStateFile)) {
      fs.unlinkSync(this.queueStateFile);
    }
    try {
      for (const name of fs.readdirSync(this.projectsDir)) {
        if (name.startsWith('project_') && name.endsWith('.json')) {
          try {
            fs.unlinkSync(path.join(this.projectsDir, name));
          } catch {
            // ignore project cleanup error
          }
        }
      }
    } catch {
      // ignore projectsDir scan error
    }
    this.cleanTempDir({ keepProxyDir: false });
  }
}

module.exports = {
  StudioStorage,
  emptyDirectory,
  emptyDirectoryWithRetry,
  cleanVideoTempFolders
};
