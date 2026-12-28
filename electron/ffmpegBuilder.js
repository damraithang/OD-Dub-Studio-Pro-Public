const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { probeVideoDimensionsSync } = require('./ffprobe');

const _nvencSupportCache = new Map();

function isNvencAvailable(ffmpegPath = 'ffmpeg') {
  const key = String(ffmpegPath || 'ffmpeg');
  if (_nvencSupportCache.has(key)) {
    return _nvencSupportCache.get(key);
  }
  let supported = false;
  try {
    execFileSync(
      key,
      [
        '-y',
        '-f', 'lavfi',
        '-i', 'color=c=black:s=256x256:d=0.1',
        '-c:v', 'h264_nvenc',
        '-preset', 'p5',
        '-pix_fmt', 'yuv420p',
        '-f', 'null',
        '-'
      ],
      { stdio: 'ignore', timeout: 4000, windowsHide: true }
    );
    supported = true;
  } catch {
    supported = false;
  }
  _nvencSupportCache.set(key, supported);
  return supported;
}

const ASPECT_RESOLUTIONS = {
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 }
};

function getTargetResolution(aspectRatio = 'original', sourceVideo = null) {
  if (aspectRatio === 'original' || !aspectRatio) {
    const sw = Math.round(Number(sourceVideo?.width) || 0);
    const sh = Math.round(Number(sourceVideo?.height) || 0);
    if (sw > 0 && sh > 0) {
      return {
        width: Math.max(2, sw % 2 === 0 ? sw : sw - 1),
        height: Math.max(2, sh % 2 === 0 ? sh : sh - 1)
      };
    }
    return ASPECT_RESOLUTIONS['16:9'];
  }
  return ASPECT_RESOLUTIONS[aspectRatio] || ASPECT_RESOLUTIONS['9:16'];
}

