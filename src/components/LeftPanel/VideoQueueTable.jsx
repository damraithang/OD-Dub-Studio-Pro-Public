import React, { memo, useEffect, useRef, useState } from 'react';
import { Film, Play, Square, X, UploadCloud } from 'lucide-react';
import { formatDuration, formatFileSize } from '../../utils/studioUtils';

const STAGE_COLUMNS = [
  { key: 'separate', label: '% Separate', title: '% Separate Audio' },
  { key: 'transcribe', label: '% Transcribe', title: '% Transcribe (ASR)' },
  { key: 'gender', label: '% Gender', title: '% Speaker Gender' },
  { key: 'translate', label: '% Translate', title: '% Translate (CN -> KM)' },
  { key: 'speech', label: '% Speech', title: '% Khmer Speech (TTS)' },
  { key: 'export', label: '% Export', title: '% Export Video' }
];

const TOTAL_COLUMNS = 4 + STAGE_COLUMNS.length + 2;
const ROW_HEIGHT = 56;
const OVERSCAN = 8;

const STATUS_META = {
  processing: {
    label: 'Processing',
    pillCls: 'bg-[#0A84FF]/20 border-[#0A84FF]/55 text-[#d8ecff] shadow-[0_0_14px_rgba(10,132,255,0.28)]',
    dotCls: 'bg-[#64D2FF] animate-pulse shadow-[0_0_8px_rgba(100,210,255,0.9)]'
  },
  successful: {
    label: 'Done',
    pillCls: 'bg-[#30D158]/18 border-[#30D158]/50 text-[#c9ffd7] shadow-[0_0_12px_rgba(48,209,88,0.22)]',
    dotCls: 'bg-[#30D158] shadow-[0_0_6px_rgba(48,209,88,0.85)]'
  },
  error: {
    label: 'Error',
    pillCls: 'bg-[#FF453A]/18 border-[#FF453A]/50 text-[#ffc9c5] shadow-[0_0_10px_rgba(255,69,58,0.22)]',
    dotCls: 'bg-[#FF453A]'
  },
  queued: {
    label: 'Ready',
    pillCls: 'bg-white/[0.08] border-white/[0.15] text-white/85',
    dotCls: 'bg-[#FF9F0A] shadow-[0_0_6px_rgba(255,159,10,0.65)]'
  }
};

function getExtBadge(video) {
  if (video?.ext) return String(video.ext).toUpperCase();
  const name = String(video?.name || video?.filePath || '');
  const dot = name.lastIndexOf('.');
  if (dot !== -1 && dot < name.length - 1) {
    return name.slice(dot + 1).toUpperCase();
  }
  return 'MP4';
}

