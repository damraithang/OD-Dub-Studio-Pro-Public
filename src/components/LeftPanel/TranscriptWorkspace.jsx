import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Video,
  FolderPlus,
  FileAudio,
  Trash2,
  Loader2,
  UploadCloud,
  Plus,
  Volume2,
  Music,
  WifiOff,
  Globe,
  ListVideo,
  FileText,
  Play,
  Square,
  Zap,
  Clock,
  Timer,
  Layers,
  Image as ImageIcon
} from 'lucide-react';
import { formatDuration, formatTimerDuration } from '../../utils/studioUtils';
import VideoQueueTable from './VideoQueueTable';

const BatchTimerBadge = memo(function BatchTimerBadge({ batchTimer }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const isRunning = Boolean(batchTimer?.status === 'running' && !batchTimer?.endedAt);

  useEffect(() => {
    if (!isRunning) return undefined;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(id);
  }, [isRunning, batchTimer?.startedAt]);

  const elapsedMs = batchTimer?.startedAt
    ? Math.max(0, (batchTimer.endedAt || nowMs) - batchTimer.startedAt)
    : 0;
  const formatted = formatTimerDuration(elapsedMs);
  const status = batchTimer?.status || 'idle';

  const toneClass =
    status === 'running'
      ? 'bg-[#0A84FF]/18 border-[#0A84FF]/50 text-[#d8ecff] shadow-[0_6px_18px_rgba(10,132,255,0.22),inset_0_1px_0_rgba(255,255,255,0.18)]'
      : status === 'done'
        ? 'bg-[#30D158]/16 border-[#30D158]/50 text-[#c9ffd7] shadow-[0_6px_18px_rgba(48,209,88,0.20),inset_0_1px_0_rgba(255,255,255,0.18)]'
        : status === 'stopped'
          ? 'bg-[#FF9F0A]/16 border-[#FF9F0A]/50 text-[#ffe4b8] shadow-[0_6px_16px_rgba(255,159,10,0.18)]'
          : status === 'error'
            ? 'bg-[#FF453A]/16 border-[#FF453A]/50 text-[#ffc9c5] shadow-[0_6px_16px_rgba(255,69,58,0.20)]'
            : 'bg-white/[0.075] border-white/[0.14] text-white/75';

  const iconClass =
    status === 'running'
      ? 'text-[#64D2FF] animate-pulse'
      : status === 'done'
        ? 'text-[#30D158]'
        : status === 'stopped'
          ? 'text-[#FF9F0A]'
          : status === 'error'
            ? 'text-[#FF453A]'
            : 'text-white/45';

  const prefix =
    status === 'done'
      ? 'រួច '
      : status === 'stopped' || status === 'error'
        ? 'ឈប់ '
        : '';

  const tooltip =
    status === 'done'
      ? `ចំណាយពេលបកប្រែរួច: ${formatted}`
      : status === 'running'
        ? `កំពុងដំណើរការ Auto ទាំងអស់: ${formatted}`
        : status === 'stopped' || status === 'error'
          ? `បានបញ្ឈប់នៅនាទី: ${formatted}`
          : 'នាទីរាប់ពេលចាប់ផ្តើម Auto ទាំងអស់ ហើយឈប់ពេលបកប្រែរួច';

  return (
    <span
      title={tooltip}
      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[11.5px] font-mono font-semibold tabular-nums whitespace-nowrap khmer-safe ${toneClass}`}
    >
      <Timer className={`w-3.5 h-3.5 shrink-0 ${iconClass}`} />
      <span>{`${prefix}${formatted}`}</span>
    </span>
  );
});

export default function TranscriptWorkspace({
  videos,
  totalVideoCount = 0,
  folderOptions = [],
  selectedFolderFilter = 'ALL',
  onChangeFolderFilter,
  selectedVideo,
  subtitles,
  currentVideoTime,
  asrModel,
  isOfflineMode = false,
  isIngesting,
  isTranscribing,
  isTranslating,
  isTranslatingRouter,
  isGeneratingVoice,
  isRemixingBgm,
  bgmVolume = 55,
  hasDubbedAudio,
  playingCueId,
  queueFocusTick = 0,
  isBatchRunning = false,
  isMerging = false,
  autoMergeAfterBatch = true,
  batchProgress = null,
  batchTimer = null,
  batchConcurrency = 4,
  onChangeBatchConcurrency,
  onToggleAutoMerge,
  onMergeVideos,
  onSelectVideos,
  onSelectFolder,
  onSelectVideo,
  onRemoveVideo,
  onRunVideo,
  onCancelVideo,
  onRunAll,
  onCancelAll,
  onDropPaths,
  onChangeAsrModel,
  onChangeBgmVolume,
  onToggleOfflineMode,
  onPreviewCueVoice,
  onExportDubAudio,
  onAddCue,
  onUpdateCue,
  onDeleteCue,
  onSeekVideo,
  onOpenImageTranslator,
  imageTranslatorState = null
}) {
  const [isDragging, setIsDragging] = useState(false);
  const [activeTab, setActiveTab] = useState('queue');

  useEffect(() => {
    if (queueFocusTick > 0 || videos.length === 0) {
      setActiveTab('queue');
    }
  }, [queueFocusTick, videos.length]);

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget)) return;
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;
    const paths = window.odApi?.getPathsFromFiles(files) || [];
    if (paths.length > 0) {
      onDropPaths?.(paths);
    }
  };

  const handleOpenScript = useCallback(() => setActiveTab('script'), []);
  const pendingCount = useMemo(
    () => videos.filter((v) => v.status !== 'successful' && v.status !== 'processing').length,
    [videos]
  );
  const mergeableCount = useMemo(
    () => videos.filter((v) => v.status === 'successful' && v.outputPath && v.outputPath !== v.mergedOutputPath).length,
    [videos]
  );
  const totalDurationSec = useMemo(
    () => videos.reduce((sum, v) => sum + (Number(v.duration) || 0), 0),
    [videos]
  );

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={[
        'relative flex-1 min-h-0 flex flex-col rounded-[18px] transition-all overflow-hidden',
        isDragging
          ? 'border border-[#FF9F0A] bg-[#FF9F0A]/10 shadow-[0_0_24px_rgba(255,159,10,0.22)]'
          : 'mac-panel'
      ].join(' ')}
    >
      {isDragging && (
        <div className="pointer-events-none absolute inset-2 z-30 rounded-xl border-2 border-dashed border-[#FF9F0A] bg-[#161618]/90 backdrop-blur-xl flex flex-col items-center justify-center gap-2">
          <UploadCloud className="w-10 h-10 text-[#FF9F0A] animate-bounce" />
          <p className="text-[14px] font-semibold text-[#ffd18a] khmer-safe">
            ទម្លាក់ឯកសារ ឬ ថតវីដេអូនៅទីនេះ (Drop Video / Folder)
          </p>
        </div>
      )}

      {/* Unified Top Action Toolbar: ជ្រើសរើសវីដេអូ + Model + Auto ទាំងអស់ + BGM */}
      <div className="shrink-0 mac-toolbar flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {/* Select Videos & Folder */}
          <button
            type="button"
            onClick={onSelectVideos}
            className="mac-btn-primary inline-flex items-center gap-1.5 rounded-xl font-semibold px-3 py-1.5 text-[12.5px] active:scale-[0.98] whitespace-nowrap khmer-safe"
          >
            <Video className="w-3.5 h-3.5 shrink-0" />
            <span>ជ្រើសរើសវីដេអូ</span>
          </button>

          <button
            type="button"
            onClick={onSelectFolder}
            title="ជ្រើសរើស 1 Folder ឬ ច្រើន Folder ព្រមគ្នា (Ctrl/Shift + Click)"
            className="v30-lift inline-flex items-center gap-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.14] hover:border-white/[0.26] px-2.5 py-1.5 text-[12px] font-medium text-[#f5f5f7] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] whitespace-nowrap khmer-safe"
          >
            <FolderPlus className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" />
            <span className="hidden xl:inline">ជ្រើសរើស Folder</span>
          </button>

          <div className="h-4 w-px bg-white/[0.12] mx-0.5 hidden sm:block" />

          {/* 1-Click Full Auto Pipeline + Concurrent Lane Selector */}
          <div className="inline-flex items-center gap-1">
            {isBatchRunning ? (
              <button
                type="button"
                onClick={onCancelAll}
                title={`បញ្ឈប់ការដំណើរការ Auto (${batchProgress?.completed || 0}/${batchProgress?.total || 1})`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF453A]/20 hover:bg-[#FF453A]/30 border border-[#FF453A]/55 px-3 py-1.5 text-[12px] font-bold text-[#ff9f99] shadow-[0_2px_10px_rgba(255,69,58,0.22)] transition whitespace-nowrap khmer-safe"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF453A] shrink-0" />
                <span>
                  Stop Auto ({batchProgress?.completed || 0}/{batchProgress?.total || 1} • រត់ {batchProgress?.active || 1})
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={videos.length === 0 || isIngesting || isTranscribing || isTranslating || isTranslatingRouter || isGeneratingVoice}
                onClick={onRunAll}
                title={`ចុចតែម្តង ដំណើរការ Transcript → Translate → សំឡេងខ្មែរ → Export ព្រមគ្នា ${batchConcurrency} វីដេអូបន្តបន្ទាប់រហូតដល់អស់`}
                className="mac-btn-green inline-flex items-center gap-1.5 rounded-xl font-bold px-3 py-1.5 text-[12px] active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap khmer-safe"
              >
                <Zap className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>
                  {pendingCount > 1 ? `Auto ទាំងអស់ (${pendingCount})` : 'Auto ទាំងអស់'}
                </span>
              </button>
            )}
            <select
              value={batchConcurrency}
              disabled={isBatchRunning}
              onChange={(e) => onChangeBatchConcurrency?.(Number(e.target.value))}
              title="ចំនួនវីដេអូដំណើរការក្នុងពេលតែមួយ (4, 7, 10, 14, 18 វីដេអូព្រមគ្នា)"
              className="rounded-xl bg-white/[0.075] hover:bg-white/[0.13] backdrop-blur-md border border-[#30D158]/40 hover:border-[#30D158]/65 px-2 py-1.5 text-[11.5px] font-semibold text-[#6ee7b7] focus:outline-none focus:border-[#30D158] disabled:opacity-50 cursor-pointer khmer-safe transition"
            >
              {[4, 7, 10, 14, 18].map((n) => (
                <option key={n} value={n}>
                  {`ដំណើរការ x${n}`}
                </option>
              ))}
            </select>
            <BatchTimerBadge batchTimer={batchTimer} />
          </div>

          {/* Background Music (BGM) Volume Control */}
          <div
            title="កម្រិតសំឡេង Background (0% = ស្ងាត់, ដកសំឡេងនិយាយដើមចេញស្វ័យប្រវត្តិ)"
            className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.07] backdrop-blur-md border border-white/[0.13] px-2.5 py-1 text-[11.5px] text-[#f5f5f7] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
          >
            <Music className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
            <span className="text-white/55 shrink-0">BGM</span>
            <input
              type="range"
              min={0}
              max={120}
              step={5}
              value={bgmVolume}
              disabled={isGeneratingVoice || isRemixingBgm}
              onChange={(e) => onChangeBgmVolume?.(Number(e.target.value), false)}
              onMouseUp={(e) => onChangeBgmVolume?.(Number(e.currentTarget.value), true)}
              onKeyUp={(e) => onChangeBgmVolume?.(Number(e.currentTarget.value), true)}
              onTouchEnd={(e) => onChangeBgmVolume?.(Number(e.currentTarget.value), true)}
              className="w-16 accent-[#30D158] cursor-pointer disabled:opacity-50"
            />
            <span className="font-mono text-[11px] text-[#5ee380] w-8 text-right shrink-0">
              {isRemixingBgm ? '...' : `${bgmVolume}%`}
            </span>
          </div>

          {/* 1-Click Auto-Merge Sequence & Cleanup Toggle */}
          <button
            type="button"
            disabled={isBatchRunning || isMerging}
            onClick={onToggleAutoMerge}
            title={
              autoMergeAfterBatch
                ? 'កំពុងបើក៖ បកប្រែរួច បញ្ចូលវីដេអូរួមគ្នាជា 1 វីដេអូតាមលំដាប់ ហើយលុបវីដេអូតូចៗចោល'
                : 'ចុចដើម្បីបើក៖ បញ្ចូលវីដេអូរួមគ្នាជា 1 វីដេអូក្រោយបកប្រែរួច'
            }
            className={[
              'v30-lift inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11.5px] font-medium whitespace-nowrap disabled:opacity-50 khmer-safe backdrop-blur-md',
              autoMergeAfterBatch
                ? 'bg-[#0A84FF]/20 border-[#0A84FF]/55 text-[#d8ecff] shadow-[0_6px_16px_rgba(10,132,255,0.20),inset_0_1px_0_rgba(255,255,255,0.18)]'
                : 'bg-white/[0.07] hover:bg-white/[0.13] border-white/[0.14] text-white/80'
            ].join(' ')}
          >
            <Layers className={autoMergeAfterBatch ? 'w-3.5 h-3.5 text-[#0A84FF] shrink-0' : 'w-3.5 h-3.5 text-white/50 shrink-0'} />
            <span>{autoMergeAfterBatch ? 'រួម 1 វីដេអូ: ON' : 'រួម 1 វីដេអូ'}</span>
          </button>

          {/* 1-Click Full Offline Mode Toggle */}
          <button
            type="button"
            onClick={onToggleOfflineMode}
            title={
              isOfflineMode
                ? 'កំពុងប្រើ Offline 100% (SenseVoice + NLLB-200 + MMS-TTS) — ចុចដើម្បីប្ដូរទៅ Auto Online'
                : 'ចុចដើម្បីបើក Mode Offline 100% (Transcript + Translate + សំឡេងខ្មែរ មិនបាច់អ៊ីនធឺណិត)'
            }
            className={[
              'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11.5px] font-medium transition whitespace-nowrap',
              isOfflineMode
                ? 'bg-[#30D158]/20 border-[#30D158]/55 text-[#7be897]'
                : 'bg-white/[0.06] hover:bg-white/[0.11] border-white/[0.10] text-white/75'
            ].join(' ')}
          >
            {isOfflineMode ? (
              <WifiOff className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
            ) : (
              <Globe className="w-3.5 h-3.5 text-[#64D2FF] shrink-0" />
            )}
            <span>{isOfflineMode ? 'Offline 100%' : 'Auto/Online'}</span>
          </button>

          {onOpenImageTranslator && (
            <button
              type="button"
              onClick={onOpenImageTranslator}
              title="បកប្រែរូបភាព Poster / Thumbnail ពីអក្សរដើមទៅអក្សរខ្មែរ"
              className="relative v30-lift inline-flex items-center gap-1.5 rounded-xl bg-[#BF5AF2]/16 hover:bg-[#BF5AF2]/26 border border-[#BF5AF2]/45 hover:border-[#BF5AF2]/65 px-2.5 py-1.5 text-[11.5px] font-semibold text-[#efd9ff] shadow-[0_6px_16px_rgba(191,90,242,0.18),inset_0_1px_0_rgba(255,255,255,0.16)] whitespace-nowrap khmer-safe"
            >
              {imageTranslatorState?.running ? (
                <Loader2 className="w-3.5 h-3.5 text-[#64D2FF] animate-spin shrink-0" />
              ) : (
                <ImageIcon className="w-3.5 h-3.5 text-[#d4a5ff] shrink-0" />
              )}
              <span>បកប្រែរូបភាព</span>
              {imageTranslatorState?.unreadDone && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#30D158] ring-2 ring-[#101218] animate-pulse" />
              )}
            </button>
          )}
        </div>

        {(selectedVideo || hasDubbedAudio) && (
          <div className="flex items-center gap-1.5 shrink-0">
            {selectedVideo && (
              <button
                type="button"
                onClick={() => {
                  onAddCue?.();
                  setActiveTab('script');
                }}
                title="Add Subtitle Line"
                className="inline-flex items-center gap-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.10] px-2.5 py-1.5 text-[12px] font-medium text-[#f5f5f7] transition whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 text-[#30D158]" />
                <span>Line</span>
              </button>
            )}

            {hasDubbedAudio && (
              <button
                type="button"
                onClick={onExportDubAudio}
                title="Save Generated Khmer Dub Audio (.mp3 / .wav)"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#BF5AF2]/15 hover:bg-[#BF5AF2]/25 border border-[#BF5AF2]/45 px-2.5 py-1.5 text-[12px] font-medium text-[#e4b8ff] transition whitespace-nowrap"
              >
                <Volume2 className="w-3.5 h-3.5 text-[#BF5AF2] shrink-0" />
                <span>.MP3</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* macOS Segmented Control Tabs Bar */}
      {(videos.length > 0 || totalVideoCount > 0) && (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-white/[0.10] bg-white/[0.025] backdrop-blur-xl">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="mac-segmented">
              <button
                type="button"
                onClick={() => setActiveTab('queue')}
                className={[
                  'mac-segmented-btn inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap khmer-safe',
                  activeTab === 'queue'
                    ? 'mac-segmented-btn-active'
                    : 'text-white/65 hover:text-white'
                ].join(' ')}
              >
                <ListVideo className={`w-3.5 h-3.5 shrink-0 ${activeTab === 'queue' ? 'text-[#0A84FF]' : 'text-white/50'}`} />
                <span>តារាងវីដេអូ</span>
                <span className="rounded-full bg-white/[0.10] px-1.5 py-0 text-[10px] font-mono text-white/85">
                  {videos.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('script')}
                className={[
                  'mac-segmented-btn inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap khmer-safe',
                  activeTab === 'script'
                    ? 'mac-segmented-btn-active'
                    : 'text-white/65 hover:text-white'
                ].join(' ')}
              >
                <FileText className={`w-3.5 h-3.5 shrink-0 ${activeTab === 'script' ? 'text-[#FF9F0A]' : 'text-white/50'}`} />
                <span>Script &amp; បកប្រែ</span>
                <span className="rounded-full bg-white/[0.10] px-1.5 py-0 text-[10px] font-mono text-white/85">
                  {subtitles.length}
                </span>
              </button>
            </div>

            <span
              title={`រយៈពេលវីដេអូសរុបទាំង ${videos.length} វីដេអូ`}
              className="inline-flex items-center gap-1 rounded-full bg-white/[0.075] border border-white/[0.14] px-2.5 py-0.5 text-[11.5px] font-medium text-white/90 whitespace-nowrap khmer-safe shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]"
            >
              <Clock className="w-3.5 h-3.5 text-[#64D2FF] shrink-0" />
              <span>សរុប</span>
              <span className="font-mono font-semibold text-[#64D2FF]">{formatDuration(totalDurationSec)}</span>
            </span>

            {folderOptions.length > 0 && (
              <select
                value={selectedFolderFilter}
                disabled={isBatchRunning}
                onChange={(e) => onChangeFolderFilter?.(e.target.value)}
                title="ជ្រើសរើសបកប្រែម្ដង ១ Folder ឬ ច្រើន Folder រួមគ្នា (Export រក្សាទុកតាម Folder ស្វ័យប្រវត្តិ)"
                className="rounded-xl bg-white/[0.075] hover:bg-white/[0.13] border border-[#FF9F0A]/45 px-2.5 py-1 text-[11.5px] font-medium text-[#ffd996] focus:outline-none focus:border-[#FF9F0A] max-w-[215px] disabled:opacity-50 cursor-pointer khmer-safe transition"
              >
                <option value="ALL">
                  {`📁 គ្រប់ Folder (${folderOptions.length}) • ${totalVideoCount || videos.length}`}
                </option>
                {folderOptions.map((f) => (
                  <option key={f.name} value={f.name}>
                    {`📁 ${f.name} (${f.count})`}
                  </option>
                ))}
              </select>
            )}

            {activeTab === 'script' && videos.length > 1 && selectedVideo && (
              <select
                value={selectedVideo.id}
                onChange={(e) => onSelectVideo?.(e.target.value)}
                className="ml-1 rounded-lg bg-[#141417]/90 border border-white/[0.10] px-2 py-1 text-[11.5px] text-white/85 focus:outline-none focus:border-[#0A84FF] max-w-[200px]"
              >
                {videos.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isBatchRunning && batchProgress && (
              <span className="hidden md:inline text-[11px] font-medium text-[#64D2FF] truncate max-w-[260px]">
                រត់ព្រមគ្នា {batchProgress.active} • រួច {batchProgress.completed}/{batchProgress.total}
              </span>
            )}
            {activeTab === 'queue' && !isBatchRunning && mergeableCount >= 2 && (
              <button
                type="button"
                disabled={isMerging}
                onClick={onMergeVideos}
                title="បញ្ចូលវីដេអូ Export រួចទាំងអស់តាមលំដាប់ និងលុបវីដេអូតូចៗចោល"
                className="inline-flex items-center gap-1 rounded-lg bg-[#BF5AF2]/20 hover:bg-[#BF5AF2]/30 border border-[#BF5AF2]/50 px-2.5 py-1 text-[11.5px] font-semibold text-[#e6c2ff] transition disabled:opacity-50 whitespace-nowrap khmer-safe"
              >
                {isMerging ? (
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                ) : (
                  <Layers className="w-3 h-3 shrink-0" />
                )}
                <span>{isMerging ? 'កំពុងបញ្ចូល...' : `បញ្ចូលរួម (${mergeableCount})`}</span>
              </button>
            )}

            {activeTab === 'queue' && videos.length > 0 && (
              isBatchRunning ? (
                <button
                  type="button"
                  onClick={onCancelAll}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#FF453A]/20 hover:bg-[#FF453A]/30 border border-[#FF453A]/55 px-2.5 py-1 text-[11.5px] font-semibold text-[#ff9f99] transition whitespace-nowrap"
                >
                  <Square className="w-3 h-3 fill-current shrink-0" />
                  <span>Stop All</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onRunAll}
                  className="mac-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition whitespace-nowrap"
                >
                  <Play className="w-3 h-3 fill-current shrink-0" />
                  <span>Run All</span>
                </button>
              )
            )}

            {activeTab === 'script' && selectedVideo && (
              <span className="hidden md:inline text-[11.5px] text-white/50 truncate max-w-[220px]">
                {selectedVideo.name}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Main Workspace Area: Video Queue Table OR Transcript/Translation Script Editor */}
      {videos.length === 0 || activeTab === 'queue' ? (
        <VideoQueueTable
          videos={videos}
          selectedVideoId={selectedVideo?.id}
          onSelectVideo={onSelectVideo}
          onOpenScript={handleOpenScript}
          onRunVideo={onRunVideo}
          onCancelVideo={onCancelVideo}
          onRemoveVideo={onRemoveVideo}
        />
      ) : (
      <div className="flex-1 min-h-0 overflow-auto bg-black/20">
        {!selectedVideo ? (
          <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center px-6 py-8">
            <div className="w-14 h-14 rounded-2xl bg-white/[0.08] border border-white/[0.16] flex items-center justify-center text-[#64D2FF] mb-3 shadow-[0_12px_30px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.22)]">
              <FileAudio className="w-7 h-7" />
            </div>
            <p className="text-[14.5px] font-semibold text-[#f5f5f7] khmer-safe">
              ផ្ទាំង Transcript & Translate (.srt → ខ្មែរ)
            </p>
            <p className="text-[12.5px] text-white/55 mt-1.5 max-w-md khmer-safe">
              ចុចប៊ូតុង «ជ្រើសរើសវីដេអូ» ឬអូសទម្លាក់វីដេអូចូលទីនេះ បន្ទាប់មកចុច «Auto ទាំងអស់» ដើម្បីដំណើរការ Transcript → Translate → សំឡេងខ្មែរ → Export ដោយស្វ័យប្រវត្តិ
            </p>
          </div>
        ) : subtitles.length === 0 ? (
          <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center px-6 py-8">
            <p className="text-[14px] font-semibold text-[#f5f5f7] khmer-safe">
              {isTranscribing
                ? `កំពុងដំណើរការ Transcript ជាមួយ Model "${asrModel}"...`
                : `វីដេអូ "${selectedVideo.name}" រួចរាល់សម្រាប់ដំណើរការ`}
            </p>
            <p className="text-[12.5px] text-white/55 mt-1.5 khmer-safe">
              ចុចប៊ូតុង <strong className="text-[#30D158]">Auto ទាំងអស់</strong> ខាងលើ ដើម្បីបម្លែងសំឡេងជា Script (.srt)
            </p>
          </div>
        ) : (
          <table className="w-full min-w-[560px] border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-[#1c1e24]/88 backdrop-blur-xl border-b border-white/[0.10] text-[11.5px] font-medium text-white/70">
              <tr>
                <th className="py-2 px-2.5 w-10 text-center">#</th>
                <th className="py-2 px-2 w-[155px]">Timestamp (sec)</th>
                <th className="py-2 px-2 w-[108px] text-center khmer-safe">ភេទ / Echo</th>
                <th className="py-2 px-2">Transcript (Original)</th>
                <th className="py-2 px-2 khmer-safe">Translate (ខ្មែរ)</th>
                <th className="py-2 px-2 w-10 text-center">Del</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {subtitles.map((cue, idx) => {
                const isActive =
                  currentVideoTime >= Number(cue.start) && currentVideoTime <= Number(cue.end);
                return (
                  <tr
                    key={cue.id}
                    className={
                      isActive
                        ? 'bg-[#0A84FF]/15'
                        : 'hover:bg-white/[0.04] transition-colors'
                    }
                  >
                    <td className="py-2 px-2 text-center align-top">
                      <button
                        type="button"
                        onClick={() => onSeekVideo(Number(cue.start) || 0)}
                        title="Jump preview to this line"
                        className="text-[11.5px] font-mono font-semibold text-[#0A84FF] hover:underline pt-1"
                      >
                        {idx + 1}
                      </button>
                    </td>

                    <td className="py-2 px-2 align-top">
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          step="0.05"
                          min="0"
                          value={cue.start}
                          onChange={(e) => onUpdateCue(cue.id, { start: Number(e.target.value) })}
                          className="w-[64px] rounded-lg bg-black/30 border border-white/[0.12] px-1.5 py-1 text-[11.5px] font-mono text-[#f5f5f7] focus:outline-none focus:border-[#0A84FF]"
                        />
                        <span className="text-white/35 text-[11px]">→</span>
                        <input
                          type="number"
                          step="0.05"
                          min="0"
                          value={cue.end}
                          onChange={(e) => onUpdateCue(cue.id, { end: Number(e.target.value) })}
                          className="w-[64px] rounded-lg bg-black/30 border border-white/[0.12] px-1.5 py-1 text-[11.5px] font-mono text-[#f5f5f7] focus:outline-none focus:border-[#0A84FF]"
                        />
                      </div>
                    </td>

                    <td className="py-2 px-1.5 text-center align-top">
                      {(() => {
                        const g = String(cue.speakerGender || '').toLowerCase();
                        const isMale = g === 'male';
                        const isFemale = g === 'female';
                        const nextGender = isMale ? 'Female' : 'Male';
                        const isPlayingThis = playingCueId === cue.id;
                        const canSpeak = Boolean((cue.kmText || cue.text || '').trim());
                        return (
                          <div className="flex flex-col items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onUpdateCue(cue.id, { speakerGender: nextGender, _genderLocked: true })}
                              title="ចុចដើម្បីប្តូរភេទអ្នកនិយាយ (ប្រុស / ស្រី)"
                              className={[
                                'inline-flex items-center justify-center rounded-md border px-2 py-1 text-[11.5px] font-semibold transition whitespace-nowrap khmer-safe',
                                isMale
                                  ? 'bg-[#0A84FF]/15 border-[#0A84FF]/45 text-[#7cc4ff] hover:bg-[#0A84FF]/25'
                                  : isFemale
                                    ? 'bg-[#FF375F]/15 border-[#FF375F]/45 text-[#ff8da3] hover:bg-[#FF375F]/25'
                                    : 'bg-white/[0.06] border-white/[0.10] text-white/60 hover:text-white'
                              ].join(' ')}
                            >
                              {isMale ? '♂ ប្រុស' : isFemale ? '♀ ស្រី' : 'Auto'}
                            </button>
                            {canSpeak && (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => onPreviewCueVoice?.(cue)}
                                  title="ស្តាប់សំឡេងខ្មែរជួរនេះ"
                                  className={[
                                    'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium transition',
                                    isPlayingThis
                                      ? 'bg-[#BF5AF2]/30 border-[#BF5AF2] text-[#f0d9ff]'
                                      : cue.ttsAudioUrl
                                        ? 'bg-[#BF5AF2]/15 border-[#BF5AF2]/35 text-[#dda3ff] hover:bg-[#BF5AF2]/25'
                                        : 'bg-white/[0.05] border-white/[0.10] text-white/60 hover:text-[#dda3ff]'
                                  ].join(' ')}
                                >
                                  <Volume2 className="w-3 h-3 shrink-0" />
                                  <span>{isPlayingThis ? 'Playing' : 'ស្តាប់'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const cur = Math.round(Number(cue.echoPct) || 0);
                                    const nextEcho = cur >= 10 ? 0 : 10;
                                    onUpdateCue(cue.id, { echoPct: nextEcho, _echoLocked: true });
                                  }}
                                  title="បើក/បិទ Echo 10% (សំឡេងរំពង/គិតក្នុងចិត្ត)"
                                  className={[
                                    'inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-mono font-semibold transition',
                                    Number(cue.echoPct) >= 10
                                      ? 'bg-[#FF9F0A]/20 border-[#FF9F0A]/55 text-[#ffd18a] hover:bg-[#FF9F0A]/30'
                                      : 'bg-white/[0.05] border-white/[0.10] text-white/45 hover:text-[#ffd18a]'
                                  ].join(' ')}
                                >
                                  {Number(cue.echoPct) >= 10 ? 'Echo 10%' : 'Dry'}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </td>

                    <td className="py-2 px-2 align-top">
                      <textarea
                        rows={2}
                        value={cue.text || ''}
                        onChange={(e) => onUpdateCue(cue.id, { text: e.target.value })}
                        placeholder="Transcript text..."
                        className="w-full rounded-xl bg-black/30 border border-white/[0.12] px-2.5 py-1.5 text-[12.5px] text-[#f5f5f7] focus:outline-none focus:border-[#0A84FF] resize-y"
                      />
                    </td>

                    <td className="py-2 px-2 align-top">
                      <textarea
                        rows={2}
                        value={cue.kmText || ''}
                        onChange={(e) => onUpdateCue(cue.id, { kmText: e.target.value })}
                        placeholder="អត្ថបទបកប្រែភាសាខ្មែរ..."
                        className="w-full rounded-xl bg-black/30 border border-white/[0.12] px-2.5 py-1.5 text-[13px] text-[#ffe2b3] focus:outline-none focus:border-[#FF9F0A] khmer-safe resize-y"
                      />
                    </td>

                    <td className="py-2 px-2 text-center align-top">
                      <button
                        type="button"
                        onClick={() => onDeleteCue(cue.id)}
                        className="p-1.5 rounded-lg hover:bg-[#FF453A]/20 text-white/45 hover:text-[#ff9f99] transition mt-0.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      )}
    </div>
  );
}
