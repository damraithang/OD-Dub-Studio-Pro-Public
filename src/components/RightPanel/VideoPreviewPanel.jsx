import React, { useEffect, useRef, useState } from 'react';
import {
  Film,
  ChevronDown,
  Download,
  Volume2,
  VolumeX,
  Mic,
  Captions,
  FolderOpen,
  ExternalLink,
  ScanText,
  Trash2,
  Check
} from 'lucide-react';
import { DEFAULT_COLOR_FILTER } from '../../constants/studio';
import StudioToolbar from './StudioToolbar';
import VideoStudio from './VideoStudio';
import PlaybackBar from './PlaybackBar';
import SubtitleDrawer from '../Drawers/SubtitleDrawer';
import ColorDrawer from '../Drawers/ColorDrawer';
import ThumbDrawer from '../Drawers/ThumbDrawer';

function formatFolderChipLabel(dirPath) {
  const normalized = String(dirPath || '').trim().replace(/[\\/]+$/, '');
  if (!normalized) return 'builds';
  const parts = normalized.split(/[\\/]+/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : normalized;
}

export default function VideoPreviewPanel({
  selectedVideo,
  activeProject,
  activeSidePanelType,
  showLogDrawer,
  selectedOverlay,
  currentVideoTime,
  isTranslating,
  isSeparating,
  onSelectOverlay,
  onUpdateOverlay,
  onOpenContextMenu,
  onVideoTimeUpdate,
  onSaveAll,
  onSeparateAudio,
  onToggleDrawer,
  onCloseSideDrawer,
  onAddMedia,
  onAddBlur,
  onThumbClick,
  onThumbContextMenu,
  onAddText,
  onToggleFlipHorizontal,
  onApplyFlipToAll,
  onCleanAll,
  exportSubtitles = true,
  exportDir = '',
  onSelectExportDir,
  onOpenExportDir,
  onToggleExportSubtitles,
  onExportVideo,
  onChangeAspectRatio,
  onToggleFitMode,
  onImportSubtitleFile,
  onAddSubtitleCue,
  onUpdateSubtitleCue,
  onDeleteSubtitleCue,
  onUpdateSubtitleStyle,
  onApplySubtitleStyleToAll,
  videoCount = 1,
  onAutoTranslate,
  onChangeColor,
  onPickIntroThumb,
  onUpdateIntroThumb,
  onToggleSeparatedAudio,
  onToggleDubbedAudio,
  onPreviewDecodeError,
  seekHandlerRef,
  isExpanded = false,
  onToggleExpand,
  ocrRegions = [],
  visionOnlyMode = false,
  isEditingOcrRegions = false,
  onChangeOcrRegions,
  onToggleEditOcrRegions
}) {
  const playbackControlsRef = useRef(null);
  const [exportDirMenuOpen, setExportDirMenuOpen] = useState(false);
  const exportDirMenuRef = useRef(null);

  const [playbackMeta, setPlaybackMeta] = useState({
    isPlaying: false,
    displayTime: 0,
    displayTotal: 0,
    introDuration: 0
  });

  useEffect(() => {
    if (seekHandlerRef) {
      seekHandlerRef.current = (videoSec) => {
        const offset = Number(playbackMeta.introDuration) || 0;
        playbackControlsRef.current?.seek(offset + Math.max(0, Number(videoSec) || 0));
      };
    }
  }, [seekHandlerRef, playbackMeta.introDuration]);

  useEffect(() => {
    if (!exportDirMenuOpen) return;
    const onOutside = (e) => {
      if (exportDirMenuRef.current && !exportDirMenuRef.current.contains(e.target)) {
        setExportDirMenuOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setExportDirMenuOpen(false);
    };
    window.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [exportDirMenuOpen]);

  const folderChipName = formatFolderChipLabel(exportDir);

  const color = activeProject.color || DEFAULT_COLOR_FILTER;

  const selectedOverlayHud = (() => {
    if (!selectedVideo || !selectedOverlay) return null;
    if (selectedOverlay.type === 'subtitle') {
      const subStyle = activeProject.subtitleStyle || {};
      const sx = subStyle.xPct !== null && subStyle.xPct !== undefined && subStyle.xPct !== '' && Number.isFinite(Number(subStyle.xPct))
        ? Number(subStyle.xPct)
        : 50;
      const sy = subStyle.yPct !== null && subStyle.yPct !== undefined && subStyle.yPct !== '' && Number.isFinite(Number(subStyle.yPct))
        ? Number(subStyle.yPct)
        : 90;
      return {
        label: `Sub X ${sx.toFixed(1)}% • Y ${sy.toFixed(1)}%`,
        isSub: true
      };
    }
    const list =
      selectedOverlay.type === 'media'
        ? activeProject.mediaOverlays
        : selectedOverlay.type === 'text'
          ? activeProject.textOverlays
          : activeProject.blurBoxes;
    const item = (list || []).find((it) => it.id === selectedOverlay.id);
    if (!item) return null;
    const tag = selectedOverlay.type === 'media' ? 'Img' : selectedOverlay.type === 'text' ? 'Text' : 'Blur';
    return {
      label: `${tag} X ${(Number(item.xPct) || 0).toFixed(1)}% • Y ${(Number(item.yPct) || 0).toFixed(1)}%`,
      isSub: false
    };
  })();
  const hasColorEdits =
    color.brightness !== 100 ||
    color.contrast !== 100 ||
    color.saturation !== 100 ||
    color.hue !== 0 ||
    color.sepia !== 0 ||
    color.blur !== 0;

  return (
    <div className="flex-1 min-h-0 flex flex-col rounded-[18px] mac-panel overflow-hidden">
      {/* Header: Video Preview + [Sub] + [Export] + [Export Folder Selector] */}
      <div className="shrink-0 relative z-50 mac-toolbar flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <Film className="w-4 h-4 text-[#0A84FF] shrink-0" />
          <span className="text-[13.5px] font-semibold text-[#f5f5f7] whitespace-nowrap">
            Video Preview
          </span>
          {selectedVideo && (
            <span
              className={[
                'text-[12px] text-white/50 truncate hidden xl:inline',
                isExpanded ? 'max-w-[420px]' : 'max-w-[160px]'
              ].join(' ')}
            >
              — {selectedVideo.name}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5 ml-auto">
          {selectedVideo && activeProject.dubbedAudioUrl && (
            <button
              type="button"
              onClick={onToggleDubbedAudio}
              title="Toggle Khmer Neural Dub Voice vs Original Audio"
              className={[
                'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition whitespace-nowrap khmer-safe',
                activeProject.useDubbedAudio
                  ? 'bg-[#BF5AF2]/20 border-[#BF5AF2]/55 text-[#eabfff]'
                  : 'bg-white/[0.06] border-white/[0.10] text-white/75 hover:bg-white/[0.11]'
              ].join(' ')}
            >
              <Mic className={`w-3.5 h-3.5 shrink-0 ${activeProject.useDubbedAudio ? 'text-[#BF5AF2]' : 'text-white/50'}`} />
              <span>{activeProject.useDubbedAudio ? 'Khmer Dub' : 'Dub Off'}</span>
            </button>
          )}

          {selectedVideo && activeProject.separatedAudioUrl && (
            <button
              type="button"
              onClick={onToggleSeparatedAudio}
              title="Toggle htdemucs_6s No-Vocals Instrumental Audio vs Original Audio"
              className={[
                'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition whitespace-nowrap',
                activeProject.useSeparatedAudio
                  ? 'bg-[#30D158]/20 border-[#30D158]/55 text-[#7be897]'
                  : 'bg-white/[0.06] border-white/[0.10] text-white/75 hover:bg-white/[0.11]'
              ].join(' ')}
            >
              {activeProject.useSeparatedAudio ? (
                <VolumeX className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-white/50 shrink-0" />
              )}
              <span>{activeProject.useSeparatedAudio ? 'No-Vocal 6s' : 'Orig Audio'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleExportSubtitles}
            title={
              exportSubtitles
                ? 'កំពុងបើក៖ Export Video នឹងបង្ហាញអក្សរ Subtitle (ចុចដើម្បីបិទ)'
                : 'កំពុងបិទ៖ Export Video នឹងមិនបង្ហាញអក្សរ Subtitle ទេ (ចុចដើម្បីបើក)'
            }
            className={[
              'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition whitespace-nowrap',
              exportSubtitles
                ? 'bg-[#30D158]/15 hover:bg-[#30D158]/25 border-[#30D158]/45 text-[#7be897]'
                : 'bg-[#FF453A]/15 hover:bg-[#FF453A]/25 border-[#FF453A]/45 text-[#ff9f99]'
            ].join(' ')}
          >
            <Captions className="w-3.5 h-3.5 shrink-0" />
            <span>{exportSubtitles ? 'Sub: On' : 'Sub: Off'}</span>
          </button>

          {selectedVideo && (
            <button
              type="button"
              disabled={selectedVideo.status === 'processing'}
              onClick={onExportVideo}
              title="Export Rendered Video (FFmpeg)"
              className="mac-btn-primary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-semibold transition whitespace-nowrap disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Export</span>
            </button>
          )}

          {/* Output Export Folder Selector */}
          <div ref={exportDirMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setExportDirMenuOpen((prev) => !prev)}
              title={`ទីតាំងរក្សាទុក Export Video៖ ${exportDir || 'builds (Default)'}`}
              className={[
                'v30-lift inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-medium whitespace-nowrap max-w-[175px]',
                exportDirMenuOpen
                  ? 'border-[#0A84FF]/60 bg-[#0A84FF]/22 text-white shadow-[0_6px_16px_rgba(10,132,255,0.24)]'
                  : 'border-white/[0.14] bg-white/[0.08] hover:bg-white/[0.14] text-[#f5f5f7] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]'
              ].join(' ')}
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" />
              <span className="truncate max-w-[115px]">{folderChipName}</span>
              <ChevronDown className="w-3.5 h-3.5 text-white/60 shrink-0" />
            </button>

            {exportDirMenuOpen && (
              <div className="mac-popover v30-popover-anim absolute top-full mt-1.5 right-0 z-50 w-72 rounded-2xl p-2.5 flex flex-col gap-1.5 shadow-2xl">
                <div className="px-1.5 pt-0.5 flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-white/90 khmer-safe">
                    ទីតាំងរក្សាទុក Export Video
                  </span>
                  <div
                    title={exportDir || 'builds'}
                    className="rounded-xl bg-black/35 border border-white/[0.11] px-2.5 py-1.5 text-[10.5px] font-mono text-white/85 break-all leading-snug max-h-16 overflow-y-auto"
                  >
                    {exportDir || 'builds (Default)'}
                  </div>
                </div>

                <div className="flex flex-col gap-1 pt-1 border-t border-white/[0.10]">
                  <button
                    type="button"
                    onClick={() => {
                      setExportDirMenuOpen(false);
                      onSelectExportDir?.();
                    }}
                    className="w-full flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-[12px] font-semibold bg-[#0A84FF]/22 hover:bg-[#0A84FF]/34 border border-[#0A84FF]/40 text-white transition khmer-safe"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" />
                    <span>ជ្រើសរើស Folder ថ្មី (Browse...)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setExportDirMenuOpen(false);
                      onOpenExportDir?.();
                    }}
                    className="w-full flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-[12px] font-medium text-[#e5e5ea] hover:bg-white/[0.10] hover:text-white transition khmer-safe"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#64D2FF] shrink-0" />
                    <span>បើក Export Folder</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Middle Area: Top-Right Tools Drop List + Full-Width Preview Stage + Optional Side Drawer */}
      <div className="flex-1 min-h-0 relative z-20 flex gap-2.5 p-2.5 overflow-hidden">
        <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-1.5">
          <div className="shrink-0 relative z-40 flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center">
              {selectedOverlayHud && (
                <div
                  className={[
                    'pointer-events-none select-none rounded-lg bg-black/75 backdrop-blur-md border px-2.5 py-1 text-[11px] font-mono shadow whitespace-nowrap',
                    selectedOverlayHud.isSub
                      ? 'border-[#0A84FF]/55 text-[#7cc4ff]'
                      : 'border-emerald-400/55 text-emerald-300'
                  ].join(' ')}
                >
                  {selectedOverlayHud.label}
                </div>
              )}
            </div>
            <StudioToolbar
              hasSelectedVideo={Boolean(selectedVideo)}
              activeDrawer={activeSidePanelType || (showLogDrawer ? 'log' : null)}
              introEnabled={Boolean(activeProject.introThumb?.enabled && activeProject.introThumb?.mediaUrl)}
              flipHorizontal={Boolean(activeProject.flipHorizontal)}
              isSeparating={isSeparating}
              hasSeparatedAudio={Boolean(activeProject.separatedAudioUrl)}
              onSaveAll={onSaveAll}
              onSeparateAudio={onSeparateAudio}
              onToggleDrawer={onToggleDrawer}
              onAddMedia={onAddMedia}
              onAddBlur={onAddBlur}
              onThumbClick={onThumbClick}
              onThumbContextMenu={onThumbContextMenu}
              onAddText={onAddText}
              onToggleFlipHorizontal={onToggleFlipHorizontal}
              onApplyFlipToAll={onApplyFlipToAll}
              onCleanAll={onCleanAll}
            />
          </div>

          {(isEditingOcrRegions || (visionOnlyMode && ocrRegions.length === 0)) && (
            <div className="shrink-0 relative z-30 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#FFD60A]/45 bg-[#FFD60A]/12 backdrop-blur-md px-2.5 py-1.5 text-[11px] khmer-safe">
              <div className="flex items-center gap-1.5 min-w-0 text-[#ffe875]">
                <ScanText className="w-3.5 h-3.5 shrink-0 text-[#FFD60A]" />
                <span className="font-semibold whitespace-nowrap">
                  តំបន់អក្សរ OCR ({ocrRegions.length})
                </span>
                <span className="text-white/70 hidden sm:inline truncate">
                  — {ocrRegions.length === 0 ? 'អូសលើវីដេអូដើម្បីគូសប្រអប់ (មិនយកសំឡេងមកបកប្រែទេ)' : 'អូសដើម្បីប្ដូរទីតាំង / ទាញជ្រុងដើម្បីពង្រីក-បង្រួម'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1 ml-auto">
                <button
                  type="button"
                  onClick={() =>
                    onChangeOcrRegions?.([
                      ...ocrRegions,
                      {
                        id: `ocr_${Date.now()}_b`,
                        label: `តំបន់ ${ocrRegions.length + 1}`,
                        xPct: 8,
                        yPct: 74,
                        wPct: 84,
                        hPct: 20
                      }
                    ])
                  }
                  className="rounded-lg bg-white/[0.10] hover:bg-white/[0.18] border border-white/[0.14] px-2 py-0.5 text-[10.5px] font-medium text-white transition whitespace-nowrap"
                >
                  + បាត
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeOcrRegions?.([
                      ...ocrRegions,
                      {
                        id: `ocr_${Date.now()}_m`,
                        label: `តំបន់ ${ocrRegions.length + 1}`,
                        xPct: 12,
                        yPct: 40,
                        wPct: 76,
                        hPct: 20
                      }
                    ])
                  }
                  className="rounded-lg bg-white/[0.10] hover:bg-white/[0.18] border border-white/[0.14] px-2 py-0.5 text-[10.5px] font-medium text-white transition whitespace-nowrap"
                >
                  + កណ្តាល
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeOcrRegions?.([
                      ...ocrRegions,
                      {
                        id: `ocr_${Date.now()}_t`,
                        label: `តំបន់ ${ocrRegions.length + 1}`,
                        xPct: 10,
                        yPct: 6,
                        wPct: 80,
                        hPct: 16
                      }
                    ])
                  }
                  className="rounded-lg bg-white/[0.10] hover:bg-white/[0.18] border border-white/[0.14] px-2 py-0.5 text-[10.5px] font-medium text-white transition whitespace-nowrap"
                >
                  + កំពូល
                </button>
                {ocrRegions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onChangeOcrRegions?.([])}
                    title="លុបតំបន់ OCR ទាំងអស់"
                    className="inline-flex items-center gap-1 rounded-lg bg-[#FF453A]/20 hover:bg-[#FF453A]/35 border border-[#FF453A]/45 px-2 py-0.5 text-[10.5px] font-medium text-[#ff9f99] transition whitespace-nowrap"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>លុប</span>
                  </button>
                )}
                {isEditingOcrRegions && (
                  <button
                    type="button"
                    onClick={() => onToggleEditOcrRegions?.(false)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#FFD60A] hover:bg-[#ffdf33] px-2.5 py-0.5 text-[10.5px] font-bold text-black transition whitespace-nowrap"
                  >
                    <Check className="w-3 h-3" />
                    <span>រួចរាល់</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <VideoStudio
            video={selectedVideo}
            project={activeProject}
            selectedOverlay={selectedOverlay}
            onSelectOverlay={onSelectOverlay}
            onUpdateOverlay={onUpdateOverlay}
            onUpdateSubtitleStyle={onUpdateSubtitleStyle}
            onOpenContextMenu={onOpenContextMenu}
            currentVideoTime={currentVideoTime}
            onVideoTimeUpdate={onVideoTimeUpdate}
            playbackControlsRef={playbackControlsRef}
            onPlaybackMeta={setPlaybackMeta}
            onPreviewDecodeError={onPreviewDecodeError}
            ocrRegions={ocrRegions}
            visionOnlyMode={visionOnlyMode}
            isEditingOcrRegions={isEditingOcrRegions}
            onChangeOcrRegions={onChangeOcrRegions}
          />
        </div>

        {activeSidePanelType === 'sub' && (
          <SubtitleDrawer
            subtitles={activeProject.subtitles}
            subtitleStyle={activeProject.subtitleStyle}
            currentVideoTime={currentVideoTime}
            isTranslating={isTranslating}
            onClose={onCloseSideDrawer}
            onImportSubtitleFile={onImportSubtitleFile}
            onAddSubtitleCue={onAddSubtitleCue}
            onUpdateSubtitleCue={onUpdateSubtitleCue}
            onDeleteSubtitleCue={onDeleteSubtitleCue}
            onUpdateSubtitleStyle={onUpdateSubtitleStyle}
            onApplySubtitleStyleToAll={onApplySubtitleStyleToAll}
            videoCount={videoCount}
            onAutoTranslate={onAutoTranslate}
          />
        )}

        {activeSidePanelType === 'color' && (
          <ColorDrawer
            color={activeProject.color}
            onChangeColor={onChangeColor}
            onClose={onCloseSideDrawer}
          />
        )}

        {activeSidePanelType === 'thumb' && (
          <ThumbDrawer
            introThumb={activeProject.introThumb}
            onPickIntroThumb={onPickIntroThumb}
            onUpdateIntroThumb={onUpdateIntroThumb}
            onClose={onCloseSideDrawer}
          />
        )}
      </div>

      {/* Bottom Transport Controls Bar */}
      <PlaybackBar
        disabled={!selectedVideo}
        isPlaying={playbackMeta.isPlaying}
        displayTime={playbackMeta.displayTime}
        displayTotal={playbackMeta.displayTotal}
        introDuration={playbackMeta.introDuration}
        aspectRatio={activeProject.aspectRatio}
        selectedVideo={selectedVideo}
        fitMode={activeProject.fitMode}
        isColorActive={activeSidePanelType === 'color'}
        hasColorEdits={hasColorEdits}
        isExpanded={isExpanded}
        onTogglePlay={() => playbackControlsRef.current?.togglePlay()}
        onSeek={(sec) => playbackControlsRef.current?.seek(sec)}
        onPrevFrame={() => playbackControlsRef.current?.prevFrame()}
        onNextFrame={() => playbackControlsRef.current?.nextFrame()}
        onToggleColorDrawer={() => onToggleDrawer('color')}
        onChangeAspectRatio={onChangeAspectRatio}
        onToggleFitMode={onToggleFitMode}
        onToggleExpand={onToggleExpand}
      />
    </div>
  );
}
