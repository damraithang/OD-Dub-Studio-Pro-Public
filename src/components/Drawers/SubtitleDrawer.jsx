import React from 'react';
import { X, Upload, Plus, Trash2, Sparkles, Loader2 } from 'lucide-react';

export default function SubtitleDrawer({
  subtitles,
  subtitleStyle,
  currentVideoTime,
  isTranslating,
  onClose,
  onImportSubtitleFile,
  onAddSubtitleCue,
  onUpdateSubtitleCue,
  onDeleteSubtitleCue,
  onUpdateSubtitleStyle,
  onApplySubtitleStyleToAll,
  videoCount = 1,
  onAutoTranslate
}) {
  return (
    <aside className="v30-popover-anim w-[265px] xl:w-[310px] shrink-0 h-full min-h-0 flex flex-col rounded-[18px] mac-panel overflow-hidden">
      <div className="shrink-0 mac-toolbar flex items-center justify-between gap-2 px-3.5 py-2.5">
        <span className="text-[13px] font-semibold text-[#64D2FF] khmer-safe">
          💬 គ្រប់គ្រងអក្សររត់ (Subtitle Manager)
        </span>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg hover:bg-white/[0.10] text-white/55 hover:text-white transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Top Actions */}
      <div className="shrink-0 p-3 border-b border-white/[0.08] flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onImportSubtitleFile}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.10] px-2.5 py-1.5 text-[12px] font-medium text-[#f5f5f7] transition whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" />
            <span>Load .SRT/.VTT</span>
          </button>
          <button
            type="button"
            onClick={onAddSubtitleCue}
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] border border-white/[0.10] px-2.5 py-1.5 text-[12px] font-medium text-[#f5f5f7] transition whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
            <span>Add Line</span>
          </button>
        </div>

        <button
          type="button"
          disabled={isTranslating || subtitles.length === 0}
          onClick={onAutoTranslate}
          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-[#FFB340] to-[#FF9F0A] hover:from-[#ffc061] hover:to-[#ffaa29] text-black font-semibold px-3 py-2 text-[12.5px] border border-white/20 shadow-[0_2px_10px_rgba(255,159,10,0.3)] transition disabled:opacity-45 disabled:cursor-not-allowed khmer-safe"
        >
          {isTranslating ? (
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          ) : (
            <Sparkles className="w-4 h-4 shrink-0" />
          )}
          <span>Auto AI បកប្រែចិន → ខ្មែរ</span>
        </button>

        {/* Live Subtitle Style Controls */}
        <div className="grid grid-cols-2 gap-2 pt-1 text-[12px]">
          <label className="flex items-center justify-between gap-2 bg-black/25 border border-white/[0.11] rounded-xl px-2.5 py-1">
            <span className="text-white/60">Text</span>
            <input
              type="color"
              value={subtitleStyle.color || '#ffffff'}
              onChange={(e) => onUpdateSubtitleStyle({ color: e.target.value })}
              className="w-6 h-6 rounded bg-transparent border-0 cursor-pointer"
            />
          </label>
          <label className="flex items-center justify-between gap-2 bg-black/25 border border-white/[0.11] rounded-xl px-2.5 py-1">
            <span className="text-white/60">BG</span>
            <div className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={subtitleStyle.showBg !== false}
                onChange={(e) => onUpdateSubtitleStyle({ showBg: e.target.checked })}
                className="accent-[#0A84FF] w-3.5 h-3.5"
              />
              <input
                type="color"
                value={subtitleStyle.bgColor?.startsWith('#') ? subtitleStyle.bgColor : '#121216'}
                onChange={(e) => onUpdateSubtitleStyle({ bgColor: e.target.value })}
                className="w-6 h-6 rounded bg-transparent border-0 cursor-pointer"
              />
            </div>
          </label>
          <div className="col-span-2 flex items-center gap-2 bg-black/25 border border-white/[0.11] rounded-xl px-2.5 py-1.5">
            <span className="text-white/60 shrink-0">Size</span>
            <input
              type="range"
              min="10"
              max="48"
              value={subtitleStyle.fontSize || 22}
              onChange={(e) => onUpdateSubtitleStyle({ fontSize: Number(e.target.value) })}
              className="studio-range flex-1"
            />
            <span className="font-mono text-[#64D2FF] w-9 text-right">{subtitleStyle.fontSize || 22}px</span>
          </div>
          <div className="col-span-2 flex items-center justify-between gap-2 bg-black/25 border border-white/[0.11] rounded-xl px-2.5 py-1.5">
            <span className="text-[11px] font-mono text-white/75">
              Pos: X {Math.round(Number.isFinite(Number(subtitleStyle.xPct)) ? Number(subtitleStyle.xPct) : 50)}% • Y {Math.round(Number.isFinite(Number(subtitleStyle.yPct)) ? Number(subtitleStyle.yPct) : 90)}%
            </span>
            <button
              type="button"
              onClick={() => onUpdateSubtitleStyle({ xPct: 50, yPct: 90 })}
              className="rounded-md bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.10] px-2 py-0.5 text-[10.5px] font-medium text-[#7cc4ff] transition khmer-safe"
            >
              កណ្តាលក្រោម
            </button>
          </div>
          {videoCount > 1 && onApplySubtitleStyleToAll && (
            <button
              type="button"
              onClick={onApplySubtitleStyleToAll}
              className="col-span-2 rounded-lg bg-[#0A84FF]/18 hover:bg-[#0A84FF]/28 border border-[#0A84FF]/45 px-2.5 py-1.5 text-[11.5px] font-semibold text-[#8acaff] transition khmer-safe"
            >
              អនុវត្ត Style នេះទៅវីដេអូទាំងអស់ ({videoCount})
            </button>
          )}
        </div>
      </div>

      {/* Subtitle Cues List */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-2.5">
        {subtitles.length === 0 ? (
          <div className="py-10 text-center text-[12.5px] text-slate-500 khmer-safe">
            មិនទាន់មានអក្សររត់ទេ។ ផ្ទុកឯកសារ .srt/.vtt ឬចុច «Add Line»។
          </div>
        ) : (
          subtitles.map((cue, idx) => {
            const isActive =
              currentVideoTime >= Number(cue.start) && currentVideoTime <= Number(cue.end);
            return (
              <div
                key={cue.id}
                className={[
                  'rounded-xl border p-2.5 flex flex-col gap-2 transition',
                  isActive
                    ? 'border-[#0A84FF]/60 bg-[#0A84FF]/15 shadow-[0_6px_18px_rgba(10,132,255,0.16)]'
                    : 'border-white/[0.10] bg-black/25'
                ].join(' ')}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-mono font-semibold text-[#64D2FF]">
                      #{idx + 1}
                    </span>
                    {(() => {
                      const g = String(cue.speakerGender || '').toLowerCase();
                      const isMale = g === 'male';
                      const isFemale = g === 'female';
                      const nextGender = isMale ? 'Female' : 'Male';
                      return (
                        <button
                          type="button"
                          onClick={() => onUpdateSubtitleCue(cue.id, { speakerGender: nextGender })}
                          title="ចុចដើម្បីប្តូរភេទអ្នកនិយាយ (ប្រុស / ស្រី)"
                          className={[
                            'rounded border px-1.5 py-0.5 text-[10px] font-semibold transition khmer-safe',
                            isMale
                              ? 'bg-sky-500/15 border-sky-500/45 text-sky-300'
                              : isFemale
                                ? 'bg-pink-500/15 border-pink-500/45 text-pink-300'
                                : 'bg-slate-800 border-slate-700 text-slate-400'
                          ].join(' ')}
                        >
                          {isMale ? '♂ ប្រុស' : isFemale ? '♀ ស្រី' : 'Auto'}
                        </button>
                      );
                    })()}
                  </div>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={cue.start}
                      onChange={(e) =>
                        onUpdateSubtitleCue(cue.id, { start: Number(e.target.value) })
                      }
                      title="Start (sec)"
                      className="w-16 rounded-md bg-[#111114] border border-white/[0.11] px-1.5 py-0.5 text-[11.5px] font-mono text-[#f5f5f7] focus:outline-none focus:border-[#0A84FF]"
                    />
                    <span className="text-white/35 text-[11px]">→</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      value={cue.end}
                      onChange={(e) =>
                        onUpdateSubtitleCue(cue.id, { end: Number(e.target.value) })
                      }
                      title="End (sec)"
                      className="w-16 rounded-md bg-[#111114] border border-white/[0.11] px-1.5 py-0.5 text-[11.5px] font-mono text-[#f5f5f7] focus:outline-none focus:border-[#0A84FF]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteSubtitleCue(cue.id)}
                    className="p-1 rounded hover:bg-[#FF453A]/20 text-white/45 hover:text-[#ff9f99] transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <input
                  type="text"
                  placeholder="Chinese / Source text..."
                  value={cue.text || ''}
                  onChange={(e) => onUpdateSubtitleCue(cue.id, { text: e.target.value })}
                  className="w-full rounded-lg bg-[#111114] border border-white/[0.11] px-2 py-1 text-[12.5px] text-[#e5e5ea] focus:outline-none focus:border-[#0A84FF]"
                />

                <textarea
                  rows={2}
                  placeholder="អត្ថបទភាសាខ្មែរ (Khmer Subtitle)..."
                  value={cue.kmText || ''}
                  onChange={(e) => onUpdateSubtitleCue(cue.id, { kmText: e.target.value })}
                  className="w-full rounded-lg bg-[#111114] border border-white/[0.11] px-2 py-1 text-[13px] text-white focus:outline-none focus:border-[#FF9F0A] khmer-safe"
                />
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
