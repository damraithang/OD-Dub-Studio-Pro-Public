export function formatDuration(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatTimerDuration(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatFileSize(bytes) {
  const safe = Number(bytes) || 0;
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function parseTimestampToSeconds(raw) {
  if (typeof raw === 'number') return raw;
  const cleaned = String(raw || '').trim().replace(',', '.');
  const parts = cleaned.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return parts[0] || 0;
}

export function parseSubtitleFile(content) {
  const normalized = String(content || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/^WEBVTT[^\n]*\n+/i, '')
    .trim();

  if (!normalized) return [];

  const blocks = normalized.split(/\n{2,}/);
  const cues = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd());
    const timingLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingLineIdx === -1) continue;

    const timingLine = lines[timingLineIdx];
    const [startRaw, endRawPart] = timingLine.split('-->');
    const endRaw = (endRawPart || '').trim().split(/\s+/)[0];
    const start = parseTimestampToSeconds(startRaw);
    const end = Math.max(start + 0.1, parseTimestampToSeconds(endRaw));
    const text = lines.slice(timingLineIdx + 1).join('\n').trim();
    if (!text) continue;

    const hasKhmer = /[\u1780-\u17ff]/.test(text);
    cues.push({
      id: `sub_${Date.now()}_${cues.length}_${Math.random().toString(36).slice(2, 6)}`,
      start: Number(start.toFixed(2)),
      end: Number(end.toFixed(2)),
      text,
      kmText: hasKhmer ? text : ''
    });
  }

  return cues;
}

export function buildCssFilterString(color = {}) {
  const b = Number(color.brightness ?? 100);
  const c = Number(color.contrast ?? 100);
  const s = Number(color.saturation ?? 100);
  const h = Number(color.hue ?? 0);
  const sep = Number(color.sepia ?? 0);
  const bl = Number(color.blur ?? 0);
  return `brightness(${b}%) contrast(${c}%) saturate(${s}%) hue-rotate(${h}deg) sepia(${sep}%) blur(${bl}px)`;
}

export function clampFloatingMenuPos(x, y, menuWidth = 280, menuHeight = 260) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 760;
  const margin = 12;
  return {
    left: Math.max(margin, Math.min(x, vw - menuWidth - margin)),
    top: Math.max(margin, Math.min(y, vh - menuHeight - margin))
  };
}

export function cloneFxOverlayState(proj = null) {
  return {
    blurBoxes: Array.isArray(proj?.blurBoxes) ? proj.blurBoxes.map((b) => ({ ...b })) : [],
    mediaOverlays: Array.isArray(proj?.mediaOverlays) ? proj.mediaOverlays.map((m) => ({ ...m })) : [],
    textOverlays: Array.isArray(proj?.textOverlays) ? proj.textOverlays.map((t) => ({ ...t })) : []
  };
}

export function hasAnyFxOverlay(proj = null) {
  return (
    (Array.isArray(proj?.blurBoxes) && proj.blurBoxes.length > 0) ||
    (Array.isArray(proj?.mediaOverlays) && proj.mediaOverlays.length > 0) ||
    (Array.isArray(proj?.textOverlays) && proj.textOverlays.length > 0)
  );
}

export function applyFxOverlayToAllProjects(
  prevProjects = {},
  videoIds = [],
  sourceVideoId,
  updater,
  defaultSubtitleStyle = null,
  createDefaultProjectFn
) {
  if (!sourceVideoId) {
    return { nextProjects: prevProjects, updatedSource: null, overlayVisible: true };
  }
  const current = prevProjects[sourceVideoId] || createDefaultProjectFn(null, defaultSubtitleStyle);
  const updatedSource = typeof updater === 'function' ? updater(current) : { ...current, ...updater };
  const sourceOverlayVisible = updatedSource?.trackVisibility?.overlay !== false;
  const allIds = new Set([
    ...Object.keys(prevProjects || {}),
    ...(Array.isArray(videoIds) ? videoIds : []),
    sourceVideoId
  ]);
  const nextProjects = { ...prevProjects, [sourceVideoId]: updatedSource };

  for (const vid of allIds) {
    if (!vid || vid === sourceVideoId) continue;
    const base = prevProjects[vid] || createDefaultProjectFn(null, defaultSubtitleStyle);
    const fx = cloneFxOverlayState(updatedSource);
    const prevVis = base.trackVisibility || { video: true, audio: true, subtitles: true, overlay: true };
    nextProjects[vid] = {
      ...base,
      ...fx,
      trackVisibility: {
        ...prevVis,
        overlay: sourceOverlayVisible
      }
    };
  }

  return { nextProjects, updatedSource, overlayVisible: sourceOverlayVisible };
}
