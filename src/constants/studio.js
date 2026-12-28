export const ASPECT_RATIOS = [
  { id: 'original', label: 'Original', width: 9, height: 16, exportRes: 'ទំហំដើម' },
  { id: '9:16', label: '9:16', width: 9, height: 16, exportRes: '1080×1920' },
  { id: '16:9', label: '16:9', width: 16, height: 9, exportRes: '1920×1080' },
  { id: '1:1', label: '1:1', width: 1, height: 1, exportRes: '1080×1080' },
  { id: '4:5', label: '4:5', width: 4, height: 5, exportRes: '1080×1350' }
];

export function formatAspectLabel(aspectRatio, video = null) {
  if (aspectRatio === 'original' || !aspectRatio) {
    const w = Number(video?.width) || 0;
    const h = Number(video?.height) || 0;
    return w > 0 && h > 0 ? `${w}×${h}` : 'Original';
  }
  return aspectRatio;
}

export const ASR_MODEL_OPTIONS = [
  {
    id: 'sensevoice-small',
    title: 'SenseVoice-Small (local transcribe)',
    subtitle: 'Local transcribe ចិន/ពហុភាសា រហ័ស និងច្បាស់'
  },
  {
    id: 'paraformer-zh',
    title: 'Paraformer-zh (local transcribe)',
    subtitle: 'Local transcribe ភាសាចិន ជាមួយវណ្ណយុត្ត និង timestamp លម្អិត'
  },
  {
    id: 'fsmn-vad',
    title: 'FSMN_VAD (local)',
    subtitle: 'សម្រាប់ការកាត់ពាក្យខ្លីៗតាមដង្ហើម ហើយត្រឹមត្រូវ timestamp'
  },
  {
    id: 'sensevoice-fsmn-vad',
    title: 'SenseVoice + fsmn_vad',
    subtitle: 'ល្បឿនលឿន ហើយមិនងាយនឹងបាត់ពាក្យណាមួយចេញពីវីដេអូ'
  },
  {
    id: 'groq-whisper-large-v3',
    title: 'Groq: Whisper Large v3 (Cloud)',
    subtitle: 'Groq API Speech-to-Text គុណភាពខ្ពស់បំផុត (Free Key)',
    isCloudGroq: true
  },
  {
    id: 'groq-whisper-large-v3-turbo',
    title: 'Groq: Whisper Large v3 Turbo (Cloud)',
    subtitle: 'Groq API Speech-to-Text ល្បឿនលឿនបំផុត (Free Key)',
    isCloudGroq: true
  },
  {
    id: 'groq-local-hybrid',
    title: 'Hybrid: Groq + Local (Auto)',
    subtitle: 'រត់ Groq Whisper (Free Key) + Local SenseVoice & fsmn_vad ព្រមគ្នា ហើយប្តូរ Local ស្វ័យប្រវត្តិពេល Groq អស់ Limit',
    isHybridGroqLocal: true
  }
];

export const GEMINI_MODEL_OPTIONS = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Fast & Accurate)' },
  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Best Drama Context)' },
  { id: 'gemini-1.5-flash', label: 'Gemini 1.5 Flash' }
];

export const GEMINI_ROUTER_MODEL_OPTIONS = [
  { id: 'gemini-3-flash', label: 'Gemini 3 Flash (Web Pool • Fast & Free)' },
  { id: 'gemini-3-pro', label: 'Gemini 3 Pro (Web Pool • Best Drama Context)' },
  { id: 'gemini-3-flash-thinking', label: 'Gemini 3 Flash Thinking (Web Pool)' },
  { id: 'unspecified', label: 'Auto Default (Account Default)' }
];

