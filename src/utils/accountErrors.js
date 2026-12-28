export function maskApiKey(key) {
  const s = String(key || '').trim();
  if (!s || s.length <= 8) return '••••••••';
  return `••••••••${s.slice(-4)}`;
}

export function maskEmail(email) {
  const s = String(email || '').trim();
  if (!s) return '••••••••';
  const atIdx = s.indexOf('@');
  if (atIdx <= 0) {
    return s.length <= 4 ? '••••' : `••••${s.slice(-2)}`;
  }
  const local = s.slice(0, atIdx);
  const localMask = local.length > 4 ? `••••••${local.slice(-2)}` : '••••••';
  return `${localMask}@••••`;
}

export function sanitizeSensitiveText(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  return raw
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => maskEmail(m))
    .replace(/\b(?:AIza[A-Za-z0-9_-]{10,}|gsk_[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{10,})\b/g, (m) => maskApiKey(m));
}

export function formatErrorTime(ts) {
  const num = Number(ts);
  if (!Number.isFinite(num) || num <= 0) return '';
  try {
    return new Date(num).toLocaleTimeString('en-GB', { hour12: false });
  } catch {
    return '';
  }
}

export function isKeyStatusError(statusInfo) {
  const st = statusInfo?.status;
  if (st === 'error' && /non-json|empty response/i.test(String(statusInfo?.message || ''))) {
    return false;
  }
  return st === 'quota_exhausted' || st === 'invalid' || st === 'error';
}

export function getKeyErrorBadgeLabel(status) {
  if (status === 'quota_exhausted') return 'Quota Limit';
  if (status === 'invalid') return 'Invalid Key';
  if (status === 'auth_expired') return 'Auth Expired';
  if (status === 'cooldown') return 'Cooldown';
  return 'Error';
}

export function collectAccountAndKeyErrors({
  geminiRouterStatus,
  routerAccountErrors = {},
  geminiKeys = [],
  groqKeys = [],
  geminiKeyStatuses = {},
  groqKeyStatuses = {}
}) {
  const errors = [];
  const seenEmails = new Set();
  const poolAccounts = Array.isArray(geminiRouterStatus?.accounts) ? geminiRouterStatus.accounts : [];

  for (const acc of poolAccounts) {
    const email = String(acc?.email || '').trim();
    if (!email || seenEmails.has(email)) continue;
    seenEmails.add(email);

    const liveErr = String(acc?.last_error || '').trim();
    const tracked = routerAccountErrors?.[email];
    const message = liveErr || String(tracked?.message || '').trim();
    if (!message) continue;

    // Ignore pure informational "Gateway stopped" when router isn't expected running unless an account previously failed
    if (liveErr === 'Gateway stopped' && !tracked?.message) continue;

    // Ignore minor 1-2x transient hiccups on ready accounts that aren't cooling/auth-failed
    const consec = Number(acc?.consecutive_errors) || 0;
    const isMinorTransientBlip =
      Boolean(acc?.ready) &&
      consec < 3 &&
      (Number(acc?.cooldown_remaining) || 0) === 0 &&
      !tracked?.message &&
      /non-json|timed out|empty response/i.test(message);
    if (isMinorTransientBlip) continue;

    const status =
      tracked?.status ||
      (/cooldown|limit|temporarily/i.test(message)
        ? 'cooldown'
        : /auth|sign-?in|expired|401|osid|rejected/i.test(message)
          ? 'auth_expired'
          : 'error');

    const ts =
      tracked?.timestamp ||
      (Number(acc?.last_error_at) > 0 ? Number(acc.last_error_at) * 1000 : 0);
    const count = Math.max(Number(tracked?.count) || 0, Number(acc?.error_count) || 0, 1);

    errors.push({
      id: `router:${email}`,
      kind: 'router',
      providerLabel: 'Gmail Router',
      identity: email,
      displayIdentity: maskEmail(email),
      email,
      ready: Boolean(acc?.ready),
      cooldownRemaining: Number(acc?.cooldown_remaining) || 0,
      status,
      badgeLabel: getKeyErrorBadgeLabel(status),
      message: sanitizeSensitiveText(message),
      timestamp: ts,
      count
    });
  }

  for (const [idx, rawKey] of (Array.isArray(geminiKeys) ? geminiKeys : []).entries()) {
    const key = String(rawKey || '').trim();
    if (!key) continue;
    const info = geminiKeyStatuses?.[key];
    if (!isKeyStatusError(info)) continue;
    errors.push({
      id: `geminiKey:${key}`,
      kind: 'geminiKey',
      providerLabel: `Gemini Key #${idx + 1}`,
      identity: key,
      displayIdentity: maskApiKey(key),
      keyIndex: idx,
      status: info.status,
      badgeLabel: getKeyErrorBadgeLabel(info.status),
      message: sanitizeSensitiveText(String(info.message || info.status || 'Gemini API Error')),
      timestamp: Number(info.timestamp) || 0,
      count: Math.max(1, Number(info.count) || 1)
    });
  }

  for (const [idx, rawKey] of (Array.isArray(groqKeys) ? groqKeys : []).entries()) {
    const key = String(rawKey || '').trim();
    if (!key) continue;
    const info = groqKeyStatuses?.[key];
    if (!isKeyStatusError(info)) continue;
    errors.push({
      id: `groqKey:${key}`,
      kind: 'groqKey',
      providerLabel: `Groq Key #${idx + 1}`,
      identity: key,
      displayIdentity: maskApiKey(key),
      keyIndex: idx,
      status: info.status,
      badgeLabel: getKeyErrorBadgeLabel(info.status),
      message: sanitizeSensitiveText(String(info.message || info.status || 'Groq API Error')),
      timestamp: Number(info.timestamp) || 0,
      count: Math.max(1, Number(info.count) || 1)
    });
  }

  return errors;
}

