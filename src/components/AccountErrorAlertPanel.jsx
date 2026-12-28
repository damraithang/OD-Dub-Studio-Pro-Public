import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  LogIn,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X
} from 'lucide-react';
import { formatErrorTime, sanitizeSensitiveText } from '../utils/accountErrors';

export default function AccountErrorAlertPanel({
  errors = [],
  reloginEmail = '',
  compact = false,
  onReloginRouter,
  onClearError,
  onClearAll,
  onRemoveItem,
  onOpenSettings,
  onClose
}) {
  const [revealedIds, setRevealedIds] = useState({});
  const [copiedId, setCopiedId] = useState('');

  if (!Array.isArray(errors) || errors.length === 0) {
    return null;
  }

  const handleCopy = async (id, value) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? '' : prev)), 1400);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="mac-popover flex flex-col rounded-xl border border-rose-400/45 bg-[#190d16]/90 overflow-hidden shadow-[0_0_24px_rgba(244,63,94,0.18)]">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#FF453A]/25 bg-[#FF453A]/12">
        <div className="flex items-center gap-2 min-w-0">
          <AlertTriangle className="w-4 h-4 text-[#FF453A] shrink-0" />
          <span className="text-[12.5px] font-semibold text-[#ffb3ae] khmer-safe truncate">
            Account Gmail & API Key ដែលមាន Error ({errors.length})
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.12] px-2 py-1 text-[11px] font-medium text-[#8acaff] transition khmer-safe"
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>កំណត់ Model</span>
            </button>
          )}
          {onClearAll && (
            <button
              type="button"
              onClick={onClearAll}
              className="inline-flex items-center gap-1 rounded-lg bg-[#FF453A]/15 hover:bg-[#FF453A]/28 border border-[#FF453A]/40 px-2 py-1 text-[11px] font-medium text-[#ffb3ae] transition khmer-safe"
            >
              <RotateCcw className="w-3 h-3" />
              <span>សម្អាតទាំងអស់</span>
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg hover:bg-white/[0.10] text-white/60 hover:text-white transition"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div
        className={`flex flex-col gap-2 p-2.5 overflow-y-auto ${
          compact ? 'max-h-[340px]' : 'max-h-[210px]'
        }`}
      >
        {errors.map((item) => {
          const isRouter = item.kind === 'router';
          const isRevealed = Boolean(revealedIds[item.id]);
          const shownIdentity = isRevealed ? item.identity : item.displayIdentity;
          const shownMessage = isRevealed ? item.message : sanitizeSensitiveText(item.message);
          const timeLabel = formatErrorTime(item.timestamp);
          const isRelogging = isRouter && reloginEmail === item.email;

          return (
            <div
              key={item.id}
              className="rounded-lg border border-[#FF453A]/30 bg-black/30 px-2.5 py-2 flex flex-col gap-1.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  {isRouter ? (
                    <Globe className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                  ) : (
                    <KeyRound
                      className={`w-3.5 h-3.5 shrink-0 ${
                        item.kind === 'groqKey' ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    />
                  )}
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${
                      isRouter
                        ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/35'
                        : item.kind === 'groqKey'
                          ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35'
                          : 'bg-amber-500/20 text-amber-200 border border-amber-400/35'
                    }`}
                  >
                    {item.providerLabel}
                  </span>
                  <span
                    className="font-mono text-[11.5px] font-semibold text-white truncate select-all"
                    title={shownIdentity}
                  >
                    {shownIdentity}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setRevealedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                    }
                    title={isRevealed ? (isRouter ? 'Hide Gmail' : 'Hide API Key') : (isRouter ? 'Show Full Gmail' : 'Show Full API Key')}
                    className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-white transition shrink-0"
                  >
                    {isRevealed ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy(item.id, item.identity)}
                    title={isRouter ? 'Copy Gmail' : 'Copy API Key'}
                    className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-[#64D2FF] transition shrink-0"
                  >
                    {copiedId === item.id ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {timeLabel && (
                    <span className="font-mono text-[10px] text-slate-400">{timeLabel}</span>
                  )}
                  {item.count > 1 && (
                    <span className="rounded bg-rose-500/25 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-200">
                      ×{item.count}
                    </span>
                  )}
                  <span className="rounded-full bg-rose-500/20 border border-rose-500/45 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
                    {item.badgeLabel}
                  </span>
                </div>
              </div>

              <div className="rounded bg-black/45 border border-[#FF453A]/20 px-2 py-1 text-[11px] font-mono text-[#ffb3ae] break-words select-text leading-snug">
                {shownMessage}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                {isRouter && onReloginRouter && (
                  <button
                    type="button"
                    disabled={Boolean(reloginEmail)}
                    onClick={() => onReloginRouter(item.email)}
                    className="inline-flex items-center gap-1 rounded-md bg-indigo-500/25 hover:bg-indigo-500/40 border border-indigo-400/50 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-100 transition disabled:opacity-50"
                  >
                    {isRelogging ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <LogIn className="w-3 h-3" />
                    )}
                    <span>{isRelogging ? 'Logging in...' : 'Re-login'}</span>
                  </button>
                )}
                {onClearError && (
                  <button
                    type="button"
                    onClick={() => onClearError(item)}
                    className="inline-flex items-center gap-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-600 px-2 py-0.5 text-[10.5px] font-medium text-slate-200 transition khmer-safe"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Clear Error</span>
                  </button>
                )}
                {onRemoveItem && (
                  <button
                    type="button"
                    disabled={isRelogging}
                    onClick={() => onRemoveItem(item)}
                    className="inline-flex items-center gap-1 rounded-md bg-rose-500/20 hover:bg-rose-500/35 border border-rose-500/45 px-2 py-0.5 text-[10.5px] font-semibold text-rose-200 transition disabled:opacity-50 khmer-safe"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{isRouter ? 'លុប Account' : 'លុប Key'}</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