export const GROQ_MODEL_OPTIONS = [
  { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B (Best Khmer Drama)' },
  { id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B (Alibaba Chinese Context)' },
  { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (Fast & Light)' }
];

export const TRANSLATE_MODE_OPTIONS = [
  { id: 'rotate-all', label: 'Auto Rotate ឆ្លាស់គ្នា (Gemini API ↔ Gemini Router ↔ Groq រហូត)' },
  { id: 'auto', label: 'Auto Fallback (Gemini → Gemini Router → Groq → AI API → Pollinations → NLLB)' },
  { id: 'gemini-router', label: 'Gemini Router (Web Account Pool • No API Key)' },
  { id: 'gemini', label: 'Gemini API Only (Multi-Key)' },
  { id: 'groq', label: 'Groq AI API (Free Key — Fast & Clean Khmer)' },
  { id: 'pollinations', label: 'Pollinations AI (ខ្មែរធម្មជាតិ ឥតគិតថ្លៃ • No Key)' },
  { id: 'openai-compat', label: 'AI API ជំនួស (DeepSeek / OpenRouter / Ollama)' },
  { id: 'local-nllb', label: 'Offline NLLB-200 (គុណភាពទាប • ប្រើពេលគ្មានអ៊ីនធឺណិតប៉ុណ្ណោះ)' },
  { id: 'mymemory', label: 'MyMemory Free Online (No API Key)' }
];

export const OPENAI_COMPAT_PRESETS = [
  { id: 'deepseek', label: 'DeepSeek', url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/api/v1', model: 'google/gemini-2.5-flash' },
  { id: 'ollama', label: 'Ollama (Local)', url: 'http://localhost:11434/v1', model: 'qwen2.5:7b' }
];

export const TTS_ENGINE_OPTIONS = [
  { id: 'auto', label: 'Auto (Edge Online → Offline MMS-TTS Fallback)' },
  { id: 'mms-offline', label: '100% Offline MMS-TTS Khmer (Local GPU/CPU)' },
  { id: 'edge-online', label: 'Edge-TTS Online Only (Piseth / Sreymom)' }
];

export const TTS_VOICE_MODE_OPTIONS = [
  { id: 'auto', label: 'Auto តាមភេទ (ប្រុស Piseth / ស្រី Sreymom)' },
  { id: 'male', label: 'សំឡេងប្រុសតែមួយ (km-KH-PisethNeural)' },
  { id: 'female', label: 'សំឡេងស្រីតែមួយ (km-KH-SreymomNeural)' }
];

export const TTS_RATE_OPTIONS = ['-10%', '+0%', '+5%', '+10%', '+15%', '+20%'];

export const DEFAULT_COLOR_FILTER = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  hue: 0,
  sepia: 0,
  blur: 0,
  preset: 'normal'
};

export const COLOR_PRESETS = [
  {
    id: 'normal',
    label: 'Original',
    values: { brightness: 100, contrast: 100, saturation: 100, hue: 0, sepia: 0, blur: 0 }
  },
  {
    id: 'cinematic',
    label: 'Cinematic',
    values: { brightness: 96, contrast: 122, saturation: 88, hue: -6, sepia: 14, blur: 0 }
  },
  {
    id: 'vibrant',
    label: 'Vibrant HD',
    values: { brightness: 106, contrast: 114, saturation: 138, hue: 0, sepia: 0, blur: 0 }
  },
  {
    id: 'warm-drama',
    label: 'Warm Drama',
    values: { brightness: 103, contrast: 108, saturation: 115, hue: 6, sepia: 32, blur: 0 }
  },
  {
    id: 'cyberpunk',
    label: 'Cyberpunk',
    values: { brightness: 102, contrast: 128, saturation: 152, hue: 28, sepia: 0, blur: 0 }
  },
  {
    id: 'bw',
    label: 'B&W',
    values: { brightness: 102, contrast: 125, saturation: 0, hue: 0, sepia: 8, blur: 0 }
  }
];

export const DEFAULT_SUBTITLE_STYLE = {
  color: '#ffffff',
  bgColor: '#090d16',
  showBg: true,
  fontSize: 22,
  xPct: 50,
  yPct: 90
};

export const DEFAULT_INTRO_THUMB = {
  enabled: false,
  filePath: '',
  mediaUrl: '',
  name: '',
  duration: 0.25
};

export const DEFAULT_TRACK_VISIBILITY = {
  video: true,
  audio: true,
  subtitles: true,
  overlay: true
};

export function createDefaultProjectState(saved = null, defaultSubtitleStyle = null) {
  const hasExplicitRatio = Boolean(saved?.aspectRatioUserSet && saved?.aspectRatio);
  const baseSubStyle =
    defaultSubtitleStyle && typeof defaultSubtitleStyle === 'object'
      ? { ...DEFAULT_SUBTITLE_STYLE, ...defaultSubtitleStyle }
      : DEFAULT_SUBTITLE_STYLE;
  return {
    aspectRatio: hasExplicitRatio ? saved.aspectRatio : 'original',
    aspectRatioUserSet: hasExplicitRatio,
    fitMode: hasExplicitRatio ? (saved?.fitMode || 'contain') : 'contain',
    separatedAudioPath: saved?.separatedAudioPath || '',
    separatedAudioUrl: saved?.separatedAudioUrl || '',
    useSeparatedAudio: Boolean(saved?.useSeparatedAudio),
    dubbedAudioPath: saved?.dubbedAudioPath || '',
    dubbedAudioUrl: saved?.dubbedAudioUrl || '',
    voiceOnlyPath: saved?.voiceOnlyPath || '',
    voiceOnlyUrl: saved?.voiceOnlyUrl || '',
    useDubbedAudio: Boolean(saved?.useDubbedAudio),
    flipHorizontal: Boolean(saved?.flipHorizontal),
    color: { ...DEFAULT_COLOR_FILTER, ...(saved?.color || {}) },
    blurBoxes: Array.isArray(saved?.blurBoxes) ? saved.blurBoxes : [],
    textOverlays: Array.isArray(saved?.textOverlays) ? saved.textOverlays : [],
    mediaOverlays: Array.isArray(saved?.mediaOverlays) ? saved.mediaOverlays : [],
    subtitles: Array.isArray(saved?.subtitles) ? saved.subtitles : [],
    subtitleStyle: { ...baseSubStyle, ...(saved?.subtitleStyle || {}) },
    introThumb: { ...DEFAULT_INTRO_THUMB, ...(saved?.introThumb || {}) },
    trackVisibility: { ...DEFAULT_TRACK_VISIBILITY, ...(saved?.trackVisibility || {}) }
  };
}
