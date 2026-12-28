import React, { useMemo, useRef, useState } from 'react';
import {
  ZoomIn,
  ZoomOut,
  Film,
  Music,
  Captions,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Scissors,
  Volume2,
  VolumeX,
  Plus,
  Eye,
  EyeOff
} from 'lucide-react';
import { formatDuration } from '../../utils/studioUtils';

function formatPreciseTime(sec) {
  const safe = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export default function MultiTimeline({
  video,
  project,
  currentVideoTime,
  selectedOverlay,
  onSeekVideo,
  onUpdateSubtitleCue,
  onSplitSubtitleAtPlayhead,
  onAddSubtitleCue,
  onSelectOverlay,
  onToggleSeparatedAudio,
  onToggleDubbedAudio,
  onToggleTrackVisibility
}) {
  const scrollContainerRef = useRef(null);
  const [pxPerSec, setPxPerSec] = useState(44);
  const [collapsed, setCollapsed] = useState(false);
  const [timelineHeight, setTimelineHeight] = useState(() =>
    typeof window !== 'undefined' && window.innerHeight < 830 ? 172 : 206
  );

  const introEnabled = Boolean(project.introThumb?.enabled && project.introThumb?.mediaUrl);
  const introDur = introEnabled ? Math.max(0.05, Number(project.introThumb?.duration) || 0.25) : 0;
  const videoDur = Math.max(0, Number(video?.duration) || 0);
  const maxCueEnd = (project.subtitles || []).reduce((acc, c) => Math.max(acc, Number(c.end) || 0), 0);
  const totalMainDur = Math.max(12, videoDur, maxCueEnd + 2);
  const totalTimelineDur = introDur + totalMainDur;
  const trackWidthPx = Math.max(1150, Math.ceil(totalTimelineDur * pxPerSec));

  const displayTime = introDur + Math.max(0, Number(currentVideoTime) || 0);
  const playheadLeftPx = displayTime * pxPerSec;

  const ticks = useMemo(() => {
    const stepSec = pxPerSec >= 70 ? 1 : pxPerSec >= 35 ? 2 : 5;
    const maxSec = Math.max(Math.ceil(totalTimelineDur), Math.ceil(trackWidthPx / pxPerSec));
    const arr = [];
    for (let t = 0; t <= maxSec; t += stepSec) {
      arr.push(t);
    }
    return arr;
  }, [totalTimelineDur, trackWidthPx, pxPerSec]);

  const scrubAtClientX = (clientX) => {
    if (!video || !scrollContainerRef.current) return;
    const rect = scrollContainerRef.current.getBoundingClientRect();
    const xInTrack = clientX - rect.left + scrollContainerRef.current.scrollLeft;
    const clickedDisplaySec = Math.max(0, Math.min(totalTimelineDur, xInTrack / pxPerSec));
    const targetVideoSec = Math.max(0, clickedDisplaySec - introDur);
    onSeekVideo?.(targetVideoSec);
  };

  const startPlayheadScrub = (e) => {
    if (e.button !== 0 || !video) return;
    e.preventDefault();
    scrubAtClientX(e.clientX);
    const onMove = (mv) => scrubAtClientX(mv.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startCueInteraction = (e, cue, mode) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const origStart = Number(cue.start) || 0;
    const origEnd = Math.max(origStart + 0.2, Number(cue.end) || origStart + 1.5);
    const dur = origEnd - origStart;

    const onMove = (mv) => {
      const dxSec = (mv.clientX - startX) / pxPerSec;
      if (mode === 'move') {
        const nextStart = Math.max(0, Math.min(totalMainDur - dur, origStart + dxSec));
        onUpdateSubtitleCue?.(cue.id, {
          start: Number(nextStart.toFixed(2)),
          end: Number((nextStart + dur).toFixed(2))
        });
      } else if (mode === 'left') {
        const nextStart = Math.max(0, Math.min(origEnd - 0.2, origStart + dxSec));
        onUpdateSubtitleCue?.(cue.id, { start: Number(nextStart.toFixed(2)) });
      } else if (mode === 'right') {
        const nextEnd = Math.max(origStart + 0.2, Math.min(totalMainDur, origEnd + dxSec));
        onUpdateSubtitleCue?.(cue.id, { end: Number(nextEnd.toFixed(2)) });
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startVerticalResize = (e) => {
    if (e.button !== 0 || collapsed) return;
    e.preventDefault();
    const startY = e.clientY;
    const startH = timelineHeight;
    const onMove = (mv) => {
      const next = Math.max(140, Math.min(320, startH + (startY - mv.clientY)));
      setTimelineHeight(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const overlayBlocks = useMemo(() => {
    const items = [];
    (project.blurBoxes || []).forEach((b, i) => {
      items.push({ id: b.id, type: 'blur', label: `Blur #${i + 1} (${b.intensity ?? 14}px)`, cls: 'bg-sky-500/25 border-sky-400/60 text-sky-200' });
    });
    (project.textOverlays || []).forEach((t, i) => {
      items.push({ id: t.id, type: 'text', label: `T: ${t.text || `Text #${i + 1}`}`, cls: 'bg-amber-500/25 border-amber-400/60 text-amber-200' });
    });
    (project.mediaOverlays || []).forEach((m, i) => {
      items.push({ id: m.id, type: 'media', label: `Logo: ${m.name || `#${i + 1}`}`, cls: 'bg-purple-500/25 border-purple-400/60 text-purple-200' });
    });
    return items;
  }, [project.blurBoxes, project.textOverlays, project.mediaOverlays]);

  const hasSeparated = Boolean(project.separatedAudioUrl);
  const hasDubbed = Boolean(project.dubbedAudioUrl);
  const trackVis = project.trackVisibility || {};
  const showVideo = trackVis.video !== false;
  const showAudio = trackVis.audio !== false;
  const showSubtitles = trackVis.subtitles !== false;
  const showOverlay = trackVis.overlay !== false;

  const renderEyeBtn = (trackKey, visible, label) => (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggleTrackVisibility?.(trackKey);
      }}
      title={visible ? `បិទភ្នែក ${label} (Hide)` : `បើកភ្នែក ${label} (Show)`}
      className={[
        'p-0.5 rounded transition shrink-0',
        visible
          ? 'text-slate-400 hover:text-white hover:bg-slate-800/80'
          : 'text-rose-400 bg-rose-500/15 hover:bg-rose-500/25'
      ].join(' ')}
    >
      {visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
    </button>
  );

  return (
    <section
      style={collapsed ? undefined : { height: timelineHeight }}
      className={[
        'v30-enter-d2 shrink-0 w-full rounded-[18px] mac-panel flex flex-col overflow-hidden select-none',
        collapsed ? 'h-[38px]' : ''
      ].join(' ')}
    >
      {/* Top Vertical Resize Strip */}
      {!collapsed && (
        <div
          onPointerDown={startVerticalResize}
          title="Drag to resize Multi-Timeline height"
          className="h-1 w-full cursor-ns-resize bg-transparent hover:bg-[#0A84FF]/45 transition shrink-0"
        />
      )}

      {/* Multi-Timeline Header */}
      <div className="shrink-0 h-[34px] px-3 mac-toolbar flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#64D2FF] whitespace-nowrap">
            <Film className="w-3.5 h-3.5 shrink-0" />
            <span>Multi-Timeline</span>
          </span>

          <span className="font-mono text-[11.5px] text-[#f5f5f7] bg-black/40 border border-white/[0.10] rounded-md px-2 py-0.5 tabular-nums whitespace-nowrap">
            {formatPreciseTime(displayTime)} / {formatDuration(introDur + videoDur)}
          </span>

          {video && (
            <div className="hidden sm:flex items-center gap-1.5">
              <button
                type="button"
                onClick={onAddSubtitleCue}
                title="Add Subtitle Block at Playhead"
                className="inline-flex items-center gap-1 rounded-md bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.10] px-2 py-0.5 text-[11px] font-medium text-[#7be897] transition whitespace-nowrap"
              >
                <Plus className="w-3 h-3" />
                <span>Sub Cue</span>
              </button>
              <button
                type="button"
                onClick={onSplitSubtitleAtPlayhead}
                title="Split active subtitle at Playhead"
                className="inline-flex items-center gap-1 rounded-md bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.10] px-2 py-0.5 text-[11px] font-medium text-[#ffd18a] transition whitespace-nowrap"
              >
                <Scissors className="w-3 h-3" />
                <span>Split</span>
              </button>
            </div>
          )}
        </div>

        {/* Zoom & Collapse Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setPxPerSec((z) => Math.max(16, z - 10))}
            title="Zoom Out"
            className="p-1 rounded-md hover:bg-white/[0.10] text-white/70 transition"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <input
            type="range"
            min="16"
            max="120"
            step="2"
            value={pxPerSec}
            onChange={(e) => setPxPerSec(Number(e.target.value))}
            title="Timeline Zoom"
            className="studio-range w-20"
          />
          <button
            type="button"
            onClick={() => setPxPerSec((z) => Math.min(120, z + 10))}
            title="Zoom In"
            className="p-1 rounded-md hover:bg-white/[0.10] text-white/70 transition"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((p) => !p)}
            title={collapsed ? 'Expand Multi-Timeline' : 'Collapse Multi-Timeline'}
            className="ml-1 inline-flex items-center gap-1 rounded-md border border-white/[0.11] bg-white/[0.07] hover:bg-white/[0.13] px-2 py-0.5 text-[11px] text-white/75 transition"
          >
            {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Multi-Track Body */}
      {!collapsed && (
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Fixed Left Track Headers */}
          <div className="w-[168px] shrink-0 border-r border-white/[0.10] bg-white/[0.03] backdrop-blur-xl flex flex-col">
            <div className="h-5 px-2.5 border-b border-white/[0.08] flex items-center text-[10px] font-semibold uppercase tracking-wider text-white/40">
              Tracks
            </div>

            <div className="flex-1 min-h-0 flex flex-col divide-y divide-white/[0.06]">
              {/* V1 Video Track */}
              <div
                className={[
                  'flex-1 min-h-[26px] px-2 flex items-center justify-between gap-1 text-[11.5px] font-medium text-sky-300 transition-opacity',
                  !showVideo ? 'opacity-45' : ''
                ].join(' ')}
              >
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  {renderEyeBtn('video', showVideo, 'V1 Video')}
                  <Film className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">V1 Video</span>
                </span>
                {introEnabled && (
                  <span className="rounded bg-violet-500/25 px-1 text-[9.5px] text-violet-200 shrink-0">
                    +{introDur}s
                  </span>
                )}
              </div>

              {/* A1 Audio / htdemucs_6s / Khmer Dub Track */}
              <div
                className={[
                  'flex-1 min-h-[26px] px-2 flex items-center justify-between gap-1 text-[11.5px] font-medium text-teal-300 transition-opacity',
                  !showAudio ? 'opacity-45' : ''
                ].join(' ')}
              >
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  {renderEyeBtn('audio', showAudio, 'A1 Audio')}
                  <Music className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">A1 Audio</span>
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {hasDubbed && (
                    <button
                      type="button"
                      onClick={onToggleDubbedAudio}
                      title="Toggle Khmer TTS Dub Voice"
                      className={[
                        'rounded px-1.5 py-0.2 text-[9.5px] font-semibold border transition',
                        project.useDubbedAudio
                          ? 'bg-violet-500/25 border-violet-400/55 text-violet-200'
                          : 'bg-slate-800 border-slate-600 text-slate-300'
                      ].join(' ')}
                    >
                      Dub
                    </button>
                  )}
                  {hasSeparated && (
                    <button
                      type="button"
                      onClick={onToggleSeparatedAudio}
                      title="Toggle htdemucs_6s No-Vocals vs Original"
                      className={[
                        'rounded px-1.5 py-0.2 text-[9.5px] font-semibold border transition',
                        !project.useDubbedAudio && project.useSeparatedAudio
                          ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                          : 'bg-slate-800 border-slate-600 text-slate-300'
                      ].join(' ')}
                    >
                      {project.useSeparatedAudio ? '6s' : 'Orig'}
                    </button>
                  )}
                </div>
              </div>

              {/* T1 Subtitle Track */}
              <div
                className={[
                  'flex-1 min-h-[26px] px-2 flex items-center justify-between gap-1 text-[11.5px] font-medium text-amber-300 transition-opacity',
                  !showSubtitles ? 'opacity-45' : ''
                ].join(' ')}
              >
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  {renderEyeBtn('subtitles', showSubtitles, 'T1 Sub (.srt)')}
                  <Captions className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">T1 Sub (.srt)</span>
                </span>
                <span className="text-[10px] font-mono text-slate-400 shrink-0">
                  {(project.subtitles || []).length}
                </span>
              </div>

              {/* FX Overlay Track */}
              <div
                className={[
                  'flex-1 min-h-[26px] px-2 flex items-center justify-between gap-1 text-[11.5px] font-medium text-fuchsia-300 transition-opacity',
                  !showOverlay ? 'opacity-45' : ''
                ].join(' ')}
              >
                <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                  {renderEyeBtn('overlay', showOverlay, 'FX Overlay')}
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">FX Overlay</span>
                </span>
                <span className="text-[10px] font-mono text-slate-400 shrink-0">
                  {overlayBlocks.length}
                </span>
              </div>
            </div>
          </div>

          {/* Scrollable Timeline Canvas */}
          <div
            ref={scrollContainerRef}
            className="flex-1 min-w-0 min-h-0 overflow-x-auto overflow-y-hidden relative bg-black/25"
          >
            <div style={{ width: trackWidthPx, minWidth: '100%' }} className="h-full flex flex-col relative">
              {/* Time Ruler */}
              <div
                onPointerDown={startPlayheadScrub}
                className="h-5 shrink-0 border-b border-white/[0.10] bg-white/[0.04] backdrop-blur-md relative cursor-pointer"
              >
                {ticks.map((t) => (
                  <div
                    key={t}
                    style={{ left: t * pxPerSec }}
                    className="absolute top-0 bottom-0 border-l border-white/[0.12] pl-1 flex items-center text-[10px] font-mono text-white/45"
                  >
                    {formatDuration(t)}
                  </div>
                ))}
              </div>

              {/* Track Lanes */}
              <div className="flex-1 min-h-0 flex flex-col divide-y divide-white/[0.06] relative">
                {/* V1 Lane: Intro Thumb + Video Clip */}
                <div
                  onPointerDown={startPlayheadScrub}
                  className={`flex-1 min-h-[26px] relative transition-opacity ${!showVideo ? 'opacity-30' : ''}`}
                >
                  {video && introEnabled && (
                    <div
                      style={{ left: 0, width: Math.max(10, introDur * pxPerSec) }}
                      title={`Intro Thumbnail (${introDur.toFixed(2)}s)`}
                      className="absolute top-1 bottom-1 rounded bg-violet-500/35 border border-violet-400/70 px-1 flex items-center text-[10px] font-semibold text-violet-100 truncate"
                    >
                      Intro
                    </div>
                  )}
                  {video && (
                    <div
                      style={{
                        left: introDur * pxPerSec,
                        width: Math.max(24, (videoDur || 5) * pxPerSec)
                      }}
                      className="absolute top-1 bottom-1 rounded-md bg-gradient-to-r from-[#0A84FF]/35 to-[#60A5FA]/22 border border-[#0A84FF]/55 px-2 flex items-center justify-between text-[11px] font-medium text-white/95 overflow-hidden"
                    >
                      <span className="truncate">{video.name}</span>
                      <span className="font-mono text-[10px] text-[#64D2FF] shrink-0 ml-2">
                        {project.aspectRatio} • {formatDuration(videoDur)}
                      </span>
                    </div>
                  )}
                </div>

                {/* A1 Lane: Audio / htdemucs_6s */}
                <div
                  onPointerDown={startPlayheadScrub}
                  className={`flex-1 min-h-[26px] relative transition-opacity ${!showAudio ? 'opacity-30' : ''}`}
                >
                  {video && (
                    <div
                      style={{
                        left: introDur * pxPerSec,
                        width: Math.max(24, (videoDur || 5) * pxPerSec)
                      }}
                      className={[
                        'absolute top-1 bottom-1 rounded-md border px-2 flex items-center justify-between text-[11px] font-medium overflow-hidden',
                        hasDubbed && project.useDubbedAudio
                          ? 'bg-violet-600/30 border-violet-400/60 text-violet-100'
                          : hasSeparated && project.useSeparatedAudio
                            ? 'bg-emerald-600/30 border-emerald-400/60 text-emerald-100'
                            : 'bg-teal-700/30 border-teal-500/45 text-teal-100'
                      ].join(' ')}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        {hasDubbed && project.useDubbedAudio ? (
                          <>
                            <Volume2 className="w-3 h-3 text-violet-300 shrink-0" />
                            <span>Khmer AI Dub Voice ({hasSeparated ? '+ BGM 6s' : '+ Ducked BG'})</span>
                          </>
                        ) : hasSeparated && project.useSeparatedAudio ? (
                          <>
                            <VolumeX className="w-3 h-3 text-emerald-300 shrink-0" />
                            <span>htdemucs_6s (No Vocals: Drums, Bass, Guitar, Piano, Strings)</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3 h-3 text-teal-300 shrink-0" />
                            <span>Original Audio Track</span>
                          </>
                        )}
                      </span>
                    </div>
                  )}
                </div>

                {/* T1 Lane: Draggable & Resizable Subtitle Cues */}
                <div className={`flex-1 min-h-[26px] relative transition-opacity ${!showSubtitles ? 'opacity-30' : ''}`}>
                  {(project.subtitles || []).map((cue) => {
                    const s = Math.max(0, Number(cue.start) || 0);
                    const e = Math.max(s + 0.2, Number(cue.end) || s + 1.5);
                    const leftPx = (introDur + s) * pxPerSec;
                    const widthPx = Math.max(18, (e - s) * pxPerSec);
                    const isActive =
                      currentVideoTime >= s && currentVideoTime <= e;

                    return (
                      <div
                        key={cue.id}
                        onPointerDown={(ev) => startCueInteraction(ev, cue, 'move')}
                        onDoubleClick={() => onSeekVideo?.(s)}
                        style={{ left: leftPx, width: widthPx }}
                        title={`${s.toFixed(2)}s → ${e.toFixed(2)}s\n${cue.kmText || cue.text}`}
                        className={[
                          'group absolute top-1 bottom-1 rounded-md border px-1.5 flex items-center cursor-grab active:cursor-grabbing overflow-hidden text-[11px] khmer-safe',
                          isActive
                            ? 'bg-amber-500/40 border-amber-300 text-white shadow-[0_0_10px_rgba(245,158,11,0.4)]'
                            : 'bg-amber-600/25 border-amber-500/50 text-amber-100 hover:border-amber-300'
                        ].join(' ')}
                      >
                        {/* Left Edge Resize Handle */}
                        <div
                          onPointerDown={(ev) => startCueInteraction(ev, cue, 'left')}
                          className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/40"
                        />
                        <span className="truncate pointer-events-none px-0.5">
                          {cue.kmText?.trim() || cue.text}
                        </span>
                        {/* Right Edge Resize Handle */}
                        <div
                          onPointerDown={(ev) => startCueInteraction(ev, cue, 'right')}
                          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/40"
                        />
                      </div>
                    );
                  })}
                </div>

                {/* FX Lane: Blur, Text, Media Overlays */}
                <div className={`flex-1 min-h-[26px] relative transition-opacity ${!showOverlay ? 'opacity-30' : ''}`}>
                  {video && overlayBlocks.length > 0 && (
                    <div
                      style={{
                        left: introDur * pxPerSec,
                        width: Math.max(40, (videoDur || 5) * pxPerSec)
                      }}
                      className="absolute top-1 bottom-1 flex items-center gap-1 overflow-hidden px-0.5"
                    >
                      {overlayBlocks.map((ov) => {
                        const isSel =
                          selectedOverlay?.type === ov.type && selectedOverlay?.id === ov.id;
                        return (
                          <button
                            key={ov.id}
                            type="button"
                            onClick={() => onSelectOverlay?.({ type: ov.type, id: ov.id })}
                            className={[
                              'h-full rounded border px-2 text-[10.5px] font-medium truncate max-w-[160px] transition',
                              ov.cls,
                              isSel ? 'ring-1 ring-white' : ''
                            ].join(' ')}
                          >
                            {ov.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Global Vertical Playhead Cursor */}
              {video && (
                <div
                  style={{ left: playheadLeftPx }}
                  className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-[#22d3ee] shadow-[0_0_12px_rgba(34,211,238,0.92)] z-30"
                >
                  <div className="w-2.5 h-2.5 -ml-[4px] bg-[#22d3ee] rotate-45 rounded-[2px] border border-white/60 shadow-[0_0_10px_rgba(34,211,238,0.9)]" />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
