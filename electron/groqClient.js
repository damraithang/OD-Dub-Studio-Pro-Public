const PREFERRED_GROQ_CHAT_MODELS = [
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-20b'
];

const RETIRED_GROQ_MODELS = new Set([
  'llama-3.3-70b-versatile',
  'qwen/qwen3-32b',
  'meta-llama/llama-4-scout-17b-16e-instruct'
]);

function isQuotaOrRateLimitError(status, message = '') {
  if (status === 429) return true;
  const lower = String(message).toLowerCase();
  return (
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('exceeded')
  );
}

function isInvalidKeyError(status, message = '') {
  const lower = String(message).toLowerCase();
  if (status === 401 || status === 403) return true;
  return (
    lower.includes('organization has been restricted') ||
    lower.includes('organization_restricted') ||
    lower.includes('account has been restricted') ||
    lower.includes('account has been suspended') ||
    lower.includes('has been suspended') ||
    lower.includes('key has been disabled') ||
    lower.includes('key is disabled') ||
    lower.includes('api key not valid') ||
    lower.includes('api_key_invalid') ||
    lower.includes('invalid api key') ||
    lower.includes('api key expired')
  );
}

function isModelUnavailableError(status, message = '') {
  const lower = String(message).toLowerCase();
  return (
    status === 404 ||
    lower.includes('does not exist') ||
    lower.includes('decommissioned') ||
    lower.includes('model_not_found') ||
    lower.includes('do not have access to it')
  );
}

function normalizeGroqChatModel(model) {
  const clean = String(model || '').trim();
  if (!clean || RETIRED_GROQ_MODELS.has(clean)) {
    return PREFERRED_GROQ_CHAT_MODELS[0];
  }
  return clean;
}

function maskKeySuffix(key) {
  const s = String(key || '').trim();
  if (!s || s.length <= 8) return '••••••••';
  return `••••••••${s.slice(-4)}`;
}

function dedupeKeyList(rawKeys = [], activeIndex = 0) {
  const input = Array.isArray(rawKeys) ? rawKeys : [];
  const keys = [];
  const firstSlotByKey = new Map();
  const duplicates = [];

  let activeCandidate = '';
  const numericActive = Number(activeIndex);
  if (Number.isInteger(numericActive) && numericActive >= 0 && numericActive < input.length) {
    activeCandidate = String(input[numericActive] || '').trim();
  }

  for (let i = 0; i < input.length; i += 1) {
    const clean = String(input[i] || '').trim();
    if (!clean) continue;
    if (firstSlotByKey.has(clean)) {
      duplicates.push({
        key: clean,
        masked: maskKeySuffix(clean),
        firstSlot: firstSlotByKey.get(clean),
        duplicateSlot: i + 1
      });
      continue;
    }
    firstSlotByKey.set(clean, keys.length + 1);
    keys.push(clean);
  }

  let nextActiveIndex = 0;
  if (keys.length > 0) {
    const foundIdx = activeCandidate ? keys.indexOf(activeCandidate) : -1;
    if (foundIdx >= 0) {
      nextActiveIndex = foundIdx;
    } else if (Number.isInteger(numericActive) && numericActive > 0) {
      nextActiveIndex = Math.min(keys.length - 1, numericActive);
    }
  }

  return {
    keys,
    activeIndex: nextActiveIndex,
    duplicateCount: duplicates.length,
    duplicates
  };
}

function resolveGroqKeys(settings = {}) {
  const { keys: list } = dedupeKeyList(settings.groqKeys, settings.activeGroqKeyIndex);
  const compatUrl = String(settings.openaiApiUrl || '').toLowerCase();
  const compatKey = String(settings.openaiApiKey || '').trim();
  if (compatKey && (compatUrl.includes('groq.com') || compatKey.startsWith('gsk_')) && !list.includes(compatKey)) {
    list.push(compatKey);
  }
  return list;
}

