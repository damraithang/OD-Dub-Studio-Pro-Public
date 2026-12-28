import React, { useRef } from 'react';

const CORNERS = ['nw', 'ne', 'sw', 'se'];

const CORNER_CLASSES = {
  nw: '-top-1.5 -left-1.5 cursor-nwse-resize',
  ne: '-top-1.5 -right-1.5 cursor-nesw-resize',
  sw: '-bottom-1.5 -left-1.5 cursor-nesw-resize',
  se: '-bottom-1.5 -right-1.5 cursor-nwse-resize'
};

export default function OverlayStage({
  stageSize,
  blurBoxes,
  mediaOverlays,
  textOverlays,
  selectedOverlay,
  onSelectOverlay,
  onUpdateOverlay,
  onOpenContextMenu
}) {
  const stageRef = useRef(null);

  const startInteraction = (e, mode, type, item, corner = null) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    onSelectOverlay({ type, id: item.id });

    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const initial = {
      xPct: Number(item.xPct) || 0,
      yPct: Number(item.yPct) || 0,
      wPct: Number(item.wPct) || 20,
      hPct: Number(item.hPct) || 12
    };

    const handleMove = (moveEvt) => {
      const dxPct = ((moveEvt.clientX - startX) / rect.width) * 100;
      const dyPct = ((moveEvt.clientY - startY) / rect.height) * 100;

      if (mode === 'drag') {
        const nextX = Math.max(0, Math.min(100 - initial.wPct, initial.xPct + dxPct));
        const nextY = Math.max(0, Math.min(100 - initial.hPct, initial.yPct + dyPct));
        onUpdateOverlay(type, item.id, {
          xPct: Number(nextX.toFixed(2)),
          yPct: Number(nextY.toFixed(2))
        });
        return;
      }

      // Corner resize
      const minW = 6;
      const minH = 5;
      let { xPct, yPct, wPct, hPct } = initial;

      if (corner.includes('e')) {
        wPct = Math.max(minW, Math.min(100 - xPct, initial.wPct + dxPct));
      }
      if (corner.includes('s')) {
        hPct = Math.max(minH, Math.min(100 - yPct, initial.hPct + dyPct));
      }
      if (corner.includes('w')) {
        const maxLeftDelta = initial.wPct - minW;
        const clampedDx = Math.max(-initial.xPct, Math.min(maxLeftDelta, dxPct));
        xPct = initial.xPct + clampedDx;
        wPct = initial.wPct - clampedDx;
      }
      if (corner.includes('n')) {
        const maxTopDelta = initial.hPct - minH;
        const clampedDy = Math.max(-initial.yPct, Math.min(maxTopDelta, dyPct));
        yPct = initial.yPct + clampedDy;
        hPct = initial.hPct - clampedDy;
      }

      onUpdateOverlay(type, item.id, {
        xPct: Number(xPct.toFixed(2)),
        yPct: Number(yPct.toFixed(2)),
        wPct: Number(wPct.toFixed(2)),
        hPct: Number(hPct.toFixed(2))
      });
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const renderHandles = (type, item, isSelected) => {
    if (!isSelected) return null;
    return CORNERS.map((corner) => (
      <div
        key={corner}
        onPointerDown={(e) => startInteraction(e, 'resize', type, item, corner)}
        className={`absolute w-3 h-3 rounded-sm bg-[#0A84FF] border border-white shadow z-30 ${CORNER_CLASSES[corner]}`}
      />
    ));
  };

  const fontScale = stageSize.height ? stageSize.height / 540 : 1;

  return (
    <div
      ref={stageRef}
      onPointerDown={() => onSelectOverlay(null)}
      className="absolute inset-0 z-20 overflow-hidden select-none"
    >
      {/* Blur Patches */}
      {blurBoxes.map((box) => {
        const isSelected = selectedOverlay?.type === 'blur' && selectedOverlay?.id === box.id;
        return (
          <div
            key={box.id}
            onPointerDown={(e) => startInteraction(e, 'drag', 'blur', box)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSelectOverlay({ type: 'blur', id: box.id });
              onOpenContextMenu({ type: 'blur', id: box.id, x: e.clientX, y: e.clientY });
            }}
            style={{
              left: `${box.xPct}%`,
              top: `${box.yPct}%`,
              width: `${box.wPct}%`,
              height: `${box.hPct}%`,
              backdropFilter: `blur(${box.intensity ?? 14}px)`,
              WebkitBackdropFilter: `blur(${box.intensity ?? 14}px)`
            }}
            className={[
              'group absolute cursor-move rounded-md transition-shadow',
              isSelected
                ? 'ring-2 ring-[#0A84FF] bg-[#0A84FF]/10'
                : 'ring-1 ring-white/25 hover:ring-[#64D2FF]/80 bg-white/[0.03]'
            ].join(' ')}
          >
            <span
              className={[
                'pointer-events-none absolute top-1 left-1.5 rounded bg-slate-950/75 px-1.5 py-0.5 text-[10px] font-medium text-sky-300 transition-opacity',
                isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
              ].join(' ')}
            >
              Blur {box.intensity ?? 14}px
            </span>
            {renderHandles('blur', box, isSelected)}
          </div>
        );
      })}

      {/* Media / Logo Overlays */}
      {mediaOverlays.map((media) => {
        const isSelected = selectedOverlay?.type === 'media' && selectedOverlay?.id === media.id;
        return (
          <div
            key={media.id}
            onPointerDown={(e) => startInteraction(e, 'drag', 'media', media)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSelectOverlay({ type: 'media', id: media.id });
              onOpenContextMenu({ type: 'media', id: media.id, x: e.clientX, y: e.clientY });
            }}
            style={{
              left: `${media.xPct}%`,
              top: `${media.yPct}%`,
              width: `${media.wPct}%`,
              height: `${media.hPct}%`
            }}
            className={[
              'absolute cursor-move rounded',
              isSelected ? 'ring-2 ring-emerald-400' : 'hover:ring-1 hover:ring-emerald-300/70'
            ].join(' ')}
          >
            <img
              src={media.mediaUrl}
              alt={media.name}
              draggable={false}
              style={{ opacity: media.opacity ?? 1 }}
              className="w-full h-full object-contain pointer-events-none"
            />
            {renderHandles('media', media, isSelected)}
          </div>
        );
      })}

      {/* Text Overlays */}
      {textOverlays.map((txt) => {
        const isSelected = selectedOverlay?.type === 'text' && selectedOverlay?.id === txt.id;
        const scaledFontPx = Math.max(8, Math.round((Number(txt.fontSize) || 22) * fontScale));
        return (
          <div
            key={txt.id}
            onPointerDown={(e) => startInteraction(e, 'drag', 'text', txt)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSelectOverlay({ type: 'text', id: txt.id });
              onOpenContextMenu({ type: 'text', id: txt.id, x: e.clientX, y: e.clientY });
            }}
            style={{
              left: `${txt.xPct}%`,
              top: `${txt.yPct}%`,
              width: `${txt.wPct}%`,
              height: `${txt.hPct}%`
            }}
            className={[
              'absolute cursor-move flex items-center justify-center p-1 rounded',
              isSelected ? 'ring-2 ring-yellow-400 bg-yellow-500/5' : 'hover:ring-1 hover:ring-yellow-300/60'
            ].join(' ')}
          >
            <div
              style={{
                color: txt.color || '#ffffff',
                fontSize: `${scaledFontPx}px`,
                lineHeight: 1.6,
                textShadow: txt.shadow !== false ? '0 2px 8px rgba(0,0,0,0.9), 0 0 3px rgba(0,0,0,0.95)' : 'none',
                backgroundColor: txt.badge ? txt.badgeColor || 'rgba(15, 23, 42, 0.85)' : 'transparent',
                padding: txt.badge ? '4px 12px' : '2px 4px',
                borderRadius: txt.badge ? '10px' : '0px'
              }}
              className="pointer-events-none text-center font-semibold break-words w-full khmer-safe"
            >
              {txt.text}
            </div>
            {renderHandles('text', txt, isSelected)}
          </div>
        );
      })}
    </div>
  );
}
