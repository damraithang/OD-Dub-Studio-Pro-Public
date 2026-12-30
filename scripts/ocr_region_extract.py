import argparse
import json
import os
from pathlib import Path


def _load_label_font(size=18):
    from PIL import ImageFont

    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _clamp_regions(raw_regions):
    cleaned = []
    for idx, reg in enumerate(raw_regions or []):
        if not isinstance(reg, dict):
            continue
        try:
            x = float(reg.get("xPct", 0))
            y = float(reg.get("yPct", 0))
            w = float(reg.get("wPct", 0))
            h = float(reg.get("hPct", 0))
        except (TypeError, ValueError):
            continue
        x = max(0.0, min(98.0, x))
        y = max(0.0, min(98.0, y))
        w = max(2.0, min(100.0 - x, w))
        h = max(2.0, min(100.0 - y, h))
        cleaned.append({
            "index": idx,
            "id": str(reg.get("id") or f"ocr_{idx + 1}"),
            "label": str(reg.get("label") or f"OCR #{idx + 1}"),
            "xPct": x,
            "yPct": y,
            "wPct": w,
            "hPct": h,
        })
    return cleaned


def _compute_crop_signature(rgb_crop):
    import numpy as np
    from PIL import Image, ImageFilter

    gray_im = Image.fromarray(rgb_crop, mode="RGB").convert("L")
    src_w, src_h = gray_im.size
    sig_w = min(480, max(160, src_w))
    sig_h = max(24, min(120, int(round(src_h * (sig_w / float(max(1, src_w)))))))
    resized = gray_im.resize((sig_w, sig_h), Image.Resampling.BILINEAR)
    # Local background subtraction isolates crisp glyph strokes (white/yellow/dark text) even over bright moving clouds/robes
    bg = resized.filter(ImageFilter.BoxBlur(radius=4))
    arr = np.asarray(resized, dtype=np.float32)
    bg_arr = np.asarray(bg, dtype=np.float32)
    local_diff = arr - bg_arr

    # Sharp horizontal stroke transitions (Chinese/Khmer/Latin characters have dense vertical stroke edges)
    dx = np.abs(np.diff(arr, axis=1, prepend=arr[:, :1]))
    dy = np.abs(np.diff(arr, axis=0, prepend=arr[:1, :]))

    bright_core = (local_diff > 28.0) & (arr > 155.0) & ((dx > 18.0) | (dy > 18.0))
    dark_core = (local_diff < -32.0) & (arr < 80.0) & ((dx > 20.0) | (dy > 20.0))
    stroke_mask = (np.abs(local_diff) > 26.0) & ((dx + dy) > 36.0)
    # Text mask emphasizes high-contrast bright/dark glyph cores; fallback to stroke_mask for colored text
    bright_ratio = float(bright_core.mean())
    dark_ratio = float(dark_core.mean())
    stroke_ratio = float(stroke_mask.mean())

    # Vertical transition density per row detects crisp horizontal line(s) of text
    row_dx = (dx > 26.0).mean(axis=1)
    best_row_density = float(row_dx.max()) if row_dx.size else 0.0
    # Top-5 rows average avoids single-line scan noise while catching thin single-line captions
    if row_dx.size >= 5:
        top_rows_density = float(np.sort(row_dx)[-5:].mean())
    else:
        top_rows_density = best_row_density

    # Compact text-band focus (middle 70%) stops moving sleeves/borders from splitting identical center subtitles
    x_pad = int(sig_w * 0.15)
    center_bright = bright_core[:, x_pad:sig_w - x_pad] if sig_w >= 40 else bright_core
    center_stroke = stroke_mask[:, x_pad:sig_w - x_pad] if sig_w >= 40 else stroke_mask

    # Text mask emphasizes high-contrast bright/dark glyph cores; fallback to stroke_mask for colored text
    bright_ratio = float(bright_core.mean())
    dark_ratio = float(dark_core.mean())
    stroke_ratio = float(stroke_mask.mean())

    # Vertical transition density per row detects crisp horizontal line(s) of text
    row_dx = (dx > 26.0).mean(axis=1)
    best_row_density = float(row_dx.max()) if row_dx.size else 0.0
    # Top-5 rows average avoids single-line scan noise while catching thin single-line captions
    if row_dx.size >= 5:
        top_rows_density = float(np.sort(row_dx)[-5:].mean())
    else:
        top_rows_density = best_row_density

    text_score = float(bright_ratio * 3.0 + top_rows_density * 1.5 + stroke_ratio)
    return {
        "bright_core": bright_core,
        "center_bright": center_bright,
        "stroke_mask": stroke_mask,
        "center_stroke": center_stroke,
        "arr": arr,
        "bright_ratio": bright_ratio,
        "dark_ratio": dark_ratio,
        "stroke_ratio": stroke_ratio,
        "top_rows_density": top_rows_density,
        "text_score": text_score,
        "std_val": float(arr.std()),
        "sharpness": float((dx + dy).var()),
        "shape": (sig_h, sig_w),
    }


