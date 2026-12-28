import React, { useEffect, useRef, useState } from 'react';
import {
  Zap,
  Music,
  Captions,
  Image as ImageIcon,
  Palette,
  Droplet,
  Monitor,
  Trash2,
  Terminal,
  Loader2,
  ChevronDown,
  Layers,
  FlipHorizontal2
} from 'lucide-react';

export default function StudioToolbar({
  hasSelectedVideo,
  activeDrawer,
  introEnabled,
  flipHorizontal = false,
  isSeparating,
  hasSeparatedAudio,
  onSaveAll,
  onSeparateAudio,
  onToggleDrawer,
  onAddMedia,
  onAddBlur,
  onThumbClick,
  onThumbContextMenu,
  onAddText,
  onToggleFlipHorizontal,
  onApplyFlipToAll,
  onCleanAll,
  align = 'right'
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const iconCls = (active, idleCls) => (active ? 'text-[#8c1d3d]' : idleCls);

  const toolItems = [
    {
      id: 'save',
      label: 'Save All',
      title: 'រក្សាទុកការកែសម្រួលទាំងអស់ (Save All Edits)',
      disabled: !hasSelectedVideo,
      isActive: false,
      icon: (active) => <Zap className={`w-3.5 h-3.5 shrink-0 icon-loop-zap ${iconCls(active, 'text-[#f7c95c]')}`} />,
      onClick: onSaveAll
    },
    {
      id: 'separate',
      label: hasSeparatedAudio ? '6s OK' : 'Separate',
      badge: isSeparating ? '...' : hasSeparatedAudio ? '6s OK' : null,
      title: 'Separate Audio with htdemucs_6s (Keep Drums, Bass, Guitar, Piano, Strings — Remove Vocals)',
      disabled: !hasSelectedVideo || isSeparating,
      isActive: isSeparating || hasSeparatedAudio,
      icon: (active) =>
        isSeparating ? (
          <Loader2 className={`w-3.5 h-3.5 animate-spin shrink-0 ${iconCls(active, 'text-[#f7c95c]')}`} />
        ) : (
          <Music className={`w-3.5 h-3.5 shrink-0 icon-loop-music ${iconCls(active, 'text-teal-300')}`} />
        ),
      onClick: onSeparateAudio
    },
    {
      id: 'sub',
      label: 'Sub',
      badge: activeDrawer === 'sub' ? 'ON' : null,
      title: 'Subtitle Manager & Translate',
      disabled: !hasSelectedVideo,
      isActive: activeDrawer === 'sub',
      icon: (active) => <Captions className={`w-3.5 h-3.5 shrink-0 icon-loop-sub ${iconCls(active, 'text-sky-300')}`} />,
      onClick: () => onToggleDrawer('sub')
    },
    {
      id: 'media',
      label: 'Media',
      title: 'Import Logo / PNG / Watermark',
      disabled: !hasSelectedVideo,
      isActive: false,
      icon: (active) => <ImageIcon className={`w-3.5 h-3.5 shrink-0 icon-loop-media ${iconCls(active, 'text-purple-300')}`} />,
      onClick: onAddMedia
    },
    {
      id: 'color',
      label: 'Color',
      badge: activeDrawer === 'color' ? 'ON' : null,
      title: 'Real-time Color Grading & Presets',
      disabled: !hasSelectedVideo,
      isActive: activeDrawer === 'color',
      icon: (active) => <Palette className={`w-3.5 h-3.5 shrink-0 icon-loop-color ${iconCls(active, 'text-pink-300')}`} />,
      onClick: () => onToggleDrawer('color')
    },
    {
      id: 'blur',
      label: 'Blur',
      title: 'Add Blur Patch (Right-Click box for intensity)',
      disabled: !hasSelectedVideo,
      isActive: false,
      icon: (active) => <Droplet className={`w-3.5 h-3.5 shrink-0 icon-loop-blur ${iconCls(active, 'text-blue-300')}`} />,
      onClick: onAddBlur
    },
    {
      id: 'thumb',
      label: 'Thumb',
      badge: introEnabled ? 'ON' : activeDrawer === 'thumb' ? 'Open' : null,
      title: 'Intro Thumbnail (0.25s default, Right-Click for options)',
      disabled: !hasSelectedVideo,
      isActive: activeDrawer === 'thumb' || introEnabled,
      icon: (active) => <Monitor className={`w-3.5 h-3.5 shrink-0 icon-loop-thumb ${iconCls(active, 'text-rose-300')}`} />,
      onClick: onThumbClick,
      onContextMenu: onThumbContextMenu
    },
    {
      id: 'text',
      label: 'Text',
      title: 'Add Text Overlay (Right-Click text to edit)',
      disabled: !hasSelectedVideo,
      isActive: false,
      icon: (active) => (
        <span
          className={`w-3.5 h-3.5 flex items-center justify-center text-[13px] font-bold leading-none shrink-0 icon-loop-text ${iconCls(
            active,
            'text-[#fff4f7]'
          )}`}
        >
          T
        </span>
      ),
      onClick: onAddText
    },
    {
      id: 'flip',
      label: 'Flip Video',
      badge: flipHorizontal ? 'ON' : null,
      title: 'ត្រឡប់វីដេអូឆ្វេង-ស្តាំ (Left-Right Flipped Video • Right-Click: ប្រើលើគ្រប់វីដេអូ)',
      disabled: !hasSelectedVideo,
      isActive: Boolean(flipHorizontal),
      icon: (active) => (
        <FlipHorizontal2 className={`w-3.5 h-3.5 shrink-0 icon-loop-flip ${iconCls(active, 'text-amber-300')}`} />
      ),
      onClick: onToggleFlipHorizontal,
      onContextMenu: onApplyFlipToAll
    },
    {
      id: 'clean',
      label: 'Clean',
      dividerBefore: true,
      title: 'Clear Workspace & Reset Preview Studio',
      disabled: false,
      isActive: false,
      icon: (active) => <Trash2 className={`w-3.5 h-3.5 shrink-0 icon-loop-clean ${iconCls(active, 'text-rose-300')}`} />,
      onClick: onCleanAll
    },
    {
      id: 'log',
      label: 'Log',
      badge: activeDrawer === 'log' ? 'ON' : null,
      title: 'Console & System Logs',
      disabled: false,
      isActive: activeDrawer === 'log',
      icon: (active) => <Terminal className={`w-3.5 h-3.5 shrink-0 icon-loop-log ${iconCls(active, 'text-emerald-300')}`} />,
      onClick: () => onToggleDrawer('log')
    }
  ];

  const activeCount = toolItems.filter((item) => item.isActive).length;

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title="ឧបករណ៍កែវីដេអូ (Save All, 6s OK, Sub, Media, Color, Blur, Thumb, Text, Flip Video, Clean, Log)"
        className={[
          'v11-burgundy-trigger inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-semibold whitespace-nowrap select-none backdrop-blur-xl',
          open ? 'ring-1 ring-white/45 brightness-110' : ''
        ].join(' ')}
      >
        {isSeparating ? (
          <Loader2 className="w-3.5 h-3.5 text-[#f7c95c] animate-spin shrink-0" />
        ) : (
          <Layers className="w-3.5 h-3.5 text-[#ffd6e0] shrink-0" />
        )}
        <span>Tools</span>
        {activeCount > 0 && !isSeparating && (
          <span className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-[#f7c95c] text-[#2a0b15] text-[9.5px] font-bold leading-none shadow-[0_2px_6px_rgba(0,0,0,0.28)] shrink-0">
            {activeCount}
          </span>
        )}
        <ChevronDown
          className={`w-3.5 h-3.5 text-white/75 shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          className={[
            'v11-burgundy-panel absolute top-full mt-2 z-50 w-52 max-h-[min(420px,66vh)] overflow-y-auto rounded-[24px] p-2 flex flex-col gap-1',
            align === 'left' ? 'left-0' : 'right-0'
          ].join(' ')}
        >
          <div className="flex items-center justify-between px-2.5 pt-0.5 pb-1.5 mb-0.5 border-b border-white/[0.12]">
            <span className="flex items-center gap-1.5 text-[10.5px] font-semibold tracking-wider uppercase text-white/80">
              <span className="w-1.5 h-1.5 rounded-full bg-[#f7c95c] shadow-[0_0_8px_rgba(247,201,92,0.85)]" />
              Studio Tools
            </span>
            {activeCount > 0 && (
              <span className="rounded-full bg-[#f7c95c] px-1.5 py-0.5 text-[9px] font-bold text-[#2a0b15] leading-none">
                {activeCount} ON
              </span>
            )}
          </div>

          {toolItems.map((item, idx) => (
            <React.Fragment key={item.id}>
              {item.dividerBefore && <div className="my-1 mx-2 border-t border-white/[0.14]" />}
              <button
                type="button"
                disabled={item.disabled}
                title={item.title}
                style={{ animationDelay: `${idx * 24}ms` }}
                onClick={(e) => {
                  item.onClick?.(e);
                  setOpen(false);
                }}
                onContextMenu={
                  item.onContextMenu
                    ? (e) => {
                        e.preventDefault();
                        item.onContextMenu(e);
                        setOpen(false);
                      }
                    : undefined
                }
                className={[
                  'v11-pill w-full flex items-center justify-between gap-2 px-3 py-1.5 text-[11.5px] font-medium text-left select-none disabled:opacity-40 disabled:cursor-not-allowed',
                  item.isActive ? 'v11-pill-active' : ''
                ].join(' ')}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  {item.icon(item.isActive)}
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge ? (
                  <span
                    className={[
                      'rounded-full px-1.5 py-0.5 text-[9.5px] font-bold leading-none shrink-0',
                      item.isActive
                        ? 'bg-[#8c1d3d]/15 text-[#8c1d3d]'
                        : 'bg-[#f7c95c] text-[#2a0b15]'
                    ].join(' ')}
                  >
                    {item.badge}
                  </span>
                ) : item.isActive ? (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#8c1d3d] shrink-0" />
                ) : null}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
