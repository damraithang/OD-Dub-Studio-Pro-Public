import React, { useEffect, useRef, useState } from 'react';
import { Copy, Trash2, X, Terminal, Check, Code2 } from 'lucide-react';

const LEVEL_STYLES = {
  info: 'text-sky-300 bg-sky-500/10 border-sky-500/30',
  success: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
  warn: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  error: 'text-rose-300 bg-rose-500/10 border-rose-500/30',
  command: 'text-violet-300 bg-violet-500/10 border-violet-500/30'
};

export default function LogDrawer({
  logs,
  hasSelectedVideo,
  onClearLogs,
  onPreviewFFmpegCmd,
  onClose
}) {
  const scrollRef = useRef(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs.length]);

  const handleCopy = async () => {
    const text = logs
      .map((l) => `[${l.timestamp}] [${l.level.toUpperCase()}] ${l.message}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Fallback ignored
    }
  };

  return (
    <section className="v30-enter shrink-0 h-[160px] flex flex-col rounded-[18px] mac-panel overflow-hidden">
      <div className="shrink-0 mac-toolbar flex items-center justify-between gap-2 px-3.5 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal className="w-4 h-4 text-[#30D158] shrink-0" />
          <span className="text-[13px] font-semibold text-[#f5f5f7] whitespace-nowrap">
            Console & System Logs
          </span>
          <span className="rounded-md bg-white/[0.08] px-1.5 py-0.5 text-[11px] font-mono text-white/65">
            {logs.length}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {hasSelectedVideo && (
            <button
              type="button"
              onClick={onPreviewFFmpegCmd}
              className="inline-flex items-center gap-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.10] px-2 py-1 text-[11.5px] font-medium text-[#d4a5ff] transition whitespace-nowrap"
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Preview FFmpeg Cmd</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.10] px-2 py-1 text-[11.5px] font-medium text-[#f5f5f7] transition whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#30D158]" /> : <Copy className="w-3.5 h-3.5 text-[#0A84FF]" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            type="button"
            onClick={onClearLogs}
            className="inline-flex items-center gap-1 rounded-lg bg-white/[0.07] hover:bg-[#FF453A]/20 border border-white/[0.10] px-2 py-1 text-[11.5px] font-medium text-[#ff9f99] transition whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear</span>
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

      <div
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-3 py-2 bg-black/25 font-mono text-[12px] leading-relaxed select-text space-y-1"
      >
        {logs.length === 0 ? (
          <div className="text-slate-500 py-4 text-center">No console logs yet.</div>
        ) : (
          logs.map((entry) => (
            <div key={entry.id} className="flex items-start gap-2 break-all">
              <span className="text-slate-500 shrink-0">[{entry.timestamp}]</span>
              <span
                className={`shrink-0 rounded border px-1.5 text-[10px] uppercase font-semibold ${
                  LEVEL_STYLES[entry.level] || LEVEL_STYLES.info
                }`}
              >
                {entry.level}
              </span>
              <span
                className={
                  entry.level === 'error'
                    ? 'text-rose-300'
                    : entry.level === 'success'
                      ? 'text-emerald-300'
                      : entry.level === 'command'
                        ? 'text-violet-200'
                        : 'text-slate-200'
                }
              >
                {entry.message}
              </span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