async function fetchAvailableGroqChatModels(apiKey) {
  const response = await fetch('https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${apiKey}` }
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(json?.error?.message || `Groq models HTTP ${response.status}`);
  }

  const raw = Array.isArray(json.data) ? json.data : [];
  const chatIds = raw
    .filter((m) => m && m.active !== false && typeof m.id === 'string')
    .map((m) => m.id)
    .filter((id) => !/(whisper|orpheus|prompt-guard|guard|tts|stt)/i.test(id));

  const rank = (id) => {
    const idx = PREFERRED_GROQ_CHAT_MODELS.indexOf(id);
    return idx === -1 ? 999 : idx;
  };
  return [...new Set(chatIds)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

const invalidGroqKeysSession = new Set();

async function runWithGroqKeyRotation({ keys, activeKeyIndex = 0, tag = 'Groq', onLog, onKeyStatus }, runFn) {
  if (!Array.isArray(keys) || keys.length === 0) {
    throw new Error('No Groq API Keys configured. Please add your free Groq API Key in "កំណត់ Model".');
  }

  const hasHealthyCandidate = keys.some((k) => !invalidGroqKeysSession.has(k));
  let idx = Math.max(0, Math.min(keys.length - 1, Number(activeKeyIndex) || 0));
  let attempts = 0;
  let lastKeyError = null;

  while (attempts < keys.length) {
    const key = keys[idx];
    if (hasHealthyCandidate && invalidGroqKeysSession.has(key)) {
      idx = (idx + 1) % keys.length;
      attempts++;
      continue;
    }
    const keyLabel = `Groq Key #${idx + 1} (...${key.slice(-4)})`;
    try {
      onKeyStatus?.({ keyIndex: idx, key, status: 'active' });
      const result = await runFn(key, idx, keyLabel);
      invalidGroqKeysSession.delete(key);
      onKeyStatus?.({ keyIndex: idx, key, status: 'ok', message: '' });
      return { result, activeKeyIndex: idx };
    } catch (err) {
      if (err.isQuota) {
        lastKeyError = err;
        onLog?.('warn', `[${tag}] ${keyLabel} reached Quota/Rate Limit (${err.httpStatus || 429}). Switching to next Groq key...`);
        onKeyStatus?.({ keyIndex: idx, key, status: 'quota_exhausted', message: err.message });
        idx = (idx + 1) % keys.length;
        attempts++;
        continue;
      }
      if (err.isInvalidKey) {
        lastKeyError = err;
        invalidGroqKeysSession.add(key);
        onLog?.('error', `[${tag}] ${keyLabel} is invalid/unavailable (${err.message}). Switching to next Groq key...`);
        onKeyStatus?.({ keyIndex: idx, key, status: 'invalid', message: err.message });
        idx = (idx + 1) % keys.length;
        attempts++;
        continue;
      }
      if (err.isNonJson || /non-json|empty response/i.test(String(err?.message || ''))) {
        lastKeyError = err;
        onLog?.('warn', `[${tag}] ${keyLabel} returned non-JSON output (${err.message}). Switching/retrying...`);
        idx = (idx + 1) % keys.length;
        attempts++;
        continue;
      }
      onKeyStatus?.({ keyIndex: idx, key, status: 'error', message: String(err?.message || 'Error') });
      throw err;
    }
  }

  const reason = lastKeyError?.message ? ` Last error: ${lastKeyError.message}` : '';
  throw new Error(`All ${keys.length} Groq API Key(s) exhausted quota or failed validation.${reason}`);
}

module.exports = {
  PREFERRED_GROQ_CHAT_MODELS,
  RETIRED_GROQ_MODELS,
  isQuotaOrRateLimitError,
  isInvalidKeyError,
  isModelUnavailableError,
  normalizeGroqChatModel,
  maskKeySuffix,
  dedupeKeyList,
  resolveGroqKeys,
  fetchAvailableGroqChatModels,
  runWithGroqKeyRotation
};
