import React from 'react';
import { X, RotateCcw } from 'lucide-react';
import { COLOR_PRESETS, DEFAULT_COLOR_FILTER } from '../../constants/studio';

const SLIDERS = [
  { key: 'brightness', label: 'Brightness', min: 50, max: 150, step: 1, unit: '%' },
  { key: 'contrast', label: 'Contrast', min: 50, max: 150, step: 1, unit: '%' },
  { key: 'saturation', label: 'Saturation', min: 0, max: 200, step: 1, unit: '%' },
  { key: 'hue', label: 'Hue Rotate', min: -180, max: 180, step: 1, unit: '°' },
  { key: 'sepia', label: 'Sepia (Warmth)', min: 0, max: 100, step: 1, unit: '%' },
  { key: 'blur', label: 'Blur', min: 0, max: 20, step: 0.5, unit: 'px' }
];

export default function ColorDrawer({ color, onChangeColor, onClose }) {
  const applyPreset = (preset) => {
    onChangeColor({ ...preset.values, preset: preset.id });
  };

  return (
    <aside className="v30-popover-anim w-[255px] xl:w-[300px] shrink-0 h-full min-h-0 flex flex-col rounded-[18px] mac-panel overflow-hidden">
      <div className="shrink-0 mac-toolbar flex items-center justify-between gap-2 px-3.5 py-2.5">
        <span className="text-[13px] font-semibold text-[#ff7ab8] khmer-safe">
          🎨 កែពណ៌វីដេអូ (Color Studio)
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Reset Colors"
            onClick={() => onChangeColor({ ...DEFAULT_COLOR_FILTER })}
            className="p-1 rounded-lg hover:bg-white/[0.10] text-white/55 hover:text-[#64D2FF] transition"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-white/[0.10] text-white/55 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 flex flex-col gap-4">
        {/* 1-Click Cinematic Presets */}
        <div className="flex flex-col gap-2">
          <span className="text-[12px] font-semibold uppercase tracking-wider text-slate-400">
            1-Click Presets
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {COLOR_PRESETS.map((preset) => {
              const active = color.preset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className={[
                    'rounded-xl border px-2.5 py-1.5 text-[12px] font-medium transition text-left truncate',
                    active
                      ? 'bg-[#FF375F]/20 border-[#FF375F]/65 text-[#ffadc0]'
                      : 'bg-white/[0.06] border-white/[0.10] text-[#e5e5ea] hover:bg-white/[0.11]'
                  ].join(' ')}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Real-Time Filter Sliders */}
        <div className="flex flex-col gap-3">
          <span className="text-[12px] font-semibold uppercase tracking-wider text-slate-400">
            Manual Adjustments
          </span>
          {SLIDERS.map((s) => {
            const val = Number(color[s.key] ?? DEFAULT_COLOR_FILTER[s.key]);
            return (
              <div key={s.key} className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="text-slate-200">{s.label}</span>
                  <span className="font-mono text-[#64D2FF] font-semibold">
                    {val}{s.unit}
                  </span>
                </div>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={val}
                  onChange={(e) =>
                    onChangeColor({
                      ...color,
                      preset: 'custom',
                      [s.key]: Number(e.target.value)
                    })
                  }
                  className="studio-range w-full"
                />
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