export function parsePendingKeys(raw) {
  return String(raw || '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function canonicalizeEmailIdentity(email) {
  const s = String(email || '').trim().toLowerCase();
  if (!s.includes('@')) return s;
  const atIdx = s.indexOf('@');
  let local = s.slice(0, atIdx);
  let domain = s.slice(atIdx + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    const plusIdx = local.indexOf('+');
    if (plusIdx >= 0) {
      local = `${local.slice(0, plusIdx).replace(/\./g, '')}+${local.slice(plusIdx + 1)}`;
    } else {
      local = local.replace(/\./g, '');
    }
    domain = 'gmail.com';
  }
  return `${local}@${domain}`;
}

export function findDuplicateRouterAccount(accounts = [], candidateEmail = '', excludeEmail = '') {
  const targetCanon = canonicalizeEmailIdentity(candidateEmail);
  if (!targetCanon) return null;
  const excludeCanon = excludeEmail ? canonicalizeEmailIdentity(excludeEmail) : '';
  const list = Array.isArray(accounts) ? accounts : [];

  for (let i = 0; i < list.length; i += 1) {
    const acc = list[i];
    if (!acc || typeof acc !== 'object') continue;
    const accEmail = String(acc.email || '').trim();
    const accCanon = canonicalizeEmailIdentity(accEmail);
    if (excludeCanon && accCanon === excludeCanon) continue;
    const accGoogleCanon = canonicalizeEmailIdentity(acc.google_email || '');
    if (accCanon === targetCanon || (accGoogleCanon && accGoogleCanon === targetCanon)) {
      return { account: acc, index: i, slot: i + 1 };
    }
  }
  return null;
}

export function formatRouterDuplicateText({ existingEmail = '', detectedEmail = '', reason = 'email', slot = 0 } = {}) {
  const display = maskEmail(existingEmail || detectedEmail);
  const slotNote = slot > 0 ? `នៅជួរ #${slot} ` : '';
  if (reason === 'psid') {
    return `⚠️ Cookie (__Secure-1PSID) នេះជាន់គ្នាជាមួយគណនី ${slotNote}"${display}" ដែលមានក្នុង Pool រួចហើយ (២ដង) — មិនបានបន្ថែមម្តងទៀតទេ!`;
  }
  return `⚠️ គណនី Gmail ${slotNote}"${display}" មាននៅក្នុង Pool រួចហើយ (ជាន់គ្នា ២ដង) — មិនអាចដាក់ម្តងទៀតបានទេ! បើចង់ចូលម្តងទៀត សូមចុច "Re-login" លើជួរគណនីនោះ។`;
}

export function analyzeAndMergeKeyPool(existingKeys = [], pendingRaw = '', { otherPools = [] } = {}) {
  const merged = [];
  const existingSlotByKey = new Map();
  const internalDuplicates = [];

  for (const raw of Array.isArray(existingKeys) ? existingKeys : []) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    if (existingSlotByKey.has(clean)) {
      internalDuplicates.push({ key: clean, masked: maskApiKey(clean), existingSlot: existingSlotByKey.get(clean) });
      continue;
    }
    existingSlotByKey.set(clean, merged.length + 1);
    merged.push(clean);
  }

  const otherLookup = new Map();
  for (const pool of Array.isArray(otherPools) ? otherPools : []) {
    const poolLabel = String(pool?.label || 'Pool ផ្សេង').trim();
    const poolKeys = Array.isArray(pool?.keys) ? pool.keys : [];
    for (let i = 0; i < poolKeys.length; i += 1) {
      const k = String(poolKeys[i] || '').trim();
      if (k && !otherLookup.has(k)) {
        otherLookup.set(k, { label: poolLabel, slot: i + 1 });
      }
    }
  }

  const added = [];
  const duplicatesExisting = [];
  const duplicatesInInput = [];
  const duplicatesCrossPool = [];
  const seenInput = new Set();

  for (const clean of parsePendingKeys(pendingRaw)) {
    if (seenInput.has(clean)) {
      duplicatesInInput.push({ key: clean, masked: maskApiKey(clean) });
      continue;
    }
    seenInput.add(clean);

    if (existingSlotByKey.has(clean)) {
      duplicatesExisting.push({
        key: clean,
        masked: maskApiKey(clean),
        existingSlot: existingSlotByKey.get(clean)
      });
      continue;
    }

    if (otherLookup.has(clean)) {
      const hit = otherLookup.get(clean);
      duplicatesCrossPool.push({
        key: clean,
        masked: maskApiKey(clean),
        poolLabel: hit.label,
        poolSlot: hit.slot
      });
      continue;
    }

    existingSlotByKey.set(clean, merged.length + 1);
    merged.push(clean);
    added.push(clean);
  }

  const totalDuplicates =
    duplicatesExisting.length + duplicatesInInput.length + duplicatesCrossPool.length + internalDuplicates.length;

  return {
    merged,
    added,
    duplicatesExisting,
    duplicatesInInput,
    duplicatesCrossPool,
    internalDuplicates,
    totalDuplicates,
    hasDuplicates: totalDuplicates > 0
  };
}

