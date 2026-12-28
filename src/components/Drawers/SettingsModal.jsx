import React, { useEffect, useState } from 'react';
import {
  X,
  FolderOpen,
  Save,
  Cpu,
  KeyRound,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  DownloadCloud,
  Loader2,
  ExternalLink,
  Globe,
  Play,
  Square,
  RefreshCw,
  LogIn,
  RotateCcw,
  Eye,
  EyeOff,
  ClipboardPaste,
  ShieldCheck
} from 'lucide-react';
import AccountErrorAlertPanel from '../AccountErrorAlertPanel';
import RouterAccountQuotaList, { RouterQuotaSummaryBar } from '../RouterAccountQuotaList';
import {
  analyzeAndMergeKeyPool,
  canonicalizeEmailIdentity,
  findDuplicateRouterAccount,
  formatErrorTime,
  formatKeyDuplicateMessage,
  formatRouterDuplicateText,
  getKeyErrorBadgeLabel,
  isKeyStatusError,
  maskApiKey,
  maskEmail,
  parsePendingKeys,
  sanitizeSensitiveText
} from '../../utils/accountErrors';
import {
  ASR_MODEL_OPTIONS,
  GEMINI_MODEL_OPTIONS,
  GEMINI_ROUTER_MODEL_OPTIONS,
  GROQ_MODEL_OPTIONS,
  TRANSLATE_MODE_OPTIONS,
  OPENAI_COMPAT_PRESETS,
  TTS_ENGINE_OPTIONS,
  TTS_VOICE_MODE_OPTIONS,
  TTS_RATE_OPTIONS
} from '../../constants/studio';

