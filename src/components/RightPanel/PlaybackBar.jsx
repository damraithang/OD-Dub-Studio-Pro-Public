import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, SkipBack, SkipForward, ChevronDown, Smartphone, Maximize2, Minimize2 } from 'lucide-react';
import { ASPECT_RATIOS, formatAspectLabel } from '../../constants/studio';
import { formatDuration } from '../../utils/studioUtils';

export default function PlaybackBar({
  disabled,
  isPlaying,
  displayTime,
  displayTotal,
  introDuration,
  aspectRatio,
  selectedVideo,
  fitMode,
  isColorActive,
  hasColorEdits,
  isExpanded = false,
  onTogglePlay,
  onSeek,
  onPrevFrame,
  onNextFrame,
  onToggleColorDrawer,
  onChangeAspectRatio,
  onToggleFitMode,
  onToggleExpand
}) {
  const [ratioOpen, setRatioOpen] = useState(false);
  const ratioRef = useRef(null);

  useEffect(() => {
    if (!ratioOpen) return;
    const onOutside = (e) => {
      if (ratioRef.current && !ratioRef.current.contains(e.target)) {
        setRatioOpen(false);
      }
    };
    window.addEventListener('pointerdown', onOutside);
    return () => window.removeEventListener('pointerdown', onOutside);
  }, [ratioOpen]);

  const safeTotal = Math.max(0.1, displayTotal);
  const pct = Math.min(100, Math.max(0, (displayTime / safeTotal) * 100));
  const introPct = introDuration > 0 ? Math.min(100, (introDuration / safeTotal) * 100) : 0;

  return (
    <div className="shrink-0 relative z-30 border-t border-white/[0.10] bg-white/[0.03] backdrop-blur-2xl px-3 py-1.5 flex flex-col gap-1">
      {/* Row 1: 0:00  [====O----]  0:00 */}
      <div className="flex items-center gap-3">
        <span className="shrink-0 font-mono text-[11.5px] text-white/55 tabular-nums w-10 text-left">
          {formatDuration(displayTime)}
        </span>

        <div className="relative flex-1 flex items-center">
          {introPct > 0 && (
            <div
              style={{ width: `${Math.max(1.5, introPct)}%` }}
              title={`Intro Thumbnail: ${introDuration.toFixed(2)}s`}
              className="pointer-events-none absolute left-0 h-1 rounded-l-full bg-[#BF5AF2] z-10"
            />
          )}
          <input
            type="range"
            disabled={disabled}
            min={0}
            max={safeTotal}
            step={0.01}
            value={Math.min(displayTime, safeTotal)}
            onChange={(e) => onSeek(Number(e.target.value))}
            style={{
              background: `linear-gradient(to right, #0A84FF 0%, #60A5FA ${pct}%, rgba(255,255,255,0.16) ${pct}%, rgba(255,255,255,0.16) 100%)`
            }}
            className="studio-range w-full disabled:opacity-50"
          />
        </div>

        <span className="shrink-0 font-mono text-[11.5px] text-white/55 tabular-nums w-10 text-right">
          {formatDuration(displayTotal)}
        </span>
      </div>

      {/* Row 2: [o Color]  |<  ( Play )  >|  [ 9:16 v ]  [v] */}
      <div className="flex flex-wrap items-center justify-center gap-3">
        {/* Color Quick Button */}
        <button
          type="button"
          disabled={disabled}
          onClick={onToggleColorDrawer}
          title="Toggle Color Grading Panel"
          className={[
            'inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-medium transition whitespace-nowrap disabled:opacity-45',
            isColorActive
              ? 'text-[#7cc4ff] bg-[#0A84FF]/20 border border-[#0A84FF]/45'
              : 'text-[#e5e5ea] hover:bg-white/[0.08] border border-transparent'
          ].join(' ')}
        >
          <span
            className={[
              'w-3.5 h-3.5 rounded-full border-2 shrink-0',
              hasColorEdits
                ? 'border-[#BF5AF2] bg-gradient-to-tr from-[#0A84FF] to-[#FF375F]'
                : 'border-white/70'
            ].join(' ')}
          />
          <span>Color</span>
        </button>

        {/* Previous Frame */}
        <button
          type="button"
          disabled={disabled}
          onClick={onPrevFrame}
          title="Previous Frame"
          className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/[0.09] transition disabled:opacity-40 shrink-0"
        >
          <SkipBack className="w-4 h-4 fill-current" />
        </button>

        {/* Apple System Blue Play / Pause */}
        <button
          type="button"
          disabled={disabled}
          onClick={onTogglePlay}
          title={isPlaying ? 'Pause' : 'Play'}
          className="mac-btn-primary w-9 h-9 rounded-full flex items-center justify-center transition transform active:scale-95 disabled:opacity-45 disabled:shadow-none shrink-0"
        >
          {isPlaying ? (
            <Pause className="w-4 h-4 fill-current" />
          ) : (
            <Play className="w-4 h-4 fill-current ml-0.5" />
          )}
        </button>

        {/* Next Frame */}
        <button
          type="button"
          disabled={disabled}
          onClick={onNextFrame}
          title="Next Frame"
          className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/[0.09] transition disabled:opacity-40 shrink-0"
        >
          <SkipForward className="w-4 h-4 fill-current" />
        </button>

        {/* Aspect Ratio Dropdown */}
        <div ref={ratioRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setRatioOpen((prev) => !prev)}
            title="Switch Aspect Ratio (Original, 9:16, 16:9, 1:1, 4:5)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.11] bg-white/[0.07] hover:bg-white/[0.13] px-2.5 py-1 text-[12px] font-medium text-[#f5f5f7] transition whitespace-nowrap"
          >
            <Smartphone className="w-3.5 h-3.5 text-white/55 shrink-0" />
            <span>{formatAspectLabel(aspectRatio, selectedVideo)}</span>
            <ChevronDown className="w-3.5 h-3.5 text-white/55 shrink-0" />
          </button>

          {ratioOpen && (
            <div className="mac-popover absolute bottom-full mb-1.5 right-0 z-40 w-44 rounded-xl p-1 flex flex-col gap-0.5">
              {ASPECT_RATIOS.map((ar) => {
                const active = (aspectRatio || 'original') === ar.id;
                const resHint = ar.id === 'original' ? formatAspectLabel('original', selectedVideo) : ar.exportRes;
                return (
                  <button
                    key={ar.id}
                    type="button"
                    onClick={() => {
                      onChangeAspectRatio(ar.id);
                      setRatioOpen(false);
                    }}
                    className={[
                      'w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition',
                      active
                        ? 'bg-[#0A84FF] text-white'
                        : 'text-[#e5e5ea] hover:bg-white/[0.09] hover:text-white'
                    ].join(' ')}
                  >
                    <span>{ar.label}</span>
                    <span className={`text-[10.5px] font-mono ${active ? 'text-white/85' : 'text-white/45'}`}>{resHint}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Fit Mode Toggle (Contain / Cover) */}
        <button
          type="button"
          disabled={disabled}
          onClick={onToggleFitMode}
          title={`Fit Mode: ${fitMode === 'cover' ? 'Fill (Cover)' : 'Fit (Contain)'} — Click to toggle`}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] text-white/60 hover:text-white hover:bg-white/[0.08] transition disabled:opacity-40 whitespace-nowrap"
        >
          <span>{fitMode === 'cover' ? 'Fill' : 'Fit'}</span>
          <ChevronDown className="w-3 h-3" />
        </button>

        {/* Expand / Collapse Large Video Preview */}
        {onToggleExpand && (
          <button
            type="button"
            onClick={onToggleExpand}
            title={isExpanded ? 'បង្រួម Video Preview មកធម្មតា (Esc)' : 'ពង្រីក Video Preview ឲ្យធំ ងាយស្រួលមើល'}
            className={[
              'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11.5px] font-medium transition whitespace-nowrap khmer-safe',
              isExpanded
                ? 'bg-[#0A84FF]/22 border-[#0A84FF]/55 text-[#8acaff] shadow-[0_0_12px_rgba(10,132,255,0.28)]'
                : 'border-white/[0.11] bg-white/[0.07] hover:bg-white/[0.14] text-white/80 hover:text-white'
            ].join(' ')}
          >
            {isExpanded ? (
              <Minimize2 className="w-3.5 h-3.5 text-[#64D2FF] shrink-0" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5 text-[#64D2FF] shrink-0" />
            )}
            <span>{isExpanded ? 'បង្រួម' : 'ពង្រីក'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
