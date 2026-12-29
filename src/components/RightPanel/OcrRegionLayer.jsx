import React, { useRef, useState } from 'react';
import { X } from 'lucide-react';

const CORNERS = ['nw', 'ne', 'sw', 'se'];

const CORNER_CLASSES = {
  nw: '-top-1.5 -left-1.5 cursor-nwse-resize',
  ne: '-top-1.5 -right-1.5 cursor-nesw-resize',
  sw: '-bottom-1.5 -left-1.5 cursor-nesw-resize',
  se: '-bottom-1.5 -right-1.5 cursor-nwse-resize'
};

export default function OcrRegionLayer({
  videoRect,
  regions = [],
  isEditing = false,
  showPassiveOutline = false,
  onChangeRegions
}) {
  const layerRef = useRef(null);
  const [selectedId, setSelectedId] = useState(null);
  const [draftBox, setDraftBox] = useState(null);

  if (!videoRect || videoRect.width <= 0 || videoRect.height <= 0) return null;
  if (!isEditing && !showPassiveOutline) return null;
  if (!isEditing && regions.length === 0) return null;

  const toPct = (clientX, clientY) => {
    const rect = layerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)),
      y: Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100))
    };
  };

  const handleDrawStart = (e) => {
    if (!isEditing || e.button !== 0 || !onChangeRegions) return;
    e.preventDefault();
    e.stopPropagation();
    setSelectedId(null);
    const startPt = toPct(e.clientX, e.clientY);
    let latestDraft = { xPct: startPt.x, yPct: startPt.y, wPct: 0, hPct: 0 };
    setDraftBox(latestDraft);

    const onMove = (moveEvt) => {
      const curPt = toPct(moveEvt.clientX, moveEvt.clientY);
      const xPct = Math.min(startPt.x, curPt.x);
      const yPct = Math.min(startPt.y, curPt.y);
      const wPct = Math.abs(curPt.x - startPt.x);
      const hPct = Math.abs(curPt.y - startPt.y);
      latestDraft = { xPct, yPct, wPct, hPct };
      setDraftBox(latestDraft);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDraftBox(null);
      if (latestDraft.wPct >= 3 && latestDraft.hPct >= 3) {
        const nextNum = regions.length + 1;
        const newRegion = {
          id: `ocr_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          label: `តំបន់ ${nextNum}`,
          xPct: Number(latestDraft.xPct.toFixed(2)),
          yPct: Number(latestDraft.yPct.toFixed(2)),
          wPct: Number(Math.min(100 - latestDraft.xPct, latestDraft.wPct).toFixed(2)),
          hPct: Number(Math.min(100 - latestDraft.yPct, latestDraft.hPct).toFixed(2))
        };
        onChangeRegions([...regions, newRegion]);
        setSelectedId(newRegion.id);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const startRegionInteraction = (e, mode, region, corner = null) => {
    if (!isEditing || e.button !== 0 || !onChangeRegions) return;
    e.preventDefault();
    e.stopPropagation();
    setSelectedId(region.id);

    const rect = layerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const init = {
      xPct: Number(region.xPct) || 0,
      yPct: Number(region.yPct) || 0,
      wPct: Number(region.wPct) || 20,
      hPct: Number(region.hPct) || 12
    };

    const onMove = (moveEvt) => {
      const dxPct = ((moveEvt.clientX - startClientX) / rect.width) * 100;
      const dyPct = ((moveEvt.clientY - startClientY) / rect.height) * 100;
      let next;

      if (mode === 'drag') {
        next = {
          ...region,
          xPct: Number(Math.max(0, Math.min(100 - init.wPct, init.xPct + dxPct)).toFixed(2)),
          yPct: Number(Math.max(0, Math.min(100 - init.hPct, init.yPct + dyPct)).toFixed(2))
        };
      } else {
        const minW = 4;
        const minH = 4;
        let { xPct, yPct, wPct, hPct } = init;
        if (corner.includes('e')) {
          wPct = Math.max(minW, Math.min(100 - xPct, init.wPct + dxPct));
        }
        if (corner.includes('s')) {
          hPct = Math.max(minH, Math.min(100 - yPct, init.hPct + dyPct));
        }
        if (corner.includes('w')) {
          const clampedDx = Math.max(-init.xPct, Math.min(init.wPct - minW, dxPct));
          xPct = init.xPct + clampedDx;
          wPct = init.wPct - clampedDx;
        }
        if (corner.includes('n')) {
          const clampedDy = Math.max(-init.yPct, Math.min(init.hPct - minH, dyPct));
          yPct = init.yPct + clampedDy;
          hPct = init.hPct - clampedDy;
        }
        next = {
          ...region,
          xPct: Number(xPct.toFixed(2)),
          yPct: Number(yPct.toFixed(2)),
          wPct: Number(wPct.toFixed(2)),
          hPct: Number(hPct.toFixed(2))
        };
      }

      onChangeRegions(regions.map((it) => (it.id === region.id ? next : it)));
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleDelete = (e, id) => {
    e.preventDefault();
    e.stopPropagation();
    const filtered = regions.filter((r) => r.id !== id).map((r, idx) => ({
      ...r,
      label: `តំបន់ ${idx + 1}`
    }));
    onChangeRegions?.(filtered);
    if (selectedId === id) setSelectedId(null);
  };

  return (
    <div
      ref={layerRef}
      onPointerDown={handleDrawStart}
      style={{
        left: `${videoRect.left}px`,
        top: `${videoRect.top}px`,
        width: `${videoRect.width}px`,
        height: `${videoRect.height}px`
      }}
      className={[
        'absolute select-none',
        isEditing ? 'z-[28] pointer-events-auto cursor-crosshair' : 'z-[22] pointer-events-none'
      ].join(' ')}
    >
      {/* Dim everything OUTSIDE defined OCR regions during edit mode so user sees ignored vs translated zones */}
      {isEditing && (
        <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <mask id="ocr-region-cutout">
              <rect x="0" y="0" width="100" height="100" fill="white" />
              {regions.map((r) => (
                <rect key={r.id} x={r.xPct} y={r.yPct} width={r.wPct} height={r.hPct} fill="black" />
              ))}
              {draftBox && draftBox.wPct > 0.5 && draftBox.hPct > 0.5 && (
                <rect x={draftBox.xPct} y={draftBox.yPct} width={draftBox.wPct} height={draftBox.hPct} fill="black" />
              )}
            </mask>
          </defs>
          <rect
            x="0"
            y="0"
            width="100"
            height="100"
            fill={regions.length > 0 || draftBox ? 'rgba(0,0,0,0.48)' : 'rgba(0,0,0,0.22)'}
            mask="url(#ocr-region-cutout)"
          />
        </svg>
      )}

      {/* Existing OCR Regions */}
      {regions.map((region, idx) => {
        const isSelected = isEditing && selectedId === region.id;
        return (
          <div
            key={region.id}
            onPointerDown={(e) => startRegionInteraction(e, 'drag', region)}
            style={{
              left: `${region.xPct}%`,
              top: `${region.yPct}%`,
              width: `${region.wPct}%`,
              height: `${region.hPct}%`
            }}
            className={[
              'absolute rounded-md',
              isEditing
                ? isSelected
                  ? 'border-2 border-[#FFD60A] bg-[#FFD60A]/10 cursor-move shadow-[0_0_0_1px_rgba(0,0,0,0.6),0_0_18px_rgba(255,214,10,0.32)]'
                  : 'border-2 border-dashed border-[#FFD60A]/90 bg-[#FFD60A]/5 cursor-move hover:border-[#FFD60A]'
                : 'border border-dashed border-[#FFD60A]/55 pointer-events-none'
            ].join(' ')}
          >
            <div
              className={[
                'absolute left-1 inline-flex items-center gap-1 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-semibold text-[#FFD60A] whitespace-nowrap khmer-safe',
                region.yPct > 8 ? '-top-5' : 'top-1'
              ].join(' ')}
            >
              <span>OCR #{idx + 1}</span>
              {isEditing && (
                <span className="text-[9px] text-white/65 font-mono">
                  {Math.round(region.wPct)}×{Math.round(region.hPct)}%
                </span>
              )}
              {isEditing && (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => handleDelete(e, region.id)}
                  title="លុបតំបន់នេះ"
                  className="ml-0.5 inline-flex items-center justify-center rounded-full bg-[#FF453A]/85 hover:bg-[#FF453A] text-white w-3.5 h-3.5 pointer-events-auto"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              )}
            </div>

            {isEditing &&
              CORNERS.map((corner) => (
                <div
                  key={corner}
                  onPointerDown={(e) => startRegionInteraction(e, 'resize', region, corner)}
                  className={`absolute w-3 h-3 rounded-sm bg-[#FFD60A] border border-black shadow z-30 ${CORNER_CLASSES[corner]}`}
                />
              ))}
          </div>
        );
      })}

      {/* Live Drag Draw Preview */}
      {isEditing && draftBox && draftBox.wPct >= 1 && draftBox.hPct >= 1 && (
        <div
          style={{
            left: `${draftBox.xPct}%`,
            top: `${draftBox.yPct}%`,
            width: `${draftBox.wPct}%`,
            height: `${draftBox.hPct}%`
          }}
          className="absolute border-2 border-dashed border-[#64D2FF] bg-[#64D2FF]/15 rounded-md pointer-events-none"
        />
      )}
    </div>
  );
}
