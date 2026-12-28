import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Globe,
  KeyRound,
  Loader2,
  LogIn,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  XCircle
} from 'lucide-react';
import {
  canonicalizeEmailIdentity,
  getKeyErrorBadgeLabel,
  isKeyStatusError,
  maskApiKey,
  maskEmail,
  sanitizeSensitiveText
} from '../utils/accountErrors';

export default function StartupReadinessModal({
  open,
  settings,
  routerStatus,
  keyCheckResult,
  asrStatus = null,
  geminiKeyStatuses = {},
  groqKeyStatuses = {},
  isCheckingRouter = false,
  isCheckingKeys = false,
  isCheckingAsr = false,
  routerError = '',
  asrError = '',
  reloginEmail = '',
  autoEnterPending = false,
  onRetry,
  onEnterApp,
  onOpenSettings,
  onReloginRouterAccount,
  onRemoveItem,
  onRemoveAllBrokenKeys
}) {
  const { items, duplicateAlerts } = useMemo(() => {
    const list = [];
    const dupAlerts = [];
    const seenAlertMsgs = new Set();
    const pushDupAlert = (msg) => {
      const clean = String(msg || '').trim();
      if (clean && !seenAlertMsgs.has(clean)) {
        seenAlertMsgs.add(clean);
        dupAlerts.push(clean);
      }
    };

    for (const dw of Array.isArray(routerStatus?.duplicateWarnings) ? routerStatus.duplicateWarnings : []) {
      const dupLabel = maskEmail(dw?.duplicate_email || '');
      const keptLabel = maskEmail(dw?.kept_email || '');
      pushDupAlert(`Gmail "${dupLabel}" ជាន់គ្នាជាមួយ "${keptLabel}" (${dw?.reason || 'email'}) — បានរក្សាទុកតែ ១ ប៉ុណ្ណោះ`);
    }

    const autoStartRouter = settings?.geminiRouterAutoStart !== false;
    const poolAccounts = Array.isArray(routerStatus?.accounts) ? routerStatus.accounts : [];
    const savedCount = Number(routerStatus?.savedCount) || poolAccounts.length;
    const seenRouterCanons = new Set();

    if (savedCount > 0 && (autoStartRouter || routerStatus?.running)) {
      let visibleRouterIdx = 0;
      for (let i = 0; i < poolAccounts.length; i += 1) {
        const acc = poolAccounts[i];
        const email = String(acc?.email || '').trim();
        if (!email) continue;
        const canon = canonicalizeEmailIdentity(email);
        if (seenRouterCanons.has(canon)) {
          pushDupAlert(`Gmail "${maskEmail(email)}" ជាន់គ្នា ២ដងក្នុងបញ្ជី Router — បានរំលងមិនផ្ទៀងផ្ទាត់ស្ទួន`);
          continue;
        }
        seenRouterCanons.add(canon);
        visibleRouterIdx += 1;

        const lastErr = String(acc?.last_error || '').trim();
        const isInit = Boolean(acc?.initializing) || (isCheckingRouter && !acc?.ready && !lastErr);
        let state = 'error';
        let message = lastErr || routerError || 'Failed to connect';
        if (isInit) {
          state = 'checking';
          message = 'កំពុងភ្ជាប់ និងពិនិត្យគណនី...';
        } else if (acc?.ready && !lastErr) {
          state = 'ok';
          message = 'Ready';
        }
        list.push({
          id: `router:${email}`,
          kind: 'router',
          providerLabel: 'Gmail Router',
          label: `Gmail #${visibleRouterIdx} (${maskEmail(email)})`,
          sublabel: `#${visibleRouterIdx}`,
          email,
          state,
          statusCode: state === 'error' && /expired|sign-in|auth/i.test(message) ? 'auth_expired' : state,
          message: sanitizeSensitiveText(message)
        });
      }
      if (poolAccounts.length === 0 && (isCheckingRouter || routerError)) {
        list.push({
          id: 'router:__gateway__',
          kind: 'routerGateway',
          providerLabel: 'Gemini Router',
          label: `Gemini Router (${savedCount} Gmail)`,
          sublabel: 'Gateway',
          state: isCheckingRouter ? 'checking' : 'error',
          statusCode: isCheckingRouter ? 'checking' : 'error',
          message: isCheckingRouter ? 'កំពុងចាប់ផ្តើម Gemini Router Gateway...' : routerError || 'Gateway unavailable'
        });
      }
    }

    const buildKeyItems = ({ rawKeys, resultList, liveStatuses, kind, providerLabel }) => {
      const checkedMap = new Map((resultList || []).map((item) => [item.key, item]));
      rawKeys.forEach((rawKey, idx) => {
        const key = String(rawKey || '').trim();
        if (!key) return;
        const checked = checkedMap.get(key);
        const live = liveStatuses?.[key];
        let state = 'checking';
        let statusCode = 'checking';
        let message = 'កំពុងពិនិត្យ API Key...';

        if (checked) {
          state = checked.ok ? 'ok' : 'error';
          statusCode = checked.status || (checked.ok ? 'ok' : 'error');
          message = checked.message || (checked.ok ? 'Ready' : 'Failed');
        } else if (!isCheckingKeys) {
          if (isKeyStatusError(live)) {
            state = 'error';
            statusCode = live.status;
            message = live.message || 'Error';
          } else {
            state = 'ok';
            statusCode = 'ok';
            message = 'Ready';
          }
        } else if (isKeyStatusError(live)) {
          state = 'error';
          statusCode = live.status;
          message = live.message || 'Error';
        }

        list.push({
          id: `${kind}:${idx}:${key}`,
          kind,
          providerLabel,
          label: `${providerLabel} #${idx + 1} (${maskApiKey(key)})`,
          sublabel: `#${idx + 1}`,
          identity: key,
          key,
          state,
          statusCode,
          message
        });
      });
    };

    const rawGemini = Array.isArray(settings?.geminiKeys)
      ? settings.geminiKeys.map((k) => String(k || '').trim()).filter(Boolean)
      : [];
    const geminiList = [...new Set(rawGemini)];
    if (geminiList.length < rawGemini.length) {
      pushDupAlert(`រកឃើញ Gemini API Key ជាន់គ្នា ${rawGemini.length - geminiList.length} គ្រាប់ — បានរក្សាទុកតែ Key ដើម`);
    }
    buildKeyItems({
      rawKeys: geminiList,
      resultList: keyCheckResult?.geminiKeys,
      liveStatuses: geminiKeyStatuses,
      kind: 'geminiKey',
      providerLabel: 'Gemini API'
    });

    const rawGroq = Array.isArray(settings?.groqKeys)
      ? settings.groqKeys
      : String(settings?.groqApiKey || '')
          .split(/[\r\n,;]+/)
          .map((s) => s.trim())
          .filter(Boolean);
    const cleanGroq = rawGroq.map((k) => String(k || '').trim()).filter(Boolean);
    const groqList = [...new Set(cleanGroq)];
    if (groqList.length < cleanGroq.length) {
      pushDupAlert(`រកឃើញ Groq API Key ជាន់គ្នា ${cleanGroq.length - groqList.length} គ្រាប់ — បានរក្សាទុកតែ Key ដើម`);
    }
    buildKeyItems({
      rawKeys: groqList,
      resultList: keyCheckResult?.groqKeys,
      liveStatuses: groqKeyStatuses,
      kind: 'groqKey',
      providerLabel: 'Groq API'
    });

    for (const d of Array.isArray(keyCheckResult?.duplicates) ? keyCheckResult.duplicates : []) {
      if (d?.message) pushDupAlert(d.message);
    }

    const openaiUrl = String(settings?.openaiApiUrl || '').trim();
    const openaiKey = String(settings?.openaiApiKey || '').trim();
    const isDuplicateGroqCompat =
      Boolean(openaiKey) &&
      groqList.includes(openaiKey) &&
      (!openaiUrl || openaiUrl.toLowerCase().includes('groq.com'));
    const isDuplicateGeminiCompat =
      Boolean(openaiKey) &&
      geminiList.includes(openaiKey) &&
      (!openaiUrl || openaiUrl.toLowerCase().includes('generativelanguage.googleapis.com'));

    if (isDuplicateGroqCompat) {
      pushDupAlert(`API Key (${maskApiKey(openaiKey)}) ក្នុង Other AI API ជាន់គ្នាជាមួយ Groq API Key`);
    } else if (isDuplicateGeminiCompat) {
      pushDupAlert(`API Key (${maskApiKey(openaiKey)}) ក្នុង Other AI API ជាន់គ្នាជាមួយ Gemini API Key`);
    }

    if (openaiUrl && !isDuplicateGroqCompat && !isDuplicateGeminiCompat) {
      const checked = keyCheckResult?.openaiCompat;
      let state = isCheckingKeys ? 'checking' : 'ok';
      let statusCode = isCheckingKeys ? 'checking' : 'ok';
      let message = isCheckingKeys ? 'កំពុងពិនិត្យ Endpoint...' : 'Ready';
      if (checked) {
        state = checked.ok ? 'ok' : 'error';
        statusCode = checked.status || (checked.ok ? 'ok' : 'error');
        message = checked.message || (checked.ok ? 'Ready' : 'Failed');
      }
      list.push({
        id: `openaiCompat:${openaiUrl}`,
        kind: 'openaiCompat',
        providerLabel: 'Other API',
        label: openaiUrl,
        sublabel: settings?.openaiModel || 'OpenAI-Compat',
        identity: openaiUrl,
        key: openaiUrl,
        state,
        statusCode,
        message
      });
    }

    const localAsrModels = [
      { id: 'sensevoice-small', label: 'SenseVoice-Small (Local FunASR)' },
      { id: 'paraformer-zh', label: 'Paraformer-zh (Local FunASR)' },
      { id: 'fsmn-vad', label: 'FSMN_VAD (Local FunASR)' },
      { id: 'sensevoice-fsmn-vad', label: 'SenseVoice + fsmn_vad (Local FunASR)' }
    ];
    for (const m of localAsrModels) {
      const ready = Boolean(asrStatus?.ok && asrStatus?.cachedModels?.[m.id]);
      let state = isCheckingAsr ? 'checking' : ready ? 'ok' : 'error';
      let statusCode = state;
      let message = isCheckingAsr
        ? 'កំពុងពិនិត្យ និងតម្លើង Model...'
        : ready
          ? 'Ready'
          : asrError || asrStatus?.error || 'Model not installed';
      list.push({
        id: `asr:${m.id}`,
        kind: 'asr',
        providerLabel: 'Model Transcript',
        label: m.label,
        sublabel: 'FunASR Local',
        state,
        statusCode,
        message
      });
    }

    const usingGroqStt = String(settings?.asrModel || '').startsWith('groq-whisper-');
    const checkedGroqOk = Array.isArray(keyCheckResult?.groqKeys)
      ? keyCheckResult.groqKeys.some((k) => k?.ok)
      : groqList.length > 0;
    if (usingGroqStt || groqList.length > 0) {
      const state = isCheckingKeys ? 'checking' : checkedGroqOk ? 'ok' : 'error';
      list.push({
        id: 'asr:groq-whisper',
        kind: 'asr',
        providerLabel: 'Groq Whisper STT',
        label: 'Groq: Whisper Large v3 / Turbo',
        sublabel: 'Cloud STT',
        state,
        statusCode: state,
        message: isCheckingKeys
          ? 'កំពុងពិនិត្យ Groq STT Key...'
          : checkedGroqOk
            ? 'Groq Ready'
            : 'មិនទាន់មាន Groq API Key ដែលដើរសម្រាប់ Whisper STT'
      });
    }

    return { items: list, duplicateAlerts: dupAlerts };
  }, [settings, routerStatus, keyCheckResult, asrStatus, geminiKeyStatuses, groqKeyStatuses, isCheckingRouter, isCheckingKeys, isCheckingAsr, routerError, asrError]);

  if (!open) return null;

  const isChecking = isCheckingRouter || isCheckingKeys || isCheckingAsr;
  const readyCount = items.filter((i) => i.state === 'ok').length;
  const errorItems = items.filter((i) => i.state === 'error');
  const removableBrokenKeys = errorItems.filter(
    (i) =>
      (i.kind === 'geminiKey' || i.kind === 'groqKey') &&
      (i.statusCode === 'invalid' || i.statusCode === 'quota_exhausted')
  );
  const errorCount = errorItems.length;
  const totalCount = items.length;
  const doneCount = readyCount + errorCount;
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : isChecking ? 30 : 100;
  const hasBlockingRouterFailure = Boolean(routerError && errorCount === 0);
  const allReady = !isChecking && errorCount === 0 && !routerError && !asrError;

  // Show only a sleek macOS sheet waiting indicator while checking or auto-entering at 100%
  if (isChecking || allReady) {
    return (
      <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-md flex items-center justify-center p-4 select-none">
        <div className="mac-popover v30-popover-anim w-full max-w-sm rounded-2xl px-6 py-7 flex flex-col items-center text-center gap-4">
          <div className="relative flex items-center justify-center">
            <div
              className={[
                'absolute inset-1 rounded-full blur-2xl transition-opacity duration-500 pointer-events-none',
                allReady ? 'bg-[#30D158]/30' : 'bg-[#0A84FF]/25 animate-pulse'
              ].join(' ')}
            />
            <img
              src="./app-icon.png"
              alt="OD Dub Studio Pro"
              draggable={false}
              className="relative w-24 h-24 object-contain select-none drop-shadow-[0_10px_24px_rgba(34,211,238,0.38)]"
            />
          </div>

          <div className="space-y-1">
            <h2 className="inline-flex items-center justify-center gap-2 text-[15px] font-semibold text-[#f5f5f7] khmer-safe">
              {allReady ? (
                <CheckCircle2 className="w-4 h-4 text-[#30D158] shrink-0" />
              ) : (
                <Loader2 className="w-4 h-4 animate-spin text-[#64D2FF] shrink-0" />
              )}
              <span>
                {allReady
                  ? autoEnterPending
                    ? 'រួចរាល់ 100%! កំពុងចូលប្រើកម្មវិធី...'
                    : 'រួចរាល់ 100%!'
                  : 'សូមរង់ចាំ...'}
              </span>
            </h2>
            <p className="text-[12px] text-white/55 khmer-safe">
              {allReady
                ? 'Model Transcript ទាំងអស់, គណនី និង API Key ត្រូវបានភ្ជាប់រួចរាល់។'
                : isCheckingAsr
                  ? 'កំពុងពិនិត្យ និងតម្លើង Model Transcript, គណនី Gmail និង API Key...'
                  : 'កំពុងភ្ជាប់គណនី Gmail និង API Key...'}
            </p>
          </div>

          <div className="w-full space-y-1.5">
            <div className="h-1.5 w-full rounded-full bg-white/[0.10] overflow-hidden">
              <div
                className={[
                  'h-full transition-all duration-300',
                  allReady ? 'bg-[#30D158]' : 'bg-gradient-to-r from-[#64D2FF] to-[#0A84FF]'
                ].join(' ')}
                style={{ width: `${Math.max(8, allReady ? 100 : progressPct)}%` }}
              />
            </div>
            <div className="text-[11px] font-mono text-white/55">
              {totalCount > 0
                ? `${doneCount} / ${totalCount} (${allReady ? 100 : progressPct}%)`
                : allReady
                  ? '100%'
                  : 'Checking...'}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-md flex items-center justify-center p-4 select-none">
      <div className="mac-popover v30-popover-anim w-full max-w-xl rounded-2xl overflow-hidden flex flex-col max-h-[84vh]">
        {/* Header (only shown when errors actually need user action) */}
        <div className="px-5 py-4 mac-toolbar flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border bg-[#FF453A]/15 border-[#FF453A]/40 text-[#FF453A]">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-[#f5f5f7] khmer-safe">
                ពិនិត្យរួចរាល់ — មានបញ្ហា {errorCount > 0 ? errorCount : 1} ចំណុច
              </h2>
              <p className="text-[12px] text-white/55 mt-0.5 khmer-safe">
                អ្នកអាច Re-login / លុបគណនីឬ Key ដែលខូចនៅខាងក្រោម ឬចុច "រំលង & ចូលប្រើកម្មវិធី" ដើម្បីប្រើគណនីដែលនៅដើរ។
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold border shrink-0 bg-[#FF453A]/15 border-[#FF453A]/35 text-[#ffb3ae]">
            {readyCount}/{totalCount} Ready
          </span>
        </div>

        {(routerError || duplicateAlerts.length > 0) && (
          <div className="px-5 py-3 border-b border-white/[0.10] bg-black/25 backdrop-blur-md space-y-2">
            {routerError && (
              <div className="rounded-lg border border-[#FF453A]/40 bg-[#FF453A]/12 px-3 py-2 text-[11px] text-[#ffb3ae] font-mono break-all">
                [Gemini Router] {sanitizeSensitiveText(routerError)}
              </div>
            )}

            {duplicateAlerts.length > 0 && (
              <div className="rounded-lg border border-[#FF9F0A]/45 bg-[#FF9F0A]/12 px-3 py-2 text-[11.5px] text-[#ffd99e] flex flex-col gap-1 khmer-safe">
                <div className="flex items-center gap-1.5 font-semibold text-[#FF9F0A]">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>រកឃើញធាតុជាន់គ្នា ២ដង ({duplicateAlerts.length}) — បានការពារមិនឲ្យស្ទួន៖</span>
                </div>
                {duplicateAlerts.map((msg, idx) => (
                  <div key={idx} className="pl-5 text-[11px] text-[#ffe8c2] leading-snug">
                    • {msg}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Only Failed Accounts / API Keys */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2 bg-[#161618]">
          {errorItems.length === 0 && hasBlockingRouterFailure ? (
            <div className="rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/10 p-4 text-center text-[12px] text-[#ffb3ae] khmer-safe">
              Gemini Router មិនទាន់អាចចាប់ផ្តើមបានទេ — សូមចុច Reload ម្តងទៀត ឬពិនិត្យក្នុង កំណត់ Model & Keys។
            </div>
          ) : (
            errorItems.map((item) => {
              const isRelogging = item.kind === 'router' && reloginEmail === item.email;
              const isRouter = item.kind === 'router' || item.kind === 'routerGateway';
              return (
                <div key={item.id} className="rounded-xl border border-[#FF453A]/35 bg-[#261a1c] px-3.5 py-2.5 transition">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={[
                          'inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0',
                          isRouter
                            ? 'bg-[#5E5CE6]/20 text-[#b4b2ff] border border-[#5E5CE6]/35'
                            : 'bg-[#FF9F0A]/15 text-[#ffd18a] border border-[#FF9F0A]/35'
                        ].join(' ')}
                      >
                        {isRouter ? <Globe className="w-2.5 h-2.5" /> : <KeyRound className="w-2.5 h-2.5" />}
                        {item.providerLabel}
                      </span>
                      <span className="text-[12px] font-mono text-[#f5f5f7] truncate">
                        {item.label}
                      </span>
                    </div>

                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#FF453A]/20 border border-[#FF453A]/35 text-[#ffb3ae] shrink-0">
                      <XCircle className="w-3 h-3" />
                      {getKeyErrorBadgeLabel(item.statusCode)}
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex-1 min-w-[200px] text-[11px] font-mono text-[#ffb3ae] bg-black/35 rounded-lg px-2.5 py-1.5 border border-[#FF453A]/20 break-words">
                      {sanitizeSensitiveText(item.message)}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.kind === 'router' && onReloginRouterAccount && (
                        <button
                          type="button"
                          disabled={Boolean(reloginEmail)}
                          onClick={() => onReloginRouterAccount(item.email)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#5E5CE6] hover:bg-[#6e6cff] disabled:opacity-50 text-white text-[11px] font-medium transition"
                        >
                          {isRelogging ? <Loader2 className="w-3 h-3 animate-spin" /> : <LogIn className="w-3 h-3" />}
                          {isRelogging ? 'កំពុងបើក...' : 'Re-login'}
                        </button>
                      )}
                      {(item.kind === 'router' || item.kind === 'geminiKey' || item.kind === 'groqKey') && onRemoveItem && (
                        <button
                          type="button"
                          onClick={() => onRemoveItem(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#FF453A]/20 hover:bg-[#FF453A]/35 border border-[#FF453A]/35 text-[#ffb3ae] text-[11px] transition khmer-safe"
                        >
                          <Trash2 className="w-3 h-3" />
                          {item.kind === 'router' ? 'លុប Account' : 'លុប Key'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Controls */}
        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#222226] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.11] text-[12px] text-[#f5f5f7] transition khmer-safe"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#0A84FF]" />
              កំណត់ Model & Keys
            </button>

            {removableBrokenKeys.length > 0 && onRemoveAllBrokenKeys && (
              <button
                type="button"
                onClick={() => onRemoveAllBrokenKeys(removableBrokenKeys)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF453A] hover:bg-[#ff594f] border border-white/15 text-[12px] text-white font-semibold transition khmer-safe shadow-sm"
              >
                <Trash2 className="w-3.5 h-3.5" />
                លុប Key ខូចទាំងអស់ ({removableBrokenKeys.length})
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.11] text-[12px] text-[#f5f5f7] font-medium transition khmer-safe"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reload ម្តងទៀត
            </button>

            <button
              type="button"
              onClick={onEnterApp}
              className="mac-btn-primary inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-[12px] font-semibold transition khmer-safe"
            >
              រំលង & ចូលប្រើកម្មវិធី
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
