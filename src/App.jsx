import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Image as ImageIcon,
  Loader2,
  ScanText,
  Settings,
  X
} from 'lucide-react';
import { ASR_MODEL_OPTIONS, createDefaultProjectState } from './constants/studio';
import { applyTheme, getStoredThemeId, resolveTheme } from './constants/themes';
import {
  applyFxOverlayToAllProjects,
  cloneFxOverlayState,
  formatTimerDuration,
  hasAnyFxOverlay,
  parseSubtitleFile
} from './utils/studioUtils';
import {
  collectAccountAndKeyErrors,
  formatRouterDuplicateText,
  isKeyStatusError,
  maskEmail,
  sanitizeSensitiveText
} from './utils/accountErrors';
import TranscriptWorkspace from './components/LeftPanel/TranscriptWorkspace';
import VideoPreviewPanel from './components/RightPanel/VideoPreviewPanel';
import MultiTimeline from './components/MultiTimeline/MultiTimeline';
import ContextMenus from './components/RightPanel/ContextMenus';
import LogDrawer from './components/Drawers/LogDrawer';
import SettingsModal from './components/Drawers/SettingsModal';
import AccountErrorAlertPanel from './components/AccountErrorAlertPanel';
import RouterAccountQuotaList, {
  computeRouterQuotaSummary,
  RouterQuotaSummaryBar
} from './components/RouterAccountQuotaList';
import StartupReadinessModal from './components/StartupReadinessModal';
import ImageTranslatorModal from './components/ImageTranslatorModal';
import ThemePicker from './components/ThemePicker';
import TitlebarWalker from './components/TitlebarWalker';
import Toast from './components/Toast';

function mergeKeyStatusUpdate(prev, update) {
  const key = String(update?.key || '').trim();
  if (!key) return prev;
  const status = String(update?.status || '').trim();
  const message = String(update?.message || '').trim();
  if (status === 'error' && /non-json|empty response/i.test(message)) {
    if (!prev[key] || isKeyStatusError(prev[key])) return prev;
    const next = { ...prev };
    delete next[key];
    return next;
  }
  if (status === 'ok') {
    if (!prev[key]) return prev;
    const next = { ...prev };
    delete next[key];
    return next;
  }
  if (status === 'active') {
    if (isKeyStatusError(prev[key])) return prev;
    return {
      ...prev,
      [key]: { status: 'active', message: '', timestamp: Date.now(), count: 0 }
    };
  }
  const prevCount = isKeyStatusError(prev[key]) ? Number(prev[key]?.count) || 1 : 0;
  return {
    ...prev,
    [key]: {
      status,
      message: String(update?.message || '').trim(),
      timestamp: Date.now(),
      count: prevCount + 1
    }
  };
}