def _has_candidate_text(sig):
    # Blank sky, smoke, solid black, soft robes fail horizontal stroke density & high-contrast glyph core checks
    if sig["std_val"] < 8.0 and sig["stroke_ratio"] < 0.004:
        return False
    # Crisp bright subtitle text (white/yellow/cyan): even a 2-char caption like "斩" or "师父" hits >= 0.0020 or top_rows >= 0.015
    if sig["bright_ratio"] >= 0.0018 and sig["top_rows_density"] >= 0.012:
        return True
    # Colored or outlined text (dark/red/gold text on bright or noisy background)
    if sig["stroke_ratio"] >= 0.012 and sig["top_rows_density"] >= 0.032:
        return True
    # High-contrast dark text on bright banner
    if sig["dark_ratio"] >= 0.003 and sig["top_rows_density"] >= 0.018:
        return True
    return False


def _dilate_bool_3x3(mask):
    out = mask.copy()
    out[:-1, :] |= mask[1:, :]
    out[1:, :] |= mask[:-1, :]
    out[:, :-1] |= mask[:, 1:]
    out[:, 1:] |= mask[:, :-1]
    return out


def _mask_pair_same(ma, mb, min_pixels=16, min_low=0.52, min_avg=0.64):
    import numpy as np

    ca = int(ma.sum())
    cb = int(mb.sum())
    if ca < min_pixels or cb < min_pixels:
        return False
    ma_d = _dilate_bool_3x3(ma)
    mb_d = _dilate_bool_3x3(mb)
    hit_a = int(np.logical_and(ma, mb_d).sum()) / float(ca)
    hit_b = int(np.logical_and(mb, ma_d).sum()) / float(cb)
    return min(hit_a, hit_b) >= min_low and (0.5 * (hit_a + hit_b)) >= min_avg


def _is_same_text_frame(sig_a, sig_b):
    import numpy as np

    if sig_a["shape"] != sig_b["shape"]:
        return False

    # 1) Compare center-band bright subtitle glyph cores (ignores moving robes/sleeves/sparks at the edges!)
    if _mask_pair_same(sig_a["center_bright"], sig_b["center_bright"], min_pixels=14, min_low=0.50, min_avg=0.64):
        return True

    # 2) Full-width bright glyph overlap (for off-center or corner OCR boxes)
    if _mask_pair_same(sig_a["bright_core"], sig_b["bright_core"], min_pixels=16, min_low=0.56, min_avg=0.70):
        return True

    # 3) Fallback: center-band stroke overlap for colored/outlined non-white subtitles
    if _mask_pair_same(sig_a["center_stroke"], sig_b["center_stroke"], min_pixels=28, min_low=0.54, min_avg=0.66):
        return True

    # 4) Near-static crop fallback
    gray_mad = float(np.mean(np.abs(sig_a["arr"] - sig_b["arr"])))
    return gray_mad < 7.0


def _resize_strip(rgb_crop, max_w=680):
    from PIL import Image

    im = Image.fromarray(rgb_crop, mode="RGB")
    if im.width > max_w:
        new_h = max(24, int(round(im.height * (max_w / float(im.width)))))
        im = im.resize((max_w, new_h), Image.Resampling.BILINEAR)
    elif im.width < 320 and im.width > 0:
        scale = min(2.5, 420.0 / float(im.width))
        im = im.resize(
            (max(24, int(round(im.width * scale))), max(24, int(round(im.height * scale)))),
            Image.Resampling.BICUBIC,
        )
    return im


