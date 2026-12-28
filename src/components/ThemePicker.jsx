import React, { useEffect, useRef } from 'react';
import { Check, ChevronDown, Palette } from 'lucide-react';
import { resolveTheme, THEME_OPTIONS } from '../constants/themes';

export default function ThemePicker({
  open,
  activeThemeId,
  onToggle,
  onClose,
  onSelectTheme
}) {
  const containerRef = useRef(null);
  const activeTheme = resolveTheme(activeThemeId);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        onClose?.();
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  return (
    <div ref={containerRef} className="relative flex items-center shrink-0">
      <button
        type="button"
        onClick={onToggle}
        aria-label="Themes"
        aria-expanded={open}
        title={`Themes (${activeTheme.name}) — ចុចដើម្បីជ្រើសរើស`}
        className={[
          'v30-lift inline-flex items-center gap-1.5 h-8 rounded-full border px-2.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 backdrop-blur-xl transition',
          open
            ? 'bg-white/[0.18] border-white/[0.34] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.26)]'
            : 'bg-white/[0.08] hover:bg-white/[0.16] border-white/[0.15] hover:border-white/[0.30] text-[#f5f5f7] shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]'
        ].join(' ')}
      >
        <Palette className="w-[14px] h-[14px] shrink-0" style={{ color: 'var(--mac-accent-soft)' }} />
        <span>Themes</span>
        <span
          className="w-2.5 h-2.5 rounded-full border border-white/40 shrink-0"
          style={{ backgroundColor: activeTheme.swatches?.[2] || '#0A84FF' }}
          aria-hidden="true"
        />
        <ChevronDown
          className={`w-3 h-3 text-white/60 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="mac-no-drag v30-popover-anim mac-popover absolute right-0 top-full mt-2.5 w-[290px] rounded-2xl p-2 flex flex-col gap-1 z-[96] shadow-2xl">
          <div className="flex items-center justify-between px-2 pt-1 pb-1.5 border-b border-white/[0.08]">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-white/90 khmer-safe">
              <Palette className="w-3.5 h-3.5" style={{ color: 'var(--mac-accent-soft)' }} />
              ជ្រើសរើស Themes
            </span>
            <span className="text-[10px] text-white/45 font-mono">
              {THEME_OPTIONS.length} Themes
            </span>
          </div>

          <div className="flex flex-col gap-1 max-h-[340px] overflow-y-auto py-0.5">
            {THEME_OPTIONS.map((theme) => {
              const isActive = theme.id === activeTheme.id;
              return (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => onSelectTheme?.(theme)}
                  className={[
                    'w-full text-left rounded-xl px-2.5 py-2 flex items-center justify-between gap-2.5 transition border',
                    isActive
                      ? 'bg-white/[0.12] border-white/[0.28] text-white'
                      : 'bg-transparent hover:bg-white/[0.07] border-transparent text-white/85'
                  ].join(' ')}
                  style={isActive ? { borderColor: 'var(--mac-accent)' } : undefined}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="flex items-center -space-x-1 shrink-0" aria-hidden="true">
                      {(theme.swatches || []).slice(0, 3).map((hex, idx) => (
                        <span
                          key={`${theme.id}-sw-${idx}`}
                          className="w-3.5 h-3.5 rounded-full border border-white/35 shadow-sm"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-[12px] font-semibold truncate text-white/95">
                        {theme.name}
                      </span>
                      {theme.description && (
                        <span className="text-[10.5px] text-white/55 leading-snug truncate khmer-safe">
                          {theme.description}
                        </span>
                      )}
                    </div>
                  </div>
                  {isActive && (
                    <Check
                      className="w-4 h-4 shrink-0"
                      style={{ color: 'var(--mac-accent-soft)' }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
