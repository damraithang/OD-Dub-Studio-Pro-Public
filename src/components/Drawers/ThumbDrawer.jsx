import React from 'react';
import { X, ImagePlus, Trash2 } from 'lucide-react';

export default function ThumbDrawer({
  introThumb,
  onPickIntroThumb,
  onUpdateIntroThumb,
  onClose
}) {
  return (
    <aside className="v30-popover-anim w-[255px] xl:w-[295px] shrink-0 h-full min-h-0 flex flex-col rounded-[18px] mac-panel overflow-hidden">
      <div className="shrink-0 mac-toolbar flex items-center justify-between gap-2 px-3.5 py-2.5">
        <span className="text-[13px] font-semibold text-[#d4a5ff] khmer-safe">
          🖼️ រូបភាពដើម (Intro Thumbnail)
        </span>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-white/[0.10] text-white/55 hover:text-white transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 flex flex-col gap-3.5">
        <div
          onContextMenu={(e) => {
            e.preventDefault();
          }}
          className="rounded-2xl border border-white/[0.14] bg-black/30 aspect-video flex items-center justify-center overflow-hidden"
        >
          {introThumb?.mediaUrl ? (
            <img
              src={introThumb.mediaUrl}
              alt="Intro Thumbnail"
              className="w-full h-full object-contain"
            />
          ) : (
            <span className="text-[12.5px] text-white/45 khmer-safe px-3 text-center">
              មិនទាន់បានជ្រើសរើសរូបភាព Intro ទេ
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onPickIntroThumb}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#BF5AF2]/20 hover:bg-[#BF5AF2]/32 border border-[#BF5AF2]/45 px-3 py-2 text-[12.5px] font-semibold text-[#ebd0ff] transition khmer-safe"
        >
          <ImagePlus className="w-4 h-4 shrink-0" />
          <span>{introThumb?.mediaUrl ? 'ប្តូររូបភាព Intro' : 'ជ្រើសរើសរូបភាព Intro'}</span>
        </button>

        <label className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.05] border border-white/[0.09] px-3 py-2 text-[12.5px] cursor-pointer">
          <span className="text-[#f5f5f7] khmer-safe">បើកដំណើរការ Intro</span>
          <input
            type="checkbox"
            checked={Boolean(introThumb?.enabled)}
            onChange={(e) => onUpdateIntroThumb({ enabled: e.target.checked })}
            className="accent-[#BF5AF2] w-4 h-4"
          />
        </label>

        <div className="flex flex-col gap-1.5 rounded-xl bg-white/[0.05] border border-white/[0.09] p-3">
          <div className="flex items-center justify-between text-[12.5px]">
            <span className="text-[#e5e5ea] khmer-safe">រយៈពេលបង្ហាញ (Duration)</span>
            <span className="font-mono text-[#d4a5ff] font-semibold">
              {Number(introThumb?.duration ?? 0.25).toFixed(2)}s
            </span>
          </div>
          <input
            type="range"
            min="0.1"
            max="3.0"
            step="0.05"
            value={Number(introThumb?.duration ?? 0.25)}
            onChange={(e) => onUpdateIntroThumb({ duration: Number(e.target.value) })}
            className="studio-range w-full"
          />
          <p className="text-[11.5px] text-white/50 khmer-safe">
            លំនាំដើម 0.25s មុនពេលវីដេអូចាប់ផ្តើមលេងពី 0:00។ ចុច Mouse ស្តាំលើប៊ូតុង Thumb ដើម្បីកែរហ័ស។
          </p>
        </div>

        {introThumb?.mediaUrl && (
          <button
            type="button"
            onClick={() =>
              onUpdateIntroThumb({ enabled: false, filePath: '', mediaUrl: '', name: '' })
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#FF453A]/15 hover:bg-[#FF453A]/25 border border-[#FF453A]/40 px-3 py-1.5 text-[12.5px] text-[#ff9f99] transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Remove Intro Thumbnail</span>
          </button>
        )}
      </div>
    </aside>
  );
}