export default function App() {
  const [videos, setVideos] = useState([]);
  const [projectsById, setProjectsById] = useState({});
  const [selectedVideoId, setSelectedVideoId] = useState(null);
  const [selectedOverlay, setSelectedOverlay] = useState(null);
  const [contextMenu, setContextMenu] = useState(null);

  const [activeSideDrawer, setActiveSideDrawer] = useState(null); // 'sub' | 'color' | 'thumb' | null
  const [isPreviewExpanded, setIsPreviewExpanded] = useState(false);
  const [showLogDrawer, setShowLogDrawer] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showImageTranslator, setShowImageTranslator] = useState(false);
  const [imageTranslatorStatus, setImageTranslatorStatus] = useState({
    runningCount: 0,
    doneCount: 0,
    errorCount: 0,
    totalCount: 0,
    isBatchRunning: false,
    elapsedSec: 0
  });
  const [imageTranslatorUnread, setImageTranslatorUnread] = useState(false);
  const [imageTranslatorLastOk, setImageTranslatorLastOk] = useState(true);

  const [isIngesting, setIsIngesting] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [isTranslatingRouter, setIsTranslatingRouter] = useState(false);
  const [isGeneratingVoice, setIsGeneratingVoice] = useState(false);
  const [isRemixingBgm, setIsRemixingBgm] = useState(false);
  const [playingCueId, setPlayingCueId] = useState(null);
  const [isSeparating, setIsSeparating] = useState(false);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [isMerging, setIsMerging] = useState(false);
  const [batchProgress, setBatchProgress] = useState(null);
  const [batchTimer, setBatchTimer] = useState(null);
  const [queueFocusTick, setQueueFocusTick] = useState(0);
  const [selectedFolderFilter, setSelectedFolderFilter] = useState('ALL');
  const [currentVideoTime, setCurrentVideoTime] = useState(0);

  const [settings, setSettings] = useState(null);
  const [isEditingOcrRegions, setIsEditingOcrRegions] = useState(false);
  const [geminiKeyStatuses, setGeminiKeyStatuses] = useState({});
  const [groqKeyStatuses, setGroqKeyStatuses] = useState({});
  const [geminiRouterStatus, setGeminiRouterStatus] = useState(null);
  const [routerAccountErrors, setRouterAccountErrors] = useState({});
  const [showErrorPopover, setShowErrorPopover] = useState(false);
  const [showQuotaPopover, setShowQuotaPopover] = useState(false);
  const [showModelPopover, setShowModelPopover] = useState(false);
  const [showThemePopover, setShowThemePopover] = useState(false);
  const [activeThemeId, setActiveThemeId] = useState(() => getStoredThemeId());
  const [revealQuotaEmails, setRevealQuotaEmails] = useState(false);
  const [isRefreshingRouterQuota, setIsRefreshingRouterQuota] = useState(false);
  const [reloginErrorEmail, setReloginErrorEmail] = useState('');
  const [startupModalOpen, setStartupModalOpen] = useState(() => Boolean(window.odApi));
  const [startupCheckingRouter, setStartupCheckingRouter] = useState(() => Boolean(window.odApi));
  const [startupCheckingKeys, setStartupCheckingKeys] = useState(() => Boolean(window.odApi));
  const [startupCheckingAsr, setStartupCheckingAsr] = useState(() => Boolean(window.odApi));
  const [startupCheckCompleted, setStartupCheckCompleted] = useState(false);
  const [startupKeyResult, setStartupKeyResult] = useState(null);
  const [startupAsrStatus, setStartupAsrStatus] = useState(null);
  const [startupAsrError, setStartupAsrError] = useState('');
  const [startupRouterError, setStartupRouterError] = useState('');
  const [startupAutoEnterPending, setStartupAutoEnterPending] = useState(false);
  const [logs, setLogs] = useState([]);
  const [toast, setToast] = useState(null);
  const [windowState, setWindowState] = useState({
    isMaximized: false,
    isFocused: true,
    platform: 'win32'
  });
  const toastTimerRef = useRef(null);
  const startupStartedRef = useRef(false);
  const startupRunIdRef = useRef(0);
  const startupAutoEnterTimerRef = useRef(null);
  const errorPopoverRef = useRef(null);
  const quotaPopoverRef = useRef(null);
  const modelPopoverRef = useRef(null);
  const seekHandlerRef = useRef(null);
  const cueAudioRef = useRef(null);
  const batchCancelRef = useRef(false);
  const cancelledVideoIdsRef = useRef(new Set());
  const autoRetryVideoIdsRef = useRef(new Set());
  const videosRef = useRef(videos);
  const projectsRef = useRef(projectsById);
  const settingsRef = useRef(settings);
  const subStyleSaveTimerRef = useRef(null);
  const ocrRegionsSaveTimerRef = useRef(null);
  const fxOverlayTemplateRef = useRef(null);
  const selectedVideoIdRef = useRef(selectedVideoId);
  const selectedFolderFilterRef = useRef(selectedFolderFilter);
  videosRef.current = videos;
  projectsRef.current = projectsById;
  settingsRef.current = settings;
  selectedVideoIdRef.current = selectedVideoId;
  selectedFolderFilterRef.current = selectedFolderFilter;

  const showToast = useCallback((message, type = 'info') => {
    if (type === 'error') {
      console.error('[UI Error]', message);
    }
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, type });
    const duration = type === 'error' || type === 'warning' ? 6500 : 3500;
    toastTimerRef.current = setTimeout(() => setToast(null), duration);
  }, []);

  const appendUiLog = useCallback((level, message) => {
    setLogs((prev) => [
      ...prev.slice(-399),
      {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toLocaleTimeString('en-GB', { hour12: false }),
        level,
        message
      }
    ]);
  }, []);

  const syncRouterStatusAndPrune = useCallback((st) => {
    if (!st) return;
    setGeminiRouterStatus(st);
    if (Array.isArray(st.accounts)) {
      const recovered = new Set(
        st.accounts.filter((a) => a?.email && a.ready && !a.last_error).map((a) => a.email)
      );
      if (recovered.size > 0) {
        const now = Date.now();
        setRouterAccountErrors((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const email of recovered) {
            if (next[email] && now - (Number(next[email]?.timestamp) || 0) >= 4000) {
              delete next[email];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }
    }
  }, []);

  const runStartupVerification = useCallback(
    async ({ forceReloadRouter = false } = {}) => {
      if (!window.odApi) return;
      const runId = ++startupRunIdRef.current;
      if (startupAutoEnterTimerRef.current) {
        clearTimeout(startupAutoEnterTimerRef.current);
        startupAutoEnterTimerRef.current = null;
      }
      setStartupAutoEnterPending(false);
      setStartupCheckCompleted(false);
      setStartupRouterError('');
      setStartupAsrError('');
      setStartupKeyResult(null);
      setStartupCheckingRouter(true);
      setStartupCheckingKeys(true);
      setStartupCheckingAsr(true);

      const curSettings = (await window.odApi.getSettings?.().catch(() => null)) || settings || {};
      if (startupRunIdRef.current !== runId) return;
      if (curSettings && Object.keys(curSettings).length > 0) {
        setSettings(curSettings);
      }

      const runRouterCheck = async () => {
        if (!window.odApi?.getGeminiRouterStatus) return;
        let pollTimer = null;
        let stopped = false;
        const pollOnce = async () => {
          if (stopped || startupRunIdRef.current !== runId) return;
          try {
            const st = await window.odApi.getGeminiRouterStatus();
            if (stopped || startupRunIdRef.current !== runId) return;
            if (st) syncRouterStatusAndPrune(st);
          } catch {
            // ignore transient startup poll error
          }
          if (!stopped && startupRunIdRef.current === runId) {
            pollTimer = setTimeout(pollOnce, 600);
          }
        };

        try {
          const initial = await window.odApi.getGeminiRouterStatus();
          if (startupRunIdRef.current !== runId) return;
          if (initial) syncRouterStatusAndPrune(initial);

          const autoStart = curSettings?.geminiRouterAutoStart !== false;
          const shouldCheck = (Number(initial?.savedCount) || 0) > 0 && (autoStart || initial?.running);
          if (!shouldCheck) return;

          pollTimer = setTimeout(pollOnce, 450);

          if (forceReloadRouter) {
            setRouterAccountErrors({});
          }

          let finalStatus = initial;
          if (!initial?.running) {
            finalStatus = await window.odApi.startGeminiRouter?.();
          } else if (initial?.initializing) {
            const deadline = Date.now() + Math.max(70000, (Number(initial?.savedCount) || 0) * 2500);
            while (finalStatus?.initializing && Date.now() < deadline && startupRunIdRef.current === runId) {
              await new Promise((r) => setTimeout(r, 600));
              finalStatus = await window.odApi.getGeminiRouterStatus();
              if (finalStatus && startupRunIdRef.current === runId) syncRouterStatusAndPrune(finalStatus);
            }
          } else {
            finalStatus = await window.odApi.reloadGeminiRouterPool?.();
          }

          if (startupRunIdRef.current !== runId) return;
          if (finalStatus) {
            syncRouterStatusAndPrune(finalStatus);
            if (Array.isArray(finalStatus.duplicateWarnings) && finalStatus.duplicateWarnings.length > 0) {
              const dupMsg = `⚠️ រកឃើញ Gmail ជាន់គ្នា ${finalStatus.duplicateWarnings.length} គណនី (២ដង) និងបានកាត់បញ្ចូលគ្នាមិនឲ្យស្ទួនហើយ!`;
              appendUiLog('warn', dupMsg);
              showToast(dupMsg, 'warning');
            }
          }
        } catch (err) {
          if (startupRunIdRef.current === runId) {
            setStartupRouterError(String(err?.message || 'Failed to reload Gemini Router accounts'));
          }
        } finally {
          stopped = true;
          if (pollTimer) clearTimeout(pollTimer);
          if (startupRunIdRef.current === runId) {
            const latest = await window.odApi.getGeminiRouterStatus?.().catch(() => null);
            if (latest && startupRunIdRef.current === runId) {
              syncRouterStatusAndPrune(latest);
            }
            setStartupCheckingRouter(false);
          }
        }
      };

      const runKeyCheck = async () => {
        if (!window.odApi?.checkProviderKeys) {
          if (startupRunIdRef.current === runId) setStartupCheckingKeys(false);
          return;
        }
        try {
          const res = await window.odApi.checkProviderKeys();
          if (startupRunIdRef.current === runId) {
            setStartupKeyResult(res || null);
            if (res?.cleanedSettings) {
              setSettings(res.cleanedSettings);
            }
            if (Array.isArray(res?.duplicates) && res.duplicates.length > 0) {
              const dupSummary = res.duplicates.map((d) => d.message).filter(Boolean).join(' • ');
              if (dupSummary) {
                showToast(`⚠️ រកឃើញ API Key ជាន់គ្នា (២ដង)៖ ${dupSummary}`, 'warning');
              }
            }
          }
        } catch (err) {
          if (startupRunIdRef.current === runId) {
            showToast(`ពិនិត្យ API Key មានបញ្ហា: ${err.message}`, 'error');
          }
        } finally {
          if (startupRunIdRef.current === runId) {
            setStartupCheckingKeys(false);
          }
        }
      };

      const runAsrCheck = async () => {
        if (!window.odApi?.ensureAsrStartup && !window.odApi?.getAsrStatus) {
          if (startupRunIdRef.current === runId) setStartupCheckingAsr(false);
          return;
        }
        try {
          let res = null;
          if (window.odApi.ensureAsrStartup) {
            res = await window.odApi.ensureAsrStartup();
          } else {
            let st = await window.odApi.getAsrStatus();
            const c = st?.cachedModels || {};
            const all4 = Boolean(c['sensevoice-small'] && c['paraformer-zh'] && c['fsmn-vad'] && c['sensevoice-fsmn-vad']);
            if ((!st?.ok || !all4) && window.odApi.setupAsrModels) {
              await window.odApi.setupAsrModels();
              st = await window.odApi.getAsrStatus();
            }
            const c2 = st?.cachedModels || {};
            const ok2 = Boolean(st?.ok && c2['sensevoice-small'] && c2['paraformer-zh'] && c2['fsmn-vad'] && c2['sensevoice-fsmn-vad']);
            res = { ok: ok2, status: st, error: ok2 ? '' : st?.error || 'Local FunASR models unavailable' };
          }
          if (startupRunIdRef.current === runId) {
            setStartupAsrStatus(res?.status || null);
            if (!res?.ok) {
              setStartupAsrError(String(res?.error || 'Local FunASR models failed verification'));
            }
          }
        } catch (err) {
          if (startupRunIdRef.current === runId) {
            setStartupAsrError(String(err?.message || 'Failed to check/install Model Transcript'));
          }
        } finally {
          if (startupRunIdRef.current === runId) {
            setStartupCheckingAsr(false);
          }
        }
      };

      await Promise.all([runRouterCheck(), runKeyCheck(), runAsrCheck()]);
      if (startupRunIdRef.current === runId) {
        setStartupCheckCompleted(true);
      }
    },
    [settings, showToast, syncRouterStatusAndPrune]
  );

  // Auto-unlock startup readiness popup once verification passes 100%
  useEffect(() => {
    if (!startupModalOpen || !startupCheckCompleted) return;
    if (
      startupCheckingRouter ||
      startupCheckingKeys ||
      startupCheckingAsr ||
      startupRouterError ||
      startupAsrError ||
      showSettings ||
      reloginErrorEmail
    ) {
      setStartupAutoEnterPending(false);
      return undefined;
    }

    const autoStart = settings?.geminiRouterAutoStart !== false;
    const poolAccounts = Array.isArray(geminiRouterStatus?.accounts) ? geminiRouterStatus.accounts : [];
    const savedCount = Number(geminiRouterStatus?.savedCount) || poolAccounts.length;
    const routerChecked = savedCount > 0 && (autoStart || Boolean(geminiRouterStatus?.running));
    const routerHasError =
      routerChecked &&
      (poolAccounts.length === 0 ||
        poolAccounts.some((acc) => acc?.initializing || !acc?.ready || Boolean(String(acc?.last_error || '').trim())));
    const hasKeyErrors = Boolean(startupKeyResult && Number(startupKeyResult.errorCount) > 0);
    const asrCached = startupAsrStatus?.cachedModels || {};
    const localAsrMissing = Boolean(
      startupAsrStatus &&
        (!startupAsrStatus.ok ||
          !asrCached['sensevoice-small'] ||
          !asrCached['paraformer-zh'] ||
          !asrCached['fsmn-vad'] ||
          !asrCached['sensevoice-fsmn-vad'])
    );
    const usingCloudGroqStt = String(settings?.asrModel || '').startsWith('groq-whisper-');
    const validGroqCount = Array.isArray(startupKeyResult?.groqKeys)
      ? startupKeyResult.groqKeys.filter((k) => k?.ok).length
      : (Array.isArray(settings?.groqKeys) ? settings.groqKeys.length : 0);
    const groqSttMissing = usingCloudGroqStt && validGroqCount === 0;

    if (routerHasError || hasKeyErrors || localAsrMissing || groqSttMissing) {
      setStartupAutoEnterPending(false);
      return undefined;
    }

    setStartupAutoEnterPending(true);
    startupAutoEnterTimerRef.current = setTimeout(() => {
      setStartupModalOpen(false);
      setStartupAutoEnterPending(false);
    }, 350);

    return () => {
      if (startupAutoEnterTimerRef.current) {
        clearTimeout(startupAutoEnterTimerRef.current);
        startupAutoEnterTimerRef.current = null;
      }
    };
  }, [
    startupModalOpen,
    startupCheckCompleted,
    startupCheckingRouter,
    startupCheckingKeys,
    startupCheckingAsr,
    startupRouterError,
    startupAsrError,
    startupAsrStatus,
    showSettings,
    reloginErrorEmail,
    settings?.geminiRouterAutoStart,
    settings?.asrModel,
    settings?.groqKeys,
    geminiRouterStatus,
    startupKeyResult
  ]);

  // Subscribe to Electron IPC logs, pipeline progress, and load settings
  useEffect(() => {
    if (!window.odApi) return;
    let routerBgTimer = null;
    let disposed = false;

    if (!startupStartedRef.current) {
      startupStartedRef.current = true;
      runStartupVerification({ forceReloadRouter: false });
    }

    routerBgTimer = setInterval(() => {
      if (disposed) return;
      window.odApi.getGeminiRouterStatus?.().then((st) => {
        if (!disposed && st) syncRouterStatusAndPrune(st);
      }).catch(() => {});
    }, 15000);

    const unsubLog = window.odApi.onLog((entry) => {
      setLogs((prev) => [...prev.slice(-399), entry]);
    });

    const unsubProgress = window.odApi.onPipelineProgress((payload) => {
      const {
        videoId,
        stage,
        progress,
        status,
        outputPath,
        subtitles,
        dubbedAudioPath,
        dubbedAudioUrl,
        separatedAudioPath,
        separatedAudioUrl
      } = payload;
      setVideos((prev) =>
        prev.map((v) => {
          if (v.id !== videoId) return v;
          const nextStatus =
            status === 'error' && autoRetryVideoIdsRef.current.has(videoId)
              ? 'processing'
              : status || v.status;
          return {
            ...v,
            status: nextStatus,
            outputPath: outputPath || v.outputPath,
            progress: {
              ...v.progress,
              ...(stage ? { [stage]: progress } : {})
            }
          };
        })
      );

      if (Array.isArray(subtitles) || dubbedAudioPath || separatedAudioPath || payload.clearTempAudio) {
        setProjectsById((prev) => {
          const existing = prev[videoId] || createDefaultProjectState();
          return {
            ...prev,
            [videoId]: {
              ...existing,
              ...(Array.isArray(subtitles) ? { subtitles } : {}),
              ...(dubbedAudioPath
                ? {
                    dubbedAudioPath,
                    dubbedAudioUrl: dubbedAudioUrl || existing.dubbedAudioUrl,
                    useDubbedAudio: true
                  }
                : payload.clearTempAudio
                  ? {
                      dubbedAudioPath: '',
                      dubbedAudioUrl: '',
                      useDubbedAudio: false,
                      separatedAudioPath: separatedAudioPath || '',
                      separatedAudioUrl: separatedAudioUrl || '',
                      useSeparatedAudio: false
                    }
                  : {}),
              ...(separatedAudioPath
                ? {
                    separatedAudioPath,
                    separatedAudioUrl: separatedAudioUrl || existing.separatedAudioUrl
                  }
                : {})
            }
          };
        });
      }
    });

    const unsubKeyStatus = window.odApi.onGeminiKeyStatus?.((update) => {
      setGeminiKeyStatuses((prev) => mergeKeyStatusUpdate(prev, update));
    });

    const unsubGroqKeyStatus = window.odApi.onGroqKeyStatus?.((update) => {
      setGroqKeyStatuses((prev) => mergeKeyStatusUpdate(prev, update));
    });

    const unsubRouterAccountEvent = window.odApi.onGeminiRouterAccountEvent?.((evt) => {
      const email = String(evt?.email || '').trim();
      if (!email) return;
      if (evt.status !== 'meta') {
        if (evt.status === 'ready') {
          setRouterAccountErrors((prev) => {
            if (!prev[email]) return prev;
            const next = { ...prev };
            delete next[email];
            return next;
          });
        } else {
          setRouterAccountErrors((prev) => ({
            ...prev,
            [email]: {
              status: evt.status || 'error',
              message: String(evt.message || 'Account error').trim(),
              timestamp: Number(evt.timestamp) || Date.now(),
              count: (Number(prev[email]?.count) || 0) + 1
            }
          }));
        }
      }
      setGeminiRouterStatus((prev) => {
        if (!prev || !Array.isArray(prev.accounts)) return prev;
        let touched = false;
        const nextAccounts = prev.accounts.map((acc) => {
          if (acc.email !== email) return acc;
          touched = true;
          if (evt.status === 'meta') {
            return {
              ...acc,
              ...evt,
              quota: evt.quota || acc.quota,
              last_error: typeof evt.last_error === 'string' ? evt.last_error : acc.last_error
            };
          }
          return {
            ...acc,
            initializing: false,
            ...(typeof evt.ready === 'boolean' ? { ready: evt.ready } : {}),
            last_error: evt.status === 'ready' ? '' : String(evt.message || acc.last_error || '').trim(),
            last_error_at: evt.status === 'ready' ? 0 : (Number(evt.timestamp) || Date.now()) / 1000
          };
        });
        if (!touched) return prev;
        const quotaSummary = computeRouterQuotaSummary(nextAccounts);
        return {
          ...prev,
          ready: nextAccounts.filter((a) => a.ready).length,
          inFlight: quotaSummary.totalInFlight,
          served: quotaSummary.totalServedSession,
          servedToday: quotaSummary.totalServedToday,
          quotaSummary,
          accounts: nextAccounts
        };
      });
      if (evt.status !== 'meta') {
        window.odApi.getGeminiRouterStatus?.().then((st) => {
          if (!disposed && st) setGeminiRouterStatus(st);
        }).catch(() => {});
      }
    });

    const unsubMetaReady = window.odApi.onMediaMetaReady?.((payload) => {
      const list = Array.isArray(payload) ? payload : payload ? [payload] : [];
      if (list.length === 0) return;
      const metaById = new Map();
      for (const m of list) {
        if (m?.videoId) metaById.set(m.videoId, m);
      }
      if (metaById.size === 0) return;
      setVideos((prev) => {
        let changed = false;
        const next = prev.map((v) => {
          const meta = metaById.get(v.id);
          if (!meta) return v;
          changed = true;
          return {
            ...v,
            duration: meta.duration ?? v.duration,
            width: meta.width ?? v.width,
            height: meta.height ?? v.height,
            fps: meta.fps ?? v.fps,
            videoCodec: meta.videoCodec ?? v.videoCodec,
            audioCodec: meta.audioCodec ?? v.audioCodec,
            hasAudio: typeof meta.hasAudio === 'boolean' ? meta.hasAudio : v.hasAudio,
            needsPreviewProxy: Boolean(meta.needsPreviewProxy),
            canFastRemux: Boolean(meta.canFastRemux),
            metaReady: true,
            thumbnail: meta.thumbnail || v.thumbnail
          };
        });
        return changed ? next : prev;
      });
    });

    const unsubProxyReady = window.odApi.onProxyReady?.(({ videoId, previewUrl }) => {
      if (!videoId || !previewUrl) return;
      setVideos((prev) =>
        prev.map((v) => {
          if (v.id !== videoId) return v;
          const shouldSwapNow = v.previewFailed || v.videoCodec !== 'hevc';
          return {
            ...v,
            proxyPreviewUrl: previewUrl,
            ...(shouldSwapNow ? { previewUrl } : {})
          };
        })
      );
    });

    window.odApi.getWindowState?.().then((st) => {
      if (!disposed && st) setWindowState((prev) => ({ ...prev, ...st }));
    }).catch(() => {});

    const unsubWindowState = window.odApi.onWindowState?.((st) => {
      if (st) setWindowState((prev) => ({ ...prev, ...st }));
    });

    return () => {
      disposed = true;
      if (routerBgTimer) clearInterval(routerBgTimer);
      unsubLog?.();
      unsubProgress?.();
      unsubKeyStatus?.();
      unsubGroqKeyStatus?.();
      unsubRouterAccountEvent?.();
      unsubMetaReady?.();
      unsubProxyReady?.();
      unsubWindowState?.();
    };
  }, []);

  const folderOptions = useMemo(() => {
    const counts = new Map();
    for (const v of videos) {
      const grp = String(v.folderGroup || '').trim();
      if (!grp) continue;
      counts.set(grp, (counts.get(grp) || 0) + 1);
    }
    return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
  }, [videos]);

  const visibleQueueVideos = useMemo(() => {
    if (selectedFolderFilter === 'ALL') return videos;
    return videos.filter((v) => String(v.folderGroup || '').trim() === selectedFolderFilter);
  }, [videos, selectedFolderFilter]);

  useEffect(() => {
    if (videos.length === 0 && !isBatchRunning) {
      setBatchTimer(null);
    }
  }, [videos.length, isBatchRunning]);

  useEffect(() => {
    if (selectedFolderFilter !== 'ALL' && visibleQueueVideos.length === 0) {
      setSelectedFolderFilter('ALL');
    }
  }, [selectedFolderFilter, visibleQueueVideos.length]);

  const selectedVideo = useMemo(
    () => videos.find((v) => v.id === selectedVideoId) || null,
    [videos, selectedVideoId]
  );

  useEffect(() => {
    if (selectedVideo?.needsPreviewProxy && !selectedVideo?.proxyPreviewUrl && window.odApi?.ensurePreviewProxy) {
      window.odApi.ensurePreviewProxy(selectedVideo.id).catch(() => {});
    }
  }, [selectedVideo?.id, selectedVideo?.needsPreviewProxy, selectedVideo?.proxyPreviewUrl]);

  const activeProject = useMemo(() => {
    const defSub = settings?.defaultSubtitleStyle || null;
    if (!selectedVideoId) return createDefaultProjectState(null, defSub);
    return projectsById[selectedVideoId] || createDefaultProjectState(null, defSub);
  }, [projectsById, selectedVideoId, settings?.defaultSubtitleStyle]);

  const updateActiveProject = useCallback(
    (updater) => {
      if (!selectedVideoId) return;
      setProjectsById((prev) => {
        const current = prev[selectedVideoId] || createDefaultProjectState(null, settingsRef.current?.defaultSubtitleStyle);
        const next = typeof updater === 'function' ? updater(current) : { ...current, ...updater };
        return { ...prev, [selectedVideoId]: next };
      });
    },
    [selectedVideoId]
  );

  const updateFxOverlaysAllProjects = useCallback(
    (updater) => {
      if (!selectedVideoId) return;
      const fallbackSub = settingsRef.current?.defaultSubtitleStyle || null;
      const allVideoIds = videosRef.current.map((v) => v.id);
      setProjectsById((prev) => {
        const { nextProjects, updatedSource, overlayVisible } = applyFxOverlayToAllProjects(
          prev,
          allVideoIds,
          selectedVideoId,
          updater,
          fallbackSub,
          createDefaultProjectState
        );
        if (updatedSource) {
          fxOverlayTemplateRef.current = {
            ...cloneFxOverlayState(updatedSource),
            overlayVisible
          };
          projectsRef.current = nextProjects;
        }
        return nextProjects;
      });
    },
    [selectedVideoId]
  );

  const integrateIngestedVideos = useCallback(
    (ingested) => {
      if (!Array.isArray(ingested) || ingested.length === 0) {
        showToast('រកមិនឃើញឯកសារវីដេអូ (.mp4, .mkv, .mov, .avi, .webm) ទេ', 'error');
        return;
      }

      setVideos((prev) => {
        const existingMap = new Map(prev.map((item) => [item.id, item]));
        for (const item of ingested) {
          if (!existingMap.has(item.id)) {
            existingMap.set(item.id, {
              ...item,
              status: 'queued',
              outputPath: '',
              progress: {
                separate: 0,
                transcribe: 0,
                gender: 0,
                translate: 0,
                speech: 0,
                export: 0
              }
            });
          }
        }
        return Array.from(existingMap.values());
      });

      const activeIdsInQueue = new Set(videosRef.current.map((v) => v.id));
      const selectedProj = selectedVideoIdRef.current ? projectsRef.current[selectedVideoIdRef.current] : null;
      const activeTemplate = fxOverlayTemplateRef.current
        || (hasAnyFxOverlay(selectedProj)
          ? {
              ...cloneFxOverlayState(selectedProj),
              overlayVisible: selectedProj?.trackVisibility?.overlay !== false
            }
          : null);
      setProjectsById((prev) => {
        const copy = { ...prev };
        const fallbackSub = settingsRef.current?.defaultSubtitleStyle || null;
        for (const item of ingested) {
          if (!activeIdsInQueue.has(item.id) || !copy[item.id]) {
            const baseProj = createDefaultProjectState(null, fallbackSub);
            if (activeTemplate) {
              copy[item.id] = {
                ...baseProj,
                ...cloneFxOverlayState(activeTemplate),
                trackVisibility: {
                  ...baseProj.trackVisibility,
                  overlay: activeTemplate.overlayVisible !== false
                }
              };
            } else {
              copy[item.id] = baseProj;
            }
          }
        }
        projectsRef.current = copy;
        return copy;
      });

      // Instant preview of newly dropped / imported video and switch to Queue view
      setSelectedFolderFilter('ALL');
      setSelectedVideoId(ingested[0].id);
      setSelectedOverlay(null);
      setContextMenu(null);
      setQueueFocusTick((n) => n + 1);
      showToast(`បានបញ្ចូលវីដេអូចំនួន ${ingested.length} ដោយជោគជ័យ!`, 'success');
    },
    [showToast]
  );

  const setVideoStageState = useCallback((videoId, stagePatch = {}, status = null) => {
    setVideos((prev) =>
      prev.map((v) => {
        if (v.id !== videoId) return v;
        const resolvedStatus =
          status === 'done-stage'
            ? v.progress?.export >= 100
              ? 'successful'
              : 'queued'
            : status || v.status;
        return {
          ...v,
          status: resolvedStatus,
          progress: {
            ...v.progress,
            ...stagePatch
          }
        };
      })
    );
  }, []);

  const handleSelectVideos = async () => {
    if (!window.odApi) return;
    setIsIngesting(true);
    try {
      const activeIds = videosRef.current.map((v) => v.id);
      const items = await window.odApi.openVideosDialog(activeIds);
      if (items.length > 0) integrateIngestedVideos(items);
    } finally {
      setIsIngesting(false);
    }
  };

  const handleSelectFolder = async () => {
    if (!window.odApi) return;
    setIsIngesting(true);
    try {
      const activeIds = videosRef.current.map((v) => v.id);
      const items = await window.odApi.openFolderDialog(activeIds);
      if (items.length > 0) integrateIngestedVideos(items);
    } finally {
      setIsIngesting(false);
    }
  };

  const handleDropPaths = async (paths) => {
    if (!window.odApi || !paths?.length) return;
    setIsIngesting(true);
    try {
      const activeIds = videosRef.current.map((v) => v.id);
      const items = await window.odApi.ingestPaths(paths, activeIds);
      integrateIngestedVideos(items);
    } finally {
      setIsIngesting(false);
    }
  };

  // 1. Save All
  const handleSaveAll = async () => {
    if (!selectedVideo || !window.odApi) return;
    await window.odApi.saveProject(selectedVideo.id, activeProject);
    showToast(`⚡ Save All: រក្សាទុក "${selectedVideo.name}" រួចរាល់!`, 'success');
  };

  // 2 / 4 / 9. Toggle Sub, Color, Log Drawers
  const handleToggleDrawer = (name) => {
    if (name === 'log') {
      setShowLogDrawer((prev) => !prev);
      return;
    }
    setActiveSideDrawer((prev) => (prev === name ? null : name));
  };

  // 3. Media (Logo / PNG / Watermark) — synced across all videos
  const handleAddMedia = async () => {
    if (!selectedVideo || !window.odApi) return;
    const picked = await window.odApi.openImageDialog('ជ្រើសរើស Logo / PNG / Watermark');
    if (!picked) return;
    const newMedia = {
      id: `media_${Date.now()}`,
      name: picked.name,
      filePath: picked.filePath,
      mediaUrl: picked.mediaUrl,
      xPct: 68,
      yPct: 5,
      wPct: 24,
      hPct: 14,
      opacity: 1
    };
    updateFxOverlaysAllProjects((p) => ({
      ...p,
      mediaOverlays: [...p.mediaOverlays, newMedia]
    }));
    setSelectedOverlay({ type: 'media', id: newMedia.id });
    appendUiLog('info', `Added Media overlay "${picked.name}" across all ${videosRef.current.length} video(s).`);
    showToast(`បានដាក់ Logo "${picked.name}" លើវីដេអូទាំង ${videosRef.current.length}!`, 'success');
  };

  const handleReplaceMedia = async (mediaId) => {
    if (!window.odApi) return;
    const picked = await window.odApi.openImageDialog('Replace Logo / Watermark');
    if (!picked) return;
    updateFxOverlaysAllProjects((p) => ({
      ...p,
      mediaOverlays: p.mediaOverlays.map((m) =>
        m.id === mediaId
          ? { ...m, name: picked.name, filePath: picked.filePath, mediaUrl: picked.mediaUrl }
          : m
      )
    }));
    showToast(`បានប្តូរ Logo "${picked.name}" លើវីដេអូទាំង ${videosRef.current.length}!`, 'success');
  };

  // 5. Blur Patch — synced across all videos
  const handleAddBlur = () => {
    if (!selectedVideo) return;
    const offset = (activeProject.blurBoxes.length % 4) * 3;
    const newBlur = {
      id: `blur_${Date.now()}`,
      xPct: 8,
      yPct: Math.max(10, 74 - offset * 2),
      wPct: 84,
      hPct: 12,
      intensity: 14
    };
    updateFxOverlaysAllProjects((p) => ({
      ...p,
      blurBoxes: [...p.blurBoxes, newBlur]
    }));
    setSelectedOverlay({ type: 'blur', id: newBlur.id });
    appendUiLog('info', `Added Blur patch overlay across all ${videosRef.current.length} video(s).`);
    showToast(`បានដាក់ Blur Patch លើវីដេអូទាំង ${videosRef.current.length}!`, 'success');
  };

  const handleDuplicateBlur = (blurId) => {
    const src = activeProject.blurBoxes.find((b) => b.id === blurId);
    if (!src) return;
    const clone = {
      ...src,
      id: `blur_${Date.now()}`,
      xPct: Math.min(80, src.xPct + 4),
      yPct: Math.min(82, src.yPct + 4)
    };
    updateFxOverlaysAllProjects((p) => ({
      ...p,
      blurBoxes: [...p.blurBoxes, clone]
    }));
    setSelectedOverlay({ type: 'blur', id: clone.id });
    showToast(`បានចម្លង Blur Patch លើវីដេអូទាំង ${videosRef.current.length}!`, 'success');
  };

  // 6. Intro Thumbnail (0.25s default)
  const handlePickIntroThumb = async () => {
    if (!selectedVideo || !window.odApi) return;
    const picked = await window.odApi.openImageDialog('ជ្រើសរើសរូបភាពដើម (Intro Thumbnail)');
    if (!picked) return;
    updateActiveProject((p) => ({
      ...p,
      introThumb: {
        ...p.introThumb,
        enabled: true,
        filePath: picked.filePath,
        mediaUrl: picked.mediaUrl,
        name: picked.name,
        duration: Number(p.introThumb?.duration) || 0.25
      }
    }));
    appendUiLog('success', `Intro Thumbnail set: "${picked.name}" (${Number(activeProject.introThumb?.duration || 0.25).toFixed(2)}s)`);
  };

  const handleThumbClick = async () => {
    if (!selectedVideo) return;
    if (!activeProject.introThumb?.mediaUrl) {
      await handlePickIntroThumb();
    }
    setActiveSideDrawer((prev) => (prev === 'thumb' ? null : 'thumb'));
  };

  // 7. Text Overlay — synced across all videos
  const handleAddText = () => {
    if (!selectedVideo) return;
    const offset = (activeProject.textOverlays.length % 4) * 5;
    const newText = {
      id: `txt_${Date.now()}`,
      text: 'រឿងភាគចិននិយាយខ្មែរ',
      xPct: 12,
      yPct: 12 + offset,
      wPct: 76,
      hPct: 13,
      color: '#fde047',
      fontSize: 22,
      shadow: true,
      badge: true,
      badgeColor: '#0f172a'
    };
    updateFxOverlaysAllProjects((p) => ({
      ...p,
      textOverlays: [...p.textOverlays, newText]
    }));
    setSelectedOverlay({ type: 'text', id: newText.id });
    appendUiLog('info', `Added Text overlay across all ${videosRef.current.length} video(s).`);
    showToast(`បានដាក់ Text Overlay លើវីដេអូទាំង ${videosRef.current.length}!`, 'success');
  };

  // Overlay Updates & Deletion — synced across all videos
  const handleUpdateOverlay = (type, id, patch) => {
    updateFxOverlaysAllProjects((p) => {
      if (type === 'blur') {
        return { ...p, blurBoxes: p.blurBoxes.map((b) => (b.id === id ? { ...b, ...patch } : b)) };
      }
      if (type === 'media') {
        return { ...p, mediaOverlays: p.mediaOverlays.map((m) => (m.id === id ? { ...m, ...patch } : m)) };
      }
      if (type === 'text') {
        return { ...p, textOverlays: p.textOverlays.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
      }
      return p;
    });
  };

  const handleDeleteOverlay = (type, id) => {
    updateFxOverlaysAllProjects((p) => {
      if (type === 'blur') return { ...p, blurBoxes: p.blurBoxes.filter((b) => b.id !== id) };
      if (type === 'media') return { ...p, mediaOverlays: p.mediaOverlays.filter((m) => m.id !== id) };
      if (type === 'text') return { ...p, textOverlays: p.textOverlays.filter((t) => t.id !== id) };
      return p;
    });
    setSelectedOverlay(null);
    showToast(`បានលុប FX Overlay ចេញពីវីដេអូទាំង ${videosRef.current.length}!`, 'info');
  };

  // 8. Clean All
  const handleCleanAll = async () => {
    batchCancelRef.current = true;
    fxOverlayTemplateRef.current = null;
    if (window.odApi) {
      await window.odApi.cleanStudio();
    }
    setVideos([]);
    setProjectsById({});
    projectsRef.current = {};
    setSelectedVideoId(null);
    setSelectedFolderFilter('ALL');
    setSelectedOverlay(null);
    setContextMenu(null);
    setActiveSideDrawer(null);
    setCurrentVideoTime(0);
    setIsBatchRunning(false);
    showToast('🗑️ Clean: បានសម្អាតតារាងវីដេអូ និងផ្ទាំងកែសម្រួលរួចរាល់!', 'info');
  };

  // Subtitle actions
  const handleImportSubtitleFile = async () => {
    if (!window.odApi) return;
    const loaded = await window.odApi.openSubtitleDialog();
    if (!loaded) return;
    const parsed = parseSubtitleFile(loaded.content);
    updateActiveProject((p) => ({ ...p, subtitles: parsed }));
    showToast(`ផ្ទុកអក្សររត់ចំនួន ${parsed.length} បន្ទាត់ពី ${loaded.name}`, 'success');
  };

  const handleAddSubtitleCue = () => {
    const start = Number(currentVideoTime.toFixed(2));
    const newCue = {
      id: `sub_${Date.now()}`,
      start,
      end: Number((start + 2.5).toFixed(2)),
      text: '你好，请等一下！',
      kmText: 'សួស្តី សូមរង់ចាំបន្តិច!'
    };
    updateActiveProject((p) => ({
      ...p,
      subtitles: [...p.subtitles, newCue].sort((a, b) => a.start - b.start)
    }));
  };

  const handleSplitSubtitleAtPlayhead = () => {
    if (!selectedVideo) return;
    const t = Number(currentVideoTime.toFixed(2));
    const targetCue = activeProject.subtitles.find(
      (c) => t > Number(c.start) + 0.15 && t < Number(c.end) - 0.15
    );
    if (!targetCue) {
      handleAddSubtitleCue();
      return;
    }
    const leftCue = { ...targetCue, end: t };
    const rightCue = {
      ...targetCue,
      id: `sub_${Date.now()}_split`,
      start: t
    };
    updateActiveProject((p) => ({
      ...p,
      subtitles: p.subtitles
        .flatMap((c) => (c.id === targetCue.id ? [leftCue, rightCue] : [c]))
        .sort((a, b) => a.start - b.start)
    }));
  };

  const handleAutoTranslateSubtitles = async () => {
    if (!window.odApi || activeProject.subtitles.length === 0) return;
    await handleRunGeminiTranslate();
  };

  const hasConfiguredGroqKey =
    (settings?.groqKeys || []).length > 0 ||
    (Boolean(settings?.openaiApiKey) &&
      (String(settings?.openaiApiUrl || '').toLowerCase().includes('groq.com') ||
        String(settings?.openaiApiKey || '').startsWith('gsk_')));

  const handleRunTranscript = async () => {
    if (!selectedVideo || !window.odApi || isTranscribing || isIngesting) return;
    const visionOn = Boolean(settingsRef.current?.visionHardsubVerify);
    const curRegions = Array.isArray(settingsRef.current?.ocrRegions) ? settingsRef.current.ocrRegions : [];
    if (visionOn && curRegions.length === 0) {
      setIsEditingOcrRegions(true);
      showToast(
        'សូមគូសកំណត់ទីកន្លែងអក្សរលើអេក្រង់ (OCR Region) លើ Video Preview ជាមុនសិន! (មិនយកសំឡេងមកបកប្រែឡើយ)',
        'warning'
      );
      return;
    }
    const modelId = settings?.asrModel || 'sensevoice-fsmn-vad';
    if (!visionOn && modelId.startsWith('groq-whisper-') && !hasConfiguredGroqKey) {
      showToast('សូមបញ្ចូល Groq API Key (Free) ក្នុង «កំណត់ Model» ជាមុនសិន!', 'error');
      setShowSettings(true);
      return;
    }
    setIsTranscribing(true);
    setVideoStageState(selectedVideo.id, { transcribe: 25 }, 'processing');
    try {
      const res = await window.odApi.transcribeVideo(selectedVideo, modelId);
      const nextCues = res.cues || [];
      updateActiveProject((p) => ({ ...p, subtitles: nextCues }));
      if (typeof res.activeGroqKeyIndex === 'number') {
        setSettings((prev) => (prev ? { ...prev, activeGroqKeyIndex: res.activeGroqKeyIndex } : prev));
      }
      if (res.mode === 'screen-ocr-only') {
        const hasTranslated = nextCues.some((c) => String(c.kmText || '').trim().length > 0);
        setVideoStageState(
          selectedVideo.id,
          { transcribe: 100, ...(hasTranslated ? { translate: 100 } : {}) },
          'done-stage'
        );
        showToast(
          `OCR អក្សរលើអេក្រង់ (${res.regionsUsed || curRegions.length} តំបន់ • មិនប្រើសំឡេង) រួចរាល់: ${nextCues.length} បន្ទាត់!`,
          'success'
        );
      } else {
        setVideoStageState(selectedVideo.id, { transcribe: 100 }, 'done-stage');
        showToast(
          `Transcript (${modelId}) រួចរាល់: ${nextCues.length} បន្ទាត់!`,
          'success'
        );
      }
    } catch (err) {
      setVideoStageState(selectedVideo.id, { transcribe: 0 }, 'error');
      showToast(`Transcript error: ${err.message}`, 'error');
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleRunGeminiTranslate = async () => {
    if (!selectedVideo || !window.odApi || activeProject.subtitles.length === 0 || isTranslating) {
      return;
    }
    const mode = settings?.translateMode || 'auto';
    const keys = settings?.geminiKeys || [];
    if (mode === 'gemini' && keys.length === 0) {
      showToast('សូមបញ្ចូល Gemini API Key ក្នុង «កំណត់ Model» ជាមុនសិន!', 'error');
      setShowSettings(true);
      return;
    }
    if (mode === 'gemini-router') {
      const routerCount = geminiRouterStatus?.totalInPool || geminiRouterStatus?.savedCount || 0;
      if (routerCount === 0 && !(geminiRouterStatus?.ready > 0)) {
        showToast('សូម Login គណនី Google ក្នុង Gemini Router (កំណត់ Model) ជាមុនសិន!', 'error');
        setShowSettings(true);
        return;
      }
    }
    if (mode === 'groq' && !hasConfiguredGroqKey) {
      showToast('សូមបញ្ចូល Groq API Key (Free) ក្នុង «កំណត់ Model» ជាមុនសិន!', 'error');
      setShowSettings(true);
      return;
    }

    setIsTranslating(true);
    setVideoStageState(selectedVideo.id, { translate: 25 }, 'processing');
    try {
      const res = await window.odApi.translateWithGemini(activeProject.subtitles, selectedVideo);
      updateActiveProject((p) => ({ ...p, subtitles: res.lines || p.subtitles }));
      const hasGender = (res.lines || []).some((c) => {
        const g = String(c.speakerGender || '').toLowerCase();
        return g === 'male' || g === 'female';
      });
      setVideoStageState(
        selectedVideo.id,
        { translate: 100, ...(hasGender ? { gender: 100 } : {}) },
        'done-stage'
      );
      if (
        typeof res.activeKeyIndex === 'number' ||
        typeof res.activeGroqKeyIndex === 'number' ||
        res.resolvedGroqModel
      ) {
        setSettings((prev) =>
          prev
            ? {
                ...prev,
                ...(typeof res.activeKeyIndex === 'number' ? { activeGeminiKeyIndex: res.activeKeyIndex } : {}),
                ...(typeof res.activeGroqKeyIndex === 'number'
                  ? { activeGroqKeyIndex: res.activeGroqKeyIndex }
                  : {}),
                ...(res.resolvedGroqModel ? { groqModel: res.resolvedGroqModel } : {})
              }
            : prev
        );
      }
      const providerLabels = {
        gemini: 'Gemini API',
        'gemini-router': 'Gemini Router (No Key)',
        groq: 'Groq AI (Free)',
        'openai-compat': 'AI API ជំនួស',
        'local-nllb': 'NLLB-200 Offline',
        pollinations: 'Pollinations AI',
        mymemory: 'MyMemory Online'
      };
      const label = providerLabels[res.provider] || 'Translator';
      const fallbackNote =
        res.provider && res.provider !== 'gemini' && res.fallbackReason
          ? ` (ជំនួស Gemini)`
          : '';
      const gs = res.genderSummary;
      const genderNote =
        gs && (gs.maleCount > 0 || gs.femaleCount > 0)
          ? ` • ប្រុស ${gs.maleCount} / ស្រី ${gs.femaleCount}`
          : '';
      showToast(`បកប្រែ ${label}${fallbackNote} → ខ្មែរ បានជោគជ័យ${genderNote}!`, 'success');
    } catch (err) {
      setVideoStageState(selectedVideo.id, { translate: 0 }, 'error');
      showToast(`បកប្រែមិនបានជោគជ័យ: ${err.message}`, 'error');
    } finally {
      window.odApi.getGeminiRouterStatus?.().then(setGeminiRouterStatus).catch(() => {});
      setIsTranslating(false);
    }
  };

  const handleRunGeminiRouterTranslate = async () => {
    if (!selectedVideo || !window.odApi || activeProject.subtitles.length === 0 || isTranslatingRouter || isTranslating) {
      return;
    }
    const routerCount = geminiRouterStatus?.totalInPool || geminiRouterStatus?.savedCount || 0;
    if (routerCount === 0 && !(geminiRouterStatus?.ready > 0)) {
      showToast('សូម Login គណនី Google ក្នុង Gemini Router (កំណត់ Model) ជាមុនសិន!', 'error');
      setShowSettings(true);
      return;
    }

    setIsTranslatingRouter(true);
    setVideoStageState(selectedVideo.id, { translate: 25 }, 'processing');
    try {
      const res = await window.odApi.translateWithGeminiRouter(activeProject.subtitles, selectedVideo);
      updateActiveProject((p) => ({ ...p, subtitles: res.lines || p.subtitles }));
      const hasGender = (res.lines || []).some((c) => {
        const g = String(c.speakerGender || '').toLowerCase();
        return g === 'male' || g === 'female';
      });
      setVideoStageState(
        selectedVideo.id,
        { translate: 100, ...(hasGender ? { gender: 100 } : {}) },
        'done-stage'
      );
      const gs = res.genderSummary;
      const genderNote =
        gs && (gs.maleCount > 0 || gs.femaleCount > 0)
          ? ` • ប្រុស ${gs.maleCount} / ស្រី ${gs.femaleCount}`
          : '';
      showToast(`បកប្រែ Gemini Router (មិនប្រើ API Key) → ខ្មែរ បានជោគជ័យ${genderNote}!`, 'success');
    } catch (err) {
      setVideoStageState(selectedVideo.id, { translate: 0 }, 'error');
      showToast(`Gemini Router មិនបានជោគជ័យ: ${err.message}`, 'error');
    } finally {
      window.odApi.getGeminiRouterStatus?.().then(setGeminiRouterStatus).catch(() => {});
      setIsTranslatingRouter(false);
    }
  };

  const handleGenerateKhmerVoice = async () => {
    if (!selectedVideo || !window.odApi || activeProject.subtitles.length === 0 || isGeneratingVoice) {
      return;
    }
    const hasText = activeProject.subtitles.some((c) => (c.kmText || c.text || '').trim());
    if (!hasText) {
      showToast('មិនទាន់មានអត្ថបទខ្មែរសម្រាប់បង្កើតសំឡេងទេ!', 'error');
      return;
    }

    setIsGeneratingVoice(true);
    setVideoStageState(selectedVideo.id, { speech: 25 }, 'processing');
    try {
      const res = await window.odApi.generateKhmerVoice(selectedVideo, activeProject);
      updateActiveProject((p) => ({
        ...p,
        dubbedAudioPath: res.dubAudioPath || '',
        dubbedAudioUrl: res.dubAudioUrl || '',
        voiceOnlyPath: res.voiceOnlyPath || '',
        voiceOnlyUrl: res.voiceOnlyUrl || '',
        ...(res.separatedAudioPath
          ? {
              separatedAudioPath: res.separatedAudioPath,
              separatedAudioUrl: res.separatedAudioUrl || p.separatedAudioUrl
            }
          : {}),
        useDubbedAudio: true,
        subtitles: p.subtitles.map((c) => {
          const snappedStart = res.alignedStarts?.[c.id];
          const nextStart =
            typeof snappedStart === 'number' && snappedStart < Number(c.end) - 0.2
              ? snappedStart
              : c.start;
          const hasUpdatedEcho = Boolean(
            res.updatedEchoPcts && Object.prototype.hasOwnProperty.call(res.updatedEchoPcts, c.id)
          );
          return {
            ...c,
            start: nextStart,
            ...(hasUpdatedEcho ? { echoPct: res.updatedEchoPcts[c.id] } : {}),
            ...(res.cueAudios?.[c.id]
              ? { ttsAudioUrl: res.cueAudios[c.id] }
              : hasUpdatedEcho
                ? { ttsAudioUrl: '' }
                : {}),
            ...(res.cueDryPaths?.[c.id] ? { ttsDryPath: res.cueDryPaths[c.id] } : {}),
            ...(res.cueDryMetas?.[c.id] ? { ttsDryMeta: res.cueDryMetas[c.id] } : {})
          };
        })
      }));
      setVideoStageState(selectedVideo.id, { speech: 100 }, 'done-stage');
      showToast(
        `បង្កើតសំឡេងខ្មែរ (${res.synthesizedCount} បន្ទាត់, BGM ${res.bgmVolume ?? 55}%) រួចរាល់!`,
        'success'
      );
    } catch (err) {
      setVideoStageState(selectedVideo.id, { speech: 0 }, 'error');
      showToast(`បង្កើតសំឡេងខ្មែរមិនបានជោគជ័យ: ${err.message}`, 'error');
    } finally {
      setIsGeneratingVoice(false);
    }
  };

  const handleChangeBgmVolume = async (nextVol, commit = false) => {
    const clamped = Math.max(0, Math.min(150, Math.round(Number(nextVol) || 0)));
    setSettings((prev) => (prev ? { ...prev, ttsBgmVolume: clamped } : { ttsBgmVolume: clamped }));
    if (!commit || !window.odApi) return;

    try {
      const saved = await window.odApi.saveSettings({ ttsBgmVolume: clamped });
      if (saved) setSettings(saved);
    } catch {
      // ignore transient settings write warning
    }

    if (!selectedVideo || (!activeProject.dubbedAudioPath && !activeProject.voiceOnlyPath) || isRemixingBgm || isGeneratingVoice) {
      return;
    }

    setIsRemixingBgm(true);
    try {
      const res = await window.odApi.remixKhmerBgm(selectedVideo, activeProject, clamped);
      if (res?.dubAudioPath) {
        updateActiveProject((p) => ({
          ...p,
          dubbedAudioPath: res.dubAudioPath,
          dubbedAudioUrl: res.dubAudioUrl,
          ...(res.separatedAudioPath
            ? {
                separatedAudioPath: res.separatedAudioPath,
                separatedAudioUrl: res.separatedAudioUrl || p.separatedAudioUrl
              }
            : {}),
          useDubbedAudio: true
        }));
      }
      showToast(`កម្រិតសំឡេង Background: ${res?.bgmVolume ?? clamped}%`, 'success');
    } catch (err) {
      showToast(`កែសំឡេង Background មិនបានជោគជ័យ: ${err.message}`, 'error');
    } finally {
      setIsRemixingBgm(false);
    }
  };

  const handleToggleOfflineMode = async () => {
    if (!window.odApi) return;
    const currentlyOffline =
      !String(settings?.asrModel || '').startsWith('groq-') &&
      settings?.translateMode === 'local-nllb' &&
      settings?.ttsEngine === 'mms-offline';

    const patch = currentlyOffline
      ? {
          translateMode: 'auto',
          ttsEngine: 'auto'
        }
      : {
          asrModel: String(settings?.asrModel || '').startsWith('groq-')
            ? 'sensevoice-fsmn-vad'
            : settings?.asrModel || 'sensevoice-fsmn-vad',
          translateMode: 'local-nllb',
          ttsEngine: 'mms-offline'
        };

    try {
      const updated = await window.odApi.saveSettings(patch);
      if (updated) setSettings(updated);
      showToast(
        currentlyOffline
          ? 'បានប្តូរទៅ Auto Mode (Online + Offline Fallback)!'
          : 'បានបើក Mode Offline 100% (ASR + NLLB-200 + MMS-TTS)!',
        'success'
      );
    } catch (err) {
      showToast(`ប្ដូរ Mode មិនបានជោគជ័យ: ${err.message}`, 'error');
    }
  };

  const handlePreviewCueVoice = async (cue) => {
    if (!selectedVideo || !window.odApi || !cue) return;
    if (cueAudioRef.current) {
      cueAudioRef.current.pause();
      cueAudioRef.current = null;
    }
    if (playingCueId === cue.id) {
      setPlayingCueId(null);
      return;
    }

    try {
      let url = cue.ttsAudioUrl;
      if (!url) {
        setPlayingCueId(cue.id);
        const res = await window.odApi.generateSingleCueVoice(selectedVideo, cue);
        url = res?.audioUrl;
        if (url) {
          updateActiveProject((p) => ({
            ...p,
            subtitles: p.subtitles.map((c) =>
              c.id === cue.id
                ? {
                    ...c,
                    ttsAudioUrl: url,
                    ...(res?.dryAudioPath ? { ttsDryPath: res.dryAudioPath } : {}),
                    ...(res?.dryMeta ? { ttsDryMeta: res.dryMeta } : {})
                  }
                : c
            )
          }));
        }
      }
      if (!url) {
        setPlayingCueId(null);
        return;
      }
      const audio = new Audio(url);
      cueAudioRef.current = audio;
      setPlayingCueId(cue.id);
      audio.onended = () => setPlayingCueId(null);
      audio.onerror = () => setPlayingCueId(null);
      await audio.play();
    } catch (err) {
      setPlayingCueId(null);
      showToast(`ស្តាប់សំឡេងខ្មែរមិនបាន: ${err.message}`, 'error');
    }
  };

  const handleExportDubAudio = async () => {
    if (!selectedVideo || !window.odApi || !activeProject.dubbedAudioPath) return;
    try {
      const res = await window.odApi.exportDubAudio(selectedVideo.name, activeProject.dubbedAudioPath);
      if (res?.filePath) {
        showToast(`Saved Khmer Voice -> ${res.filePath}`, 'success');
      }
    } catch (err) {
      showToast(`Save audio error: ${err.message}`, 'error');
    }
  };

  const handleExportSrt = async (mode = 'bilingual') => {
    if (!selectedVideo || !window.odApi || activeProject.subtitles.length === 0) return;
    const res = await window.odApi.exportSrtFile(selectedVideo.name, activeProject.subtitles, mode);
    if (res?.filePath) {
      showToast(`Saved .SRT -> ${res.filePath}`, 'success');
    }
  };

  const handleSelectVideo = useCallback((id) => {
    setSelectedVideoId(id);
    setSelectedOverlay(null);
    setContextMenu(null);
  }, []);

  const handleRemoveVideo = useCallback((videoId) => {
    cancelledVideoIdsRef.current.add(videoId);
    autoRetryVideoIdsRef.current.delete(videoId);
    window.odApi?.cancelPipeline(videoId);
    window.odApi?.resetProject?.(videoId);
    setProjectsById((prev) => {
      if (!prev[videoId]) return prev;
      const copy = { ...prev };
      delete copy[videoId];
      return copy;
    });
      setVideos((prev) => {
      const filtered = prev.filter((v) => v.id !== videoId);
      if (filtered.length === 0) {
        fxOverlayTemplateRef.current = null;
      }
      if (selectedVideoIdRef.current === videoId) {
        setSelectedVideoId(filtered[0]?.id || null);
      }
      return filtered;
    });
  }, []);

  const handleChangeAsrModel = async (nextModelId) => {
    setSettings((prev) => ({ ...(prev || {}), asrModel: nextModelId }));
    if (window.odApi) {
      const saved = await window.odApi.saveSettings({ asrModel: nextModelId });
      setSettings(saved);
    }
  };

  // Pipeline & Export Execution
  const BATCH_PRESETS = [4, 7, 10, 14, 18];
  const resolveBatchConcurrency = (raw) => {
    const val = Math.round(Number(raw) || 4);
    return BATCH_PRESETS.reduce(
      (best, candidate) => (Math.abs(candidate - val) < Math.abs(best - val) ? candidate : best),
      BATCH_PRESETS[0]
    );
  };

  const handleChangeBatchConcurrency = async (nextCount) => {
    const safe = resolveBatchConcurrency(nextCount);
    setSettings((prev) => ({ ...(prev || {}), batchConcurrency: safe }));
    if (window.odApi?.saveSettings) {
      const saved = await window.odApi.saveSettings({ batchConcurrency: safe });
      if (saved) setSettings(saved);
    }
  };

  const handleToggleAutoMerge = async () => {
    const nextVal = !(settings?.autoMergeAfterBatch !== false);
    const patch = {
      autoMergeAfterBatch: nextVal,
      ...(nextVal ? { deletePartsAfterMerge: true } : {})
    };
    setSettings((prev) => ({ ...(prev || {}), ...patch }));
    if (window.odApi?.saveSettings) {
      const saved = await window.odApi.saveSettings(patch);
      if (saved) setSettings(saved);
    }
    showToast(
      nextVal
        ? 'បើក៖ បកប្រែរួច បញ្ចូលវីដេអូរួមគ្នាជា 1 វីដេអូ + លុបវីដេអូតូចៗចោល'
        : 'បិទ៖ រក្សាទុកវីដេអូនីមួយៗដាច់ដោយឡែក',
      'info'
    );
  };

  const handleChangeOcrRegions = useCallback((nextRegions) => {
    const safeList = Array.isArray(nextRegions) ? nextRegions : [];
    setSettings((prev) => {
      const updated = { ...(prev || {}), ocrRegions: safeList };
      settingsRef.current = updated;
      return updated;
    });
    if (ocrRegionsSaveTimerRef.current) clearTimeout(ocrRegionsSaveTimerRef.current);
    ocrRegionsSaveTimerRef.current = setTimeout(() => {
      window.odApi?.saveSettings?.({ ocrRegions: safeList }).catch(() => {});
    }, 250);
  }, []);

  const handleToggleVisionHardsubVerify = async () => {
    const nextVal = !Boolean(settings?.visionHardsubVerify);
    setSettings((prev) => {
      const updated = { ...(prev || {}), visionHardsubVerify: nextVal };
      settingsRef.current = updated;
      return updated;
    });
    if (window.odApi?.saveSettings) {
      const saved = await window.odApi.saveSettings({ visionHardsubVerify: nextVal });
      if (saved) setSettings(saved);
    }
    setIsEditingOcrRegions(nextVal);
    showToast(
      nextVal
        ? 'ON៖ យកតែអក្សរក្នុងតំបន់ OCR ដែលបានកំណត់មកបកប្រែ (មិនប្រើសំឡេង ASR ឡើយ)'
        : 'OFF៖ បិទ OCR លើអេក្រង់ (បកប្រែតាមសំឡេង ASR ធម្មតា)',
      'info'
    );
  };

  const runMergeForScopedItems = useCallback(async (candidateItems, { deleteParts = true, silentIfNone = false } = {}) => {
    if (!window.odApi?.mergeVideos || !Array.isArray(candidateItems) || candidateItems.length === 0) {
      return null;
    }
    setIsMerging(true);
    try {
      const res = await window.odApi.mergeVideos({
        items: candidateItems,
        deleteParts
      });
      const mergedGroups = res?.mergedGroups || [];
      if (mergedGroups.length > 0) {
        const mergedByVideoId = new Map();
        for (const grp of mergedGroups) {
          for (const vid of grp.videoIds || []) {
            mergedByVideoId.set(vid, grp.outputPath);
          }
        }
        setVideos((prev) =>
          prev.map((v) =>
            mergedByVideoId.has(v.id)
              ? { ...v, outputPath: mergedByVideoId.get(v.id), mergedOutputPath: mergedByVideoId.get(v.id) }
              : v
          )
        );
        const totalDeleted = mergedGroups.reduce((s, g) => s + (g.deletedCount || 0), 0);
        const label = mergedGroups.length === 1
          ? mergedGroups[0].outputPath.split(/[\\/]/).pop()
          : `${mergedGroups.length} Folder(s)`;
        showToast(
          deleteParts
            ? `បានបញ្ចូលវីដេអូរួមគ្នា -> ${label} (លុបវីដេអូតូចៗ ${totalDeleted} ឯកសារ!)`
            : `បានបញ្ចូលវីដេអូរួមគ្នា -> ${label}`,
          'success'
        );
      } else if (!silentIfNone) {
        showToast('ត្រូវមានវីដេអូ Export រួចយ៉ាងតិច 2 ក្នុង Folder តែមួយ ដើម្បីបញ្ចូលគ្នា!', 'info');
      }
      return res;
    } catch (err) {
      showToast(`បញ្ចូលវីដេអូមានបញ្ហា: ${err.message}`, 'error');
      return null;
    } finally {
      setIsMerging(false);
    }
  }, [showToast]);

  const handleMergeVideos = async () => {
    if (isMerging || isBatchRunning || !window.odApi?.mergeVideos) return;
    const activeFolder = selectedFolderFilterRef.current;
    const scopedVideos = activeFolder === 'ALL'
      ? videosRef.current
      : videosRef.current.filter((v) => String(v.folderGroup || '').trim() === activeFolder);
    const items = scopedVideos
      .filter((v) => v.status === 'successful' && v.outputPath && v.outputPath !== v.mergedOutputPath)
      .map((v) => ({
        videoId: v.id,
        name: v.name,
        sourceFilePath: v.filePath,
        outputPath: v.outputPath,
        relativeFolder: v.relativeFolder || '',
        folderGroup: v.folderGroup || ''
      }));
    if (items.length < 2) {
      showToast('ត្រូវមានវីដេអូបកប្រែរួចយ៉ាងតិច 2 ដើម្បីបញ្ចូលគ្នា!', 'info');
      return;
    }
    await runMergeForScopedItems(items, {
      deleteParts: settings?.deletePartsAfterMerge !== false,
      silentIfNone: false
    });
  };

  const handleRunPipeline = useCallback(async (videoId, { suppressToast = false, skipSelect = false, fromBatch = false } = {}) => {
    const initialVideo = videosRef.current.find((v) => v.id === videoId);
    if (!initialVideo || !window.odApi) return { ok: false, error: 'Video not found' };
    if (settingsRef.current?.visionHardsubVerify) {
      const curRegions = Array.isArray(settingsRef.current?.ocrRegions) ? settingsRef.current.ocrRegions : [];
      if (curRegions.length === 0) {
        setIsEditingOcrRegions(true);
        if (!suppressToast || !fromBatch) {
          showToast(
            'បានបើក «ផ្ទៀងផ្ទាត់អក្សរលើអេក្រង់» — សូមគូសកំណត់តំបន់អក្សរ (OCR Region) លើ Video Preview ជាមុនសិន!',
            'warning'
          );
        }
        return { ok: false, cancelled: true, error: 'Missing OCR region' };
      }
    }
    if (!fromBatch) {
      batchCancelRef.current = false;
    }
    cancelledVideoIdsRef.current.delete(videoId);
    autoRetryVideoIdsRef.current.add(videoId);
    if (!skipSelect) {
      setSelectedVideoId(videoId);
    }

    const isUnrecoverableError = (errMsg) => {
      const lower = String(errMsg || '').toLowerCase();
      return (
        lower.includes('enoent') ||
        lower.includes('no such file') ||
        lower.includes('video file not found') ||
        lower.includes('input file not found') ||
        lower.includes('no video stream')
      );
    };

    const waitBeforeRetry = async (delayMs) => {
      const startedAt = Date.now();
      while (Date.now() - startedAt < delayMs) {
        if (cancelledVideoIdsRef.current.has(videoId) || (fromBatch && batchCancelRef.current)) {
          return false;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      return !cancelledVideoIdsRef.current.has(videoId) && !(fromBatch && batchCancelRef.current);
    };

    try {
      for (let attempt = 1; ; attempt++) {
        if (cancelledVideoIdsRef.current.has(videoId) || (fromBatch && batchCancelRef.current)) {
          autoRetryVideoIdsRef.current.delete(videoId);
          setVideoStageState(videoId, {}, 'queued');
          return { ok: false, cancelled: true, error: 'Pipeline cancelled by user' };
        }

        const targetVideo = videosRef.current.find((v) => v.id === videoId);
        if (!targetVideo) {
          autoRetryVideoIdsRef.current.delete(videoId);
          return { ok: false, error: 'Video not found' };
        }

        const curProg = targetVideo.progress || {};
        const stageReset = attempt === 1 && targetVideo.status !== 'error'
          ? { separate: 0, transcribe: 0, gender: 0, translate: 0, speech: 0, export: 0 }
          : {
              separate: (Number(curProg.separate) || 0) >= 100 ? 100 : 0,
              transcribe: (Number(curProg.transcribe) || 0) >= 100 ? 100 : 0,
              gender: (Number(curProg.gender) || 0) >= 100 ? 100 : 0,
              translate: (Number(curProg.translate) || 0) >= 100 ? 100 : 0,
              speech: (Number(curProg.speech) || 0) >= 100 ? 100 : 0,
              export: 0
            };
        setVideoStageState(videoId, stageReset, 'processing');

        const baseTargetProject =
          projectsRef.current[videoId] || createDefaultProjectState(null, settingsRef.current?.defaultSubtitleStyle);
        const fxTemplate = fxOverlayTemplateRef.current;
        const targetProject =
          fxTemplate && !hasAnyFxOverlay(baseTargetProject)
            ? {
                ...baseTargetProject,
                ...cloneFxOverlayState(fxTemplate),
                trackVisibility: {
                  ...(baseTargetProject.trackVisibility || {}),
                  overlay: fxTemplate.overlayVisible !== false
                }
              }
            : baseTargetProject;
        try {
          const res = await window.odApi.runPipeline(targetVideo, targetProject);
          autoRetryVideoIdsRef.current.delete(videoId);
          if (res) {
            setProjectsById((prev) => {
              const existing = prev[videoId] || createDefaultProjectState();
              const updated = {
                ...existing,
                ...(Array.isArray(res.subtitles) ? { subtitles: res.subtitles } : {}),
                ...(res.dubbedAudioPath
                  ? {
                      dubbedAudioPath: res.dubbedAudioPath,
                      dubbedAudioUrl: res.dubbedAudioUrl || existing.dubbedAudioUrl,
                      useDubbedAudio: true
                    }
                  : res.clearTempAudio
                    ? {
                        dubbedAudioPath: '',
                        dubbedAudioUrl: '',
                        useDubbedAudio: false,
                        separatedAudioPath: res.separatedAudioPath || '',
                        separatedAudioUrl: res.separatedAudioUrl || '',
                        useSeparatedAudio: false
                      }
                    : {}),
                ...(res.separatedAudioPath
                  ? {
                      separatedAudioPath: res.separatedAudioPath,
                      separatedAudioUrl: res.separatedAudioUrl || existing.separatedAudioUrl
                    }
                  : {})
              };
              projectsRef.current = { ...projectsRef.current, [videoId]: updated };
              return { ...prev, [videoId]: updated };
            });
          }
          if (!suppressToast) {
            showToast(
              attempt > 1
                ? `ជោគជ័យ (សាកល្បងលើកទី ${attempt})! Exported "${targetVideo.name}"`
                : `Successful! Exported "${targetVideo.name}"`,
              'success'
            );
          }
          return { ok: true, res };
        } catch (err) {
          const msg = String(err?.message || err || 'Unknown pipeline error');
          const cancelled =
            msg.toLowerCase().includes('cancelled') ||
            cancelledVideoIdsRef.current.has(videoId) ||
            (fromBatch && batchCancelRef.current);
          if (cancelled) {
            autoRetryVideoIdsRef.current.delete(videoId);
            setVideoStageState(videoId, {}, 'queued');
            if (!suppressToast) showToast(`បានបញ្ឈប់ "${targetVideo.name}"`, 'info');
            return { ok: false, cancelled: true, error: msg };
          }

          if (isUnrecoverableError(msg)) {
            autoRetryVideoIdsRef.current.delete(videoId);
            setVideoStageState(videoId, {}, 'error');
            if (!suppressToast) showToast(`Pipeline stopped: ${msg}`, 'error');
            return { ok: false, cancelled: false, error: msg };
          }

          const delaySec = Math.min(15, 3 + Math.min(attempt - 1, 4) * 3);
          appendUiLog(
            'warn',
            `[Auto-Retry] "${targetVideo.name}" ជួប Error (${msg}) — សាកល្បងម្ដងទៀត (លើកទី ${attempt + 1}) ក្នុង ${delaySec}s...`
          );
          if (!suppressToast) {
            showToast(
              `"${targetVideo.name}" Error — កំពុងធ្វើម្ដងទៀត (#${attempt + 1}) ក្នុង ${delaySec}s...`,
              'error'
            );
          }
          setVideoStageState(videoId, {}, 'processing');
          const shouldContinue = await waitBeforeRetry(delaySec * 1000);
          if (!shouldContinue) {
            autoRetryVideoIdsRef.current.delete(videoId);
            setVideoStageState(videoId, {}, 'queued');
            if (!suppressToast) showToast(`បានបញ្ឈប់ "${targetVideo.name}"`, 'info');
            return { ok: false, cancelled: true, error: 'Pipeline cancelled by user' };
          }
        }
      }
    } finally {
      autoRetryVideoIdsRef.current.delete(videoId);
    }
  }, [appendUiLog, setVideoStageState, showToast]);

  const handleCancelVideo = useCallback(async (videoId) => {
    cancelledVideoIdsRef.current.add(videoId);
    autoRetryVideoIdsRef.current.delete(videoId);
    if (!window.odApi) return;
    await window.odApi.cancelPipeline(videoId);
    setVideoStageState(videoId, {}, 'queued');
  }, [setVideoStageState]);

  const handleRunAll = async () => {
    if (isBatchRunning || !window.odApi) return;
    const activeFolder = selectedFolderFilterRef.current;
    const scopedVideos = activeFolder === 'ALL'
      ? videosRef.current
      : videosRef.current.filter((v) => String(v.folderGroup || '').trim() === activeFolder);
    let queueIds = scopedVideos
      .filter((v) => v.status !== 'successful' && v.status !== 'processing')
      .map((v) => v.id);
    if (queueIds.length === 0) {
      if (selectedVideo && selectedVideo.status !== 'processing') {
        queueIds = [selectedVideo.id];
      } else {
        return;
      }
    }

    const desiredConcurrency = resolveBatchConcurrency(settings?.batchConcurrency);
    const workerCount = Math.min(desiredConcurrency, queueIds.length);
    const total = queueIds.length;
    const runStartedAt = Date.now();
    let timerFinalized = false;
    const finalizeBatchTimer = (status) => {
      const endedAt = Date.now();
      if (!timerFinalized) {
        timerFinalized = true;
        setBatchTimer((prev) => {
          if (prev && (prev.startedAt !== runStartedAt || prev.endedAt)) return prev;
          return { startedAt: runStartedAt, endedAt, status };
        });
      }
      return Math.max(0, endedAt - runStartedAt);
    };

    batchCancelRef.current = false;
    setIsBatchRunning(true);
    setBatchTimer({ startedAt: runStartedAt, endedAt: null, status: 'running' });

    let cursor = 0;
    let completedCount = 0;
    let activeCount = 0;
    let okCount = 0;
    let failCount = 0;
    let lastVideoName = '';
    const outcomesById = new Map();

    const syncBatchProgress = () => {
      if (!batchCancelRef.current) {
        setBatchProgress({
          completed: completedCount,
          total,
          active: activeCount,
          concurrency: workerCount,
          videoName: lastVideoName
        });
      }
    };

    try {
      syncBatchProgress();
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (!batchCancelRef.current) {
            const idx = cursor++;
            if (idx >= total) break;
            const vid = queueIds[idx];
            const current = videosRef.current.find((v) => v.id === vid);
            if (!current) {
              completedCount += 1;
              syncBatchProgress();
              continue;
            }
            activeCount += 1;
            lastVideoName = current.name;
            syncBatchProgress();

            const outcome = await handleRunPipeline(vid, {
              suppressToast: total > 1,
              skipSelect: workerCount > 1,
              fromBatch: true
            });
            outcomesById.set(vid, outcome);

            activeCount = Math.max(0, activeCount - 1);
            completedCount += 1;
            if (outcome?.ok) {
              okCount += 1;
            } else if (!outcome?.cancelled) {
              failCount += 1;
            }
            syncBatchProgress();

            if (outcome?.cancelled || batchCancelRef.current) break;
          }
        })
      );

      let elapsedLabel = '';
      if (!batchCancelRef.current) {
        const elapsedMs = finalizeBatchTimer(failCount > 0 && okCount === 0 ? 'error' : 'done');
        elapsedLabel = formatTimerDuration(elapsedMs);
        appendUiLog(
          failCount === 0 ? 'success' : 'warn',
          `[Auto ទាំងអស់] បញ្ចប់ ${okCount}/${total} វីដេអូ — ចំណាយពេល ${elapsedLabel}`
        );
      }

      if (!batchCancelRef.current && total > 1) {
        if (failCount === 0) {
          showToast(`បានបញ្ចប់ Auto ទាំងអស់ ${okCount}/${total} វីដេអូ! (ចំណាយពេល ${elapsedLabel})`, 'success');
        } else {
          showToast(`Auto រួចរាល់ ${okCount}/${total} វីដេអូ (បរាជ័យ ${failCount}) • ${elapsedLabel}`, 'error');
        }
      }

      const latestSettings = (await window.odApi.getSettings?.().catch(() => null)) || settings;
      if (!batchCancelRef.current && latestSettings?.autoMergeAfterBatch !== false) {
        const latestScoped = activeFolder === 'ALL'
          ? videosRef.current
          : videosRef.current.filter((v) => String(v.folderGroup || '').trim() === activeFolder);
        const groups = new Map();
        for (const v of latestScoped) {
          const gKey = String(v.relativeFolder || v.folderGroup || '').trim();
          if (!groups.has(gKey)) groups.set(gKey, []);
          const out = outcomesById.get(v.id);
          const effectiveStatus = out
            ? (out.ok ? 'successful' : (out.cancelled ? 'queued' : 'error'))
            : v.status;
          const effectiveOutputPath = out?.ok ? (out.res?.outputPath || v.outputPath) : v.outputPath;
          const alreadyMerged = Boolean(v.mergedOutputPath && effectiveOutputPath && v.mergedOutputPath === effectiveOutputPath);
          groups.get(gKey).push({
            v,
            touchedInRun: outcomesById.has(v.id),
            effectiveStatus,
            effectiveOutputPath,
            alreadyMerged
          });
        }

        const mergeItems = [];
        for (const [gKey, entries] of groups.entries()) {
          const hadActivity = entries.some((e) => e.touchedInRun);
          if (!hadActivity || entries.length < 2) continue;
          const allSucceeded = entries.every(
            (e) => e.effectiveStatus === 'successful' && Boolean(e.effectiveOutputPath) && !e.alreadyMerged
          );
          if (!allSucceeded) {
            const failedInGroup = entries.filter((e) => e.effectiveStatus === 'error').length;
            if (failedInGroup > 0) {
              appendUiLog(
                'warn',
                `[Merge] Skipped auto-merge for "${gKey || 'Queue'}" because ${failedInGroup} video(s) failed — keeping individual exports safe.`
              );
            }
            continue;
          }
          for (const e of entries) {
            mergeItems.push({
              videoId: e.v.id,
              name: e.v.name,
              sourceFilePath: e.v.filePath,
              outputPath: e.effectiveOutputPath,
              relativeFolder: e.v.relativeFolder || '',
              folderGroup: e.v.folderGroup || ''
            });
          }
        }

        if (mergeItems.length >= 2) {
          setIsBatchRunning(false);
          setBatchProgress(null);
          await runMergeForScopedItems(mergeItems, {
            deleteParts: latestSettings?.deletePartsAfterMerge !== false,
            silentIfNone: true
          });
        }
      }
    } finally {
      if (!timerFinalized) {
        finalizeBatchTimer(batchCancelRef.current ? 'stopped' : 'error');
      }
      setBatchProgress(null);
      setIsBatchRunning(false);
    }
  };

  const handleCancelAll = async () => {
    batchCancelRef.current = true;
    for (const v of videosRef.current) {
      if (v.status === 'processing' || autoRetryVideoIdsRef.current.has(v.id)) {
        cancelledVideoIdsRef.current.add(v.id);
      }
    }
    autoRetryVideoIdsRef.current.clear();
    setBatchTimer((prev) =>
      prev && !prev.endedAt ? { ...prev, endedAt: Date.now(), status: 'stopped' } : prev
    );
    setBatchProgress(null);
    setIsBatchRunning(false);
    if (window.odApi) {
      await window.odApi.cancelPipeline(null);
    }
    setVideos((prev) =>
      prev.map((v) => (v.status === 'processing' ? { ...v, status: 'queued' } : v))
    );
  };

  const handleExportCurrentVideo = async () => {
    if (!selectedVideo || !window.odApi) return;
    setVideos((prev) =>
      prev.map((v) =>
        v.id === selectedVideo.id
          ? { ...v, status: 'processing', progress: { ...v.progress, export: 5 } }
          : v
      )
    );
    try {
      const res = await window.odApi.exportVideo(selectedVideo, activeProject);
      showToast(`Export Successful -> ${res.outputPath}`, 'success');
    } catch (err) {
      setVideoStageState(selectedVideo.id, { export: 0 }, 'error');
      showToast(`Export error: ${err.message}`, 'error');
    }
  };

  const handleSelectExportDir = async () => {
    const updated = await window.odApi?.selectExportDir();
    if (updated) {
      setSettings(updated);
      showToast(`ទីតាំង Export Video -> "${updated.exportDir}"`, 'success');
    }
  };

  const handleOpenExportDir = async () => {
    const res = await window.odApi?.openExportDir();
    if (res && !res.ok) {
      showToast(`បើក Export Folder មិនបាន: ${res.error || 'Unknown error'}`, 'error');
    }
  };

  const handleSeparateAudio = async () => {
    if (!selectedVideo || !window.odApi || isSeparating) return;
    setIsSeparating(true);
    try {
      const res = await window.odApi.separateAudio(selectedVideo);
      if (res?.outputPath) {
        updateActiveProject({
          separatedAudioPath: res.outputPath,
          separatedAudioUrl: res.mediaUrl,
          useSeparatedAudio: true
        });
      }
      showToast(`htdemucs_6s: ដក Vocal ចេញរួចរាល់ (Drums, Bass, Guitar, Piano, Strings)!`, 'success');
    } catch (err) {
      showToast(`Separate failed: ${err.message}`, 'error');
    } finally {
      setIsSeparating(false);
    }
  };

  const handlePreviewFFmpegCmd = async () => {
    if (!selectedVideo || !window.odApi) return;
    await window.odApi.previewFFmpegCommand(selectedVideo, activeProject);
    setShowLogDrawer(true);
  };

  // Global Keyboard Delete & Arrow-Key Nudge for Selected Subtitle / Media / Text / Blur Overlay
  useEffect(() => {
    const onKeyDown = (e) => {
      if (!selectedOverlay) return;
      const target = e.target;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;

      if (e.key === 'Delete') {
        if (selectedOverlay.type === 'blur' || selectedOverlay.type === 'media' || selectedOverlay.type === 'text') {
          handleDeleteOverlay(selectedOverlay.type, selectedOverlay.id);
        }
        return;
      }

      const arrowMap = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1]
      };
      const dir = arrowMap[e.key];
      if (!dir || !selectedVideoId) return;

      e.preventDefault();
      const step = e.shiftKey ? 1.5 : e.altKey ? 0.1 : 0.25;
      const dx = dir[0] * step;
      const dy = dir[1] * step;

      if (selectedOverlay.type === 'subtitle') {
        let nextStyleToSave = null;
        setProjectsById((prev) => {
          const cur = prev[selectedVideoId] || createDefaultProjectState(null, settingsRef.current?.defaultSubtitleStyle);
          const curStyle = cur.subtitleStyle || {};
          const curX = curStyle.xPct !== null && curStyle.xPct !== undefined && Number.isFinite(Number(curStyle.xPct)) ? Number(curStyle.xPct) : 50;
          const curY = curStyle.yPct !== null && curStyle.yPct !== undefined && Number.isFinite(Number(curStyle.yPct)) ? Number(curStyle.yPct) : 90;
          const nextX = Number(Math.max(4, Math.min(96, curX + dx)).toFixed(2));
          const nextY = Number(Math.max(4, Math.min(96, curY + dy)).toFixed(2));
          nextStyleToSave = { ...curStyle, xPct: nextX, yPct: nextY };
          const nextProj = { ...cur, subtitleStyle: nextStyleToSave };
          const nextMap = { ...prev, [selectedVideoId]: nextProj };
          projectsRef.current = nextMap;
          return nextMap;
        });
        if (nextStyleToSave) {
          setSettings((prev) => (prev ? { ...prev, defaultSubtitleStyle: nextStyleToSave } : { defaultSubtitleStyle: nextStyleToSave }));
          if (subStyleSaveTimerRef.current) clearTimeout(subStyleSaveTimerRef.current);
          const payloadStyle = nextStyleToSave;
          subStyleSaveTimerRef.current = setTimeout(() => {
            window.odApi?.saveSettings?.({ defaultSubtitleStyle: payloadStyle }).catch(() => {});
          }, 600);
        }
        return;
      }

      const listKey =
        selectedOverlay.type === 'media'
          ? 'mediaOverlays'
          : selectedOverlay.type === 'text'
            ? 'textOverlays'
            : selectedOverlay.type === 'blur'
              ? 'blurBoxes'
              : null;
      if (!listKey) return;

      updateFxOverlaysAllProjects((p) => ({
        ...p,
        [listKey]: (p[listKey] || []).map((item) => {
          if (item.id !== selectedOverlay.id) return item;
          const curX = Number(item.xPct) || 0;
          const curY = Number(item.yPct) || 0;
          const wPct = Number(item.wPct) || 20;
          const hPct = Number(item.hPct) || 12;
          return {
            ...item,
            xPct: Number(Math.max(0, Math.min(100 - wPct, curX + dx)).toFixed(2)),
            yPct: Number(Math.max(0, Math.min(100 - hPct, curY + dy)).toFixed(2))
          };
        })
      }));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedOverlay, selectedVideoId, updateFxOverlaysAllProjects]);

  const accountAndKeyErrors = useMemo(
    () =>
      collectAccountAndKeyErrors({
        geminiRouterStatus,
        routerAccountErrors,
        geminiKeys: settings?.geminiKeys,
        groqKeys: settings?.groqKeys,
        geminiKeyStatuses,
        groqKeyStatuses
      }),
    [
      geminiRouterStatus,
      routerAccountErrors,
      settings?.geminiKeys,
      settings?.groqKeys,
      geminiKeyStatuses,
      groqKeyStatuses
    ]
  );

  useEffect(() => {
    if (accountAndKeyErrors.length === 0) {
      setShowErrorPopover(false);
    }
  }, [accountAndKeyErrors.length]);

  useEffect(() => {
    if (!showErrorPopover) return;
    const onDown = (e) => {
      if (errorPopoverRef.current && !errorPopoverRef.current.contains(e.target)) {
        setShowErrorPopover(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [showErrorPopover]);

  useEffect(() => {
    if (!showQuotaPopover) return;
    const onDown = (e) => {
      if (quotaPopoverRef.current && !quotaPopoverRef.current.contains(e.target)) {
        setShowQuotaPopover(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [showQuotaPopover]);

  useEffect(() => {
    if (!showModelPopover) return;
    const onDown = (e) => {
      if (modelPopoverRef.current && !modelPopoverRef.current.contains(e.target)) {
        setShowModelPopover(false);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setShowModelPopover(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [showModelPopover]);

  useEffect(() => {
    if (settings?.theme) {
      const resolved = resolveTheme(settings.theme).id;
      setActiveThemeId(resolved);
      applyTheme(resolved);
    } else {
      applyTheme(activeThemeId);
    }
  }, [settings?.theme]);

  const handleSelectTheme = useCallback(async (theme) => {
    const resolved = applyTheme(theme?.id);
    setActiveThemeId(resolved.id);
    setShowThemePopover(false);
    setSettings((prev) => (prev ? { ...prev, theme: resolved.id } : prev));
    try {
      if (window.odApi?.saveSettings) {
        const saved = await window.odApi.saveSettings({ theme: resolved.id });
        if (saved) setSettings(saved);
      }
    } catch {
      // localStorage already updated
    }
    showToast(`បានប្តូរ Theme៖ ${resolved.name}`, 'success');
  }, [showToast]);

  useEffect(() => {
    if (!isPreviewExpanded) return;
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (contextMenu || showSettings || showImageTranslator || showModelPopover || showThemePopover || showQuotaPopover || showErrorPopover) return;
      setIsPreviewExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isPreviewExpanded, contextMenu, showSettings, showImageTranslator, showModelPopover, showThemePopover, showQuotaPopover, showErrorPopover]);

  useEffect(() => {
    if (!window.odApi?.getGeminiRouterStatus) return;
    if (!showQuotaPopover && !isTranslating && !isTranslatingRouter && !isBatchRunning) return;
    const timer = setInterval(() => {
      window.odApi.getGeminiRouterStatus?.().then((st) => {
        if (st) syncRouterStatusAndPrune(st);
      }).catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
  }, [showQuotaPopover, isTranslating, isTranslatingRouter, isBatchRunning, syncRouterStatusAndPrune]);

  const handleRefreshRouterQuota = useCallback(async () => {
    if (!window.odApi?.refreshGeminiRouterQuota || isRefreshingRouterQuota) return;
    setIsRefreshingRouterQuota(true);
    try {
      const st = await window.odApi.refreshGeminiRouterQuota('');
      if (st) syncRouterStatusAndPrune(st);
    } catch (err) {
      showToast(`ទាញ Quota មិនបានជោគជ័យ: ${err.message}`, 'error');
    } finally {
      setIsRefreshingRouterQuota(false);
    }
  }, [isRefreshingRouterQuota, syncRouterStatusAndPrune, showToast]);

  const handleClearAccountOrKeyError = useCallback(async (item) => {
    if (!item) return;
    if (item.kind === 'router') {
      const email = item.email || item.identity;
      setRouterAccountErrors((prev) => {
        if (!prev[email]) return prev;
        const next = { ...prev };
        delete next[email];
        return next;
      });
      try {
        const st = await window.odApi?.clearGeminiRouterErrors?.(email);
        if (st) setGeminiRouterStatus(st);
      } catch {
        // ignore clear RPC error
      }
      return;
    }
    if (item.kind === 'geminiKey') {
      setGeminiKeyStatuses((prev) => {
        if (!prev[item.identity]) return prev;
        const next = { ...prev };
        delete next[item.identity];
        return next;
      });
      return;
    }
    if (item.kind === 'groqKey') {
      setGroqKeyStatuses((prev) => {
        if (!prev[item.identity]) return prev;
        const next = { ...prev };
        delete next[item.identity];
        return next;
      });
    }
  }, []);

  const handleClearAllAccountErrors = useCallback(async () => {
    setRouterAccountErrors({});
    setGeminiKeyStatuses((prev) => {
      const next = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!isKeyStatusError(v)) next[k] = v;
      }
      return next;
    });
    setGroqKeyStatuses((prev) => {
      const next = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!isKeyStatusError(v)) next[k] = v;
      }
      return next;
    });
    try {
      const st = await window.odApi?.clearGeminiRouterErrors?.('');
      if (st) setGeminiRouterStatus(st);
    } catch {
      // ignore clear RPC error
    }
  }, []);

  const handleRemoveAccountOrKey = useCallback(
    async (item) => {
      if (!item) return;
      if (item.kind === 'router') {
        const email = item.email || item.identity;
        try {
          const st = await window.odApi?.removeGeminiRouterAccount?.(email);
          if (st) setGeminiRouterStatus(st);
          setRouterAccountErrors((prev) => {
            const next = { ...prev };
            delete next[email];
            return next;
          });
          showToast(`បានលុបគណនី "${maskEmail(email)}" ចេញពី Pool!`, 'success');
        } catch (err) {
          showToast(`លុបគណនីមិនបានជោគជ័យ: ${err.message}`, 'error');
        }
        return;
      }
      if (item.kind === 'geminiKey') {
        const current = Array.isArray(settings?.geminiKeys) ? settings.geminiKeys : [];
        const remaining = current.filter((k) => k !== item.identity);
        const curIdx = Number(settings?.activeGeminiKeyIndex) || 0;
        const nextIdx = Math.max(0, Math.min(curIdx, remaining.length - 1));
        const updated = await window.odApi?.saveSettings?.({
          geminiKeys: remaining,
          activeGeminiKeyIndex: nextIdx
        });
        if (updated) setSettings(updated);
        setGeminiKeyStatuses((prev) => {
          const next = { ...prev };
          delete next[item.identity];
          return next;
        });
        setStartupKeyResult((prev) => {
          if (!prev) return prev;
          const nextList = (prev.geminiKeys || []).filter((e) => e.key !== item.identity);
          const allNext = [...nextList, ...(prev.groqKeys || []), ...(prev.openaiCompat ? [prev.openaiCompat] : [])];
          return {
            ...prev,
            geminiKeys: nextList,
            totalChecked: allNext.length,
            readyCount: allNext.filter((e) => e.ok).length,
            errorCount: allNext.filter((e) => !e.ok).length
          };
        });
        showToast(`បានលុប ${item.providerLabel} ចេញពីបញ្ជី!`, 'success');
        return;
      }
      if (item.kind === 'groqKey') {
        const current = Array.isArray(settings?.groqKeys) ? settings.groqKeys : [];
        const remaining = current.filter((k) => k !== item.identity);
        const curIdx = Number(settings?.activeGroqKeyIndex) || 0;
        const nextIdx = Math.max(0, Math.min(curIdx, remaining.length - 1));
        const updated = await window.odApi?.saveSettings?.({
          groqKeys: remaining,
          activeGroqKeyIndex: nextIdx
        });
        if (updated) setSettings(updated);
        setGroqKeyStatuses((prev) => {
          const next = { ...prev };
          delete next[item.identity];
          return next;
        });
        setStartupKeyResult((prev) => {
          if (!prev) return prev;
          const nextList = (prev.groqKeys || []).filter((e) => e.key !== item.identity);
          const allNext = [...(prev.geminiKeys || []), ...nextList, ...(prev.openaiCompat ? [prev.openaiCompat] : [])];
          return {
            ...prev,
            groqKeys: nextList,
            totalChecked: allNext.length,
            readyCount: allNext.filter((e) => e.ok).length,
            errorCount: allNext.filter((e) => !e.ok).length
          };
        });
        showToast(`បានលុប ${item.providerLabel} ចេញពីបញ្ជី!`, 'success');
      }
    },
    [settings?.geminiKeys, settings?.activeGeminiKeyIndex, settings?.groqKeys, settings?.activeGroqKeyIndex, showToast]
  );

  const handleRemoveBrokenKeys = useCallback(
    async (brokenItems = []) => {
      const list = Array.isArray(brokenItems) ? brokenItems : [];
      const badGemini = new Set(list.filter((it) => it?.kind === 'geminiKey' && it.identity).map((it) => it.identity));
      const badGroq = new Set(list.filter((it) => it?.kind === 'groqKey' && it.identity).map((it) => it.identity));
      const totalRemoved = badGemini.size + badGroq.size;
      if (totalRemoved === 0) return;

      const patch = {};
      if (badGemini.size > 0) {
        const current = Array.isArray(settings?.geminiKeys) ? settings.geminiKeys : [];
        const remaining = current.filter((k) => !badGemini.has(String(k || '').trim()));
        const curIdx = Number(settings?.activeGeminiKeyIndex) || 0;
        patch.geminiKeys = remaining;
        patch.activeGeminiKeyIndex = remaining.length > 0 ? Math.max(0, Math.min(curIdx, remaining.length - 1)) : 0;
      }
      if (badGroq.size > 0) {
        const current = Array.isArray(settings?.groqKeys) ? settings.groqKeys : [];
        const remaining = current.filter((k) => !badGroq.has(String(k || '').trim()));
        const curIdx = Number(settings?.activeGroqKeyIndex) || 0;
        patch.groqKeys = remaining;
        patch.activeGroqKeyIndex = remaining.length > 0 ? Math.max(0, Math.min(curIdx, remaining.length - 1)) : 0;
      }

      const updated = await window.odApi?.saveSettings?.(patch);
      if (updated) setSettings(updated);

      if (badGemini.size > 0) {
        setGeminiKeyStatuses((prev) => {
          const next = { ...prev };
          for (const k of badGemini) delete next[k];
          return next;
        });
      }
      if (badGroq.size > 0) {
        setGroqKeyStatuses((prev) => {
          const next = { ...prev };
          for (const k of badGroq) delete next[k];
          return next;
        });
      }
      setStartupKeyResult((prev) => {
        if (!prev) return prev;
        const nextGemini = (prev.geminiKeys || []).filter((e) => !badGemini.has(e.key));
        const nextGroq = (prev.groqKeys || []).filter((e) => !badGroq.has(e.key));
        const allNext = [...nextGemini, ...nextGroq, ...(prev.openaiCompat ? [prev.openaiCompat] : [])];
        return {
          ...prev,
          geminiKeys: nextGemini,
          groqKeys: nextGroq,
          totalChecked: allNext.length,
          readyCount: allNext.filter((e) => e.ok).length,
          errorCount: allNext.filter((e) => !e.ok).length
        };
      });
      showToast(`បានលុប API Key ខូចទាំងអស់ (${totalRemoved}) ចេញពីបញ្ជី!`, 'success');
    },
    [settings?.geminiKeys, settings?.activeGeminiKeyIndex, settings?.groqKeys, settings?.activeGroqKeyIndex, showToast]
  );

  const handleReloginErrorAccount = useCallback(
    async (email) => {
      const target = String(email || '').trim();
      if (!target || reloginErrorEmail) return;
      setReloginErrorEmail(target);
      showToast(`កំពុងបើក Chromium សម្រាប់ Re-login "${maskEmail(target)}"...`, 'info');
      try {
        const res = await window.odApi?.loginGeminiRouterAccount?.({ label: target, mode: 'relogin' });
        if (res?.status) setGeminiRouterStatus(res.status);
        if (res?.duplicate) {
          const msg = formatRouterDuplicateText({
            existingEmail: res.existingEmail,
            detectedEmail: res.detectedEmail,
            reason: res.reason
          });
          showToast(msg, 'warning');
          return;
        }
        if (res?.warning) {
          setRouterAccountErrors((prev) => ({
            ...prev,
            [target]: {
              status: 'error',
              message: res.warning,
              timestamp: Date.now(),
              count: (Number(prev[target]?.count) || 0) + 1
            }
          }));
          showToast(`Re-login "${maskEmail(target)}" មានបញ្ហា: ${sanitizeSensitiveText(res.warning)}`, 'error');
        } else {
          setRouterAccountErrors((prev) => {
            const next = { ...prev };
            delete next[target];
            return next;
          });
          await window.odApi?.clearGeminiRouterErrors?.(target).catch(() => {});
          showToast(`បាន Re-login "${maskEmail(res?.email || target)}" ជោគជ័យ!`, 'success');
        }
      } catch (err) {
        window.odApi?.getGeminiRouterStatus?.().then(setGeminiRouterStatus).catch(() => {});
        showToast(`Re-login មិនបានជោគជ័យ: ${err.message}`, 'error');
      } finally {
        setReloginErrorEmail('');
      }
    },
    [reloginErrorEmail, showToast]
  );

  const activeSidePanelType = selectedVideo ? activeSideDrawer : null;

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
        }
      }}
      onDrop={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        const files = e.dataTransfer?.files;
        if (!files || files.length === 0) return;
        e.preventDefault();
        const paths = window.odApi?.getPathsFromFiles(files) || [];
        if (paths.length > 0) handleDropPaths(paths);
      }}
      className="h-screen w-screen flex flex-col mac-desktop-bg text-[#f5f5f7] overflow-hidden relative"
    >
      {/* Glassy V30 Ambient Spatial Depth Orbs */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-0" aria-hidden="true">
        <div
          className="v30-ambient-orb-a absolute -top-28 -left-24 w-[480px] h-[480px] rounded-full blur-[120px] transition-colors duration-300"
          style={{ backgroundColor: 'var(--mac-orb-a)' }}
        />
        <div
          className="v30-ambient-orb-b absolute -top-20 -right-20 w-[520px] h-[520px] rounded-full blur-[130px] transition-colors duration-300"
          style={{ backgroundColor: 'var(--mac-orb-b)' }}
        />
      </div>

      {/* macOS Unified Titlebar / Toolbar */}
      <header
        onDoubleClick={(e) => {
          if (e.target.closest('.mac-no-drag')) return;
          window.odApi?.toggleMaximizeWindow?.();
        }}
        className={[
          'mac-titlebar mac-toolbar shrink-0 h-[66px] pr-3.5 flex items-center justify-between gap-3 relative z-30',
          windowState.platform === 'darwin' ? 'pl-[76px]' : 'pl-3.5'
        ].join(' ')}
      >
        <TitlebarWalker onNotify={showToast} />

        <div className="relative z-10 flex items-center gap-2.5 shrink-0 min-w-0">
          <img
            src="./app-icon.png"
            alt="OD Dub Studio Pro"
            draggable={false}
            className="v30-logo-float w-10 h-10 object-contain select-none shrink-0 drop-shadow-[0_4px_12px_rgba(255,255,255,0.20)]"
          />
          <h1 className="text-[15px] font-semibold tracking-tight text-white/95 truncate">
            OD Dub Studio Pro
          </h1>
        </div>

        <div className="mac-no-drag relative z-10 flex items-center gap-2 shrink-0">
          <div className="hidden lg:flex items-center gap-2 rounded-full bg-white/[0.07] backdrop-blur-xl border border-white/[0.14] px-3 py-1 text-[11.5px] text-white/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]">
            <div ref={modelPopoverRef} className="relative flex items-center">
              <button
                type="button"
                onClick={() => {
                  setShowModelPopover((prev) => !prev);
                  setShowThemePopover(false);
                  setShowQuotaPopover(false);
                  setShowErrorPopover(false);
                }}
                title="ចុចដើម្បីជ្រើសរើស Model Transcript (ASR)"
                className="inline-flex items-center gap-1 rounded-full hover:bg-white/[0.09] px-1.5 py-0.5 -mx-1.5 -my-0.5 transition"
              >
                <span className="text-white/45">Model:</span>
                <span className="font-semibold text-[#64D2FF]">
                  {ASR_MODEL_OPTIONS.find((m) => m.id === (settings?.asrModel || 'sensevoice-fsmn-vad'))?.title || 'SenseVoice + fsmn_vad'}
                </span>
                <ChevronDown
                  className={`w-3 h-3 text-[#64D2FF]/80 transition-transform duration-200 ${showModelPopover ? 'rotate-180' : ''}`}
                />
              </button>

              {showModelPopover && (
                <div className="mac-no-drag v30-popover-anim mac-popover absolute left-0 top-full mt-2.5 w-[340px] rounded-2xl p-2 flex flex-col gap-1 z-[96] shadow-2xl">
                  <div className="flex items-center justify-between px-2 pt-1 pb-1.5 border-b border-white/[0.08]">
                    <span className="text-[11.5px] font-semibold text-white/90 khmer-safe">
                      ជ្រើសរើស Model (Speech-to-Text)
                    </span>
                    <span className="text-[10px] text-white/45">ASR</span>
                  </div>
                  <div className="flex flex-col gap-1 max-h-[340px] overflow-y-auto py-0.5">
                    {ASR_MODEL_OPTIONS.map((m) => {
                      const activeId = settings?.asrModel || 'sensevoice-fsmn-vad';
                      const isActive = m.id === activeId;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={async () => {
                            await handleChangeAsrModel(m.id);
                            setShowModelPopover(false);
                            showToast(`បានប្តូរ Model៖ ${m.title}`, 'success');
                          }}
                          className={[
                            'w-full text-left rounded-xl px-2.5 py-2 flex items-start justify-between gap-2 transition border',
                            isActive
                              ? 'bg-[#0A84FF]/18 border-[#0A84FF]/55 text-white'
                              : 'bg-transparent hover:bg-white/[0.07] border-transparent text-white/85'
                          ].join(' ')}
                        >
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <span
                              className={[
                                'text-[12px] font-semibold truncate',
                                isActive ? 'text-[#64D2FF]' : 'text-white/90'
                              ].join(' ')}
                            >
                              {m.title}
                            </span>
                            <span className="text-[10.5px] text-white/55 leading-snug khmer-safe">
                              {m.subtitle}
                            </span>
                          </div>
                          {isActive && <Check className="w-4 h-4 text-[#64D2FF] shrink-0 mt-0.5" />}
                        </button>
                      );
                    })}
                  </div>
                  <div className="pt-1 border-t border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => {
                        setShowModelPopover(false);
                        setShowSettings(true);
                      }}
                      className="w-full rounded-xl px-2.5 py-1.5 text-[11px] font-medium text-white/70 hover:text-white hover:bg-white/[0.08] flex items-center justify-center gap-1.5 transition khmer-safe"
                    >
                      <Settings className="w-3.5 h-3.5 text-[#64D2FF]" />
                      <span>កំណត់ Model បកប្រែ & API Keys បន្ថែម...</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
            <span className="text-white/20">•</span>
            <span className="text-[#FF9F0A] font-medium">
              Gemini: {(settings?.geminiKeys || []).length}
            </span>
            <span className="text-white/20">•</span>
            {(() => {
              const ready = geminiRouterStatus?.ready || 0;
              const total = geminiRouterStatus?.totalInPool || geminiRouterStatus?.savedCount || 0;
              const isInitializing = Boolean(geminiRouterStatus?.initializing);
              const isOnline = ready > 0;
              const statusLabel = isInitializing ? 'Checking...' : isOnline ? 'Online' : 'Offline';
              const qs = geminiRouterStatus?.quotaSummary || computeRouterQuotaSummary(geminiRouterStatus?.accounts || []);
              const quotaChipText =
                typeof qs?.fiveHourlyRemainingPct === 'number' ? ` • ${qs.fiveHourlyRemainingPct.toFixed(1)}%` : '';
              const dotClass = isInitializing
                ? 'bg-[#FF9F0A] animate-pulse'
                : isOnline
                  ? 'bg-[#30D158] shadow-[0_0_6px_rgba(48,209,88,0.65)]'
                  : 'bg-[#FF453A] shadow-[0_0_6px_rgba(255,69,58,0.65)]';
              const textClass = isInitializing
                ? 'text-[#FF9F0A]'
                : isOnline
                  ? 'text-[#30D158]'
                  : 'text-[#FF453A]';
              return (
                <div ref={quotaPopoverRef} className="relative flex items-center">
                  <button
                    type="button"
                    onClick={() => {
                      setShowQuotaPopover((prev) => !prev);
                      setShowThemePopover(false);
                      window.odApi?.getGeminiRouterStatus?.().then(syncRouterStatusAndPrune).catch(() => {});
                    }}
                    title={`Gemini Router: ${ready}/${total} ${statusLabel}${quotaChipText} (ចុចដើម្បីមើល Quota តាម Gmail នីមួយៗ)`}
                    className={`inline-flex items-center gap-1.5 font-medium transition hover:opacity-85 ${textClass}`}
                  >
                    <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
                    <span>
                      Router: {ready}/{total} • {statusLabel}
                      {quotaChipText}
                      {qs?.totalInFlight > 0 ? ` • ⚡${qs.totalInFlight}` : ''}
                    </span>
                  </button>

                  {showQuotaPopover && (
                    <div className="mac-no-drag v30-popover-anim mac-popover absolute -right-36 top-full mt-2.5 w-[min(640px,92vw)] rounded-2xl p-3 flex flex-col gap-2 z-[95]">
                      <div className="flex items-center justify-between gap-2 pb-1 border-b border-white/[0.08]">
                        <span className="text-[12.5px] font-semibold text-white khmer-safe">
                          Quota តាម Gmail នីមួយៗ (Gemini Router Live Quota)
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowQuotaPopover(false)}
                          className="text-[11px] text-white/55 hover:text-white px-1.5 py-0.5 rounded hover:bg-white/10"
                        >
                          បិទ
                        </button>
                      </div>
                      <RouterQuotaSummaryBar
                        accounts={geminiRouterStatus?.accounts || []}
                        routerStatus={geminiRouterStatus}
                        revealEmails={revealQuotaEmails}
                        onToggleRevealEmails={() => setRevealQuotaEmails((p) => !p)}
                        onRefreshQuota={handleRefreshRouterQuota}
                        isRefreshingQuota={isRefreshingRouterQuota}
                        onOpenSettings={() => {
                          setShowQuotaPopover(false);
                          setShowSettings(true);
                        }}
                      />
                      <RouterAccountQuotaList
                        accounts={geminiRouterStatus?.accounts || []}
                        routerStatus={geminiRouterStatus}
                        routerAccountErrors={routerAccountErrors}
                        revealEmails={revealQuotaEmails}
                        compact
                        maxHeightClass="max-h-[400px]"
                      />
                    </div>
                  )}
                </div>
              );
            })()}
            <span className="text-white/20">•</span>
            <span className="text-[#30D158] font-medium">
              Groq: {(settings?.groqKeys || []).length}
            </span>
          </div>

          {accountAndKeyErrors.length > 0 && (
            <div ref={errorPopoverRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowErrorPopover((prev) => !prev);
                  setShowThemePopover(false);
                }}
                title={accountAndKeyErrors.map((e) => `${e.displayIdentity}: ${sanitizeSensitiveText(e.message)}`).join('\n')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF453A]/18 hover:bg-[#FF453A]/28 border border-[#FF453A]/45 px-2.5 py-1 text-[11.5px] font-semibold text-[#ff9f99] transition whitespace-nowrap shadow-[0_2px_8px_rgba(255,69,58,0.2)]"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#FF453A] animate-pulse shrink-0" />
                <AlertTriangle className="w-3.5 h-3.5 text-[#FF453A] shrink-0" />
                <span className="khmer-safe">
                  Error ({accountAndKeyErrors.length}): {accountAndKeyErrors[0].displayIdentity}
                  {accountAndKeyErrors.length > 1 ? ` +${accountAndKeyErrors.length - 1}` : ''}
                </span>
              </button>

              {showErrorPopover && (
                <div className="v30-popover-anim absolute right-0 top-full mt-2 w-[520px] max-w-[92vw] z-50">
                  <AccountErrorAlertPanel
                    compact
                    errors={accountAndKeyErrors}
                    reloginEmail={reloginErrorEmail}
                    onReloginRouter={handleReloginErrorAccount}
                    onClearError={handleClearAccountOrKeyError}
                    onClearAll={handleClearAllAccountErrors}
                    onRemoveItem={handleRemoveAccountOrKey}
                    onOpenSettings={() => {
                      setShowErrorPopover(false);
                      setShowSettings(true);
                    }}
                    onClose={() => setShowErrorPopover(false)}
                  />
                </div>
              )}
            </div>
          )}

          {(() => {
            const visionOn = Boolean(settings?.visionHardsubVerify);
            const ocrCount = Array.isArray(settings?.ocrRegions) ? settings.ocrRegions.length : 0;
            return (
              <div className="inline-flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  role="switch"
                  aria-checked={visionOn}
                  onClick={handleToggleVisionHardsubVerify}
                  title={
                    visionOn
                      ? 'ON៖ យកតែអក្សរក្នុងតំបន់ OCR មកបកប្រែ (មិនប្រើសំឡេង ASR) — ចុចដើម្បីបិទ (OFF)'
                      : 'OFF៖ បកប្រែតាមសំឡេង ASR — ចុចដើម្បីបើក (ON) និងកំណត់តំបន់អក្សរលើអេក្រង់'
                  }
                  className={[
                    'v30-lift inline-flex items-center gap-2 rounded-full border px-3 h-8 text-[11.5px] font-medium whitespace-nowrap shrink-0 khmer-safe backdrop-blur-xl',
                    visionOn
                      ? 'bg-[#FFD60A]/18 hover:bg-[#FFD60A]/26 border-[#FFD60A]/55 text-[#fff4b3] shadow-[0_6px_18px_rgba(255,214,10,0.18),inset_0_1px_0_rgba(255,255,255,0.18)]'
                      : 'bg-white/[0.075] hover:bg-white/[0.14] border-white/[0.14] text-white/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                  ].join(' ')}
                >
                  <span className="truncate">ផ្ទៀងផ្ទាត់អក្សរលើអេក្រង់</span>
                  <span
                    className={[
                      'relative inline-flex items-center w-7 h-4 rounded-full transition-colors duration-250 shrink-0 p-0.5',
                      visionOn ? 'bg-[#FFD60A] shadow-[0_0_10px_rgba(255,214,10,0.6)]' : 'bg-white/20'
                    ].join(' ')}
                  >
                    <span
                      className={[
                        'w-3 h-3 rounded-full bg-white shadow transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)]',
                        visionOn ? 'translate-x-3' : 'translate-x-0'
                      ].join(' ')}
                    />
                  </span>
                  <span
                    className={[
                      'text-[10.5px] font-bold tracking-wide uppercase',
                      visionOn ? 'text-[#FFD60A]' : 'text-white/50'
                    ].join(' ')}
                  >
                    {visionOn ? 'ON' : 'OFF'}
                  </span>
                </button>
                {visionOn && (
                  <button
                    type="button"
                    onClick={() => setIsEditingOcrRegions((prev) => !prev)}
                    title="កំណត់ទីកន្លែងអក្សរលើអេក្រង់ (OCR Regions)"
                    className={[
                      'v30-lift inline-flex items-center gap-1 rounded-full border px-2.5 h-8 text-[11px] font-semibold whitespace-nowrap shrink-0 khmer-safe backdrop-blur-xl',
                      isEditingOcrRegions
                        ? 'bg-[#FFD60A] border-[#FFD60A] text-black shadow-[0_4px_14px_rgba(255,214,10,0.35)]'
                        : ocrCount === 0
                          ? 'bg-[#FF453A]/20 hover:bg-[#FF453A]/30 border-[#FF453A]/55 text-[#ffb3ae] animate-pulse'
                          : 'bg-[#FFD60A]/15 hover:bg-[#FFD60A]/25 border-[#FFD60A]/45 text-[#ffe875]'
                    ].join(' ')}
                  >
                    <ScanText className="w-3.5 h-3.5 shrink-0" />
                    <span>តំបន់ ({ocrCount})</span>
                  </button>
                )}
              </div>
            );
          })()}

          <ThemePicker
            open={showThemePopover}
            activeThemeId={activeThemeId}
            onToggle={() => {
              setShowThemePopover((prev) => !prev);
              setShowModelPopover(false);
              setShowQuotaPopover(false);
              setShowErrorPopover(false);
            }}
            onClose={() => setShowThemePopover(false)}
            onSelectTheme={handleSelectTheme}
          />

          <button
            type="button"
            onClick={() => {
              setShowThemePopover(false);
              setShowSettings(true);
            }}
            aria-label="កំណត់ Model"
            title="កំណត់ Model (ASR & Gemini API Keys)"
            className="v30-lift group w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/[0.15] hover:border-white/[0.30] inline-flex items-center justify-center text-[#f5f5f7] shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] shrink-0"
          >
            <Settings className="w-[16px] h-[16px] text-white/90 group-hover:text-white group-hover:rotate-45 transition-all duration-300 shrink-0" />
          </button>

          {windowState.platform !== 'darwin' && (
            <div className="mac-no-drag group flex items-center gap-2 shrink-0 py-0.5 pl-2.5 ml-0.5 border-l border-white/[0.10]">
              <button
                type="button"
                aria-label="Minimize Window"
                title="Minimize"
                onClick={() => window.odApi?.minimizeWindow?.()}
                className={[
                  'w-3 h-3 rounded-full border border-black/25 flex items-center justify-center transition-colors',
                  windowState.isFocused
                    ? 'bg-[#FEBC2E] group-hover:bg-[#FEBC2E]'
                    : 'bg-[#48484a] group-hover:bg-[#FEBC2E]'
                ].join(' ')}
              >
                <svg viewBox="0 0 8 8" className="w-[7px] h-[7px] opacity-0 group-hover:opacity-100 text-[#664100] transition-opacity">
                  <path d="M1.5 4H6.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
                </svg>
              </button>
              <button
                type="button"
                aria-label={windowState.isMaximized ? 'Restore Window' : 'Maximize Window'}
                title={windowState.isMaximized ? 'Restore' : 'Zoom / Maximize'}
                onClick={() => window.odApi?.toggleMaximizeWindow?.()}
                className={[
                  'w-3 h-3 rounded-full border border-black/25 flex items-center justify-center transition-colors',
                  windowState.isFocused
                    ? 'bg-[#28C840] group-hover:bg-[#28C840]'
                    : 'bg-[#48484a] group-hover:bg-[#28C840]'
                ].join(' ')}
              >
                <svg viewBox="0 0 8 8" className="w-[7px] h-[7px] opacity-0 group-hover:opacity-100 text-[#004d0f] transition-opacity">
                  <path d="M2 5.2L2 2L5.2 2M6 2.8L6 6L2.8 6" fill="currentColor" />
                </svg>
              </button>
              <button
                type="button"
                aria-label="Close Window"
                title="Close"
                onClick={() => window.odApi?.closeWindow?.()}
                className={[
                  'w-3 h-3 rounded-full border border-black/25 flex items-center justify-center transition-colors',
                  windowState.isFocused
                    ? 'bg-[#FF5F57] group-hover:bg-[#FF5F57]'
                    : 'bg-[#48484a] group-hover:bg-[#FF5F57]'
                ].join(' ')}
              >
                <svg viewBox="0 0 8 8" className="w-[7px] h-[7px] opacity-0 group-hover:opacity-100 text-[#4d0000] transition-opacity">
                  <path d="M1.5 1.5L6.5 6.5M6.5 1.5L1.5 6.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
                </svg>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Workspace: Top Split (Transcript/Translate + Video Preview) & Bottom Full-Width Multi-Timeline */}
      <main className="flex-1 min-h-0 flex flex-col gap-2.5 p-2.5 overflow-hidden relative z-10">
        <div className="flex-1 min-h-0 flex gap-3 overflow-hidden">
          {/* LEFT PANEL: Unified Transcript & Translate Studio */}
          <section className={isPreviewExpanded ? 'hidden' : 'v30-enter flex-1 min-w-[500px] h-full min-h-0 flex flex-col'}>
          <TranscriptWorkspace
            videos={visibleQueueVideos}
            totalVideoCount={videos.length}
            folderOptions={folderOptions}
            selectedFolderFilter={selectedFolderFilter}
            onChangeFolderFilter={(nextFolder) => {
              setSelectedFolderFilter(nextFolder);
              if (nextFolder !== 'ALL') {
                const firstInFolder = videosRef.current.find(
                  (v) => String(v.folderGroup || '').trim() === nextFolder
                );
                if (firstInFolder) setSelectedVideoId(firstInFolder.id);
              }
            }}
            selectedVideo={selectedVideo}
            subtitles={activeProject.subtitles}
            currentVideoTime={currentVideoTime}
            asrModel={settings?.asrModel || 'sensevoice-fsmn-vad'}
            geminiKeyCount={(settings?.geminiKeys || []).length}
            geminiRouterStatus={geminiRouterStatus}
            translateMode={settings?.translateMode || 'auto'}
            isOfflineMode={
              !String(settings?.asrModel || '').startsWith('groq-') &&
              settings?.translateMode === 'local-nllb' &&
              settings?.ttsEngine === 'mms-offline'
            }
            isIngesting={isIngesting}
            isTranscribing={isTranscribing}
            isTranslating={isTranslating}
            isTranslatingRouter={isTranslatingRouter}
            isGeneratingVoice={isGeneratingVoice}
            isRemixingBgm={isRemixingBgm}
            bgmVolume={Number.isFinite(Number(settings?.ttsBgmVolume)) ? Number(settings.ttsBgmVolume) : 55}
            hasDubbedAudio={Boolean(activeProject.dubbedAudioPath)}
            playingCueId={playingCueId}
            queueFocusTick={queueFocusTick}
            isBatchRunning={isBatchRunning}
            isMerging={isMerging}
            autoMergeAfterBatch={settings?.autoMergeAfterBatch !== false}
            batchProgress={batchProgress}
            batchTimer={batchTimer}
            batchConcurrency={resolveBatchConcurrency(settings?.batchConcurrency)}
            onChangeBatchConcurrency={handleChangeBatchConcurrency}
            onToggleAutoMerge={handleToggleAutoMerge}
            onMergeVideos={handleMergeVideos}
            onSelectVideos={handleSelectVideos}
            onSelectFolder={handleSelectFolder}
            onSelectVideo={handleSelectVideo}
            onRemoveVideo={handleRemoveVideo}
            onRunVideo={handleRunPipeline}
            onCancelVideo={handleCancelVideo}
            onRunAll={handleRunAll}
            onCancelAll={handleCancelAll}
            onDropPaths={handleDropPaths}
            onChangeAsrModel={handleChangeAsrModel}
            onOpenModelSettings={() => setShowSettings(true)}
            onRunTranscript={handleRunTranscript}
            onRunGeminiTranslate={handleRunGeminiTranslate}
            onRunGeminiRouterTranslate={handleRunGeminiRouterTranslate}
            onGenerateKhmerVoice={handleGenerateKhmerVoice}
            onChangeBgmVolume={handleChangeBgmVolume}
            onToggleOfflineMode={handleToggleOfflineMode}
            onPreviewCueVoice={handlePreviewCueVoice}
            onExportDubAudio={handleExportDubAudio}
            onExportSrt={handleExportSrt}
            onAddCue={handleAddSubtitleCue}
            onOpenImageTranslator={() => {
              setImageTranslatorUnread(false);
              setShowImageTranslator(true);
            }}
            imageTranslatorState={{
              running: imageTranslatorStatus.isBatchRunning,
              unreadDone: imageTranslatorUnread
            }}
            onUpdateCue={(cueId, patch) => {
              const affectsAudio =
                Object.prototype.hasOwnProperty.call(patch, 'echoPct') ||
                Object.prototype.hasOwnProperty.call(patch, 'kmText') ||
                Object.prototype.hasOwnProperty.call(patch, 'text') ||
                Object.prototype.hasOwnProperty.call(patch, 'speakerGender');
              const invalidatesDry =
                Object.prototype.hasOwnProperty.call(patch, 'kmText') ||
                Object.prototype.hasOwnProperty.call(patch, 'text') ||
                Object.prototype.hasOwnProperty.call(patch, 'speakerGender');
              if (affectsAudio && playingCueId === cueId && cueAudioRef.current) {
                cueAudioRef.current.pause();
                cueAudioRef.current = null;
                setPlayingCueId(null);
              }
              updateActiveProject((p) => ({
                ...p,
                subtitles: p.subtitles.map((c) =>
                  c.id === cueId
                    ? {
                        ...c,
                        ...patch,
                        ...(affectsAudio && !Object.prototype.hasOwnProperty.call(patch, 'ttsAudioUrl')
                          ? { ttsAudioUrl: '' }
                          : {}),
                        ...(invalidatesDry ? { ttsDryPath: '', ttsDryMeta: '' } : {})
                      }
                    : c
                )
              }));
            }}
            onDeleteCue={(cueId) =>
              updateActiveProject((p) => ({
                ...p,
                subtitles: p.subtitles.filter((c) => c.id !== cueId)
              }))
            }
            onSeekVideo={(sec) => seekHandlerRef.current?.(sec)}
          />
        </section>

        {/* RIGHT PANEL: Compact Video Preview Studio (or Expanded Full Stage) + Log Drawer */}
        <section
          className={[
            'v30-enter-d1 h-full min-h-0 flex flex-col gap-2.5 overflow-hidden transition-[width] duration-200',
            isPreviewExpanded
              ? 'flex-1 w-full'
              : [
                  'shrink-0',
                  activeSidePanelType
                    ? 'w-[650px] xl:w-[710px] max-w-[56%]'
                    : (activeProject.aspectRatio === '16:9' ||
                        (activeProject.aspectRatio === 'original' &&
                          Boolean(
                            selectedVideo?.width &&
                              selectedVideo?.height &&
                              Number(selectedVideo.width) > Number(selectedVideo.height)
                          )))
                      ? 'w-[500px] xl:w-[560px]'
                      : 'w-[405px] xl:w-[465px]'
                ].join(' ')
          ].join(' ')}
        >
          <VideoPreviewPanel
            selectedVideo={selectedVideo}
            activeProject={activeProject}
            activeSidePanelType={activeSidePanelType}
            showLogDrawer={showLogDrawer}
            selectedOverlay={selectedOverlay}
            currentVideoTime={currentVideoTime}
            isTranslating={isTranslating}
            isSeparating={isSeparating}
            onSelectOverlay={setSelectedOverlay}
            onUpdateOverlay={handleUpdateOverlay}
            onOpenContextMenu={setContextMenu}
            onVideoTimeUpdate={setCurrentVideoTime}
            onSaveAll={handleSaveAll}
            onSeparateAudio={handleSeparateAudio}
            onToggleDrawer={handleToggleDrawer}
            onCloseSideDrawer={() => setActiveSideDrawer(null)}
            onAddMedia={handleAddMedia}
            onAddBlur={handleAddBlur}
            onThumbClick={handleThumbClick}
            onThumbContextMenu={(e) => {
              e.preventDefault();
              if (!selectedVideo) return;
              setContextMenu({ type: 'thumb', x: e.clientX, y: e.clientY });
            }}
            onAddText={handleAddText}
            onToggleFlipHorizontal={() => {
              if (!selectedVideo) return;
              const nextFlip = !activeProject.flipHorizontal;
              updateActiveProject((p) => ({
                ...p,
                flipHorizontal: !p.flipHorizontal
              }));
              appendUiLog(
                'info',
                `[Flip Video] "${selectedVideo.name}": ${nextFlip ? 'ON (Left-Right Flipped)' : 'OFF'}`
              );
              showToast(
                nextFlip
                  ? 'ត្រឡប់វីដេអូឆ្វេង-ស្តាំ៖ ON (Left-Right Flipped)'
                  : 'ត្រឡប់វីដេអូឆ្វេង-ស្តាំ៖ OFF',
                'info'
              );
            }}
            onApplyFlipToAll={() => {
              if (videosRef.current.length === 0) return;
              const allFlipped = videosRef.current.every((v) => Boolean(projectsRef.current[v.id]?.flipHorizontal));
              const targetFlip = activeProject.flipHorizontal ? !allFlipped : true;
              setProjectsById((prev) => {
                const next = { ...prev };
                const fallbackSub = settingsRef.current?.defaultSubtitleStyle || null;
                for (const v of videosRef.current) {
                  const base = next[v.id] || createDefaultProjectState(null, fallbackSub);
                  next[v.id] = { ...base, flipHorizontal: targetFlip };
                }
                projectsRef.current = next;
                return next;
              });
              appendUiLog(
                'info',
                `[Flip Video] Applied ${targetFlip ? 'ON' : 'OFF'} across ${videosRef.current.length} video(s).`
              );
              showToast(
                targetFlip
                  ? `បានបើកត្រឡប់ឆ្វេង-ស្តាំ (Flip) លើវីដេអូទាំង ${videosRef.current.length}!`
                  : `បានបិទ Flip លើវីដេអូទាំង ${videosRef.current.length}!`,
                'success'
              );
            }}
            onCleanAll={handleCleanAll}
            exportSubtitles={settings?.exportSubtitles !== false}
            exportDir={settings?.exportDir || ''}
            onSelectExportDir={handleSelectExportDir}
            onOpenExportDir={handleOpenExportDir}
            onToggleExportSubtitles={async () => {
              const nextVal = !(settings?.exportSubtitles !== false);
              setSettings((prev) => ({ ...(prev || {}), exportSubtitles: nextVal }));
              if (window.odApi?.saveSettings) {
                const updated = await window.odApi.saveSettings({ exportSubtitles: nextVal });
                if (updated) setSettings(updated);
              }
              showToast(
                nextVal
                  ? 'ពេល Export នឹងបង្ហាញអក្សរ Subtitle (Sub: On)'
                  : 'ពេល Export នឹងលាក់អក្សរ Subtitle (Sub: Off)',
                'info'
              );
            }}
            onExportVideo={handleExportCurrentVideo}
            onChangeAspectRatio={(ar) => updateActiveProject({ aspectRatio: ar, aspectRatioUserSet: true })}
            onToggleFitMode={() =>
              updateActiveProject((p) => ({
                ...p,
                fitMode: p.fitMode === 'cover' ? 'contain' : 'cover'
              }))
            }
            onImportSubtitleFile={handleImportSubtitleFile}
            onAddSubtitleCue={handleAddSubtitleCue}
            onUpdateSubtitleCue={(cueId, patch) =>
              updateActiveProject((p) => ({
                ...p,
                subtitles: p.subtitles.map((c) => (c.id === cueId ? { ...c, ...patch } : c))
              }))
            }
            onDeleteSubtitleCue={(cueId) =>
              updateActiveProject((p) => ({
                ...p,
                subtitles: p.subtitles.filter((c) => c.id !== cueId)
              }))
            }
            onUpdateSubtitleStyle={(patch) => {
              const currentStyle = projectsRef.current[selectedVideoId]?.subtitleStyle || settingsRef.current?.defaultSubtitleStyle || {};
              const nextStyle = { ...currentStyle, ...patch };
              updateActiveProject((p) => ({
                ...p,
                subtitleStyle: { ...p.subtitleStyle, ...patch }
              }));
              setSettings((prev) => (prev ? { ...prev, defaultSubtitleStyle: nextStyle } : { defaultSubtitleStyle: nextStyle }));
              if (subStyleSaveTimerRef.current) clearTimeout(subStyleSaveTimerRef.current);
              subStyleSaveTimerRef.current = setTimeout(() => {
                window.odApi?.saveSettings?.({ defaultSubtitleStyle: nextStyle }).catch(() => {});
              }, 600);
            }}
            onApplySubtitleStyleToAll={() => {
              const activeStyle = activeProject.subtitleStyle;
              setProjectsById((prev) => {
                const next = { ...prev };
                for (const v of videosRef.current) {
                  const base = next[v.id] || createDefaultProjectState(null, activeStyle);
                  next[v.id] = { ...base, subtitleStyle: { ...activeStyle } };
                }
                projectsRef.current = next;
                return next;
              });
              setSettings((prev) => (prev ? { ...prev, defaultSubtitleStyle: activeStyle } : { defaultSubtitleStyle: activeStyle }));
              if (subStyleSaveTimerRef.current) clearTimeout(subStyleSaveTimerRef.current);
              window.odApi?.saveSettings?.({ defaultSubtitleStyle: activeStyle }).catch(() => {});
              showToast(`បានអនុវត្តទំហំ និងពណ៌អក្សរ (${activeStyle.fontSize || 22}px) ទៅវីដេអូទាំង ${videosRef.current.length}!`, 'success');
            }}
            videoCount={videos.length}
            onAutoTranslate={handleAutoTranslateSubtitles}
            onChangeColor={(nextColor) => updateActiveProject({ color: nextColor })}
            onPickIntroThumb={handlePickIntroThumb}
            onUpdateIntroThumb={(patch) =>
              updateActiveProject((p) => ({
                ...p,
                introThumb: { ...p.introThumb, ...patch }
              }))
            }
            onToggleSeparatedAudio={() =>
              updateActiveProject((p) => ({
                ...p,
                useSeparatedAudio: !p.useSeparatedAudio,
                useDubbedAudio: false
              }))
            }
            onToggleDubbedAudio={() =>
              updateActiveProject((p) => ({
                ...p,
                useDubbedAudio: !p.useDubbedAudio
              }))
            }
            onPreviewDecodeError={(videoId) =>
              setVideos((prev) =>
                prev.map((v) => {
                  if (v.id !== videoId) return v;
                  return {
                    ...v,
                    previewFailed: true,
                    ...(v.proxyPreviewUrl ? { previewUrl: v.proxyPreviewUrl } : {})
                  };
                })
              )
            }
            seekHandlerRef={seekHandlerRef}
            isExpanded={isPreviewExpanded}
            onToggleExpand={() => setIsPreviewExpanded((prev) => !prev)}
            ocrRegions={Array.isArray(settings?.ocrRegions) ? settings.ocrRegions : []}
            visionOnlyMode={Boolean(settings?.visionHardsubVerify)}
            isEditingOcrRegions={isEditingOcrRegions}
            onChangeOcrRegions={handleChangeOcrRegions}
            onToggleEditOcrRegions={(val) =>
              setIsEditingOcrRegions((prev) => (typeof val === 'boolean' ? val : !prev))
            }
          />

          {/* Bottom Console & System Logs Drawer */}
          {showLogDrawer && (
            <LogDrawer
              logs={logs}
              hasSelectedVideo={Boolean(selectedVideo)}
              onClearLogs={() => setLogs([])}
              onPreviewFFmpegCmd={handlePreviewFFmpegCmd}
              onClose={() => setShowLogDrawer(false)}
            />
          )}
        </section>
        </div>

        {/* Bottom Full-Width Multi-Timeline */}
        <div className={isPreviewExpanded ? 'hidden' : 'shrink-0'}>
        <MultiTimeline
          video={selectedVideo}
          project={activeProject}
          currentVideoTime={currentVideoTime}
          selectedOverlay={selectedOverlay}
          onSeekVideo={(sec) => seekHandlerRef.current?.(sec)}
          onUpdateSubtitleCue={(cueId, patch) =>
            updateActiveProject((p) => ({
              ...p,
              subtitles: p.subtitles.map((c) => (c.id === cueId ? { ...c, ...patch } : c))
            }))
          }
          onSplitSubtitleAtPlayhead={handleSplitSubtitleAtPlayhead}
          onAddSubtitleCue={handleAddSubtitleCue}
          onSelectOverlay={setSelectedOverlay}
          onToggleSeparatedAudio={() =>
            updateActiveProject((p) => ({
              ...p,
              useSeparatedAudio: !p.useSeparatedAudio,
              useDubbedAudio: false
            }))
          }
          onToggleDubbedAudio={() =>
            updateActiveProject((p) => ({
              ...p,
              useDubbedAudio: !p.useDubbedAudio
            }))
          }
          onToggleTrackVisibility={(trackKey) => {
            const updater = (p) => {
              const cur = p.trackVisibility || {};
              const isVisible = cur[trackKey] !== false;
              return {
                ...p,
                trackVisibility: {
                  ...cur,
                  [trackKey]: !isVisible
                }
              };
            };
            if (trackKey === 'overlay') {
              updateFxOverlaysAllProjects(updater);
            } else {
              updateActiveProject(updater);
            }
          }}
        />
        </div>
      </main>

      {/* Right-Click Floating Context Menus */}
      <ContextMenus
        menu={contextMenu}
        project={activeProject}
        onClose={() => setContextMenu(null)}
        onUpdateOverlay={handleUpdateOverlay}
        onDuplicateBlur={handleDuplicateBlur}
        onDeleteOverlay={handleDeleteOverlay}
        onPickMediaReplace={handleReplaceMedia}
        onUpdateIntroThumb={(patch) =>
          updateActiveProject((p) => ({
            ...p,
            introThumb: { ...p.introThumb, ...patch }
          }))
        }
        onPickIntroThumb={handlePickIntroThumb}
      />

      {/* Settings Modal (កំណត់ Model) */}
      {showSettings && (
        <SettingsModal
          settings={settings}
          initialAsrStatus={startupAsrStatus}
          geminiKeyStatuses={geminiKeyStatuses}
          groqKeyStatuses={groqKeyStatuses}
          geminiRouterStatus={geminiRouterStatus}
          routerAccountErrors={routerAccountErrors}
          accountErrors={accountAndKeyErrors}
          reloginErrorEmail={reloginErrorEmail}
          onClearAccountError={handleClearAccountOrKeyError}
          onClearAllAccountErrors={handleClearAllAccountErrors}
          onRemoveAccountOrKey={handleRemoveAccountOrKey}
          onReloginRouterAccount={handleReloginErrorAccount}
          onClearRouterAccountErrorState={(email) => {
            if (!email) {
              setRouterAccountErrors({});
              return;
            }
            setRouterAccountErrors((prev) => {
              if (!prev[email]) return prev;
              const next = { ...prev };
              delete next[email];
              return next;
            });
          }}
          onRouterStatusChange={setGeminiRouterStatus}
          onNotify={showToast}
          onSelectExportDir={handleSelectExportDir}
          onSaveSettings={async (patch, opts = {}) => {
            const prevBgm = Number.isFinite(Number(settings?.ttsBgmVolume)) ? Number(settings.ttsBgmVolume) : 55;
            const updated = await window.odApi?.saveSettings(patch);
            if (updated) setSettings(updated);
            if (!opts?.silent) {
              showToast('កំណត់ Model និង API Keys បានរក្សាទុក!', 'success');
              if (startupModalOpen && window.odApi?.checkProviderKeys) {
                setStartupCheckingKeys(true);
                window.odApi
                  .checkProviderKeys()
                  .then((res) => setStartupKeyResult(res || null))
                  .catch(() => {})
                  .finally(() => setStartupCheckingKeys(false));
              }
            }
            if (
              updated &&
              Number.isFinite(Number(updated.ttsBgmVolume)) &&
              Number(updated.ttsBgmVolume) !== prevBgm &&
              selectedVideo &&
              (activeProject.dubbedAudioPath || activeProject.voiceOnlyPath)
            ) {
              handleChangeBgmVolume(Number(updated.ttsBgmVolume), true);
            }
          }}
          onClose={() => setShowSettings(false)}
        />
      )}

      <ImageTranslatorModal
        open={showImageTranslator}
        hasSelectedVideo={Boolean(selectedVideo)}
        onUseAsIntroThumb={(patch) =>
          updateActiveProject((p) => ({
            ...p,
            introThumb: { ...p.introThumb, ...patch }
          }))
        }
        onNotify={showToast}
        onStatusChange={setImageTranslatorStatus}
        onTranslateComplete={({ ok, okCount, totalCount, lastFilename, wasHidden }) => {
          setImageTranslatorLastOk(Boolean(ok));
          if (wasHidden) {
            setImageTranslatorUnread(true);
          }
          try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) {
              const ctx = new AudioCtx();
              const notes = ok ? [659.25, 880] : [330, 261.63];
              notes.forEach((freq, i) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.value = freq;
                const t0 = ctx.currentTime + i * 0.14;
                gain.gain.setValueAtTime(0.001, t0);
                gain.gain.exponentialRampToValueAtTime(0.08, t0 + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.22);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(t0);
                osc.stop(t0 + 0.24);
              });
              setTimeout(() => ctx.close?.().catch(() => {}), 800);
            }
          } catch {
            // ignore Web Audio autoplay errors
          }
          if (wasHidden) {
            const msg = ok
              ? `✓ បកប្រែរូបភាពរួចរាល់ (${okCount}/${totalCount})${lastFilename ? ` — ${lastFilename}` : ''}`
              : `បកប្រែរូបភាពបរាជ័យ (${okCount}/${totalCount})`;
            showToast(msg, ok ? 'success' : 'error');
            try {
              if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                new Notification('OD Dub Studio Pro', { body: msg });
              }
            } catch {
              // ignore notification error
            }
          }
        }}
        onClose={() => setShowImageTranslator(false)}
      />

      {!showImageTranslator && (imageTranslatorStatus.isBatchRunning || imageTranslatorUnread) && (
        <div
          className={[
            'fixed bottom-5 right-5 z-[68] flex items-center gap-2 rounded-full border px-3.5 py-2 shadow-2xl backdrop-blur-xl cursor-pointer transition',
            imageTranslatorStatus.isBatchRunning
              ? 'bg-[#0A84FF]/25 hover:bg-[#0A84FF]/35 border-[#0A84FF]/55 text-[#eaf5ff]'
              : imageTranslatorLastOk
                ? 'bg-[#30D158]/25 hover:bg-[#30D158]/35 border-[#30D158]/65 text-[#dcffe5] animate-pulse'
                : 'bg-[#FF453A]/25 hover:bg-[#FF453A]/35 border-[#FF453A]/60 text-[#ffd2cf]'
          ].join(' ')}
          onClick={() => {
            setImageTranslatorUnread(false);
            setShowImageTranslator(true);
          }}
        >
          {imageTranslatorStatus.isBatchRunning ? (
            <Loader2 className="w-4 h-4 animate-spin text-[#64D2FF] shrink-0" />
          ) : imageTranslatorLastOk ? (
            <CheckCircle2 className="w-4 h-4 text-[#30D158] shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-[#FF453A] shrink-0" />
          )}
          <ImageIcon className="w-3.5 h-3.5 opacity-80 shrink-0" />
          <span className="text-[12px] font-semibold whitespace-nowrap khmer-safe">
            {imageTranslatorStatus.isBatchRunning
              ? `កំពុងបកប្រែរូប (${imageTranslatorStatus.doneCount}/${imageTranslatorStatus.totalCount})${imageTranslatorStatus.elapsedSec > 0 ? ` • ${imageTranslatorStatus.elapsedSec}s` : ''}`
              : imageTranslatorLastOk
                ? `បកប្រែរូបរួចរាល់ (${imageTranslatorStatus.doneCount}/${imageTranslatorStatus.totalCount}) — ចុចមើល`
                : 'បកប្រែរូបបរាជ័យ — ចុចមើល'}
          </span>
          {!imageTranslatorStatus.isBatchRunning && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setImageTranslatorUnread(false);
              }}
              title="បិទសញ្ញាជូនដំណឹង"
              className="ml-0.5 p-0.5 rounded-full hover:bg-white/20 text-white/75 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      <StartupReadinessModal
        open={startupModalOpen}
        settings={settings}
        routerStatus={geminiRouterStatus}
        keyCheckResult={startupKeyResult}
        asrStatus={startupAsrStatus}
        geminiKeyStatuses={geminiKeyStatuses}
        groqKeyStatuses={groqKeyStatuses}
        isCheckingRouter={startupCheckingRouter}
        isCheckingKeys={startupCheckingKeys}
        isCheckingAsr={startupCheckingAsr}
        routerError={startupRouterError}
        asrError={startupAsrError}
        reloginEmail={reloginErrorEmail}
        autoEnterPending={startupAutoEnterPending}
        onRetry={() => runStartupVerification({ forceReloadRouter: true })}
        onEnterApp={() => {
          if (startupAutoEnterTimerRef.current) {
            clearTimeout(startupAutoEnterTimerRef.current);
            startupAutoEnterTimerRef.current = null;
          }
          setStartupAutoEnterPending(false);
          setStartupModalOpen(false);
        }}
        onOpenSettings={() => setShowSettings(true)}
        onReloginRouterAccount={handleReloginErrorAccount}
        onRemoveItem={handleRemoveAccountOrKey}
        onRemoveAllBrokenKeys={handleRemoveBrokenKeys}
      />

      <Toast toast={toast} />
    </div>
  );
}
