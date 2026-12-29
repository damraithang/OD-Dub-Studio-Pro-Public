import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { ASPECT_RATIOS } from '../../constants/studio';
import { buildCssFilterString } from '../../utils/studioUtils';
import OverlayStage from './OverlayStage';
import OcrRegionLayer from './OcrRegionLayer';

export default function VideoStudio({
  video,
  project,
  selectedOverlay,
  onSelectOverlay,
  onUpdateOverlay,
  onUpdateSubtitleStyle,
  onOpenContextMenu,
  currentVideoTime,
  onVideoTimeUpdate,
  playbackControlsRef,
  onPlaybackMeta,
  onPreviewDecodeError,
  ocrRegions = [],
  visionOnlyMode = false,
  isEditingOcrRegions = false,
  onChangeOcrRegions
}) {
  const containerRef = useRef(null);
  const stageFrameRef = useRef(null);
  const subtitleBoxRef = useRef(null);
  const dragCleanupRef = useRef(null);
  const videoRef = useRef(null);
  const sepAudioRef = useRef(null);
  const dubAudioRef = useRef(null);
  const introRafRef = useRef(null);

  const [containerBounds, setContainerBounds] = useState({ width: 380, height: 520 });
  const [isDraggingSub, setIsDraggingSub] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isInIntro, setIsInIntro] = useState(false);
  const [introElapsed, setIntroElapsed] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [nativeDims, setNativeDims] = useState(null);

  const useDubbedAudio = Boolean(project.useDubbedAudio && project.dubbedAudioUrl);
  const useSeparatedAudio = !useDubbedAudio && Boolean(project.useSeparatedAudio && project.separatedAudioUrl);
  const trackVis = project.trackVisibility || {};
  const showVideo = trackVis.video !== false;
  const showAudio = trackVis.audio !== false;
  const showSubtitles = trackVis.subtitles !== false;
  const showOverlay = trackVis.overlay !== false;
  const introEnabled = Boolean(project.introThumb?.enabled && project.introThumb?.mediaUrl);
  const introDuration = introEnabled ? Math.max(0.05, Number(project.introThumb?.duration) || 0.25) : 0;

  const getActiveAuxAudio = () => {
    if (useDubbedAudio) return dubAudioRef.current;
    if (useSeparatedAudio) return sepAudioRef.current;
    return null;
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          setContainerBounds({ width, height });
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const stageSize = useMemo(() => {
    let targetRatio;
    if (project.aspectRatio === 'original' || !project.aspectRatio) {
      const probedW = video?.metaReady ? Number(video?.width) || 0 : 0;
      const probedH = video?.metaReady ? Number(video?.height) || 0 : 0;
      const fallbackW = probedW || nativeDims?.width || (video?.videoCodec && video.videoCodec !== 'probing' ? Number(video?.width) || 0 : 0);
      const fallbackH = probedH || nativeDims?.height || (video?.videoCodec && video.videoCodec !== 'probing' ? Number(video?.height) || 0 : 0);
      targetRatio = fallbackW > 0 && fallbackH > 0 ? fallbackW / fallbackH : 9 / 16;
    } else {
      const ar = ASPECT_RATIOS.find((item) => item.id === project.aspectRatio) || ASPECT_RATIOS[0];
      targetRatio = ar.width / ar.height;
    }
    const availW = Math.max(140, containerBounds.width - 12);
    const availH = Math.max(140, containerBounds.height - 12);
    let width = availW;
    let height = width / targetRatio;
    if (height > availH) {
      height = availH;
      width = height * targetRatio;
    }
    return {
      width: Math.floor(width),
      height: Math.floor(height)
    };
  }, [containerBounds, project.aspectRatio, video?.metaReady, video?.width, video?.height, video?.videoCodec, nativeDims]);

  const videoContentRect = useMemo(() => {
    const sw = stageSize.width || 0;
    const sh = stageSize.height || 0;
    if (sw <= 0 || sh <= 0) return { left: 0, top: 0, width: sw, height: sh };
    const vw = nativeDims?.width || (video?.metaReady ? Number(video?.width) || 0 : 0);
    const vh = nativeDims?.height || (video?.metaReady ? Number(video?.height) || 0 : 0);
    if (vw <= 0 || vh <= 0 || project.fitMode === 'cover') {
      return { left: 0, top: 0, width: sw, height: sh };
    }
    const vidRatio = vw / vh;
    const stageRatio = sw / sh;
    if (Math.abs(vidRatio - stageRatio) < 0.01) {
      return { left: 0, top: 0, width: sw, height: sh };
    }
    if (vidRatio > stageRatio) {
      const h = sw / vidRatio;
      return { left: 0, top: (sh - h) / 2, width: sw, height: h };
    }
    const w = sh * vidRatio;
    return { left: (sw - w) / 2, top: 0, width: w, height: sh };
  }, [stageSize.width, stageSize.height, nativeDims, video?.metaReady, video?.width, video?.height, project.fitMode]);

  useEffect(() => {
    if (introRafRef.current) cancelAnimationFrame(introRafRef.current);
    setIsPlaying(false);
    setIsInIntro(false);
    setIntroElapsed(0);
    setNativeDims(null);
    setVideoDuration(video?.duration || 0);
    onVideoTimeUpdate(0);
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.currentTime = 0;
    }
    if (sepAudioRef.current) {
      sepAudioRef.current.pause();
      sepAudioRef.current.currentTime = 0;
    }
    if (dubAudioRef.current) {
      dubAudioRef.current.pause();
      dubAudioRef.current.currentTime = 0;
    }
  }, [video?.id]);

  // Keep separated htdemucs_6s or Khmer TTS dub audio synced when toggled during playback
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    sepAudioRef.current?.pause();
    dubAudioRef.current?.pause();
    const activeAux = getActiveAuxAudio();
    if (activeAux && isPlaying && !isInIntro) {
      activeAux.currentTime = vid.currentTime || 0;
      activeAux.play().catch(() => {});
    }
  }, [useDubbedAudio, useSeparatedAudio, project.dubbedAudioUrl, project.separatedAudioUrl]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = !showAudio || useDubbedAudio || useSeparatedAudio;
    }
    if (sepAudioRef.current) {
      sepAudioRef.current.muted = !showAudio;
    }
    if (dubAudioRef.current) {
      dubAudioRef.current.muted = !showAudio;
    }
  }, [showAudio, useDubbedAudio, useSeparatedAudio, project.dubbedAudioUrl, project.separatedAudioUrl]);

  useEffect(() => {
    return () => {
      if (introRafRef.current) cancelAnimationFrame(introRafRef.current);
      dragCleanupRef.current?.();
    };
  }, []);

  const stopIntroTimer = () => {
    if (introRafRef.current) {
      cancelAnimationFrame(introRafRef.current);
      introRafRef.current = null;
    }
  };

  const runIntroPlayback = (startOffsetSec = 0) => {
    stopIntroTimer();
    setIsInIntro(true);
    setIsPlaying(true);
    const startedAt = performance.now();

    const tick = (now) => {
      const elapsed = startOffsetSec + (now - startedAt) / 1000;
      if (elapsed >= introDuration) {
        setIntroElapsed(introDuration);
        setIsInIntro(false);
        stopIntroTimer();
        if (videoRef.current) {
          videoRef.current.currentTime = 0;
          videoRef.current.play().catch(() => {});
        }
        const activeAux = getActiveAuxAudio();
        if (activeAux) {
          activeAux.currentTime = 0;
          activeAux.play().catch(() => {});
        }
        return;
      }
      setIntroElapsed(elapsed);
      introRafRef.current = requestAnimationFrame(tick);
    };

    introRafRef.current = requestAnimationFrame(tick);
  };

  const handleTogglePlay = () => {
    if (!video || !videoRef.current) return;

    if (isPlaying) {
      stopIntroTimer();
      videoRef.current.pause();
      sepAudioRef.current?.pause();
      dubAudioRef.current?.pause();
      setIsPlaying(false);
      return;
    }

    const total = introDuration + (videoDuration || video.duration || 0);
    const displayCurrent = isInIntro ? introElapsed : introDuration + (videoRef.current.currentTime || 0);

    if (displayCurrent >= total - 0.05) {
      onVideoTimeUpdate(0);
      videoRef.current.currentTime = 0;
      if (sepAudioRef.current) sepAudioRef.current.currentTime = 0;
      if (dubAudioRef.current) dubAudioRef.current.currentTime = 0;
      if (introEnabled) {
        runIntroPlayback(0);
      } else {
        setIsPlaying(true);
        videoRef.current.play().catch(() => {});
        getActiveAuxAudio()?.play().catch(() => {});
      }
      return;
    }

    if (introEnabled && (isInIntro || displayCurrent < introDuration - 0.01)) {
      runIntroPlayback(isInIntro ? introElapsed : 0);
      return;
    }

    setIsInIntro(false);
    setIsPlaying(true);
    videoRef.current.play().catch(() => {});
    const activeAux = getActiveAuxAudio();
    if (activeAux) {
      activeAux.currentTime = videoRef.current.currentTime || 0;
      activeAux.play().catch(() => {});
    }
  };

  const handleSeek = (newDisplayTime) => {
    if (!video || !videoRef.current) return;
    stopIntroTimer();

    if (introEnabled && newDisplayTime < introDuration) {
      setIsInIntro(true);
      setIntroElapsed(newDisplayTime);
      videoRef.current.pause();
      videoRef.current.currentTime = 0;
      sepAudioRef.current?.pause();
      dubAudioRef.current?.pause();
      if (sepAudioRef.current) sepAudioRef.current.currentTime = 0;
      if (dubAudioRef.current) dubAudioRef.current.currentTime = 0;
      onVideoTimeUpdate(0);
      if (isPlaying) {
        runIntroPlayback(newDisplayTime);
      }
      return;
    }

    const targetVideoSec = Math.max(0, newDisplayTime - introDuration);
    setIsInIntro(false);
    setIntroElapsed(introDuration);
    videoRef.current.currentTime = targetVideoSec;
    if (sepAudioRef.current) sepAudioRef.current.currentTime = targetVideoSec;
    if (dubAudioRef.current) dubAudioRef.current.currentTime = targetVideoSec;
    onVideoTimeUpdate(targetVideoSec);
  };

  const stepFrame = (direction) => {
    if (!video || !videoRef.current) return;
    stopIntroTimer();
    videoRef.current.pause();
    sepAudioRef.current?.pause();
    dubAudioRef.current?.pause();
    setIsPlaying(false);
    const fps = Number(video.fps) || 30;
    const step = 1 / fps;
    const currentDisplay = isInIntro ? introElapsed : introDuration + videoRef.current.currentTime;
    const maxDisplay = introDuration + (videoDuration || video.duration || 0);
    const nextDisplay = Math.max(0, Math.min(maxDisplay, currentDisplay + direction * step));
    handleSeek(nextDisplay);
  };

  const displayTotal = introDuration + (videoDuration || video?.duration || 0);
  const displayTime = isInIntro ? introElapsed : introDuration + currentVideoTime;

  useEffect(() => {
    if (playbackControlsRef) {
      playbackControlsRef.current = {
        togglePlay: handleTogglePlay,
        seek: handleSeek,
        prevFrame: () => stepFrame(-1),
        nextFrame: () => stepFrame(1)
      };
    }
    onPlaybackMeta?.({
      isPlaying,
      displayTime,
      displayTotal,
      introDuration
    });
  }, [isPlaying, displayTime, displayTotal, introDuration]);

  const activeSubtitle = useMemo(() => {
    if (isInIntro) return null;
    return (project.subtitles || []).find(
      (cue) => currentVideoTime >= Number(cue.start) && currentVideoTime <= Number(cue.end)
    );
  }, [project.subtitles, currentVideoTime, isInIntro]);

  const cssFilter = buildCssFilterString(project.color);
  const subStyle = project.subtitleStyle || {};
  const subFontPx = Math.max(
    6,
    Math.round(((Number(subStyle.fontSize) || 22) * (stageSize.height || 540)) / 540)
  );
  const subPadX = Math.max(4, Math.round(subFontPx * 0.28));
  const subPadY = Math.max(2, Math.round(subFontPx * 0.16));
  const subRadius = Math.max(3, Math.round(subFontPx * 0.16));
  const toRgbaBg = (rawHex, alpha = 0.85) => {
    const clean = String(rawHex || '').replace('#', '').trim();
    if (/^[0-9a-fA-F]{6}$/.test(clean)) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    return rawHex || `rgba(9, 13, 22, ${alpha})`;
  };
  const subXPct = subStyle.xPct !== null && subStyle.xPct !== undefined && subStyle.xPct !== '' && Number.isFinite(Number(subStyle.xPct))
    ? Number(subStyle.xPct)
    : 50;
  const subYPct = subStyle.yPct !== null && subStyle.yPct !== undefined && subStyle.yPct !== '' && Number.isFinite(Number(subStyle.yPct))
    ? Number(subStyle.yPct)
    : 90;
  const isSubCenteredX = Math.abs(subXPct - 50) < 0.25;
  const isSubSelected = selectedOverlay?.type === 'subtitle';

  const startSubtitleDrag = (e) => {
    if (e.button !== 0 || !onUpdateSubtitleStyle) return;
    e.preventDefault();
    e.stopPropagation();
    onSelectOverlay?.({ type: 'subtitle', id: 'subtitle' });

    const stageRect = stageFrameRef.current?.getBoundingClientRect();
    if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0) return;
    const subRect = subtitleBoxRef.current?.getBoundingClientRect();

    const halfWPct = subRect ? Math.min(46, ((subRect.width / 2) / stageRect.width) * 100) : 12;
    const halfHPct = subRect ? Math.min(46, ((subRect.height / 2) / stageRect.height) * 100) : 5;
    const minX = Math.min(50, Math.max(4, halfWPct + 1));
    const maxX = Math.max(50, Math.min(96, 100 - halfWPct - 1));
    const minY = Math.min(50, Math.max(4, halfHPct + 1));
    const maxY = Math.max(50, Math.min(96, 100 - halfHPct - 1));

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const initX = subXPct;
    const initY = subYPct;

    dragCleanupRef.current?.();
    setIsDraggingSub(true);

    const handleMove = (moveEvt) => {
      const dxPct = ((moveEvt.clientX - startClientX) / stageRect.width) * 100;
      const dyPct = ((moveEvt.clientY - startClientY) / stageRect.height) * 100;
      const rawX = initX + dxPct;
      const snappedX = !moveEvt.shiftKey && Math.abs(rawX - 50) < 1.8 ? 50 : rawX;
      const nextX = Math.max(minX, Math.min(maxX, snappedX));
      const nextY = Math.max(minY, Math.min(maxY, initY + dyPct));
      onUpdateSubtitleStyle({
        xPct: Number(nextX.toFixed(2)),
        yPct: Number(nextY.toFixed(2))
      });
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      setIsDraggingSub(false);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  return (
    <div
      ref={containerRef}
      className="flex-1 min-w-0 min-h-0 relative flex items-center justify-center overflow-hidden"
    >
      {/* Glassy V30 Spatial Display Preview Canvas */}
      <div
        ref={stageFrameRef}
        style={{ width: stageSize.width, height: stageSize.height }}
        className="relative bg-[#0f1014] rounded-2xl border border-white/[0.15] shadow-[0_22px_54px_rgba(0,0,0,0.64),inset_0_1px_0_rgba(255,255,255,0.16)] overflow-hidden shrink-0 flex items-center justify-center"
      >
        {!video ? (
          <div className="flex flex-col items-center justify-center text-center px-4 gap-2 select-none">
            {/* Clean Spatial Glass Video Box */}
            <svg
              width="48"
              height="44"
              viewBox="0 0 64 56"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              className="icon-loop-media drop-shadow-[0_6px_18px_rgba(10,132,255,0.35)]"
              aria-hidden="true"
            >
              <circle cx="49" cy="8" r="2.2" fill="#FF9F0A" className="animate-pulse" />
              <circle cx="56" cy="14" r="1.7" fill="#FFD60A" className="animate-pulse" />
              <circle cx="43" cy="13" r="1.4" fill="#FF9F0A" className="animate-pulse" />
              <rect
                x="12"
                y="16"
                width="38"
                height="28"
                rx="6"
                stroke="#0A84FF"
                strokeWidth="2.4"
                fill="#171920"
              />
              <path d="M12 23H50" stroke="#0A84FF" strokeWidth="2" />
              <path d="M27 28.5L37 33.5L27 38.5V28.5Z" fill="#64D2FF" />
            </svg>

            <p className="text-[13.5px] font-semibold text-[#f5f5f7] tracking-wide">
              Original Video Preview
            </p>
            <p className="text-[11.5px] text-white/50 khmer-safe">
              (ចុចលើវីដេអូដើម្បី Preview)
            </p>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              src={video.previewUrl}
              muted={!showAudio || useDubbedAudio || useSeparatedAudio}
              playsInline
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration;
                if (Number.isFinite(dur) && dur > 0) setVideoDuration(dur);
                const vw = e.currentTarget.videoWidth;
                const vh = e.currentTarget.videoHeight;
                if (vw > 0 && vh > 0) {
                  setNativeDims({ width: vw, height: vh });
                }
              }}
              onTimeUpdate={(e) => {
                const vidTime = e.currentTarget.currentTime;
                const activeAux = getActiveAuxAudio();
                if (activeAux && isPlaying && !isInIntro && !activeAux.paused) {
                  if (Math.abs(activeAux.currentTime - vidTime) > 0.22) {
                    activeAux.currentTime = vidTime;
                  }
                }
                onVideoTimeUpdate(vidTime);
              }}
              onEnded={() => {
                setIsPlaying(false);
                sepAudioRef.current?.pause();
                dubAudioRef.current?.pause();
              }}
              onError={() => {
                if (video?.id) onPreviewDecodeError?.(video.id);
              }}
              style={{
                filter: cssFilter,
                transform: project.flipHorizontal ? 'scaleX(-1)' : undefined
              }}
              className={[
                'w-full h-full pointer-events-none transition-opacity',
                project.fitMode === 'cover' ? 'object-cover' : 'object-contain',
                !showVideo ? 'opacity-0' : ''
              ].join(' ')}
            />
            {project.separatedAudioUrl && (
              <audio ref={sepAudioRef} src={project.separatedAudioUrl} muted={!showAudio} preload="auto" />
            )}
            {project.dubbedAudioUrl && (
              <audio ref={dubAudioRef} src={project.dubbedAudioUrl} muted={!showAudio} preload="auto" />
            )}

            {/* Interactive Draggable & Keyboard-Movable Live Sync Subtitle Renderer */}
            {(isDraggingSub || isSubSelected) && isSubCenteredX && (
              <div className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-px border-l border-dashed border-[#0A84FF]/80 z-[24]" />
            )}
            {showSubtitles && activeSubtitle && (
              <div
                ref={subtitleBoxRef}
                onPointerDown={startSubtitleDrag}
                title="ចាប់អូសដោយ Mouse ឬប្រើ Keyboard Arrows រំកិល (Shift = លឿន)"
                style={{
                  left: `${subXPct}%`,
                  top: `${subYPct}%`,
                  transform: 'translate(-50%, -50%)',
                  width: 'max-content',
                  maxWidth: '92%',
                  color: subStyle.color || '#ffffff',
                  fontSize: `${subFontPx}px`,
                  lineHeight: 1.48,
                  padding: `${subPadY}px ${subPadX}px`,
                  borderRadius: `${subRadius}px`,
                  backgroundColor:
                    subStyle.showBg !== false
                      ? toRgbaBg(subStyle.bgColor || '#090d16', 0.85)
                      : 'transparent',
                  textShadow: '0 2px 6px rgba(0,0,0,0.95)'
                }}
                className={[
                  'absolute z-[25] pointer-events-auto cursor-move select-none text-center font-semibold whitespace-pre-wrap transition-shadow',
                  isDraggingSub || isSubSelected
                    ? 'ring-2 ring-[#0A84FF] shadow-[0_4px_16px_rgba(10,132,255,0.4)]'
                    : 'hover:ring-1 hover:ring-[#0A84FF]/80'
                ].join(' ')}
              >
                {activeSubtitle.kmText?.trim() || activeSubtitle.text}
              </div>
            )}

            {/* Interactive Overlay Stage */}
            {showOverlay && (
              <OverlayStage
                stageSize={stageSize}
                blurBoxes={project.blurBoxes}
                mediaOverlays={project.mediaOverlays}
                textOverlays={project.textOverlays}
                selectedOverlay={selectedOverlay}
                onSelectOverlay={onSelectOverlay}
                onUpdateOverlay={onUpdateOverlay}
                onOpenContextMenu={onOpenContextMenu}
              />
            )}

            {/* Screen-Only OCR Region Selector / Passive Outline */}
            <OcrRegionLayer
              videoRect={videoContentRect}
              regions={ocrRegions}
              isEditing={isEditingOcrRegions}
              showPassiveOutline={visionOnlyMode && !isEditingOcrRegions}
              onChangeRegions={onChangeOcrRegions}
            />

            {/* Live Simulated Intro Thumbnail (0.25s default) */}
            {showVideo && introEnabled && isInIntro && (
              <div
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpenContextMenu({ type: 'thumb', x: e.clientX, y: e.clientY });
                }}
                className="absolute inset-0 z-30 bg-black flex items-center justify-center"
              >
                <img
                  src={project.introThumb.mediaUrl}
                  alt="Intro Thumbnail"
                  className="w-full h-full object-contain pointer-events-none"
                />
                <div className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-full bg-violet-600/85 px-2.5 py-0.5 text-[11px] font-semibold text-white shadow">
                  <Sparkles className="w-3 h-3" />
                  <span>INTRO {introDuration.toFixed(2)}s</span>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
