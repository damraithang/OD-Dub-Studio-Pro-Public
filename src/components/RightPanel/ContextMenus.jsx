import React, { useEffect, useRef } from 'react';
import { Trash2, Copy, X, ImagePlus } from 'lucide-react';
import { clampFloatingMenuPos } from '../../utils/studioUtils';

export default function ContextMenus({
  menu,
  project,
  onClose,
  onUpdateOverlay,
  onDuplicateBlur,
  onDeleteOverlay,
  onPickMediaReplace,
  onUpdateIntroThumb,
  onPickIntroThumb
}) {
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menu) return;
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    const handlePointerDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('pointerdown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const dims =
    menu.type === 'text'
      ? { w: 320, h: 380 }
      : menu.type === 'thumb'
        ? { w: 300, h: 250 }
        : { w: 280, h: 210 };
  const pos = clampFloatingMenuPos(menu.x, menu.y, dims.w, dims.h);

  const blurItem = menu.type === 'blur' ? project.blurBoxes.find((b) => b.id === menu.id) : null;
  const textItem = menu.type === 'text' ? project.textOverlays.find((t) => t.id === menu.id) : null;
  const mediaItem = menu.type === 'media' ? project.mediaOverlays.find((m) => m.id === menu.id) : null;

  if (menu.type === 'blur' && !blurItem) return null;
  if (menu.type === 'text' && !textItem) return null;
  if (menu.type === 'media' && !mediaItem) return null;

  return (
    <div
      ref={menuRef}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: pos.left, top: pos.top, width: dims.w }}
      className="mac-popover fixed z-50 rounded-2xl p-3.5 text-[#f5f5f7] flex flex-col gap-3"
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.09] pb-2">
        <span className="text-[13px] font-semibold text-[#64D2FF] khmer-safe">
          {menu.type === 'blur' && 'កែសម្រួល Blur Patch'}
          {menu.type === 'text' && 'កែសម្រួលអក្សរ (Text Overlay)'}
          {menu.type === 'media' && 'កែសម្រួលរូបភាព / Logo'}
          {menu.type === 'thumb' && 'Intro Thumbnail (0.25s)'}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-white/[0.10] text-white/55 hover:text-white transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {menu.type === 'blur' && blurItem && (
        <>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[12.5px]">
              <span className="text-slate-300">Blur Intensity</span>
              <span className="font-mono text-[#64D2FF] font-semibold">{blurItem.intensity ?? 14}px</span>
            </div>
            <input
              type="range"
              min="2"
              max="40"
              step="1"
              value={blurItem.intensity ?? 14}
              onChange={(e) =>
                onUpdateOverlay('blur', blurItem.id, { intensity: Number(e.target.value) })
              }
              className="studio-range w-full"
            />
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                onDuplicateBlur(blurItem.id);
                onClose();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600/60 px-2.5 py-1.5 text-[12.5px] font-medium"
            >
              <Copy className="w-3.5 h-3.5 text-[#64D2FF]" />
              <span>Duplicate</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onDeleteOverlay('blur', blurItem.id);
                onClose();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/40 px-2.5 py-1.5 text-[12.5px] font-medium text-rose-200"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          </div>
        </>
      )}

      {menu.type === 'text' && textItem && (
        <>
          <div className="flex flex-col gap-1">
            <label className="text-[12px] text-slate-400 khmer-safe">អត្ថបទ (Khmer / English)</label>
            <textarea
              rows={2}
              value={textItem.text}
              onChange={(e) => onUpdateOverlay('text', textItem.id, { text: e.target.value })}
              className="w-full rounded-lg bg-[#121215] border border-white/[0.11] px-2.5 py-1.5 text-[13.5px] text-white focus:outline-none focus:border-[#0A84FF] khmer-safe"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5 items-center">
            <div className="flex flex-col gap-1">
              <label className="text-[12px] text-slate-400">Text Color</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={textItem.color || '#ffffff'}
                  onChange={(e) => onUpdateOverlay('text', textItem.id, { color: e.target.value })}
                  className="w-8 h-8 rounded cursor-pointer bg-transparent border-0"
                />
                <span className="text-[12px] font-mono text-slate-300">{textItem.color || '#ffffff'}</span>
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-slate-400">Size</span>
                <span className="font-mono text-[#64D2FF]">{textItem.fontSize ?? 22}px</span>
              </div>
              <input
                type="range"
                min="12"
                max="64"
                value={textItem.fontSize ?? 22}
                onChange={(e) =>
                  onUpdateOverlay('text', textItem.id, { fontSize: Number(e.target.value) })
                }
                className="studio-range w-full"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <label className="inline-flex items-center gap-2 text-[12.5px] cursor-pointer">
              <input
                type="checkbox"
                checked={textItem.shadow !== false}
                onChange={(e) => onUpdateOverlay('text', textItem.id, { shadow: e.target.checked })}
                className="accent-[#0A84FF] w-4 h-4"
              />
              <span>Shadow</span>
            </label>

            <label className="inline-flex items-center gap-2 text-[12.5px] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(textItem.badge)}
                onChange={(e) => onUpdateOverlay('text', textItem.id, { badge: e.target.checked })}
                className="accent-[#0A84FF] w-4 h-4"
              />
              <span>Badge</span>
            </label>

            {textItem.badge && (
              <input
                type="color"
                title="Badge Background Color"
                value={textItem.badgeColor?.startsWith('#') ? textItem.badgeColor : '#0f172a'}
                onChange={(e) =>
                  onUpdateOverlay('text', textItem.id, { badgeColor: e.target.value })
                }
                className="w-7 h-7 rounded cursor-pointer bg-transparent border-0"
              />
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              onDeleteOverlay('text', textItem.id);
              onClose();
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/40 px-2.5 py-1.5 text-[12.5px] font-medium text-rose-200"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete Text</span>
          </button>
        </>
      )}

      {menu.type === 'media' && mediaItem && (
        <>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[12.5px]">
              <span className="text-slate-300">Opacity</span>
              <span className="font-mono text-emerald-300 font-semibold">
                {Math.round((mediaItem.opacity ?? 1) * 100)}%
              </span>
            </div>
            <input
              type="range"
              min="10"
              max="100"
              value={Math.round((mediaItem.opacity ?? 1) * 100)}
              onChange={(e) =>
                onUpdateOverlay('media', mediaItem.id, { opacity: Number(e.target.value) / 100 })
              }
              className="studio-range w-full"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onPickMediaReplace(mediaItem.id);
                onClose();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600/60 px-2.5 py-1.5 text-[12.5px] font-medium"
            >
              <ImagePlus className="w-3.5 h-3.5 text-emerald-400" />
              <span>Replace</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onDeleteOverlay('media', mediaItem.id);
                onClose();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/40 px-2.5 py-1.5 text-[12.5px] font-medium text-rose-200"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          </div>
        </>
      )}

      {menu.type === 'thumb' && (
        <>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[12.5px]">
              <span className="text-slate-300">Duration (sec)</span>
              <span className="font-mono text-violet-300 font-semibold">
                {Number(project.introThumb?.duration ?? 0.25).toFixed(2)}s
              </span>
            </div>
            <input
              type="range"
              min="0.1"
              max="3.0"
              step="0.05"
              value={Number(project.introThumb?.duration ?? 0.25)}
              onChange={(e) =>
                onUpdateIntroThumb({ duration: Number(e.target.value) })
              }
              className="studio-range w-full"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-[12.5px] cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(project.introThumb?.enabled)}
              onChange={(e) => onUpdateIntroThumb({ enabled: e.target.checked })}
              className="accent-violet-400 w-4 h-4"
            />
            <span>Enable Intro Thumbnail</span>
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onPickIntroThumb();
                onClose();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-violet-500/20 hover:bg-violet-500/35 border border-violet-400/50 px-2.5 py-1.5 text-[12.5px] font-medium text-violet-200"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>Change Image</span>
            </button>
            {project.introThumb?.mediaUrl && (
              <button
                type="button"
                onClick={() => {
                  onUpdateIntroThumb({ enabled: false, filePath: '', mediaUrl: '', name: '' });
                  onClose();
                }}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/40 px-2.5 py-1.5 text-[12.5px] font-medium text-rose-200"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