export function formatKeyDuplicateMessage(analysis, poolLabel = 'API Key') {
  if (!analysis?.hasDuplicates) return '';
  const parts = [];
  if (analysis.duplicatesExisting?.length > 0) {
    const details = analysis.duplicatesExisting
      .slice(0, 3)
      .map((d) => `${d.masked} មានរួចហើយនៅ ${poolLabel} #${d.existingSlot}`)
      .join(', ');
    const more = analysis.duplicatesExisting.length > 3 ? ` (+${analysis.duplicatesExisting.length - 3} ទៀត)` : '';
    parts.push(`${details}${more}`);
  }
  if (analysis.duplicatesInInput?.length > 0) {
    const details = analysis.duplicatesInInput
      .slice(0, 3)
      .map((d) => `${d.masked} ដាក់ជាន់គ្នា ២ដងក្នុងប្រអប់`)
      .join(', ');
    parts.push(details);
  }
  if (analysis.duplicatesCrossPool?.length > 0) {
    const details = analysis.duplicatesCrossPool
      .slice(0, 3)
      .map((d) => `${d.masked} មានរួចហើយក្នុង ${d.poolLabel}`)
      .join(', ');
    parts.push(details);
  }
  if (analysis.internalDuplicates?.length > 0) {
    const details = analysis.internalDuplicates
      .slice(0, 2)
      .map((d) => `${d.masked} ស្ទួនគ្នាក្នុងបញ្ជី (#${d.existingSlot})`)
      .join(', ');
    parts.push(details);
  }
  return `⚠️ រកឃើញ API Key ជាន់គ្នា (២ដង)៖ ${parts.join(' • ')}`;
}