def _extract_region_events(video_path, regions, sample_fps=2.0, max_events=420):
    import av

    events_by_region = [[] for _ in regions]
    active_seg = [None for _ in regions]
    step_sec = 1.0 / max(0.5, min(5.0, float(sample_fps)))

    with av.open(video_path) as container:
        vstreams = [s for s in container.streams if s.type == "video"]
        if not vstreams:
            return []
        stream = vstreams[0]
        stream.thread_type = "AUTO"
        tb = float(stream.time_base) if stream.time_base else (1.0 / 1000.0)
        dur_sec = float(stream.duration * tb) if stream.duration else (
            float(container.duration / av.time_base) if container.duration else 0.0
        )

        next_sample_t = 0.0
        last_t = 0.0

        def close_segment(r_idx, end_t):
            seg = active_seg[r_idx]
            if seg is None:
                return
            seg_end = max(seg["start"] + step_sec, end_t)
            events_by_region[r_idx].append({
                "regionIndex": r_idx,
                "regionLabel": regions[r_idx]["label"],
                "start": round(seg["start"], 2),
                "end": round(seg_end, 2),
                "image": seg["best_img"],
                "text_score": seg["best_text_score"],
            })
            active_seg[r_idx] = None

        for frame in container.decode(stream):
            if frame.pts is not None:
                cur_t = float(frame.pts * tb)
            else:
                cur_t = last_t + (1.0 / 30.0)
            last_t = cur_t
            if cur_t + 0.005 < next_sample_t:
                continue
            next_sample_t = cur_t + step_sec

            rgb_arr = frame.to_ndarray(format="rgb24")
            fh, fw = rgb_arr.shape[0], rgb_arr.shape[1]

            for r_idx, reg in enumerate(regions):
                x0 = max(0, min(fw - 1, int(round((reg["xPct"] / 100.0) * fw))))
                y0 = max(0, min(fh - 1, int(round((reg["yPct"] / 100.0) * fh))))
                x1 = max(x0 + 2, min(fw, int(round(((reg["xPct"] + reg["wPct"]) / 100.0) * fw))))
                y1 = max(y0 + 2, min(fh, int(round(((reg["yPct"] + reg["hPct"]) / 100.0) * fh))))
                crop = rgb_arr[y0:y1, x0:x1]
                sig = _compute_crop_signature(crop)

                if not _has_candidate_text(sig):
                    close_segment(r_idx, cur_t)
                    continue

                cur_seg = active_seg[r_idx]
                if cur_seg is not None and _is_same_text_frame(cur_seg["anchor_sig"], sig):
                    cur_seg["end"] = cur_t + step_sec
                    # Keep the sharpest text frame inside this subtitle's screen lifetime
                    if sig["sharpness"] > cur_seg["best_sharpness"]:
                        cur_seg["best_sharpness"] = sig["sharpness"]
                        cur_seg["best_text_score"] = max(cur_seg["best_text_score"], sig["text_score"])
                        cur_seg["best_img"] = _resize_strip(crop)
                else:
                    close_segment(r_idx, cur_t)
                    active_seg[r_idx] = {
                        "start": cur_t,
                        "end": cur_t + step_sec,
                        "anchor_sig": sig,
                        "best_sharpness": sig["sharpness"],
                        "best_text_score": sig["text_score"],
                        "best_img": _resize_strip(crop),
                    }

        final_end = max(last_t, dur_sec) if dur_sec > 0 else last_t + step_sec
        for r_idx in range(len(regions)):
            close_segment(r_idx, final_end)

    all_events = []
    for ev_list in events_by_region:
        all_events.extend(ev_list)

    # NEVER delete single-frame (0.5s) subtitle lines! Only cap extreme runaway scenes by text_score.
    if len(all_events) > max_events:
        all_events.sort(key=lambda e: e["text_score"], reverse=True)
        all_events = all_events[:max_events]

    all_events.sort(key=lambda e: (e["start"], e["regionIndex"]))
    return all_events