const VideoQueueRow = memo(function VideoQueueRow({
  video: v,
  isSelected,
  onSelectVideo,
  onOpenScript,
  onRunVideo,
  onCancelVideo,
  onRemoveVideo
}) {
  const isProcessing = v.status === 'processing';
  const statusInfo = STATUS_META[v.status] || STATUS_META.queued;
  const extBadge = getExtBadge(v);
  const width = v.width || 1280;
  const height = v.height || 720;
  const fps = Math.round(Number(v.fps) || 30);

  return (
    <tr
      onClick={() => onSelectVideo?.(v.id)}
      onDoubleClick={() => {
        onSelectVideo?.(v.id);
        onOpenScript?.();
      }}
      title="ចុចដើម្បី Preview • Double-click ដើម្បីកែ Script"
      className={[
        'h-[56px] cursor-pointer transition-all duration-200',
        isProcessing
          ? 'bg-gradient-to-r from-[#0A84FF]/18 via-[#0A84FF]/10 to-white/[0.04] border-y border-[#0A84FF]/45 shadow-[inset_0_0_20px_rgba(10,132,255,0.10)]'
          : isSelected
            ? 'bg-gradient-to-r from-white/[0.12] via-white/[0.07] to-[#0A84FF]/[0.08] border-y border-white/[0.22]'
            : 'hover:bg-white/[0.06]'
      ].join(' ')}
    >
      {/* Thumbnail */}
      <td className="py-1.5 pl-2.5 pr-1.5 align-middle">
        <div className="relative w-[54px] h-[34px] rounded-md overflow-hidden bg-[#121215] border border-white/[0.12] flex items-center justify-center shrink-0">
          {v.thumbnail ? (
            <img
              src={v.thumbnail}
              alt={v.name}
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover"
              draggable={false}
            />
          ) : (
            <Film className="w-4 h-4 text-white/35" />
          )}
          <span className="absolute bottom-0.5 right-0.5 rounded-[3px] bg-[#FF9F0A] px-1 py-[1px] text-[7.5px] font-extrabold uppercase leading-none text-black shadow">
            {extBadge}
          </span>
        </div>
      </td>

      {/* Video Name + Folder / Resolution / FPS */}
      <td className="py-1.5 px-1.5 align-middle max-w-[175px]">
        <div className="text-[12px] font-semibold text-[#f5f5f7] truncate" title={v.name}>
          {v.name}
        </div>
        <div
          className="text-[10.5px] font-mono text-white/55 truncate mt-0.5"
          title={v.relativeFolder ? `Folder: ${v.relativeFolder}` : undefined}
        >
          {v.relativeFolder ? `📁 ${v.relativeFolder} • ` : ''}
          {width}×{height} • {fps}fps
        </div>
      </td>

      {/* File Size */}
      <td className="py-1.5 px-1.5 align-middle text-[11.5px] font-medium text-white/85 whitespace-nowrap">
        {formatFileSize(v.size)}
      </td>

      {/* Duration */}
      <td className="py-1.5 px-1.5 align-middle text-[11.5px] font-mono font-semibold text-[#64D2FF] whitespace-nowrap">
        {formatDuration(v.duration)}
      </td>

      {/* 6-Stage Progress Columns */}
      {STAGE_COLUMNS.map((stage) => {
        const pct = Math.max(0, Math.min(100, Math.round(Number(v.progress?.[stage.key]) || 0)));
        const isStageActive = pct > 0 && pct < 100;
        const barColor =
          pct >= 100 && stage.key === 'export'
            ? 'bg-gradient-to-r from-[#30D158] to-emerald-400 shadow-[0_0_10px_rgba(48,209,88,0.55)]'
            : pct >= 100
              ? 'bg-gradient-to-r from-[#FF9F0A] to-amber-400 shadow-[0_0_8px_rgba(255,159,10,0.45)]'
              : isStageActive
                ? 'v30-progress-active bg-gradient-to-r from-[#0A84FF] via-[#60A5FA] to-[#0A84FF] shadow-[0_0_10px_rgba(10,132,255,0.65)]'
                : 'bg-transparent';
        return (
          <td key={stage.key} className="py-1.5 px-1.5 align-middle">
            <div className="text-[11px] font-mono font-semibold text-[#f5f5f7] leading-none mb-1.5">
              {pct}%
            </div>
            <div
              className={[
                'w-full h-[4px] rounded-full overflow-hidden',
                isProcessing ? 'bg-[#0A84FF]/22' : 'bg-white/[0.11]'
              ].join(' ')}
            >
              <div
                className={`h-full rounded-full transition-[width] duration-300 ease-out ${barColor}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </td>
        );
      })}

      {/* Status Pill */}
      <td className="py-1.5 px-1.5 align-middle whitespace-nowrap">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusInfo.pillCls}`}
        >
          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusInfo.dotCls}`} />
          <span>{statusInfo.label}</span>
        </span>
      </td>

      {/* Actions */}
      <td className="py-1.5 pl-1.5 pr-2.5 align-middle whitespace-nowrap">
        <div className="flex items-center gap-1.5">
          {isProcessing ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCancelVideo?.(v.id);
              }}
              title="បញ្ឈប់ដំណើរការ"
              className="inline-flex items-center gap-1 rounded-md bg-[#FF453A]/20 hover:bg-[#FF453A]/35 border border-[#FF453A]/55 px-2.5 py-1 text-[11.5px] font-semibold text-[#ff9f99] transition whitespace-nowrap"
            >
              <Square className="w-3 h-3 fill-current shrink-0" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRunVideo?.(v.id);
              }}
              title="ដំណើរការ Full 6-Stage AI Dubbing"
              className="mac-btn-primary inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11.5px] font-semibold transition whitespace-nowrap"
            >
              <Play className="w-3 h-3 fill-current shrink-0" />
              <span>Run</span>
            </button>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemoveVideo?.(v.id);
            }}
            title="លុបវីដេអូ"
            className="w-6 h-6 rounded-md bg-white/[0.07] hover:bg-[#FF453A]/25 border border-white/[0.11] hover:border-[#FF453A]/50 text-white/65 hover:text-[#ff9f99] inline-flex items-center justify-center transition shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </td>
    </tr>
  );
});

const VideoQueueTable = memo(function VideoQueueTable({
  videos,
  selectedVideoId,
  onSelectVideo,
  onOpenScript,
  onRunVideo,
  onCancelVideo,
  onRemoveVideo
}) {
  const scrollRef = useRef(null);
  const rafRef = useRef(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(560);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    setViewportH(el.clientHeight || 560);
    const ro = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect?.height;
      if (h > 0) setViewportH(h);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (videos.length === 0) {
      setScrollTop(0);
    }
  }, [videos.length]);

  const handleScroll = (e) => {
    const nextTop = e.currentTarget.scrollTop;
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      setScrollTop(nextTop);
    });
  };

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const headerOffset = 36;
  const effectiveTop = Math.max(0, scrollTop - headerOffset);
  const startIdx = Math.max(0, Math.floor(effectiveTop / ROW_HEIGHT) - OVERSCAN);
  const endIdx = Math.min(videos.length, Math.ceil((effectiveTop + viewportH) / ROW_HEIGHT) + OVERSCAN);
  const visibleVideos = videos.slice(startIdx, endIdx);
  const topPadPx = startIdx * ROW_HEIGHT;
  const bottomPadPx = Math.max(0, (videos.length - endIdx) * ROW_HEIGHT);

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      className="flex-1 min-h-0 flex flex-col overflow-auto bg-black/20"
    >
      <table className="w-full min-w-[840px] border-collapse text-left">
        <thead className="sticky top-0 z-10 bg-[#1c1e24]/88 backdrop-blur-xl border-b border-white/[0.10] text-[11px] font-medium text-white/65 select-none">
          <tr>
            <th className="py-2.5 pl-2.5 pr-1.5 w-[66px] whitespace-nowrap">Thumbnail</th>
            <th className="py-2.5 px-1.5 min-w-[135px] whitespace-nowrap">Video Name</th>
            <th className="py-2.5 px-1.5 w-[66px] whitespace-nowrap">File Size</th>
            <th className="py-2.5 px-1.5 w-[56px] whitespace-nowrap">Duration</th>
            {STAGE_COLUMNS.map((col) => (
              <th
                key={col.key}
                title={col.title}
                className="py-2.5 px-1.5 w-[68px] max-w-[74px] whitespace-nowrap"
              >
                <span className="block truncate">{col.label}</span>
              </th>
            ))}
            <th className="py-2.5 px-1.5 w-[96px] whitespace-nowrap">Status</th>
            <th className="py-2.5 pl-1.5 pr-2.5 w-[88px] whitespace-nowrap">Actions</th>
          </tr>
        </thead>

        {videos.length > 0 && (
          <tbody className="divide-y divide-white/[0.06]">
            {topPadPx > 0 && (
              <tr aria-hidden="true">
                <td colSpan={TOTAL_COLUMNS} className="p-0 border-0">
                  <div style={{ height: topPadPx }} />
                </td>
              </tr>
            )}
            {visibleVideos.map((v) => (
              <VideoQueueRow
                key={v.id}
                video={v}
                isSelected={v.id === selectedVideoId}
                onSelectVideo={onSelectVideo}
                onOpenScript={onOpenScript}
                onRunVideo={onRunVideo}
                onCancelVideo={onCancelVideo}
                onRemoveVideo={onRemoveVideo}
              />
            ))}
            {bottomPadPx > 0 && (
              <tr aria-hidden="true">
                <td colSpan={TOTAL_COLUMNS} className="p-0 border-0">
                  <div style={{ height: bottomPadPx }} />
                </td>
              </tr>
            )}
          </tbody>
        )}
      </table>

      {videos.length === 0 && (
        <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center text-center px-6 py-8">
          <div className="v30-lift w-14 h-14 rounded-2xl bg-white/[0.08] border border-white/[0.16] flex items-center justify-center text-[#64D2FF] mb-3 shadow-[0_12px_30px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.22)]">
            <UploadCloud className="w-7 h-7" />
          </div>
          <p className="text-[14.5px] font-semibold text-[#f5f5f7] khmer-safe">
            អូសទាញវីដេអូចូលទីនេះ ដើម្បីបង្ហាញតារាងវីដេអូ (Queue)
          </p>
          <p className="text-[12.5px] text-white/50 mt-1.5 max-w-md khmer-safe">
            ចុចប៊ូតុង «ជ្រើសរើសវីដេអូ» ឬអូសទម្លាក់ឯកសារ/ថតវីដេអូចូល — បន្ទាប់មកចុច «Run» ឬ «Transcript / Translate»
          </p>
        </div>
      )}
    </div>
  );
});

export default VideoQueueTable;
