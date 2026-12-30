import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  FlipHorizontal2,
  ImagePlus,
  Palette,
  Pause,
  Play,
  Sparkles,
  X
} from 'lucide-react';
import { resolveWalkerPreset, WALKER_PRESETS } from './TitlebarWalkerSprites';

const STORAGE_KEY = 'od_titlebar_walker_v1';

const SPEED_OPTIONS = [
  { id: 'slow', label: 'យឺត', travelSec: 76, bobSec: 0.92 },
  { id: 'normal', label: 'ធម្មតា', travelSec: 46, bobSec: 0.72 },
  { id: 'fast', label: 'លឿន', travelSec: 26, bobSec: 0.5 }
];

function loadWalkerPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export default function TitlebarWalker({ onNotify }) {
  const saved = loadWalkerPrefs();
  const [presetId, setPresetId] = useState(
    WALKER_PRESETS.some((p) => p.id === saved?.presetId) ? saved.presetId : 'robot'
  );
  const [useCustom, setUseCustom] = useState(Boolean(saved?.useCustom && saved?.customUrl));
  const [customUrl, setCustomUrl] = useState(saved?.customUrl || '');
  const [customName, setCustomName] = useState(saved?.customName || '');
  const [speedId, setSpeedId] = useState(
    SPEED_OPTIONS.some((s) => s.id === saved?.speedId) ? saved.speedId : 'normal'
  );
  const [flipOnTurn, setFlipOnTurn] = useState(saved?.flipOnTurn !== false);
  const [matchBg, setMatchBg] = useState(saved?.matchBg !== false);
  const [paused, setPaused] = useState(Boolean(saved?.paused));
  const [menuOpen, setMenuOpen] = useState(false);
  const [imgBroken, setImgBroken] = useState(false);
  const containerRef = useRef(null);
  const popoverRef = useRef(null);

  const speed = SPEED_OPTIONS.find((s) => s.id === speedId) || SPEED_OPTIONS[1];
  const hasCustomImage = Boolean(useCustom && customUrl && !imgBroken);
  const activePreset = resolveWalkerPreset(presetId);
  const ActiveSprite = activePreset.Component;
  const ActiveBg = activePreset.BgComponent;
  const floorAccent = hasCustomImage ? 'var(--mac-accent-soft)' : activePreset.floorColor || 'var(--mac-accent-soft)';
  const actorWidth = hasCustomImage ? 52 : activePreset.width;
  const actorHeight = hasCustomImage ? 50 : activePreset.height;

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ presetId, useCustom, customUrl, customName, speedId, flipOnTurn, matchBg, paused })
      );
    } catch {
      // ignore storage errors
    }
  }, [presetId, useCustom, customUrl, customName, speedId, flipOnTurn, matchBg, paused]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e) => {
      const inTrigger = containerRef.current && containerRef.current.contains(e.target);
      const inPopover = popoverRef.current && popoverRef.current.contains(e.target);
      if (!inTrigger && !inPopover) {
        setMenuOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const handlePickCustomImage = async () => {
    try {
      const picked = await window.odApi?.openImageDialog?.(
        'ជ្រើសរើសរូបភាព ឬ GIF មានចលនាសម្រាប់ Titlebar'
      );
      if (!picked?.mediaUrl) return;
      setImgBroken(false);
      setCustomUrl(picked.mediaUrl);
      setCustomName(picked.name || 'image');
      setUseCustom(true);
      setPaused(false);
      onNotify?.(`បានដាក់រូបមានចលនា៖ ${picked.name || 'image'}`, 'success');
    } catch {
      onNotify?.('មិនអាចបើករូបភាពបានទេ', 'error');
    }
  };

  const handleSelectPreset = (preset) => {
    setPresetId(preset.id);
    setUseCustom(false);
    setImgBroken(false);
    setPaused(false);
    onNotify?.(`បានប្តូរតុក្កតា៖ ${preset.name}`, 'success');
  };

  const motionStyle = {
    '--walker-travel-sec': `${speed.travelSec}s`,
    '--walker-bob-sec': `${speed.bobSec}s`,
    animationPlayState: paused ? 'paused' : 'running'
  };

  const railStyle = {
    '--walker-right-pad': `${actorWidth + 8}px`
  };

  const actorStyle = {
    width: `${actorWidth}px`,
    height: `${actorHeight}px`
  };

  return (
    <>
      {/* Full-width background runway behind logo & toolbar buttons (left edge -> right edge -> back) */}
      <div className="od-walker-lane absolute inset-0 z-0 overflow-hidden pointer-events-none select-none">
        {/* Dynamic Titlebar background matched to the chosen cartoon or custom image/GIF */}
        {matchBg && (
          <div className="absolute inset-0 pointer-events-none transition-opacity duration-500">
            {hasCustomImage ? (
              <>
                <div
                  className="absolute -inset-6 bg-center bg-cover opacity-85"
                  style={{
                    backgroundImage: `url("${customUrl}")`,
                    filter: 'blur(18px) brightness(0.45) saturate(1.28)'
                  }}
                />
                <div className="absolute inset-0 bg-gradient-to-r from-black/45 via-black/22 to-black/45" />
              </>
            ) : (
              <>
                <ActiveBg />
                <div className="absolute inset-0 bg-gradient-to-r from-black/25 via-transparent to-black/25" />
              </>
            )}
          </div>
        )}

        {/* Subtle full-width glowing floor line tinted to the chosen image/preset */}
        <div
          className="absolute left-2 right-2 bottom-[5px] h-px opacity-65 transition-colors duration-300"
          style={{
            background: `linear-gradient(90deg, transparent 0%, ${floorAccent} 14%, rgba(255,255,255,0.48) 50%, ${floorAccent} 86%, transparent 100%)`
          }}
        />

        {/* Rail spans exact titlebar width minus character size so translate3d(0% -> 100%) stays 100% inside */}
        <div className="od-walker-track-rail" style={railStyle}>
          <div className="od-walker-mover" style={motionStyle}>
            <div className="od-walker-actor" style={actorStyle}>
              {/* Soft moving ground shadow */}
              <div
                className="od-walker-shadow"
                style={{ ...motionStyle, width: `${Math.round(actorWidth * 0.62)}px` }}
              />

              {/* Direction flipper */}
              <div
                className={flipOnTurn ? 'od-walker-flip' : 'w-full h-full'}
                style={flipOnTurn ? motionStyle : undefined}
              >
                {/* Walking vertical bounce + slight tilt */}
                <button
                  ref={containerRef}
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  title="ចុចដើម្បីជ្រើសរើសតុក្កតា Cartoon ឬ GIF មានចលនា"
                  className="od-walker-bob mac-no-drag pointer-events-auto cursor-pointer w-full h-full flex items-end justify-center bg-transparent border-0 p-0 focus:outline-none hover:brightness-110 transition-[filter]"
                  style={motionStyle}
                >
                  {hasCustomImage ? (
                    <img
                      src={customUrl}
                      alt={customName || 'Titlebar animation'}
                      draggable={false}
                      onError={() => setImgBroken(true)}
                      className="max-w-full max-h-full object-contain drop-shadow-[0_4px_12px_rgba(100,210,255,0.45)]"
                    />
                  ) : (
                    <ActiveSprite paused={paused} />
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Config popover (rendered as sibling outside z-0 overflow-hidden so it never clips) */}
      {menuOpen && (
        <div
          ref={popoverRef}
          data-walker-popover="true"
          className="mac-no-drag v30-popover-anim mac-popover absolute left-1/2 -translate-x-1/2 top-full mt-2 w-[332px] rounded-2xl p-3 flex flex-col gap-2.5 z-[97] shadow-2xl"
        >
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.08]">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-white/95 khmer-safe">
              <Sparkles className="w-3.5 h-3.5 text-[#FFD60A]" />
              ជ្រើសរើសតុក្កតា / រូបមានចលនា
            </span>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              className="p-1 rounded-lg hover:bg-white/[0.10] text-white/55 hover:text-white transition"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Built-in animated Cartoon Gallery */}
          <div className="grid grid-cols-3 gap-1.5">
            {WALKER_PRESETS.map((preset) => {
              const PresetSvg = preset.Component;
              const PresetBg = preset.BgComponent;
              const isSelected = !hasCustomImage && presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset)}
                  title={preset.name}
                  className={[
                    'relative overflow-hidden rounded-xl border p-1.5 flex flex-col items-center gap-1 transition',
                    isSelected
                      ? 'border-[#0A84FF]/85 text-white shadow-[0_0_14px_rgba(10,132,255,0.35)]'
                      : 'border-white/[0.14] hover:border-white/[0.32] text-white/90'
                  ].join(' ')}
                >
                  <PresetBg />
                  <div className="relative z-10 flex flex-col items-center gap-1 w-full">
                    {isSelected && (
                      <span className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[#0A84FF] flex items-center justify-center shadow">
                        <Check className="w-2.5 h-2.5 text-white" />
                      </span>
                    )}
                    <div
                      className="h-9 flex items-center justify-center"
                      style={{ width: preset.width > 60 ? '60px' : '38px' }}
                    >
                      <PresetSvg paused />
                    </div>
                    <span className="text-[9.5px] font-semibold leading-tight truncate w-full text-center khmer-safe drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
                      {preset.short}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Custom GIF / Image upload */}
          <div className="flex flex-col gap-1">
            <button
              type="button"
              onClick={handlePickCustomImage}
              className="mac-btn-primary w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-[11.5px] font-semibold khmer-safe"
            >
              <ImagePlus className="w-3.5 h-3.5 shrink-0" />
              <span>
                {hasCustomImage ? `ប្តូររូប/GIF (${customName || 'custom'})` : 'ដាក់ GIF / រូប Cartoon ផ្ទាល់ខ្លួន'}
              </span>
            </button>
            {customUrl && !hasCustomImage && (
              <button
                type="button"
                onClick={() => {
                  setUseCustom(true);
                  setImgBroken(false);
                  setPaused(false);
                }}
                className="w-full rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.10] px-2.5 py-1 text-[10.5px] text-white/80 truncate khmer-safe transition"
              >
                ប្រើរូបផ្ទាល់ខ្លួនម្តងទៀត៖ {customName || 'custom'}
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-white/65 khmer-safe">ល្បឿន</span>
            <div className="mac-segmented">
              {SPEED_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSpeedId(opt.id)}
                  className={[
                    'mac-segmented-btn px-2 py-0.5 text-[10.5px] khmer-safe',
                    speedId === opt.id ? 'mac-segmented-btn-active' : 'text-white/65 hover:text-white'
                  ].join(' ')}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => setMatchBg((p) => !p)}
              title="បើក/បិទ ផ្ទៃខាងក្រោយ Titlebar តាមរូបភាព"
              className={[
                'flex-1 inline-flex items-center justify-center gap-1 rounded-xl border px-2 py-1.5 text-[10.5px] font-medium khmer-safe transition',
                matchBg
                  ? 'bg-[#BF5AF2]/20 border-[#BF5AF2]/55 text-[#efd9ff]'
                  : 'bg-white/[0.06] border-white/[0.12] text-white/70 hover:text-white'
              ].join(' ')}
            >
              <Palette className="w-3.5 h-3.5 shrink-0" />
              <span>BG តាមរូប</span>
            </button>
            <button
              type="button"
              onClick={() => setFlipOnTurn((p) => !p)}
              className={[
                'flex-1 inline-flex items-center justify-center gap-1 rounded-xl border px-2 py-1.5 text-[10.5px] font-medium khmer-safe transition',
                flipOnTurn
                  ? 'bg-[#0A84FF]/20 border-[#0A84FF]/50 text-[#8acaff]'
                  : 'bg-white/[0.06] border-white/[0.12] text-white/70 hover:text-white'
              ].join(' ')}
            >
              <FlipHorizontal2 className="w-3.5 h-3.5 shrink-0" />
              <span>ត្រឡប់ទិស</span>
            </button>
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className={[
                'flex-1 inline-flex items-center justify-center gap-1 rounded-xl border px-2 py-1.5 text-[10.5px] font-medium khmer-safe transition',
                paused
                  ? 'bg-[#30D158]/20 border-[#30D158]/50 text-[#9dffb4]'
                  : 'bg-[#FF9F0A]/18 border-[#FF9F0A]/45 text-[#ffd38a]'
              ].join(' ')}
            >
              {paused ? <Play className="w-3.5 h-3.5 shrink-0" /> : <Pause className="w-3.5 h-3.5 shrink-0" />}
              <span>{paused ? 'បន្ត' : 'ផ្អាក'}</span>
            </button>
          </div>
          <p className="text-[10px] text-white/45 leading-snug khmer-safe text-center">
            គាំទ្រ GIF មានចលនា, WebP, PNG, JPG, SVG
          </p>
        </div>
      )}
    </>
  );
}