function KeyPoolEditor({
  keys,
  activeIdx,
  keyStatuses,
  newKeyInput,
  placeholder,
  emptyLabel,
  poolLabel = 'Key',
  otherPools = [],
  poolFeedback = null,
  accentColor = 'amber',
  showSavedNote = false,
  onChangeInput,
  onAddKeys,
  onPasteKeys,
  onSelectKey,
  onRemoveKey,
  onClearKeyError,
  onDismissFeedback
}) {
  const [revealInList, setRevealInList] = useState(false);
  const isEmerald = accentColor === 'emerald';
  const focusCls = isEmerald ? 'focus:border-emerald-400' : 'focus:border-amber-400';
  const btnCls = isEmerald
    ? 'bg-emerald-500/20 hover:bg-emerald-500/35 border-emerald-400/50 text-emerald-200'
    : 'bg-amber-500/20 hover:bg-amber-500/35 border-amber-400/50 text-amber-200';
  const activeCardCls = isEmerald ? 'border-emerald-400/70 bg-emerald-500/10' : 'border-amber-400/70 bg-amber-500/10';
  const iconCls = isEmerald ? 'text-emerald-400' : 'text-amber-400';

  const livePendingAnalysis = String(newKeyInput || '').trim()
    ? analyzeAndMergeKeyPool(keys, newKeyInput, { otherPools })
    : null;
  const liveDuplicateText = livePendingAnalysis?.hasDuplicates
    ? formatKeyDuplicateMessage(livePendingAnalysis, poolLabel)
    : '';

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start gap-2">
        <textarea
          rows={3}
          spellCheck={false}
          autoComplete="off"
          placeholder={placeholder}
          value={newKeyInput}
          onChange={(e) => onChangeInput(e.target.value)}
          className={`flex-1 rounded-lg bg-[#121215] border border-white/[0.11] px-3 py-1.5 text-[12px] font-mono text-[#f5f5f7] select-text focus:outline-none ${focusCls}`}
        />
        <div className="flex flex-col gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onAddKeys}
            className={`inline-flex items-center justify-center gap-1 rounded-lg border px-3 py-1.5 text-[12px] font-semibold transition ${btnCls}`}
          >
            <Plus className="w-4 h-4" />
            <span>Add Key</span>
          </button>
          <button
            type="button"
            onClick={onPasteKeys}
            title="Paste API Key ពី Clipboard"
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.11] px-3 py-1.5 text-[11.5px] font-medium text-[#f5f5f7] transition"
          >
            <ClipboardPaste className="w-3.5 h-3.5 text-[#64D2FF]" />
            <span>Paste</span>
          </button>
        </div>
      </div>

      {liveDuplicateText && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/55 bg-amber-950/35 px-2.5 py-1.5 text-[11.5px] text-amber-200 khmer-safe">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
          <span className="leading-snug">{liveDuplicateText}</span>
        </div>
      )}

      {poolFeedback?.text && (
        <div
          className={[
            'flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11.5px] khmer-safe',
            poolFeedback.type === 'error'
              ? 'bg-rose-500/15 border-rose-500/45 text-rose-200'
              : poolFeedback.type === 'warning'
                ? 'bg-amber-500/15 border-amber-500/45 text-amber-200'
                : 'bg-emerald-500/15 border-emerald-500/45 text-emerald-200'
          ].join(' ')}
        >
          <span className="leading-snug">{poolFeedback.text}</span>
          {onDismissFeedback && (
            <button
              type="button"
              onClick={onDismissFeedback}
              className="p-0.5 rounded hover:bg-white/10 text-current opacity-75 hover:opacity-100 shrink-0"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

      {keys.length > 0 && (
        <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5">
          <span>
            {keys.length} Key(s)
            {showSavedNote && <span className="ml-2 text-emerald-400 font-semibold">✓ Saved</span>}
          </span>
          <button
            type="button"
            onClick={() => setRevealInList((prev) => !prev)}
            className="inline-flex items-center gap-1 text-slate-300 hover:text-white transition"
          >
            {revealInList ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>{revealInList ? 'Hide' : 'Show Full'}</span>
          </button>
        </div>
      )}

      {keys.length === 0 ? (
        <div className="text-[12px] text-slate-500 italic py-0.5">{emptyLabel}</div>
      ) : (
        <div className="flex flex-col gap-1.5 max-h-[170px] overflow-y-auto pr-1">
          {keys.map((key, idx) => {
            const isCurrent = idx === activeIdx;
            const statusInfo = keyStatuses?.[key];
            const hasError = isKeyStatusError(statusInfo);
            const errTime = formatErrorTime(statusInfo?.timestamp);

            return (
              <div
                key={`${key}_${idx}`}
                onClick={() => onSelectKey(idx)}
                className={[
                  'flex flex-col gap-1 rounded-lg border px-2.5 py-1.5 cursor-pointer transition',
                  hasError
                    ? 'border-[#FF453A]/55 bg-[#FF453A]/10'
                    : isCurrent
                      ? activeCardCls
                      : 'border-white/[0.09] bg-[#18181b] hover:border-white/[0.20]'
                ].join(' ')}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <KeyRound className={`w-3.5 h-3.5 shrink-0 ${hasError ? 'text-rose-400' : iconCls}`} />
                    <span className="text-[12px] font-semibold text-slate-300 shrink-0">Key #{idx + 1}</span>
                    <span className="font-mono text-[12px] text-slate-300 truncate" title={revealInList ? key : undefined}>
                      {revealInList ? key : maskApiKey(key)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {hasError ? (
                      <>
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 border border-rose-500/45 px-2 py-0.5 text-[10.5px] font-semibold text-rose-300">
                          <AlertTriangle className="w-3 h-3" />
                          <span>{getKeyErrorBadgeLabel(statusInfo?.status)}</span>
                          {Number(statusInfo?.count) > 1 && <span>×{statusInfo.count}</span>}
                        </span>
                        {onClearKeyError && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onClearKeyError(key);
                            }}
                            title="Clear Key Error"
                            className="inline-flex items-center gap-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-600 px-1.5 py-0.5 text-[10px] text-slate-200 transition"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            <span>Clear</span>
                          </button>
                        )}
                      </>
                    ) : isCurrent ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Active</span>
                      </span>
                    ) : (
                      <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10.5px] text-slate-400">Standby</span>
                    )}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveKey(idx);
                      }}
                      title="Delete Key"
                      className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {hasError && statusInfo?.message && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="rounded bg-black/45 border border-[#FF453A]/25 px-2 py-1 text-[10.5px] font-mono text-[#ffb3ae] break-words select-text leading-snug"
                  >
                    {errTime ? `[${errTime}] ` : ''}
                    {statusInfo.message}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function SettingsModal({
  settings,
  initialAsrStatus = null,
  geminiKeyStatuses,
  groqKeyStatuses,
  geminiRouterStatus: initialRouterStatus,
  routerAccountErrors = {},
  accountErrors = [],
  reloginErrorEmail = '',
  onClearAccountError,
  onClearAllAccountErrors,
  onRemoveAccountOrKey,
  onReloginRouterAccount,
  onClearRouterAccountErrorState,
  onRouterStatusChange,
  onSelectExportDir,
  onNotify,
  onSaveSettings,
  onClose
}) {
  const [asrModel, setAsrModel] = useState(settings?.asrModel || 'sensevoice-fsmn-vad');
  const [geminiModel, setGeminiModel] = useState(settings?.geminiModel || 'gemini-2.5-flash');
  const initialGeminiKeys = Array.isArray(settings?.geminiKeys) ? settings.geminiKeys : [];
  const [geminiKeys, setGeminiKeys] = useState(initialGeminiKeys);
  const [activeKeyIdx, setActiveKeyIdx] = useState(Number(settings?.activeGeminiKeyIndex) || 0);
  const [newKeyInput, setNewKeyInput] = useState('');
  const [geminiKeySaved, setGeminiKeySaved] = useState(false);

  const [geminiRouterModel, setGeminiRouterModel] = useState(
    settings?.geminiRouterModel || 'gemini-3-flash'
  );
  const [geminiRouterPort, setGeminiRouterPort] = useState(
    Number.isInteger(Number(settings?.geminiRouterPort)) ? Number(settings.geminiRouterPort) : 8000
  );
  const [geminiRouterAutoStart, setGeminiRouterAutoStart] = useState(
    settings?.geminiRouterAutoStart !== false
  );
  const [visionHardsubVerify, setVisionHardsubVerify] = useState(
    settings?.visionHardsubVerify !== false
  );
  const [routerStatus, setRouterStatus] = useState(initialRouterStatus || null);
  const [routerLabelInput, setRouterLabelInput] = useState('');
  const [showManualCookie, setShowManualCookie] = useState(false);
  const [manualEmail, setManualEmail] = useState('');
  const [manualPsid, setManualPsid] = useState('');
  const [manualPsidts, setManualPsidts] = useState('');
  const [isRouterBusy, setIsRouterBusy] = useState(false);
  const [isRefreshingQuota, setIsRefreshingQuota] = useState(false);
  const [isLoggingInRouter, setIsLoggingInRouter] = useState(false);
  const [revealRouterEmails, setRevealRouterEmails] = useState(false);
  const [routerFeedback, setRouterFeedback] = useState(null);

  const [groqModel, setGroqModel] = useState(settings?.groqModel || 'openai/gpt-oss-120b');
  const [liveGroqModels, setLiveGroqModels] = useState([]);
  const initialGroqKeys = Array.isArray(settings?.groqKeys) ? settings.groqKeys : [];
  const [groqKeys, setGroqKeys] = useState(initialGroqKeys);
  const [activeGroqKeyIdx, setActiveGroqKeyIdx] = useState(Number(settings?.activeGroqKeyIndex) || 0);
  const [newGroqKeyInput, setNewGroqKeyInput] = useState('');
  const [groqKeySaved, setGroqKeySaved] = useState(false);
  const [geminiPoolFeedback, setGeminiPoolFeedback] = useState(null);
  const [groqPoolFeedback, setGroqPoolFeedback] = useState(null);
  const [isVerifyingKeys, setIsVerifyingKeys] = useState(false);
  const [keyVerifySummary, setKeyVerifySummary] = useState(null);
  const [showOpenaiKey, setShowOpenaiKey] = useState(false);

  const [translateMode, setTranslateMode] = useState(settings?.translateMode || 'rotate-all');
  const [ttsEngine, setTtsEngine] = useState(settings?.ttsEngine || 'auto');
  const [ttsVoiceMode, setTtsVoiceMode] = useState(settings?.ttsVoiceMode || 'auto');
  const [ttsRate, setTtsRate] = useState(settings?.ttsRate || '+5%');
  const [ttsAutoFit, setTtsAutoFit] = useState(settings?.ttsAutoFit !== false);
  const [ttsRemoveVocals, setTtsRemoveVocals] = useState(settings?.ttsRemoveVocals !== false);
  const [autoDetectEcho, setAutoDetectEcho] = useState(Boolean(settings?.autoDetectEcho));
  const [ttsBgmVolume, setTtsBgmVolume] = useState(
    Number.isFinite(Number(settings?.ttsBgmVolume)) ? Number(settings.ttsBgmVolume) : 55
  );
  const [exportSubtitles, setExportSubtitles] = useState(settings?.exportSubtitles !== false);
  const [autoMergeAfterBatch, setAutoMergeAfterBatch] = useState(settings?.autoMergeAfterBatch !== false);
  const [deletePartsAfterMerge, setDeletePartsAfterMerge] = useState(settings?.deletePartsAfterMerge !== false);
  const [openaiApiUrl, setOpenaiApiUrl] = useState(settings?.openaiApiUrl || '');
  const [openaiApiKey, setOpenaiApiKey] = useState(settings?.openaiApiKey || '');
  const [openaiModel, setOpenaiModel] = useState(settings?.openaiModel || 'openai/gpt-oss-120b');

  const [asrStatus, setAsrStatus] = useState(initialAsrStatus || null);
  const [translateStatus, setTranslateStatus] = useState(null);
  const [ttsStatus, setTtsStatus] = useState(null);
  const [isSettingUpModels, setIsSettingUpModels] = useState(false);
  const [isSettingUpNllb, setIsSettingUpNllb] = useState(false);
  const [isSettingUpTts, setIsSettingUpTts] = useState(false);

  useEffect(() => {
    window.odApi?.getAsrStatus?.().then(setAsrStatus).catch(() => {});
    window.odApi?.getTranslateStatus?.().then(setTranslateStatus).catch(() => {});
    window.odApi?.getTtsStatus?.().then(setTtsStatus).catch(() => {});
    window.odApi?.getGeminiRouterStatus?.().then((st) => {
      setRouterStatus(st);
      onRouterStatusChange?.(st);
    }).catch(() => {});
    window.odApi?.getGroqChatModels?.().then((ids) => {
      if (Array.isArray(ids) && ids.length > 0) setLiveGroqModels(ids);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (initialRouterStatus) {
      setRouterStatus(initialRouterStatus);
    }
  }, [initialRouterStatus]);

  useEffect(() => {
    const nextKeys = Array.isArray(settings?.geminiKeys) ? settings.geminiKeys : [];
    setGeminiKeys(nextKeys);
    setNewKeyInput('');
    setActiveKeyIdx(Number(settings?.activeGeminiKeyIndex) || 0);
  }, [settings?.geminiKeys, settings?.activeGeminiKeyIndex]);

  useEffect(() => {
    const nextKeys = Array.isArray(settings?.groqKeys) ? settings.groqKeys : [];
    setGroqKeys(nextKeys);
    setNewGroqKeyInput('');
    setActiveGroqKeyIdx(Number(settings?.activeGroqKeyIndex) || 0);
  }, [settings?.groqKeys, settings?.activeGroqKeyIndex]);

  useEffect(() => {
    if (!routerStatus?.initializing && !routerStatus?.running) return;
    const intervalMs = routerStatus?.initializing ? 1200 : 2500;
    const timer = setInterval(() => {
      window.odApi?.getGeminiRouterStatus?.().then((st) => {
        if (st) {
          setRouterStatus(st);
          onRouterStatusChange?.(st);
        }
      }).catch(() => {});
    }, intervalMs);
    return () => clearInterval(timer);
  }, [routerStatus?.initializing, routerStatus?.running]);

  const openUrl = (url) => {
    if (window.odApi?.openExternal) {
      window.odApi.openExternal(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const hasGroqKeyReady =
    groqKeys.length > 0 ||
    parsePendingKeys(newGroqKeyInput).length > 0 ||
    (Boolean(openaiApiKey.trim()) &&
      (openaiApiUrl.toLowerCase().includes('groq.com') || openaiApiKey.trim().startsWith('gsk_')));

  const handleInstallAllModels = async () => {
    if (!window.odApi?.setupAsrModels || isSettingUpModels) return;
    setIsSettingUpModels(true);
    try {
      await window.odApi.setupAsrModels();
      const updated = await window.odApi.getAsrStatus();
      setAsrStatus(updated);
      onNotify?.('Model Transcript ទាំង ៤ ត្រូវបានពិនិត្យ និងតម្លើងរួចរាល់!', 'success');
    } catch (err) {
      onNotify?.(`តម្លើង Model Transcript មានបញ្ហា: ${err?.message || err}`, 'error');
    } finally {
      setIsSettingUpModels(false);
    }
  };

  const handleInstallNllbModel = async () => {
    if (!window.odApi?.setupNllbModel || isSettingUpNllb) return;
    setIsSettingUpNllb(true);
    try {
      await window.odApi.setupNllbModel();
      const updated = await window.odApi.getTranslateStatus();
      setTranslateStatus(updated);
    } finally {
      setIsSettingUpNllb(false);
    }
  };

  const handleInstallOfflineTts = async () => {
    if (!window.odApi?.setupOfflineTts || isSettingUpTts) return;
    setIsSettingUpTts(true);
    try {
      const updated = await window.odApi.setupOfflineTts();
      setTtsStatus(updated);
    } finally {
      setIsSettingUpTts(false);
    }
  };

  const applyFullOfflinePreset = () => {
    if (String(asrModel || '').startsWith('groq-')) {
      setAsrModel('sensevoice-fsmn-vad');
    }
    setTranslateMode('local-nllb');
    setTtsEngine('mms-offline');
  };

  const applyRouterStatus = (st) => {
    if (!st) return;
    setRouterStatus(st);
    onRouterStatusChange?.(st);
  };

  const handleToggleRouterGateway = async () => {
    if (!window.odApi || isRouterBusy) return;
    setIsRouterBusy(true);
    setRouterFeedback(null);
    try {
      const parsedPort = Math.max(1024, Math.min(65535, Math.round(Number(geminiRouterPort) || 8000)));
      await window.odApi.saveSettings?.({ geminiRouterPort: parsedPort });
      const st = routerStatus?.running
        ? await window.odApi.stopGeminiRouter()
        : await window.odApi.startGeminiRouter();
      applyRouterStatus(st);
      setRouterFeedback({
        type: 'success',
        text: st?.running
          ? `Gemini Router Gateway online (${st.baseUrl}) • ${st.ready}/${st.totalInPool} Ready`
          : 'Gemini Router Gateway stopped.'
      });
    } catch (err) {
      setRouterFeedback({ type: 'error', text: err.message });
    } finally {
      setIsRouterBusy(false);
    }
  };

  const handleLoginRouterAccount = async (explicitEmail = '') => {
    if (!window.odApi?.loginGeminiRouterAccount || isLoggingInRouter) return;
    const isRelogin = typeof explicitEmail === 'string' && explicitEmail.trim().length > 0;
    const targetLabel = isRelogin ? explicitEmail.trim() : routerLabelInput.trim();
    const currentAccounts = routerStatus?.accounts || [];

    if (!isRelogin && targetLabel) {
      const existingDup = findDuplicateRouterAccount(currentAccounts, targetLabel);
      if (existingDup) {
        const msg = formatRouterDuplicateText({
          existingEmail: existingDup.account.email,
          reason: 'email',
          slot: existingDup.slot
        });
        setRouterFeedback({ type: 'error', text: msg });
        onNotify?.(msg, 'warning');
        return;
      }
    }

    setIsLoggingInRouter(true);
    setRouterFeedback({
      type: 'info',
      text: targetLabel
        ? `កំពុងបើក Browser Chromium — សូម Log in "${maskEmail(targetLabel)}" លើ gemini.google.com...`
        : 'កំពុងបើក Browser Chromium — សូម Log in ចូលគណនី Google លើ gemini.google.com...'
    });
    try {
      const res = await window.odApi.loginGeminiRouterAccount({
        label: targetLabel,
        mode: isRelogin ? 'relogin' : 'add'
      });
      if (res?.status) applyRouterStatus(res.status);
      if (res?.duplicate) {
        const dupSlot = findDuplicateRouterAccount(
          res?.status?.accounts || currentAccounts,
          res.existingEmail || res.detectedEmail
        )?.slot;
        const msg = formatRouterDuplicateText({
          existingEmail: res.existingEmail,
          detectedEmail: res.detectedEmail,
          reason: res.reason,
          slot: dupSlot || 0
        });
        setRouterFeedback({ type: 'error', text: msg });
        onNotify?.(msg, 'warning');
        return;
      }
      if (!isRelogin) setRouterLabelInput('');
      if (res?.warning) {
        setRouterFeedback({
          type: 'error',
          text: `បានរក្សាទុក "${maskEmail(res?.email)}" ប៉ុន្តែ init មានបញ្ហា: ${sanitizeSensitiveText(res.warning)}`
        });
      } else {
        onClearRouterAccountErrorState?.(res?.email || targetLabel);
        await window.odApi?.clearGeminiRouterErrors?.(res?.email || targetLabel).catch(() => {});
        setRouterFeedback({
          type: 'success',
          text: isRelogin
            ? `បាន Re-login គណនី "${maskEmail(res?.email || targetLabel)}" ជោគជ័យ!`
            : `បានបន្ថែមគណនី "${res?.email ? maskEmail(res.email) : 'Google Account'}" ចូល Gemini Router រួចរាល់!`
        });
      }
    } catch (err) {
      window.odApi?.getGeminiRouterStatus?.().then(applyRouterStatus).catch(() => {});
      setRouterFeedback({ type: 'error', text: sanitizeSensitiveText(err.message) });
    } finally {
      setIsLoggingInRouter(false);
    }
  };

  const handleAddManualCookie = async () => {
    if (!window.odApi?.addGeminiRouterCookie || isRouterBusy) return;
    const cleanEmail = manualEmail.trim();
    const currentAccounts = routerStatus?.accounts || [];
    if (cleanEmail) {
      const existingDup = findDuplicateRouterAccount(currentAccounts, cleanEmail);
      if (existingDup) {
        const msg = formatRouterDuplicateText({
          existingEmail: existingDup.account.email,
          reason: 'email',
          slot: existingDup.slot
        });
        setRouterFeedback({ type: 'error', text: msg });
        onNotify?.(msg, 'warning');
        return;
      }
    }

    setIsRouterBusy(true);
    setRouterFeedback(null);
    try {
      const res = await window.odApi.addGeminiRouterCookie({
        email: cleanEmail,
        psid: manualPsid.trim(),
        psidts: manualPsidts.trim()
      });
      if (res?.duplicate) {
        if (res?.status) applyRouterStatus(res.status);
        const dupSlot = findDuplicateRouterAccount(res?.status?.accounts || currentAccounts, res.existingEmail)?.slot;
        const msg = formatRouterDuplicateText({
          existingEmail: res.existingEmail,
          reason: res.reason,
          slot: dupSlot || 0
        });
        setRouterFeedback({ type: 'error', text: msg });
        onNotify?.(msg, 'warning');
        return;
      }
      applyRouterStatus(res?.status || res);
      setManualEmail('');
      setManualPsid('');
      setManualPsidts('');
      setShowManualCookie(false);
      setRouterFeedback({ type: 'success', text: 'Cookie account added & initialized in Gemini Router!' });
    } catch (err) {
      setRouterFeedback({ type: 'error', text: sanitizeSensitiveText(err.message) });
    } finally {
      setIsRouterBusy(false);
    }
  };

  const handleRemoveRouterAccount = async (email) => {
    if (!window.odApi?.removeGeminiRouterAccount || isRouterBusy) return;
    setIsRouterBusy(true);
    setRouterFeedback(null);
    try {
      const st = await window.odApi.removeGeminiRouterAccount(email);
      applyRouterStatus(st);
      onClearRouterAccountErrorState?.(email);
    } catch (err) {
      setRouterFeedback({ type: 'error', text: err.message });
    } finally {
      setIsRouterBusy(false);
    }
  };

  const handleReloadRouterPool = async () => {
    if (!window.odApi?.reloadGeminiRouterPool || isRouterBusy) return;
    setIsRouterBusy(true);
    setRouterFeedback(null);
    try {
      const st = await window.odApi.reloadGeminiRouterPool();
      applyRouterStatus(st);
      onClearRouterAccountErrorState?.('');
      if (Array.isArray(st?.duplicateWarnings) && st.duplicateWarnings.length > 0) {
        const dupMsg = `⚠️ រកឃើញ Gmail ជាន់គ្នា ${st.duplicateWarnings.length} គណនី (២ដង) និងបានកាត់បញ្ចូលគ្នាមិនឲ្យស្ទួនហើយ!`;
        setRouterFeedback({ type: 'warning', text: dupMsg });
        onNotify?.(dupMsg, 'warning');
      } else {
        setRouterFeedback({
          type: 'success',
          text: `Reloaded pool: ${st?.ready || 0}/${st?.totalInPool || 0} account(s) ready.`
        });
      }
    } catch (err) {
      setRouterFeedback({ type: 'error', text: sanitizeSensitiveText(err.message) });
    } finally {
      setIsRouterBusy(false);
    }
  };

  const handleRefreshRouterQuota = async () => {
    if (!window.odApi?.refreshGeminiRouterQuota || isRefreshingQuota) return;
    setIsRefreshingQuota(true);
    setRouterFeedback(null);
    try {
      const st = await window.odApi.refreshGeminiRouterQuota('');
      applyRouterStatus(st);
      const qs = st?.quotaSummary;
      if (qs && qs.quotaKnownAccounts > 0) {
        setRouterFeedback({
          type: 'success',
          text: `បានទាញ Quota ពិតប្រាកដពី Google (${qs.quotaKnownAccounts} Mail) • 5h សល់ ${qs.totalFiveHourlyRemaining.toLocaleString()}/${qs.totalFiveHourlyCap.toLocaleString()} (${qs.fiveHourlyRemainingPct?.toFixed(1)}%)`
        });
      } else {
        setRouterFeedback({
          type: 'warning',
          text: 'មិនទាន់មានទិន្នន័យ Quota ពី Google ទេ — សូមពិនិត្យថា Gateway Online និងគណនី Ready!'
        });
      }
    } catch (err) {
      setRouterFeedback({ type: 'error', text: sanitizeSensitiveText(err.message) });
    } finally {
      setIsRefreshingQuota(false);
    }
  };

  const getGeminiOtherPools = () => [
    { label: 'Groq API', keys: [...groqKeys, ...parsePendingKeys(newGroqKeyInput)] },
    ...(openaiApiKey.trim() ? [{ label: 'Other AI API', keys: [openaiApiKey.trim()] }] : [])
  ];

  const getGroqOtherPools = () => [
    { label: 'Gemini API', keys: [...geminiKeys, ...parsePendingKeys(newKeyInput)] },
    ...(openaiApiKey.trim() ? [{ label: 'Other AI API', keys: [openaiApiKey.trim()] }] : [])
  ];

  const applyPoolKeyState = ({ field, idxField, nextKeys, nextIdx, setKeys, setInput, setActiveIdx, setSavedFlag }) => {
    const safeIdx = Math.min(nextIdx, Math.max(0, nextKeys.length - 1));
    setKeys(nextKeys);
    setInput('');
    setActiveIdx(safeIdx);
    onSaveSettings?.({ [field]: nextKeys, [idxField]: safeIdx }, { silent: true });
    setSavedFlag(true);
    setTimeout(() => setSavedFlag(false), 2000);
  };

  const commitPoolKeys = ({
    field,
    idxField,
    poolLabel,
    keys,
    rawInput,
    otherPools,
    activeIdx,
    setKeys,
    setInput,
    setActiveIdx,
    setSavedFlag,
    setFeedback,
    clearOnAllDuplicate = false
  }) => {
    if (!String(rawInput || '').trim()) return;
    const analysis = analyzeAndMergeKeyPool(keys, rawInput, { otherPools });
    if (analysis.added.length === 0) {
      if (analysis.hasDuplicates) {
        const msg = `${formatKeyDuplicateMessage(analysis, poolLabel)} — មិនបានបន្ថែមម្តងទៀតទេ!`;
        setFeedback?.({ type: 'error', text: msg });
        onNotify?.(msg, 'warning');
        if (clearOnAllDuplicate) setInput('');
      }
      return;
    }

    applyPoolKeyState({
      field,
      idxField,
      nextKeys: analysis.merged,
      nextIdx: activeIdx,
      setKeys,
      setInput,
      setActiveIdx,
      setSavedFlag
    });

    if (analysis.hasDuplicates) {
      const msg = `✓ បានបន្ថែម ${analysis.added.length} Key ថ្មី • ${formatKeyDuplicateMessage(analysis, poolLabel)}`;
      setFeedback?.({ type: 'warning', text: msg });
      onNotify?.(msg, 'warning');
    } else {
      setFeedback?.({ type: 'success', text: `✓ បានបន្ថែម ${analysis.added.length} Key ថ្មីរួចរាល់!` });
    }
  };

  const pastePoolKeysFromClipboard = async (opts) => {
    let clip = '';
    try {
      clip = (await window.odApi?.readClipboardText?.()) || '';
    } catch {}
    if (!clip && navigator.clipboard?.readText) {
      try {
        clip = await navigator.clipboard.readText();
      } catch {}
    }
    if (!clip || !clip.trim()) return;
    const combined = [opts.rawInput, clip].filter((s) => String(s || '').trim()).join('\n');
    commitPoolKeys({ ...opts, rawInput: combined, clearOnAllDuplicate: true });
  };

  const handleVerifyAllKeys = async () => {
    if (!window.odApi?.checkProviderKeys || isVerifyingKeys) return;
    setIsVerifyingKeys(true);
    setKeyVerifySummary(null);
    try {
      const geminiAnalysis = analyzeAndMergeKeyPool(geminiKeys, newKeyInput, { otherPools: getGeminiOtherPools() });
      const groqAnalysis = analyzeAndMergeKeyPool(groqKeys, newGroqKeyInput, { otherPools: getGroqOtherPools() });
      const cleanOpenai = openaiApiKey.trim();

      const patch = {};
      if (newKeyInput.trim()) {
        setGeminiKeys(geminiAnalysis.merged);
        setNewKeyInput('');
        patch.geminiKeys = geminiAnalysis.merged;
        patch.activeGeminiKeyIndex = Math.min(activeKeyIdx, Math.max(0, geminiAnalysis.merged.length - 1));
      }
      if (newGroqKeyInput.trim()) {
        setGroqKeys(groqAnalysis.merged);
        setNewGroqKeyInput('');
        patch.groqKeys = groqAnalysis.merged;
        patch.activeGroqKeyIndex = Math.min(activeGroqKeyIdx, Math.max(0, groqAnalysis.merged.length - 1));
      }
      if (Object.keys(patch).length > 0) {
        await onSaveSettings?.(patch, { silent: true });
      }

      const res = await window.odApi.checkProviderKeys();
      const dupNotices = [];
      if (geminiAnalysis.hasDuplicates) {
        const msg = formatKeyDuplicateMessage(geminiAnalysis, 'Gemini API');
        dupNotices.push(msg);
        setGeminiPoolFeedback({ type: 'warning', text: msg });
      }
      if (groqAnalysis.hasDuplicates) {
        const msg = formatKeyDuplicateMessage(groqAnalysis, 'Groq API');
        dupNotices.push(msg);
        setGroqPoolFeedback({ type: 'warning', text: msg });
      }
      for (const d of res?.duplicates || []) {
        if (d?.message && !dupNotices.includes(d.message)) {
          dupNotices.push(d.message);
        }
      }
      if (cleanOpenai && (geminiAnalysis.merged.includes(cleanOpenai) || groqAnalysis.merged.includes(cleanOpenai))) {
        const overlapMsg = `API Key (${maskApiKey(cleanOpenai)}) ក្នុង Other AI API ជាន់គ្នាជាមួយ Key ក្នុង Pool`;
        if (!dupNotices.some((m) => m.includes(maskApiKey(cleanOpenai)))) {
          dupNotices.push(overlapMsg);
        }
      }

      if (dupNotices.length > 0) {
        const summaryMsg = `⚠️ ផ្ទៀងផ្ទាត់ឃើញ Key ជាន់គ្នា (២ដង)៖ ${dupNotices.join(' • ')}`;
        setKeyVerifySummary({ type: 'warning', text: summaryMsg });
        onNotify?.(summaryMsg, 'warning');
      } else if ((res?.totalChecked || 0) === 0) {
        setKeyVerifySummary({ type: 'info', text: 'មិនទាន់មាន API Key ត្រូវផ្ទៀងផ្ទាត់នៅឡើយទេ។' });
      } else if ((res?.errorCount || 0) > 0) {
        setKeyVerifySummary({
          type: 'error',
          text: `ផ្ទៀងផ្ទាត់រួច៖ ${res.readyCount}/${res.totalChecked} Key ដើរល្អ • មានបញ្ហា ${res.errorCount} Key (គ្មាន Key ជាន់គ្នាទេ)`
        });
      } else {
        setKeyVerifySummary({
          type: 'success',
          text: `✓ ផ្ទៀងផ្ទាត់រួចរាល់៖ ${res.readyCount}/${res.totalChecked} API Key ដើរល្អ និងគ្មាន Key ជាន់គ្នាទេ!`
        });
      }
    } catch (err) {
      setKeyVerifySummary({ type: 'error', text: sanitizeSensitiveText(err.message) });
    } finally {
      setIsVerifyingKeys(false);
    }
  };

  const handleSave = (e) => {
    e.preventDefault();
    const geminiAnalysis = analyzeAndMergeKeyPool(geminiKeys, newKeyInput, { otherPools: getGeminiOtherPools() });
    const groqAnalysis = analyzeAndMergeKeyPool(groqKeys, newGroqKeyInput, { otherPools: getGroqOtherPools() });
    const finalGeminiKeys = geminiAnalysis.merged;
    const finalGroqKeys = groqAnalysis.merged;
    const cleanOpenai = openaiApiKey.trim();
    const safePort = Math.max(1024, Math.min(65535, Math.round(Number(geminiRouterPort) || 8000)));

    const dupWarnings = [];
    if (geminiAnalysis.hasDuplicates) dupWarnings.push(formatKeyDuplicateMessage(geminiAnalysis, 'Gemini API'));
    if (groqAnalysis.hasDuplicates) dupWarnings.push(formatKeyDuplicateMessage(groqAnalysis, 'Groq API'));
    if (cleanOpenai && (finalGeminiKeys.includes(cleanOpenai) || finalGroqKeys.includes(cleanOpenai))) {
      dupWarnings.push(`API Key (${maskApiKey(cleanOpenai)}) ក្នុង Other AI API ជាន់គ្នាជាមួយ Pool ខាងលើ`);
    }
    if (dupWarnings.length > 0) {
      onNotify?.(dupWarnings.join(' • '), 'warning');
    }

    onSaveSettings({
      asrModel,
      geminiModel,
      geminiKeys: finalGeminiKeys,
      activeGeminiKeyIndex: Math.min(activeKeyIdx, Math.max(0, finalGeminiKeys.length - 1)),
      geminiRouterModel,
      geminiRouterPort: safePort,
      geminiRouterAutoStart,
      visionHardsubVerify,
      groqModel,
      groqKeys: finalGroqKeys,
      activeGroqKeyIndex: Math.min(activeGroqKeyIdx, Math.max(0, finalGroqKeys.length - 1)),
      translateMode,
      ttsEngine,
      ttsVoiceMode,
      ttsRate,
      ttsAutoFit,
      ttsRemoveVocals,
      autoDetectEcho,
      ttsBgmVolume: Math.max(0, Math.min(150, Math.round(Number(ttsBgmVolume) || 0))),
      exportSubtitles,
      autoMergeAfterBatch,
      deletePartsAfterMerge,
      openaiApiUrl: openaiApiUrl.trim(),
      openaiApiKey: cleanOpenai,
      openaiModel: openaiModel.trim() || 'openai/gpt-oss-120b'
    });
    onClose();
  };

  const cleanOpenaiKey = openaiApiKey.trim();
  const openaiDuplicateMsg = cleanOpenaiKey
    ? geminiKeys.includes(cleanOpenaiKey) || parsePendingKeys(newKeyInput).includes(cleanOpenaiKey)
      ? `⚠️ API Key (${maskApiKey(cleanOpenaiKey)}) ជាន់គ្នាជាមួយ Gemini API Key មានរួចហើយ!`
      : groqKeys.includes(cleanOpenaiKey) || parsePendingKeys(newGroqKeyInput).includes(cleanOpenaiKey)
        ? `⚠️ API Key (${maskApiKey(cleanOpenaiKey)}) ជាន់គ្នាជាមួយ Groq API Key មានរួចហើយ!`
        : ''
    : '';

  const routerAccountsUnique = [];
  const seenRouterCanons = new Set();
  for (const acc of routerStatus?.accounts || []) {
    const canon = canonicalizeEmailIdentity(acc?.email || '');
    if (!canon || seenRouterCanons.has(canon)) continue;
    seenRouterCanons.add(canon);
    routerAccountsUnique.push(acc);
  }
  const routerLabelDup = routerLabelInput.trim()
    ? findDuplicateRouterAccount(routerAccountsUnique, routerLabelInput)
    : null;
  const manualEmailDup = manualEmail.trim()
    ? findDuplicateRouterAccount(routerAccountsUnique, manualEmail)
    : null;

  return (
    <div className="fixed inset-0 z-[75] bg-black/55 backdrop-blur-md flex items-center justify-center p-4">
      <form
        onSubmit={handleSave}
        className="mac-popover w-full max-w-2xl max-h-[90vh] rounded-2xl overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="shrink-0 mac-toolbar flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-1.5 pr-1">
              <button
                type="button"
                aria-label="Close Settings"
                onClick={onClose}
                className="w-3 h-3 rounded-full bg-[#FF5F57] border border-black/25 hover:brightness-110 transition"
              />
              <span className="w-3 h-3 rounded-full bg-[#FEBC2E]/50 border border-black/20" />
              <span className="w-3 h-3 rounded-full bg-[#28C840]/50 border border-black/20" />
            </div>
            <Cpu className="w-4 h-4 text-[#0A84FF]" />
            <span className="text-[14px] font-semibold text-[#f5f5f7] khmer-safe">
              កំណត់ Model (ASR, Translate & Khmer TTS)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isVerifyingKeys}
              onClick={handleVerifyAllKeys}
              title="ផ្ទៀងផ្ទាត់ API Keys ទាំងអស់ និងពិនិត្យកុំឲ្យជាន់គ្នា"
              className="inline-flex items-center gap-1 rounded-lg bg-[#0A84FF]/18 hover:bg-[#0A84FF]/28 border border-[#0A84FF]/45 px-2.5 py-1 text-[11.5px] font-semibold text-[#8acaff] transition disabled:opacity-50 khmer-safe"
            >
              {isVerifyingKeys ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5" />
              )}
              <span>{isVerifyingKeys ? 'កំពុងផ្ទៀងផ្ទាត់...' : 'ផ្ទៀងផ្ទាត់ Keys'}</span>
            </button>
            <button
              type="button"
              onClick={applyFullOfflinePreset}
              title="បើកប្រើ Offline 100% (Local ASR + Offline NLLB + Offline MMS-TTS)"
              className="inline-flex items-center gap-1 rounded-lg bg-[#30D158]/15 hover:bg-[#30D158]/25 border border-[#30D158]/45 px-2.5 py-1 text-[11.5px] font-semibold text-[#7be897] transition khmer-safe"
            >
              <span>បើក Mode Offline 100%</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg hover:bg-white/[0.10] text-white/55 hover:text-white transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4 text-[13px] bg-black/25 backdrop-blur-xl">
          {keyVerifySummary?.text && (
            <div
              className={[
                'flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-[12px] khmer-safe',
                keyVerifySummary.type === 'error'
                  ? 'bg-rose-500/15 border-rose-500/45 text-rose-200'
                  : keyVerifySummary.type === 'warning'
                    ? 'bg-amber-500/15 border-amber-500/50 text-amber-200'
                    : keyVerifySummary.type === 'success'
                      ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-200'
                      : 'bg-[#0A84FF]/15 border-[#0A84FF]/45 text-[#d8ecff]'
              ].join(' ')}
            >
              <span>{keyVerifySummary.text}</span>
              <button
                type="button"
                onClick={() => setKeyVerifySummary(null)}
                className="p-0.5 rounded hover:bg-white/10 text-current opacity-75 hover:opacity-100 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {accountErrors.length > 0 && (
            <AccountErrorAlertPanel
              errors={accountErrors}
              reloginEmail={isLoggingInRouter ? 'busy' : reloginErrorEmail}
              onReloginRouter={(email) =>
                onReloginRouterAccount ? onReloginRouterAccount(email) : handleLoginRouterAccount(email)
              }
              onClearError={onClearAccountError}
              onClearAll={onClearAllAccountErrors}
              onRemoveItem={onRemoveAccountOrKey}
            />
          )}

          {/* Section 1: Transcript ASR Models (4 Local + 2 Groq Whisper Cloud) */}
          <div className="rounded-xl border border-white/[0.09] bg-white/[0.03] p-3.5 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13.5px] font-semibold text-[#64D2FF] khmer-safe">
                  1. Model Transcript (Local FunASR & Groq Whisper Speech-to-Text)
                </h3>
                <p className="text-[11.5px] text-white/50">
                  {asrStatus?.ok
                    ? `Python ${asrStatus.python} • FunASR ${asrStatus.funasr} • ${asrStatus.cuda ? 'CUDA GPU Ready' : 'CPU Mode'} • Groq Cloud STT`
                    : 'Local FunASR Engine & Groq Whisper Cloud'}
                </p>
              </div>
              <button
                type="button"
                disabled={isSettingUpModels}
                onClick={handleInstallAllModels}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A84FF]/18 hover:bg-[#0A84FF]/28 border border-[#0A84FF]/45 px-3 py-1.5 text-[12px] font-semibold text-[#8acaff] transition disabled:opacity-50"
              >
                {isSettingUpModels ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <DownloadCloud className="w-3.5 h-3.5" />
                )}
                <span className="khmer-safe">
                  {isSettingUpModels ? 'កំពុងទាញយក Model...' : 'តម្លើង / ពិនិត្យ Model Local ទាំង ៤'}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {ASR_MODEL_OPTIONS.map((m) => {
                const selected = asrModel === m.id;
                const isCloud = Boolean(m.isCloudGroq);
                const isHybrid = Boolean(m.isHybridGroqLocal);
                const localHybridOk = Boolean(asrStatus?.cachedModels?.['sensevoice-fsmn-vad']);
                const isReady = isHybrid
                  ? localHybridOk
                  : isCloud
                    ? hasGroqKeyReady
                    : Boolean(asrStatus?.cachedModels?.[m.id]);

                return (
                  <label
                    key={m.id}
                    onClick={() => setAsrModel(m.id)}
                    className={[
                      'rounded-xl border p-2.5 cursor-pointer transition flex flex-col gap-1',
                      isHybrid ? 'sm:col-span-2' : '',
                      selected
                        ? isHybrid
                          ? 'border-[#30D158]/70 bg-gradient-to-r from-[#30D158]/14 to-[#0A84FF]/14'
                          : isCloud
                            ? 'border-[#30D158]/70 bg-[#30D158]/12'
                            : 'border-[#0A84FF]/70 bg-[#0A84FF]/12'
                        : 'border-white/[0.09] bg-[#141417] hover:border-white/[0.20]'
                    ].join(' ')}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="radio"
                          name="asrModel"
                          checked={selected}
                          onChange={() => setAsrModel(m.id)}
                          className={isCloud || isHybrid ? 'accent-[#30D158] shrink-0' : 'accent-[#0A84FF] shrink-0'}
                        />
                        <span className="font-semibold text-slate-100 text-[12.5px] truncate">
                          {m.title}
                        </span>
                      </div>
                      <span
                        className={[
                          'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold',
                          isReady
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
                            : isCloud
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/35'
                              : 'bg-slate-800 text-slate-400'
                        ].join(' ')}
                      >
                        {isHybrid
                          ? localHybridOk && hasGroqKeyReady
                            ? 'Groq + Local'
                            : localHybridOk
                              ? 'Local Ready'
                              : 'Auto-DL'
                          : isCloud
                            ? isReady
                              ? 'Groq Ready'
                              : 'Need Key'
                            : isReady
                              ? 'Ready'
                              : 'Auto-DL'}
                      </span>
                    </div>
                    <span className="text-[11.5px] text-slate-400 pl-5 khmer-safe">{m.subtitle}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Section 2: Gemini API Multi-Key Auto Quota Rotation */}
          <div className="rounded-xl border border-white/[0.09] bg-white/[0.03] p-3.5 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13.5px] font-semibold text-[#FF9F0A] khmer-safe">
                  2. Gemini API Translate (ដាក់ Key បានច្រើន + Auto ប្តូរពេលអស់ Quota)
                </h3>
                <p className="text-[11.5px] text-white/50 khmer-safe">
                  ពេល Key ណាមួយអស់ Limit (Quota 429) កម្មវិធីនឹង Auto ទៅប្រើ Key បន្ទាប់តែម្តង
                </p>
              </div>
              <select
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
                className="rounded-lg bg-[#121215] border border-white/[0.11] px-2.5 py-1 text-[12px] text-[#ffd18a] focus:outline-none focus:border-[#FF9F0A]"
              >
                {GEMINI_MODEL_OPTIONS.map((gm) => (
                  <option key={gm.id} value={gm.id}>
                    {gm.label}
                  </option>
                ))}
              </select>
            </div>

            <KeyPoolEditor
              keys={geminiKeys}
              activeIdx={activeKeyIdx}
              keyStatuses={geminiKeyStatuses}
              newKeyInput={newKeyInput}
              poolLabel="Gemini API"
              otherPools={getGeminiOtherPools()}
              poolFeedback={geminiPoolFeedback}
              onDismissFeedback={() => setGeminiPoolFeedback(null)}
              showSavedNote={geminiKeySaved}
              placeholder="Paste 1 or multiple Gemini API Keys (one per line)..."
              emptyLabel="No Gemini API keys added yet."
              accentColor="amber"
              onChangeInput={(val) => {
                setNewKeyInput(val);
                if (geminiPoolFeedback) setGeminiPoolFeedback(null);
              }}
              onAddKeys={() =>
                commitPoolKeys({
                  field: 'geminiKeys',
                  idxField: 'activeGeminiKeyIndex',
                  poolLabel: 'Gemini API',
                  keys: geminiKeys,
                  rawInput: newKeyInput,
                  otherPools: getGeminiOtherPools(),
                  activeIdx: activeKeyIdx,
                  setKeys: setGeminiKeys,
                  setInput: setNewKeyInput,
                  setActiveIdx: setActiveKeyIdx,
                  setSavedFlag: setGeminiKeySaved,
                  setFeedback: setGeminiPoolFeedback,
                  clearOnAllDuplicate: true
                })
              }
              onPasteKeys={() =>
                pastePoolKeysFromClipboard({
                  field: 'geminiKeys',
                  idxField: 'activeGeminiKeyIndex',
                  poolLabel: 'Gemini API',
                  keys: geminiKeys,
                  rawInput: newKeyInput,
                  otherPools: getGeminiOtherPools(),
                  activeIdx: activeKeyIdx,
                  setKeys: setGeminiKeys,
                  setInput: setNewKeyInput,
                  setActiveIdx: setActiveKeyIdx,
                  setSavedFlag: setGeminiKeySaved,
                  setFeedback: setGeminiPoolFeedback
                })
              }
              onSelectKey={(idx) =>
                applyPoolKeyState({
                  field: 'geminiKeys',
                  idxField: 'activeGeminiKeyIndex',
                  nextKeys: geminiKeys,
                  nextIdx: idx,
                  setKeys: setGeminiKeys,
                  setInput: setNewKeyInput,
                  setActiveIdx: setActiveKeyIdx,
                  setSavedFlag: setGeminiKeySaved
                })
              }
              onRemoveKey={(idx) => {
                const remaining = geminiKeys.filter((_, i) => i !== idx);
                const nextIdx = activeKeyIdx > idx ? activeKeyIdx - 1 : Math.max(0, Math.min(activeKeyIdx, remaining.length - 1));
                applyPoolKeyState({
                  field: 'geminiKeys',
                  idxField: 'activeGeminiKeyIndex',
                  nextKeys: remaining,
                  nextIdx,
                  setKeys: setGeminiKeys,
                  setInput: setNewKeyInput,
                  setActiveIdx: setActiveKeyIdx,
                  setSavedFlag: setGeminiKeySaved
                });
              }}
              onClearKeyError={(key) =>
                onClearAccountError?.({ kind: 'geminiKey', identity: key })
              }
            />

            {/* Gemini Router (Web-to-API Gateway • No API Key Required) */}
            <div className="mt-1 rounded-xl border border-[#5E5CE6]/35 bg-[#5E5CE6]/[0.06] p-3 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Globe className="w-4 h-4 text-indigo-400 shrink-0" />
                    <h4 className="text-[13px] font-semibold text-indigo-300 khmer-safe">
                      Gemini Router (Web Gateway • មិនប្រើ API Key)
                    </h4>
                    <span
                      className={[
                        'rounded-full border px-2 py-0.5 text-[10.5px] font-semibold',
                        routerStatus?.running
                          ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                          : 'bg-slate-800 border-slate-700 text-slate-400'
                      ].join(' ')}
                    >
                      {routerStatus?.running
                        ? `Online :${routerStatus.port} • ${routerStatus.ready}/${routerStatus.totalInPool} Ready`
                        : `Stopped • Saved: ${routerStatus?.savedCount || 0}`}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 khmer-safe">
                    បម្លែងគណនី Google (gemini.google.com) ទៅជា Local API Pool (Round-Robin) បកប្រែរឿងខ្មែរគ្មាន Limit Token
                  </p>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <select
                    value={geminiRouterModel}
                    onChange={(e) => setGeminiRouterModel(e.target.value)}
                    className="rounded-lg bg-[#121215] border border-white/[0.11] px-2 py-1 text-[11.5px] text-[#b4b2ff] focus:outline-none focus:border-[#5E5CE6]"
                  >
                    {GEMINI_ROUTER_MODEL_OPTIONS.map((rm) => (
                      <option key={rm.id} value={rm.id}>
                        {rm.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={geminiRouterPort}
                    onChange={(e) => setGeminiRouterPort(e.target.value)}
                    title="Local Gateway Port"
                    className="w-[68px] rounded-lg bg-[#121215] border border-white/[0.11] px-2 py-1 text-[11.5px] font-mono text-[#f5f5f7] focus:outline-none focus:border-[#5E5CE6]"
                  />
                </div>
              </div>

              {/* Controls Row */}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Account label (ទទេបាន = Auto-detect email)"
                  value={routerLabelInput}
                  onChange={(e) => setRouterLabelInput(e.target.value)}
                  className="flex-1 min-w-[180px] rounded-lg bg-[#121215] border border-white/[0.11] px-2.5 py-1.5 text-[12px] text-[#f5f5f7] focus:outline-none focus:border-[#5E5CE6]"
                />
                <button
                  type="button"
                  disabled={isLoggingInRouter || isRouterBusy}
                  onClick={handleLoginRouterAccount}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/35 border border-indigo-400/55 px-3 py-1.5 text-[12px] font-semibold text-indigo-100 transition disabled:opacity-50 whitespace-nowrap"
                >
                  {isLoggingInRouter ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <LogIn className="w-3.5 h-3.5" />
                  )}
                  <span className="khmer-safe">
                    {isLoggingInRouter ? 'រង់ចាំ Login Google...' : '+ Login Google Account'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isRouterBusy || isLoggingInRouter}
                  onClick={handleToggleRouterGateway}
                  className={[
                    'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[12px] font-semibold transition disabled:opacity-50 whitespace-nowrap',
                    routerStatus?.running
                      ? 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/45 text-rose-200'
                      : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/45 text-emerald-200'
                  ].join(' ')}
                >
                  {routerStatus?.running ? (
                    <Square className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>{routerStatus?.running ? 'Stop' : 'Start'}</span>
                </button>

                <button
                  type="button"
                  disabled={isRouterBusy || isLoggingInRouter}
                  onClick={handleReloadRouterPool}
                  title="Reload & Re-verify Pool Accounts"
                  className="inline-flex items-center gap-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.11] px-2.5 py-1.5 text-[12px] text-[#f5f5f7] transition disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRouterBusy ? 'animate-spin' : ''}`} />
                  <span>Reload</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowManualCookie((prev) => !prev)}
                  className="rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.11] px-2.5 py-1.5 text-[11.5px] text-[#e5e5ea] transition"
                >
                  {showManualCookie ? 'Hide Cookie' : '+ Cookie'}
                </button>
              </div>

              {routerLabelDup && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/55 bg-amber-950/35 px-2.5 py-1.5 text-[11.5px] text-amber-200 khmer-safe">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    {formatRouterDuplicateText({
                      existingEmail: routerLabelDup.account.email,
                      reason: 'email',
                      slot: routerLabelDup.slot
                    })}
                  </span>
                </div>
              )}

              {/* Quick mode + auto-start */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={geminiRouterAutoStart}
                    onChange={(e) => setGeminiRouterAutoStart(e.target.checked)}
                    className="accent-indigo-400 w-3.5 h-3.5"
                  />
                  <span className="khmer-safe">បើក Gateway ស្វ័យប្រវត្តិពេលបើកកម្មវិធី / បកប្រែ</span>
                </label>

                <button
                  type="button"
                  onClick={() => setTranslateMode('gemini-router')}
                  className={[
                    'rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition khmer-safe',
                    translateMode === 'gemini-router'
                      ? 'bg-[#5E5CE6]/25 border-[#5E5CE6] text-[#d6d5ff]'
                      : 'bg-white/[0.07] hover:bg-white/[0.13] border-white/[0.11] text-[#b4b2ff]'
                  ].join(' ')}
                >
                  {translateMode === 'gemini-router'
                    ? '✓ កំពុងប្រើ Gemini Router ជាចម្បង'
                    : 'កំណត់ប្រើ Gemini Router (No Key)'}
                </button>
              </div>

              <label className="inline-flex items-center gap-2 text-[11.5px] text-amber-200/90 cursor-pointer pt-0.5 khmer-safe">
                <input
                  type="checkbox"
                  checked={visionHardsubVerify}
                  onChange={(e) => setVisionHardsubVerify(e.target.checked)}
                  className="accent-amber-400 w-3.5 h-3.5 shrink-0"
                />
                <span>
                  ផ្ទៀងផ្ទាត់អក្សរចិនលើអេក្រង់តាម Vision (Hardsub Verify • បិទដើម្បីបកប្រែលឿនជាងមុនបើវីដេអូគ្មានអក្សរចិន)
                </span>
              </label>

              {showManualCookie && (
                <div className="rounded-lg border border-white/[0.09] bg-[#141417] p-2.5 flex flex-col gap-2">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      placeholder="Email label (e.g. acc@gmail.com)"
                      value={manualEmail}
                      onChange={(e) => setManualEmail(e.target.value)}
                      className="rounded-lg bg-[#101013] border border-white/[0.11] px-2 py-1 text-[11.5px] text-[#f5f5f7] focus:outline-none focus:border-[#5E5CE6]"
                    />
                    <input
                      type="password"
                      placeholder="__Secure-1PSID (required)"
                      value={manualPsid}
                      onChange={(e) => setManualPsid(e.target.value)}
                      className="rounded-lg bg-[#101013] border border-white/[0.11] px-2 py-1 text-[11.5px] font-mono text-[#f5f5f7] focus:outline-none focus:border-[#5E5CE6]"
                    />
                    <input
                      type="password"
                      placeholder="__Secure-1PSIDTS (optional)"
                      value={manualPsidts}
                      onChange={(e) => setManualPsidts(e.target.value)}
                      className="rounded-lg bg-[#101013] border border-white/[0.11] px-2 py-1 text-[11.5px] font-mono text-[#f5f5f7] focus:outline-none focus:border-[#5E5CE6]"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={isRouterBusy || !manualPsid.trim() || Boolean(manualEmailDup)}
                      onClick={handleAddManualCookie}
                      className="rounded-lg bg-indigo-500/20 hover:bg-indigo-500/35 border border-indigo-400/50 px-3 py-1 text-[11.5px] font-semibold text-indigo-100 disabled:opacity-45"
                    >
                      Save Cookie Account
                    </button>
                  </div>
                  {manualEmailDup && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-500/55 bg-amber-950/35 px-2.5 py-1.5 text-[11px] text-amber-200 khmer-safe">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        {formatRouterDuplicateText({
                          existingEmail: manualEmailDup.account.email,
                          reason: 'email',
                          slot: manualEmailDup.slot
                        })}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {routerFeedback && (
                <div
                  className={[
                    'rounded-lg border px-2.5 py-1.5 text-[11.5px] khmer-safe',
                    routerFeedback.type === 'error'
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                      : routerFeedback.type === 'warning'
                        ? 'bg-amber-500/15 border-amber-500/45 text-amber-200'
                        : routerFeedback.type === 'success'
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                          : 'bg-indigo-500/15 border-indigo-500/40 text-indigo-200'
                  ].join(' ')}
                >
                  {routerFeedback.text}
                </div>
              )}

              {!routerStatus?.depsReady && routerStatus?.depsError && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                  Python Gateway deps note: {routerStatus.depsError}
                </div>
              )}

              {/* Pooled Google Accounts List */}
              {routerAccountsUnique.length === 0 ? (
                <div className="text-[11.5px] text-slate-500 italic">
                  No Google accounts in pool yet. Click "+ Login Google Account" to sign in on gemini.google.com (no API key needed).
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <RouterQuotaSummaryBar
                    accounts={routerAccountsUnique}
                    routerStatus={routerStatus}
                    revealEmails={revealRouterEmails}
                    onToggleRevealEmails={() => setRevealRouterEmails((prev) => !prev)}
                    onRefreshQuota={handleRefreshRouterQuota}
                    isRefreshingQuota={isRefreshingQuota}
                  />
                  <RouterAccountQuotaList
                    accounts={routerAccountsUnique}
                    routerStatus={routerStatus}
                    routerAccountErrors={routerAccountErrors}
                    revealEmails={revealRouterEmails}
                    maxHeightClass="max-h-[320px]"
                    isRouterBusy={isRouterBusy}
                    isLoggingInRouter={isLoggingInRouter}
                    onReloginAccount={(email) => handleLoginRouterAccount(email)}
                    onClearAccountError={onClearAccountError}
                    onRemoveAccount={handleRemoveRouterAccount}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Section 3: Fallback AI API (Groq Free + OpenAI-Compat + NLLB + Pollinations) */}
          <div className="rounded-xl border border-white/[0.09] bg-white/[0.03] p-3.5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13.5px] font-semibold text-[#30D158] khmer-safe">
                  3. ប្រព័ន្ធបកប្រែជំនួស (Groq Free API / AI ផ្សេង / NLLB / Pollinations)
                </h3>
                <p className="text-[11.5px] text-white/50 khmer-safe">
                  ពេល Gemini មិនដំណើរការ កម្មវិធីនឹងប្រើ Groq Free Key ឬ Pollinations AI ដោយស្វ័យប្រវត្តិ
                </p>
              </div>
              <select
                value={translateMode}
                onChange={(e) => setTranslateMode(e.target.value)}
                className="rounded-lg bg-[#121215] border border-white/[0.11] px-2.5 py-1 text-[12px] text-[#7be897] focus:outline-none focus:border-[#30D158] max-w-full"
              >
                {TRANSLATE_MODE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#0A84FF]/25 bg-[#0A84FF]/[0.07] px-2.5 py-1.5 text-[11.5px]">
              <span className="text-[#e5e5ea] khmer-safe">
                Pool សម្រាប់ឆ្លាស់គ្នា៖{' '}
                <strong className="text-[#FF9F0A]">Gemini API ({geminiKeys.length})</strong>
                {' ↔ '}
                <strong className="text-[#b4b2ff]">
                  Router ({routerStatus?.ready || routerStatus?.savedCount || 0})
                </strong>
                {' ↔ '}
                <strong className="text-[#30D158]">Groq ({groqKeys.length})</strong>
              </span>
              <button
                type="button"
                onClick={() => setTranslateMode('rotate-all')}
                className={[
                  'rounded-md border px-2 py-0.5 text-[11px] font-semibold transition khmer-safe',
                  translateMode === 'rotate-all'
                    ? 'bg-[#30D158]/20 border-[#30D158] text-[#7be897]'
                    : 'bg-white/[0.08] hover:bg-white/[0.14] border-white/[0.11] text-[#8acaff]'
                ].join(' ')}
              >
                {translateMode === 'rotate-all' ? '✓ កំពុងឆ្លាស់គ្នារហូត' : 'បើកឆ្លាស់គ្នារហូត'}
              </button>
            </div>

            {/* Dedicated Groq API Key (Free) Card */}
            <div className="rounded-lg border border-[#30D158]/30 bg-[#30D158]/[0.05] p-2.5 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[12.5px] font-semibold text-emerald-300 khmer-safe">
                    Groq API Key (Free) — សម្រាប់ Whisper STT & បកប្រែខ្មែរ
                  </span>
                  <button
                    type="button"
                    onClick={() => openUrl('https://console.groq.com/keys')}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 px-2 py-0.5 text-[11px] text-emerald-200 transition"
                  >
                    <span>Get Free Key</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
                <select
                  value={groqModel}
                  onChange={(e) => setGroqModel(e.target.value)}
                  className="rounded-lg bg-[#121215] border border-white/[0.11] px-2 py-1 text-[11.5px] text-[#7be897] focus:outline-none focus:border-[#30D158]"
                >
                  {(liveGroqModels.length > 0
                    ? liveGroqModels.map((id) => ({
                        id,
                        label: GROQ_MODEL_OPTIONS.find((o) => o.id === id)?.label || id
                      }))
                    : GROQ_MODEL_OPTIONS
                  ).map((gm) => (
                    <option key={gm.id} value={gm.id}>
                      {gm.label}
                    </option>
                  ))}
                </select>
              </div>

              <KeyPoolEditor
                keys={groqKeys}
                activeIdx={activeGroqKeyIdx}
                keyStatuses={groqKeyStatuses}
                newKeyInput={newGroqKeyInput}
                poolLabel="Groq API"
                otherPools={getGroqOtherPools()}
                poolFeedback={groqPoolFeedback}
                onDismissFeedback={() => setGroqPoolFeedback(null)}
                showSavedNote={groqKeySaved}
                placeholder="Paste 1 or multiple Groq API Keys (gsk_...)..."
                emptyLabel="No Groq API keys added yet. (Free key works for Whisper Large v3, Turbo & Translate)"
                accentColor="emerald"
                onChangeInput={(val) => {
                  setNewGroqKeyInput(val);
                  if (groqPoolFeedback) setGroqPoolFeedback(null);
                }}
                onAddKeys={() =>
                  commitPoolKeys({
                    field: 'groqKeys',
                    idxField: 'activeGroqKeyIndex',
                    poolLabel: 'Groq API',
                    keys: groqKeys,
                    rawInput: newGroqKeyInput,
                    otherPools: getGroqOtherPools(),
                    activeIdx: activeGroqKeyIdx,
                    setKeys: setGroqKeys,
                    setInput: setNewGroqKeyInput,
                    setActiveIdx: setActiveGroqKeyIdx,
                    setSavedFlag: setGroqKeySaved,
                    setFeedback: setGroqPoolFeedback,
                    clearOnAllDuplicate: true
                  })
                }
                onPasteKeys={() =>
                  pastePoolKeysFromClipboard({
                    field: 'groqKeys',
                    idxField: 'activeGroqKeyIndex',
                    poolLabel: 'Groq API',
                    keys: groqKeys,
                    rawInput: newGroqKeyInput,
                    otherPools: getGroqOtherPools(),
                    activeIdx: activeGroqKeyIdx,
                    setKeys: setGroqKeys,
                    setInput: setNewGroqKeyInput,
                    setActiveIdx: setActiveGroqKeyIdx,
                    setSavedFlag: setGroqKeySaved,
                    setFeedback: setGroqPoolFeedback
                  })
                }
                onSelectKey={(idx) =>
                  applyPoolKeyState({
                    field: 'groqKeys',
                    idxField: 'activeGroqKeyIndex',
                    nextKeys: groqKeys,
                    nextIdx: idx,
                    setKeys: setGroqKeys,
                    setInput: setNewGroqKeyInput,
                    setActiveIdx: setActiveGroqKeyIdx,
                    setSavedFlag: setGroqKeySaved
                  })
                }
                onRemoveKey={(idx) => {
                  const remaining = groqKeys.filter((_, i) => i !== idx);
                  const nextIdx = activeGroqKeyIdx > idx ? activeGroqKeyIdx - 1 : Math.max(0, Math.min(activeGroqKeyIdx, remaining.length - 1));
                  applyPoolKeyState({
                    field: 'groqKeys',
                    idxField: 'activeGroqKeyIndex',
                    nextKeys: remaining,
                    nextIdx,
                    setKeys: setGroqKeys,
                    setInput: setNewGroqKeyInput,
                    setActiveIdx: setActiveGroqKeyIdx,
                    setSavedFlag: setGroqKeySaved
                  });
                }}
                onClearKeyError={(key) =>
                  onClearAccountError?.({ kind: 'groqKey', identity: key })
                }
              />
            </div>

            {/* Other OpenAI-Compatible AI API (DeepSeek / OpenRouter / Ollama) */}
            <div className="rounded-lg border border-white/[0.08] bg-[#141417] p-2.5 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-[12px] font-medium text-slate-300 khmer-safe">
                  AI API ផ្សេងទៀត (Optional — DeepSeek / OpenRouter / Ollama)
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  {OPENAI_COMPAT_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setOpenaiApiUrl(preset.url);
                        setOpenaiModel(preset.model);
                      }}
                      className="rounded-md bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.11] px-2 py-0.5 text-[11px] text-[#8acaff] transition"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Base URL (e.g. https://api.deepseek.com/v1)"
                  value={openaiApiUrl}
                  onChange={(e) => setOpenaiApiUrl(e.target.value)}
                  className="rounded-lg bg-[#101013] border border-white/[0.11] px-2.5 py-1.5 text-[12px] font-mono text-[#f5f5f7] focus:outline-none focus:border-[#30D158]"
                />
                <div className="relative flex items-center">
                  <input
                    type={showOpenaiKey ? 'text' : 'password'}
                    placeholder="API Key (ទទេបានសម្រាប់ Ollama)"
                    value={openaiApiKey}
                    onChange={(e) => setOpenaiApiKey(e.target.value)}
                    className="w-full rounded-lg bg-[#101013] border border-white/[0.11] pl-2.5 pr-8 py-1.5 text-[12px] font-mono text-[#f5f5f7] select-text focus:outline-none focus:border-[#30D158]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowOpenaiKey((prev) => !prev)}
                    title={showOpenaiKey ? 'Hide Key' : 'Show Key'}
                    className="absolute right-2 text-white/45 hover:text-white"
                  >
                    {showOpenaiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <input
                  type="text"
                  placeholder="Model Name"
                  value={openaiModel}
                  onChange={(e) => setOpenaiModel(e.target.value)}
                  className="rounded-lg bg-[#101013] border border-white/[0.11] px-2.5 py-1.5 text-[12px] font-mono text-[#f5f5f7] focus:outline-none focus:border-[#30D158]"
                />
              </div>

              {openaiDuplicateMsg && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/55 bg-amber-950/35 px-2.5 py-1.5 text-[11px] text-amber-200 khmer-safe">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                  <span>{openaiDuplicateMsg}</span>
                </div>
              )}
            </div>

            {/* Offline Local NLLB-200 Status & Setup */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#141417] px-3 py-2">
              <div className="flex flex-col">
                <span className="text-[12px] font-semibold text-slate-200 khmer-safe">
                  Offline NLLB-200 (ប្រើពេលគ្មានអ៊ីនធឺណិតប៉ុណ្ណោះ • គុណភាពទាបជាង Gemini/Groq)
                </span>
                <span className="text-[11px] text-slate-400">
                  {translateStatus?.ready
                    ? `Ready (${translateStatus.cuda ? 'CUDA GPU' : 'CPU'})`
                    : 'Not installed yet (~645 MB) • Pollinations AI works immediately without download'}
                </span>
              </div>
              <button
                type="button"
                disabled={isSettingUpNllb || Boolean(translateStatus?.ready)}
                onClick={handleInstallNllbModel}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/45 px-3 py-1.5 text-[12px] font-semibold text-emerald-200 transition disabled:opacity-50"
              >
                {isSettingUpNllb ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : translateStatus?.ready ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <DownloadCloud className="w-3.5 h-3.5" />
                )}
                <span className="khmer-safe">
                  {isSettingUpNllb
                    ? 'កំពុងទាញយក NLLB-200...'
                    : translateStatus?.ready
                      ? 'NLLB-200 Ready'
                      : 'តម្លើង NLLB-200 Offline'}
                </span>
              </button>
            </div>
          </div>

          {/* Section 4: Khmer Voice TTS Settings */}
          <div className="rounded-xl border border-white/[0.09] bg-white/[0.03] p-3.5 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13.5px] font-semibold text-violet-300 khmer-safe">
                  4. សំឡេងខ្មែរ TTS (Edge Online & MMS-TTS Offline)
                </h3>
                <p className="text-[11.5px] text-slate-400 khmer-safe">
                  បង្កើតសំឡេងខ្មែរតាមភេទ ប្រុស/ស្រី (គាំទ្រទាំង Online Edge និង Offline Local)
                </p>
              </div>
              <button
                type="button"
                disabled={isSettingUpTts}
                onClick={handleInstallOfflineTts}
                className={[
                  'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition',
                  ttsStatus?.offlineReady
                    ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-200'
                    : 'bg-violet-500/15 hover:bg-violet-500/25 border-violet-500/45 text-violet-200'
                ].join(' ')}
              >
                {isSettingUpTts ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : ttsStatus?.offlineReady ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <DownloadCloud className="w-3.5 h-3.5" />
                )}
                <span className="khmer-safe">
                  {isSettingUpTts
                    ? 'កំពុងទាញយក MMS-TTS...'
                    : ttsStatus?.offlineReady
                      ? 'Offline MMS-TTS Ready'
                      : 'តម្លើង Offline TTS (~145MB)'}
                </span>
              </button>
            </div>
            <select
              value={ttsEngine}
              onChange={(e) => setTtsEngine(e.target.value)}
              className="rounded-lg bg-[#121215] border border-white/[0.11] px-2.5 py-1.5 text-[12px] text-[#7be897] focus:outline-none focus:border-[#30D158] khmer-safe"
            >
              {TTS_ENGINE_OPTIONS.map((eng) => (
                <option key={eng.id} value={eng.id}>
                  {eng.label}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={ttsVoiceMode}
                onChange={(e) => setTtsVoiceMode(e.target.value)}
                className="sm:col-span-2 rounded-lg bg-[#121215] border border-white/[0.11] px-2.5 py-1.5 text-[12px] text-[#d4a5ff] focus:outline-none focus:border-[#BF5AF2] khmer-safe"
              >
                {TTS_VOICE_MODE_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
              <select
                value={ttsRate}
                onChange={(e) => setTtsRate(e.target.value)}
                title="ល្បឿនសំឡេងខ្មែរ (Speed Rate)"
                className="rounded-lg bg-[#121215] border border-white/[0.11] px-2.5 py-1.5 text-[12px] text-[#d4a5ff] focus:outline-none focus:border-[#BF5AF2]"
              >
                {TTS_RATE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    Speed: {r}
                  </option>
                ))}
              </select>
            </div>
            <label className="inline-flex items-center gap-2 text-[12px] text-slate-300 cursor-pointer khmer-safe">
              <input
                type="checkbox"
                checked={ttsAutoFit}
                onChange={(e) => setTtsAutoFit(e.target.checked)}
                className="accent-violet-400 w-3.5 h-3.5"
              />
              <span>Auto-Fit ល្បឿនសំឡេងឲ្យទាន់ពេល Subtitle (ជៀសវាងសំឡេងជាន់គ្នា)</span>
            </label>
            <label className="inline-flex items-center gap-2 text-[12px] text-emerald-200 cursor-pointer khmer-safe">
              <input
                type="checkbox"
                checked={ttsRemoveVocals}
                onChange={(e) => setTtsRemoveVocals(e.target.checked)}
                className="accent-emerald-400 w-3.5 h-3.5"
              />
              <span>លុបសំឡេងនិយាយដើមវីដេអូ ទុកតែសំឡេង Background (htdemucs_6s)</span>
            </label>
            <label className="inline-flex items-center gap-2 text-[12px] text-amber-200 cursor-pointer khmer-safe">
              <input
                type="checkbox"
                checked={autoDetectEcho}
                onChange={(e) => setAutoDetectEcho(e.target.checked)}
                className="accent-amber-400 w-3.5 h-3.5"
              />
              <span>បន្ថែម Echo (10%) ស្វ័យប្រវត្តិលើសំឡេងរំពង/គិតក្នុងចិត្ត (Auto Echo)</span>
            </label>
            <div className="flex flex-col gap-1.5 pt-1">
              <div className="flex items-center justify-between text-[12px] khmer-safe">
                <span className="text-slate-300">កម្រិតសំឡេង Background (BGM Volume)</span>
                <span className="font-mono text-emerald-300 font-semibold">
                  {ttsBgmVolume === 0 ? '0% (ស្ងាត់)' : `${ttsBgmVolume}%`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={150}
                  step={5}
                  value={ttsBgmVolume}
                  onChange={(e) => setTtsBgmVolume(Number(e.target.value))}
                  className="flex-1 accent-emerald-400 cursor-pointer"
                />
                <div className="flex items-center gap-1">
                  {[0, 30, 55, 80, 100].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setTtsBgmVolume(preset)}
                      className={[
                        'rounded px-1.5 py-0.5 text-[11px] font-mono border transition',
                        ttsBgmVolume === preset
                          ? 'bg-[#30D158]/20 border-[#30D158] text-[#7be897]'
                          : 'bg-[#121215] border-white/[0.11] text-white/55 hover:text-white'
                      ].join(' ')}
                    >
                      {preset}%
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Section 5: Output Folder & Export Subtitle Toggle */}
          <div className="flex flex-col gap-2">
            <label className="inline-flex items-center gap-2 text-[12.5px] text-[#d8ecff] cursor-pointer khmer-safe">
              <input
                type="checkbox"
                checked={exportSubtitles}
                onChange={(e) => setExportSubtitles(e.target.checked)}
                className="accent-[#0A84FF] w-3.5 h-3.5"
              />
              <span>បង្ហាញអក្សរ Subtitle លើវីដេអូពេល Export (Burn-in Subtitle)</span>
            </label>
            <label className="inline-flex items-center gap-2 text-[12.5px] text-emerald-200 cursor-pointer khmer-safe">
              <input
                type="checkbox"
                checked={autoMergeAfterBatch}
                onChange={(e) => setAutoMergeAfterBatch(e.target.checked)}
                className="accent-emerald-400 w-3.5 h-3.5"
              />
              <span>បកប្រែរួច បញ្ចូលវីដេអូរួមគ្នាតាមលំដាប់ជា 1 វីដេអូ (Auto Merge Sequence)</span>
            </label>
            {autoMergeAfterBatch && (
              <label className="inline-flex items-center gap-2 pl-5 text-[12px] text-amber-200 cursor-pointer khmer-safe">
                <input
                  type="checkbox"
                  checked={deletePartsAfterMerge}
                  onChange={(e) => setDeletePartsAfterMerge(e.target.checked)}
                  className="accent-amber-400 w-3.5 h-3.5"
                />
                <span>លុបវីដេអូតូចៗចោលក្រោយបញ្ចូលគ្នារួច ទុកតែវីដេអូរួម (មិនប៉ះពាល់ File ដើម)</span>
              </label>
            )}
            <label className="text-slate-300 font-medium">Output Export Folder</label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={settings?.exportDir || ''}
                className="flex-1 rounded-lg bg-[#121215] border border-white/[0.11] px-3 py-1.5 text-[12.5px] text-[#e5e5ea] font-mono truncate"
              />
              <button
                type="button"
                onClick={onSelectExportDir}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.11] px-3 py-1.5 text-[#f5f5f7] whitespace-nowrap transition"
              >
                <FolderOpen className="w-4 h-4 text-[#FF9F0A]" />
                <span>Browse</span>
              </button>
            </div>
          </div>

          {/* Creator & Support Contact Block */}
          <div className="rounded-xl border border-white/[0.09] bg-white/[0.03] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-[12.5px] font-medium text-slate-200 khmer-safe">
              អ្នកបង្កើតកម្មវិធីដោយ ៖ <strong className="text-amber-300 font-semibold">ឡុង ឧត្តម</strong>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
              <span className="text-slate-400 khmer-safe">ទំនាក់ទំនង ៖</span>

              <button
                type="button"
                title="Facebook: https://www.facebook.com/long.oudam.2025"
                onClick={() => openUrl('https://www.facebook.com/long.oudam.2025')}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#1877F2]/15 hover:bg-[#1877F2]/30 border border-[#1877F2]/45 px-2.5 py-0.5 text-[12px] font-medium text-blue-200 transition whitespace-nowrap cursor-pointer"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="11" fill="#1877F2" />
                  <path
                    d="M15.1 12.6L15.6 9.8H12.9V8C12.9 7.2 13.3 6.5 14.5 6.5H15.7V4.1C15.7 4.1 14.6 3.9 13.5 3.9C11.3 3.9 9.8 5.2 9.8 7.7V9.8H7.3V12.6H9.8V19.6C10.3 19.7 10.8 19.7 11.4 19.7C11.9 19.7 12.4 19.7 12.9 19.6V12.6H15.1Z"
                    fill="white"
                  />
                </svg>
                <span>Facebook</span>
              </button>

              <button
                type="button"
                title="Telegram: https://t.me/longoudam"
                onClick={() => openUrl('https://t.me/longoudam')}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#229ED9]/15 hover:bg-[#229ED9]/30 border border-[#229ED9]/45 px-2.5 py-0.5 text-[12px] font-medium text-sky-200 transition whitespace-nowrap cursor-pointer"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="11" fill="#229ED9" />
                  <path
                    d="M16.9 7.6L14.8 17.3C14.6 18 14.2 18.2 13.6 17.8L10.4 15.4L8.8 16.9C8.6 17.1 8.5 17.2 8.2 17.2L8.4 13.9L14.5 8.4C14.8 8.2 14.4 8 14.1 8.2L6.6 12.9L3.4 11.9C2.7 11.7 2.7 11.2 3.6 10.9L16 6.1C16.6 5.9 17.1 6.3 16.9 7.6Z"
                    fill="white"
                  />
                </svg>
                <span>Telegram</span>
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 flex items-center justify-end gap-2 px-4 py-3 border-t border-white/[0.08] bg-[#222226]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.10] px-3.5 py-1.5 text-[12.5px] text-[#f5f5f7] transition"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="mac-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-[12.5px] font-semibold transition"
          >
            <Save className="w-4 h-4" />
            <span>Save Settings</span>
          </button>
        </div>
      </form>
    </div>
  );
}