function escapeFFmpegFilterPath(filePath) {
  return String(filePath)
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

function escapeDrawtext(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%')
    .replace(/\r?\n/g, '\\n');
}

function hexToAssColor(hex = '#ffffff', alpha01 = 1) {
  const clean = String(hex).replace('#', '').trim();
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, 'F').slice(0, 6);
  const r = full.slice(0, 2).toUpperCase();
  const g = full.slice(2, 4).toUpperCase();
  const b = full.slice(4, 6).toUpperCase();
  // ASS alpha: 00 = opaque, FF = transparent
  const aByte = Math.max(0, Math.min(255, Math.round((1 - alpha01) * 255)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `&H${aByte}${b}${g}${r}`;
}

function formatAssTime(sec) {
  const safe = Math.max(0, Number(sec) || 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

const KANTUMRUY_ASS_SCALE = 1.488;

function hasFiniteNum(v) {
  return v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
}

function generateAssContent(project, resolution) {
  const { width, height } = resolution;
  const subStyle = project.subtitleStyle || {};
  const cssFontSize = Math.max(10, Math.round(((Number(subStyle.fontSize) || 22) / 540) * height));
  const fontSize = Math.round(cssFontSize * KANTUMRUY_ASS_SCALE);
  const showBg = subStyle.showBg !== false;
  const primaryColor = hexToAssColor(subStyle.color || '#ffffff', 1);
  const boxFillColor = hexToAssColor(subStyle.bgColor || '#090d16', showBg ? 0.85 : 0);
  const outlineColor = showBg ? boxFillColor : hexToAssColor('#000000', 0.92);
  const backColor = hexToAssColor('#000000', showBg ? 0.55 : 0);
  const borderStyle = showBg ? 3 : 1;
  const outlineSize = showBg
    ? Math.max(4, Math.round(cssFontSize * 0.17))
    : Math.max(1.5, Math.round(cssFontSize * 0.045 * 10) / 10);
  const shadowSize = showBg ? 0 : 1.5;
  const marginH = Math.max(20, Math.round(width * 0.04));
  const marginV = Math.max(36, Math.round(height * 0.06));
  const fontName = 'Kantumruy Pro';

  const lines = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: SubDefault,${fontName},${fontSize},${primaryColor},&H000000FF,${outlineColor},${backColor},-1,0,0,0,100,100,0,0,${borderStyle},${outlineSize},${shadowSize},5,${marginH},${marginH},${marginV},1`,
    `Style: OverlayText,${fontName},42,&H00FFFFFF,&H000000FF,&H00000000,&H99000000,-1,0,0,0,100,100,0,0,1,2,2,5,10,10,10,1`,
    `Style: OverlayTextBadge,${fontName},42,&H00FFFFFF,&H000000FF,&HD9170F0A,&H80000000,-1,0,0,0,100,100,0,0,3,10,0,5,10,10,10,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
  ];

  const vis = project.trackVisibility || {};
  const showSubtitles = vis.subtitles !== false;
  const showOverlay = vis.overlay !== false;

  const subXPct = Math.max(4, Math.min(96, hasFiniteNum(subStyle.xPct) ? Number(subStyle.xPct) : 50));
  const subYPct = Math.max(4, Math.min(96, hasFiniteNum(subStyle.yPct) ? Number(subStyle.yPct) : 90));
  const subPosTag = `{\\an5\\pos(${Math.round((subXPct / 100) * width)},${Math.round((subYPct / 100) * height)})}`;

  // Subtitles live relative to the main video timeline; intro concat happens AFTER filtering main_v,
  // so subtitle timestamps remain aligned with main video time.
  if (showSubtitles) {
    for (const cue of project.subtitles || []) {
      const start = Number(cue.start) || 0;
      const end = Math.max(start + 0.1, Number(cue.end) || start + 2);
      const rawText = String(cue.kmText || cue.text || '').trim();
      if (!rawText) continue;
      const assText = rawText.replace(/\r?\n/g, '\\N');
      lines.push(`Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},SubDefault,,0,0,0,,${subPosTag}${assText}`);
    }
  }

  // Render Text overlays via libass centered in box (xPct..xPct+wPct, yPct..yPct+hPct) matching CSS flex-center
  const totalDuration = Math.max(3600, Number(project.duration) || 3600);
  if (showOverlay) {
    for (const txt of project.textOverlays || []) {
      const content = String(txt.text || '').trim();
      if (!content) continue;
      const txPct = hasFiniteNum(txt.xPct) ? Number(txt.xPct) : 10;
      const tyPct = hasFiniteNum(txt.yPct) ? Number(txt.yPct) : 10;
      const twPct = hasFiniteNum(txt.wPct) ? Number(txt.wPct) : 35;
      const thPct = hasFiniteNum(txt.hPct) ? Number(txt.hPct) : 12;
      const cx = Math.round(((txPct + twPct / 2) / 100) * width);
      const cy = Math.round(((tyPct + thPct / 2) / 100) * height);
      const cssScaledSize = Math.max(8, Math.round(((Number(txt.fontSize) || 22) / 540) * height));
      const scaledSize = Math.round(cssScaledSize * KANTUMRUY_ASS_SCALE);
      const txtColor = hexToAssColor(txt.color || '#ffffff', 1);
      const hasBadge = Boolean(txt.badge);
      const badgeColor = hexToAssColor(txt.badgeColor || '#0f172a', hasBadge ? 0.85 : 0);
      const shadowDepth = hasBadge ? 0 : txt.shadow !== false ? 3 : 0;
      const outlineWidth = hasBadge ? Math.max(4, Math.round(cssScaledSize * 0.18)) : 2;
      const escaped = content.replace(/\r?\n/g, '\\N');
      const styleName = hasBadge ? 'OverlayTextBadge' : 'OverlayText';
      const overrideTags = [
        `\\an5`,
        `\\pos(${cx},${cy})`,
        `\\fs${scaledSize}`,
        `\\c${txtColor}`,
        `\\3c${hasBadge ? badgeColor : '&H00000000'}`,
        `\\4c&H99000000`,
        `\\bord${outlineWidth}`,
        `\\shad${shadowDepth}`
      ].join('');

      lines.push(
        `Dialogue: 1,${formatAssTime(0)},${formatAssTime(totalDuration)},${styleName},,0,0,0,,{${overrideTags}}${escaped}`
      );
    }
  }

  return lines.join('\n');
}

function buildFFmpegExportCommand({
  ffmpegPath = 'ffmpeg',
  inputVideoPath,
  outputPath,
  dubAudioPath = null,
  hasSourceAudio = true,
  fps = 30,
  sourceWidth = null,
  sourceHeight = null,
  project = {},
  assFilePath = null,
  fontsDir = null,
  forceCpuEncoder = false,
  disableStreamCopy = false
}) {
  let rawSw = Math.round(Number(sourceWidth ?? project.sourceWidth) || 0);
  let rawSh = Math.round(Number(sourceHeight ?? project.sourceHeight) || 0);
  if ((rawSw <= 0 || rawSh <= 0) && inputVideoPath) {
    const probedDims = probeVideoDimensionsSync(inputVideoPath);
    if (probedDims) {
      rawSw = probedDims.width;
      rawSh = probedDims.height;
    }
  }
  const evenSw = rawSw > 0 ? Math.max(2, rawSw % 2 === 0 ? rawSw : rawSw - 1) : 0;
  const evenSh = rawSh > 0 ? Math.max(2, rawSh % 2 === 0 ? rawSh : rawSh - 1) : 0;
  const resolution = getTargetResolution(project.aspectRatio || 'original', {
    width: evenSw || sourceWidth || project.sourceWidth,
    height: evenSh || sourceHeight || project.sourceHeight
  });
  const { width, height } = resolution;
  const fitMode = project.fitMode === 'cover' ? 'cover' : 'contain';
  const vis = project.trackVisibility || {};
  const showVideo = vis.video !== false;
  const showAudio = vis.audio !== false;
  const showSubtitles = vis.subtitles !== false;
  const showOverlay = vis.overlay !== false;

  const inputs = [];
  let nextInputIdx = 0;

  // Input 0: Main video
  inputs.push('-i', inputVideoPath);
  const videoInputIdx = nextInputIdx++;

  // Optional Dubbed/Mixed Audio Input
  let dubInputIdx = null;
  if (showAudio && dubAudioPath && fs.existsSync(dubAudioPath)) {
    inputs.push('-i', dubAudioPath);
    dubInputIdx = nextInputIdx++;
  }

  // Optional Logo / Media Overlays
  const mediaInputs = [];
  if (showOverlay) {
    for (const media of project.mediaOverlays || []) {
      if (media.filePath && fs.existsSync(media.filePath)) {
        inputs.push('-i', media.filePath);
        mediaInputs.push({ ...media, inputIdx: nextInputIdx++ });
      }
    }
  }

  // Optional Intro Thumbnail (0.25s default)
  const intro = project.introThumb || {};
  const introEnabled = Boolean(showVideo && intro.enabled && intro.filePath && fs.existsSync(intro.filePath));
  const introDuration = Math.max(0.05, Math.min(10, Number(intro.duration) || 0.25));
  let introInputIdx = null;
  if (introEnabled) {
    inputs.push('-loop', '1', '-t', introDuration.toFixed(3), '-framerate', String(Math.round(fps || 30)), '-i', intro.filePath);
    introInputIdx = nextInputIdx++;
  }

  // 2. Color filters (precomputed so unfiltered original-size exports can stream-copy video)
  const color = project.color || {};
  const brightnessPct = Number(color.brightness ?? 100);
  const contrastPct = Number(color.contrast ?? 100);
  const saturationPct = Number(color.saturation ?? 100);
  const hueDeg = Number(color.hue ?? 0);
  const sepiaPct = Number(color.sepia ?? 0);
  const globalBlur = Number(color.blur ?? 0);

  const colorParts = [];
  if (brightnessPct !== 100 || contrastPct !== 100 || saturationPct !== 100) {
    // Map CSS brightness(50..150%) to FFmpeg eq additive brightness (-0.25..+0.25)
    const eqBright = ((brightnessPct - 100) / 100) * 0.5;
    const eqContrast = Math.max(0.1, contrastPct / 100);
    const eqSat = Math.max(0, saturationPct / 100);
    colorParts.push(`eq=brightness=${eqBright.toFixed(3)}:contrast=${eqContrast.toFixed(3)}:saturation=${eqSat.toFixed(3)}`);
  }
  if (hueDeg !== 0) {
    colorParts.push(`hue=h=${hueDeg.toFixed(1)}`);
  }
  if (sepiaPct > 0) {
    const s = Math.max(0, Math.min(1, sepiaPct / 100));
    const inv = 1 - s;
    const rr = (inv + s * 0.393).toFixed(3);
    const rg = (s * 0.769).toFixed(3);
    const rb = (s * 0.189).toFixed(3);
    const gr = (s * 0.349).toFixed(3);
    const gg = (inv + s * 0.686).toFixed(3);
    const gb = (s * 0.168).toFixed(3);
    const br = (s * 0.272).toFixed(3);
    const bg = (s * 0.534).toFixed(3);
    const bb = (inv + s * 0.131).toFixed(3);
    colorParts.push(`colorchannelmixer=${rr}:${rg}:${rb}:0:${gr}:${gg}:${gb}:0:${br}:${bg}:${bb}:0`);
  }
  if (globalBlur > 0) {
    colorParts.push(`gblur=sigma=${globalBlur.toFixed(2)}`);
  }

  const hasVisibleSubs = showSubtitles && (project.subtitles || []).length > 0;
  const hasVisibleText = showOverlay && (project.textOverlays || []).length > 0;
  const hasSubsOrText = hasVisibleSubs || hasVisibleText;
  const hasBlurBoxes = showOverlay && (project.blurBoxes || []).length > 0;
  const flipHorizontal = Boolean(project.flipHorizontal);
  const hasVideoEdits =
    Boolean(disableStreamCopy) ||
    !showVideo ||
    flipHorizontal ||
    evenSw <= 0 ||
    evenSh <= 0 ||
    width !== evenSw ||
    height !== evenSh ||
    colorParts.length > 0 ||
    hasBlurBoxes ||
    mediaInputs.length > 0 ||
    (hasSubsOrText && Boolean(assFilePath)) ||
    introEnabled;

  const activeAudioInputIdx = !showAudio
    ? null
    : (dubInputIdx !== null ? dubInputIdx : (hasSourceAudio ? videoInputIdx : null));

  if (!hasVideoEdits) {
    const copyArgs = ['-y', ...inputs, '-map', `${videoInputIdx}:v:0`];
    if (activeAudioInputIdx !== null) {
      copyArgs.push(
        '-map', `${activeAudioInputIdx}:a:0`,
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-ar', '44100',
        '-ac', '2'
      );
    } else {
      copyArgs.push('-c:v', 'copy', '-an');
    }
    copyArgs.push('-movflags', '+faststart', '-progress', 'pipe:1', outputPath);
    return {
      executable: ffmpegPath,
      args: copyArgs,
      filterComplex: '',
      resolution,
      encoder: 'stream-copy',
      isStreamCopy: true
    };
  }

  const filterChains = [];
  let currentV = `[${videoInputIdx}:v]`;

  // 1. Optional Horizontal Flip + Aspect Ratio scale + pad/crop (or black frame if V1 Video track is hidden)
  const scaleStep = fitMode === 'cover'
    ? `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`
    : `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`;
  const flipPrefix = showVideo && flipHorizontal ? 'hflip,' : '';
  filterChains.push(
    showVideo
      ? `${currentV}${flipPrefix}${scaleStep}[v_scaled]`
      : `${currentV}${scaleStep},drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill[v_scaled]`
  );
  currentV = '[v_scaled]';

  if (showVideo && colorParts.length > 0) {
    filterChains.push(`${currentV}${colorParts.join(',')}[v_color]`);
    currentV = '[v_color]';
  }

  // 3. Blur patches (crop -> gblur -> overlay)
  if (showOverlay) {
    (project.blurBoxes || []).forEach((box, idx) => {
      const bxPct = hasFiniteNum(box.xPct) ? Number(box.xPct) : 0;
      const byPct = hasFiniteNum(box.yPct) ? Number(box.yPct) : 0;
      const bwPct = hasFiniteNum(box.wPct) ? Number(box.wPct) : 20;
      const bhPct = hasFiniteNum(box.hPct) ? Number(box.hPct) : 10;
      const bx = Math.max(0, Math.min(width - 8, Math.round((bxPct / 100) * width)));
      const by = Math.max(0, Math.min(height - 8, Math.round((byPct / 100) * height)));
      const bw = Math.max(8, Math.min(width - bx, Math.round((bwPct / 100) * width)));
      const bh = Math.max(8, Math.min(height - by, Math.round((bhPct / 100) * height)));
      const sigma = Math.max(1, Number(box.intensity) || 14);

      filterChains.push(`${currentV}split=2[v_base_${idx}][v_bsrc_${idx}]`);
      filterChains.push(`[v_bsrc_${idx}]crop=${bw}:${bh}:${bx}:${by},gblur=sigma=${sigma.toFixed(1)}:steps=2[v_blur_${idx}]`);
      filterChains.push(`[v_base_${idx}][v_blur_${idx}]overlay=${bx}:${by}[v_blurred_${idx}]`);
      currentV = `[v_blurred_${idx}]`;
    });
  }

  // 4. Logo / Media Overlays (object-contain centered inside [mx, my, mw, mh] box matching Preview)
  mediaInputs.forEach((media, idx) => {
    const mxPct = hasFiniteNum(media.xPct) ? Number(media.xPct) : 5;
    const myPct = hasFiniteNum(media.yPct) ? Number(media.yPct) : 5;
    const mwPct = hasFiniteNum(media.wPct) ? Number(media.wPct) : 18;
    const mhPct = hasFiniteNum(media.hPct) ? Number(media.hPct) : 12;
    const mx = Math.round((mxPct / 100) * width);
    const my = Math.round((myPct / 100) * height);
    const mw = Math.max(16, Math.round((mwPct / 100) * width));
    const mh = Math.max(16, Math.round((mhPct / 100) * height));
    const opacity = Math.max(0.05, Math.min(1, Number(media.opacity ?? 1)));

    filterChains.push(
      `[${media.inputIdx}:v]format=rgba,scale=${mw}:${mh}:force_original_aspect_ratio=decrease,colorchannelmixer=aa=${opacity.toFixed(2)}[m_logo_${idx}]`
    );
    filterChains.push(`${currentV}[m_logo_${idx}]overlay=${mx}+(${mw}-w)/2:${my}+(${mh}-h)/2:format=auto[v_media_${idx}]`);
    currentV = `[v_media_${idx}]`;
  });

  // 5. Subtitles + Text Overlays via libass (and clean fallback note if ASS file not provided)
  if (hasSubsOrText && assFilePath) {
    const escAss = escapeFFmpegFilterPath(assFilePath);
    const fontsArg = fontsDir && fs.existsSync(fontsDir)
      ? `:fontsdir='${escapeFFmpegFilterPath(fontsDir)}'`
      : '';
    filterChains.push(`${currentV}ass='${escAss}'${fontsArg}[v_subbed]`);
    currentV = '[v_subbed]';
  }

  // 6. Intro Thumbnail concatenation (0.25s before main video)
  let finalVideoPad = currentV;
  let finalAudioPad = null;

  if (introEnabled && introInputIdx !== null) {
    const introScale = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p`;
    filterChains.push(`[${introInputIdx}:v]${introScale}[v_intro]`);
    filterChains.push(`${currentV}format=yuv420p,setsar=1[v_main_norm]`);
    filterChains.push(`[v_intro][v_main_norm]concat=n=2:v=1:a=0[v_out]`);
    finalVideoPad = '[v_out]';

    if (activeAudioInputIdx !== null) {
      filterChains.push(
        `anullsrc=channel_layout=stereo:sample_rate=44100,atrim=duration=${introDuration.toFixed(3)}[a_intro]`
      );
      filterChains.push(
        `[${activeAudioInputIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a_main]`
      );
      filterChains.push(`[a_intro][a_main]concat=n=2:v=0:a=1[a_out]`);
      finalAudioPad = '[a_out]';
    }
  } else {
    filterChains.push(`${currentV}format=yuv420p[v_out]`);
    finalVideoPad = '[v_out]';
    if (activeAudioInputIdx !== null) {
      filterChains.push(
        `[${activeAudioInputIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a_out]`
      );
      finalAudioPad = '[a_out]';
    }
  }

  const args = [
    '-y',
    ...inputs,
    '-filter_complex',
    filterChains.join(';'),
    '-map',
    finalVideoPad
  ];

  if (finalAudioPad) {
    args.push('-map', finalAudioPad, '-c:a', 'aac', '-b:a', '192k');
  } else {
    args.push('-an');
  }

  const useNvenc = !forceCpuEncoder && isNvencAvailable(ffmpegPath);
  if (useNvenc) {
    args.push(
      '-c:v',
      'h264_nvenc',
      '-preset',
      'p1',
      '-rc',
      'vbr',
      '-cq',
      '23',
      '-b:v',
      '0',
      '-maxrate',
      '6M',
      '-bufsize',
      '12M',
      '-pix_fmt',
      'yuv420p'
    );
  } else {
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'faster',
      '-crf',
      '19',
      '-pix_fmt',
      'yuv420p'
    );
  }

  args.push(
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    outputPath
  );

  return {
    executable: ffmpegPath,
    args,
    filterComplex: filterChains.join(';'),
    resolution,
    encoder: useNvenc ? 'h264_nvenc' : 'libx264'
  };
}

module.exports = {
  ASPECT_RESOLUTIONS,
  getTargetResolution,
  escapeFFmpegFilterPath,
  escapeDrawtext,
  generateAssContent,
  isNvencAvailable,
  buildFFmpegExportCommand
};