def build_ocr_boards(video_path, raw_regions, out_dir, sample_fps=2.0, max_per_board=20):
    from PIL import Image, ImageDraw

    regions = _clamp_regions(raw_regions)
    if not regions:
        return {"ok": True, "events": [], "boards": [], "regionsUsed": 0}

    os.makedirs(out_dir, exist_ok=True)
    events = _extract_region_events(video_path, regions, sample_fps=sample_fps)
    if not events:
        return {"ok": True, "events": [], "boards": [], "regionsUsed": len(regions)}

    font = _load_label_font(17)
    label_h = 26
    pad = 6
    boards = []
    serialized_events = []

    for b_idx, start_i in enumerate(range(0, len(events), max_per_board)):
        chunk = events[start_i:start_i + max_per_board]
        labeled_tiles = []
        for local_i, ev in enumerate(chunk):
            global_i = start_i + local_i
            im = ev["image"]
            tile_w = max(240, im.width)
            tile_h = im.height + label_h
            tile = Image.new("RGB", (tile_w, tile_h), (14, 18, 28))
            draw = ImageDraw.Draw(tile)
            # Label bar placed ABOVE the cropped region so zero characters inside the crop are covered
            draw.rectangle([0, 0, tile_w, label_h], fill=(20, 24, 34))
            lbl = f"[{local_i}] R{ev['regionIndex'] + 1} {ev['start']:.2f}s-{ev['end']:.2f}s"
            draw.text((8, 4), lbl, fill=(255, 224, 72), font=font)
            offset_x = (tile_w - im.width) // 2
            tile.paste(im, (offset_x, label_h))
            labeled_tiles.append(tile)

            serialized_events.append({
                "globalIndex": global_i,
                "batchIndex": b_idx,
                "i": local_i,
                "regionIndex": ev["regionIndex"],
                "regionLabel": ev["regionLabel"],
                "start": ev["start"],
                "end": ev["end"],
            })

        max_tw = max(t.width for t in labeled_tiles)
        max_th = max(t.height for t in labeled_tiles)
        aspect = max_tw / float(max(1, max_th))
        cols = 2 if (len(labeled_tiles) >= 6 or (len(labeled_tiles) > 1 and aspect < 3.4)) else 1
        rows = (len(labeled_tiles) + cols - 1) // cols
        canvas_w = cols * max_tw + (cols + 1) * pad
        canvas_h = rows * max_th + (rows + 1) * pad
        canvas = Image.new("RGB", (canvas_w, canvas_h), (8, 10, 16))
        for pos, tile in enumerate(labeled_tiles):
            r, c = divmod(pos, cols)
            x = pad + c * (max_tw + pad)
            y = pad + r * (max_th + pad)
            canvas.paste(tile, (x, y))

        out_path = os.path.join(out_dir, f"ocr_board_{b_idx}.jpg")
        canvas.save(out_path, format="JPEG", quality=82)
        boards.append({
            "batchIndex": b_idx,
            "imagePath": out_path,
            "strips": len(labeled_tiles),
            "bytes": os.path.getsize(out_path),
        })

    return {
        "ok": True,
        "events": serialized_events,
        "boards": boards,
        "regionsUsed": len(regions),
    }


def main():
    parser = argparse.ArgumentParser(description="Extract deduplicated text strips strictly inside user-defined OCR regions")
    parser.add_argument("--video", required=True, help="Source video file path")
    parser.add_argument("--regions", required=True, help="JSON file containing ocrRegions list")
    parser.add_argument("--out-dir", required=True, help="Output directory for storyboard JPEGs")
    parser.add_argument("--sample-fps", type=float, default=2.0, help="Frame sampling FPS (default 2.0)")
    args = parser.parse_args()

    if not os.path.exists(args.video):
        raise FileNotFoundError(f"Video not found: {args.video}")

    raw = json.loads(Path(args.regions).read_text(encoding="utf-8"))
    regions = raw.get("regions", raw) if isinstance(raw, dict) else raw
    result = build_ocr_boards(args.video, regions, args.out_dir, sample_fps=args.sample_fps)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
