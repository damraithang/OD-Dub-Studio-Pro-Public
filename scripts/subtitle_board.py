import argparse
import json
import os
import sys
from pathlib import Path


def _load_label_font(size=18):
    from PIL import ImageFont

    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _extract_frames_pyav(video_path, timestamps_sec, crop_rect_fn):
    import av
    from PIL import Image

    results = {}
    if not timestamps_sec:
        return results

    with av.open(video_path) as container:
        vstreams = [s for s in container.streams if s.type == "video"]
        if not vstreams:
            return results
        stream = vstreams[0]
        stream.thread_type = "AUTO"
        tb = float(stream.time_base) if stream.time_base else (1.0 / 1000.0)
        dur_sec = float(stream.duration * tb) if stream.duration else (
            float(container.duration / av.time_base) if container.duration else 0.0
        )

        # Sort unique timestamps so sequential decoding avoids redundant seeks
        ordered = sorted(set(round(max(0.0, float(t)), 2) for t in timestamps_sec))
        last_decoded_sec = -999.0
        last_img = None

        for target_sec in ordered:
            clamped = min(target_sec, max(0.0, dur_sec - 0.08)) if dur_sec > 0.2 else target_sec
            if last_img is not None and abs(clamped - last_decoded_sec) <= 0.12:
                results[target_sec] = last_img.copy()
                continue

            # Seek if target is far ahead or behind current decode position
            if last_img is None or clamped < last_decoded_sec - 0.05 or clamped > last_decoded_sec + 4.0:
                seek_pts = int(max(0.0, clamped - 0.05) / tb) if tb > 0 else 0
                try:
                    container.seek(seek_pts, stream=stream, any_frame=False, backward=True)
                except Exception:
                    container.seek(0, stream=stream, any_frame=False, backward=True)

            chosen_frame = None
            try:
                for frame in container.decode(stream):
                    f_sec = float(frame.pts * tb) if frame.pts is not None else clamped
                    chosen_frame = frame
                    last_decoded_sec = f_sec
                    if f_sec >= clamped - 0.04:
                        break
            except Exception:
                pass

            if chosen_frame is None:
                continue

            frame_w = int(chosen_frame.width)
            frame_h = int(chosen_frame.height)
            crop_boxes, target_w = crop_rect_fn(frame_w, frame_h)
            rgb_arr = chosen_frame.to_ndarray(format="rgb24")
            parts = []
            for crop_box in crop_boxes:
                x0 = max(0, min(frame_w - 1, int(crop_box[0])))
                y0 = max(0, min(frame_h - 1, int(crop_box[1])))
                x1 = max(x0 + 1, min(frame_w, int(crop_box[2])))
                y1 = max(y0 + 1, min(frame_h, int(crop_box[3])))
                part = Image.fromarray(rgb_arr[y0:y1, x0:x1], mode="RGB")
                if part.width != target_w and part.width > 0:
                    new_h = max(24, int(round(part.height * (target_w / float(part.width)))))
                    part = part.resize((target_w, new_h), Image.Resampling.BILINEAR)
                parts.append(part)
            if not parts:
                continue
            if len(parts) == 1:
                strip = parts[0]
            else:
                total_h = sum(p.height for p in parts) + (len(parts) - 1) * 4
                strip = Image.new("RGB", (target_w, total_h), (12, 14, 20))
                cy = 0
                for p in parts:
                    strip.paste(p, (0, cy))
                    cy += p.height + 4
            last_img = strip
            results[target_sec] = strip.copy()

    return results


def _clamp_regions(raw_regions):
    cleaned = []
    for reg in raw_regions or []:
        if not isinstance(reg, dict):
            continue
        try:
            x = max(0.0, min(98.0, float(reg.get("xPct", 0))))
            y = max(0.0, min(98.0, float(reg.get("yPct", 0))))
            w = max(2.0, min(100.0 - x, float(reg.get("wPct", 0))))
            h = max(2.0, min(100.0 - y, float(reg.get("hPct", 0))))
        except (TypeError, ValueError):
            continue
        cleaned.append((x, y, w, h))
    return cleaned


def _make_crop_rect_fn(regions):
    if regions:
        def _crop_regions(width, height):
            target_w = 880 if width >= height else 720
            boxes = []
            for x_pct, y_pct, w_pct, h_pct in regions:
                x0 = max(0, min(width - 2, int(round((x_pct / 100.0) * width))))
                y0 = max(0, min(height - 2, int(round((y_pct / 100.0) * height))))
                x1 = max(x0 + 2, min(width, int(round(((x_pct + w_pct) / 100.0) * width))))
                y1 = max(y0 + 2, min(height, int(round(((y_pct + h_pct) / 100.0) * height))))
                boxes.append((x0, y0, x1, y1))
            return boxes, target_w
        return _crop_regions

    def _crop_default(width, height):
        if width >= height:
            y0 = int(height * 0.74)
            y1 = int(height * 0.98)
            target_w = 880
        else:
            y0 = int(height * 0.64)
            y1 = int(height * 0.92)
            target_w = 720
        y0 = max(0, min(height - 20, y0))
        y1 = max(y0 + 20, min(height, y1))
        return [(0, y0, width, y1)], target_w

    return _crop_default


def build_storyboards(video_path, batches, out_dir, raw_regions=None):
    from PIL import Image, ImageDraw

    os.makedirs(out_dir, exist_ok=True)
    all_ts = []
    for batch in batches:
        for cue in batch.get("cues", []):
            mid = round((float(cue.get("start", 0)) + float(cue.get("end", 0))) / 2.0, 2)
            all_ts.append(max(0.0, mid))

    regions = _clamp_regions(raw_regions)
    frames_by_ts = _extract_frames_pyav(video_path, all_ts, _make_crop_rect_fn(regions))
    if not frames_by_ts:
        return []

    font = _load_label_font(18)
    boards = []

    for batch in batches:
        b_idx = int(batch.get("batchIndex", 0))
        cues = batch.get("cues", [])
        if not cues:
            continue

        strips = []
        for cue in cues:
            local_i = int(cue.get("i", 0))
            mid = round((float(cue.get("start", 0)) + float(cue.get("end", 0))) / 2.0, 2)
            mid = max(0.0, mid)
            frame = frames_by_ts.get(mid)
            if frame is None:
                continue
            im = frame.copy()
            draw = ImageDraw.Draw(im)
            label = f"[{local_i}] {mid:.1f}s"
            bbox = draw.textbbox((0, 0), label, font=font)
            tw = (bbox[2] - bbox[0]) + 14
            th = (bbox[3] - bbox[1]) + 10
            draw.rectangle([4, 4, 4 + tw, 4 + th], fill=(0, 0, 0))
            draw.text((11, 7), label, fill=(255, 230, 0), font=font)
            strips.append(im)

        if not strips:
            continue

        cols = 2 if len(strips) > 1 else 1
        sw = max(s.width for s in strips)
        sh = max(s.height for s in strips)
        rows = (len(strips) + cols - 1) // cols
        canvas = Image.new("RGB", (sw * cols, sh * rows), (12, 14, 20))
        for pos, st in enumerate(strips):
            r, c = divmod(pos, cols)
            canvas.paste(st, (c * sw, r * sh))

        out_path = os.path.join(out_dir, f"sub_board_{b_idx}.jpg")
        canvas.save(out_path, format="JPEG", quality=80)
        boards.append({
            "batchIndex": b_idx,
            "imagePath": out_path,
            "strips": len(strips),
            "bytes": os.path.getsize(out_path)
        })

    return boards


def main():
    parser = argparse.ArgumentParser(description="Build cropped hardsub storyboard grids for Vision OCR verification")
    parser.add_argument("--video", required=True, help="Source video file path")
    parser.add_argument("--in", dest="in_json", required=True, help="Input batches JSON")
    parser.add_argument("--out-dir", required=True, help="Output directory for storyboard JPEGs")
    parser.add_argument("--regions", dest="regions_json", default="", help="Optional JSON file containing user-defined ocrRegions")
    args = parser.parse_args()

    if not os.path.exists(args.video):
        raise FileNotFoundError(f"Video not found: {args.video}")

    payload = json.loads(Path(args.in_json).read_text(encoding="utf-8"))
    batches = payload.get("batches", [])
    raw_regions = None
    if args.regions_json and os.path.exists(args.regions_json):
        r_data = json.loads(Path(args.regions_json).read_text(encoding="utf-8"))
        raw_regions = r_data.get("regions", r_data) if isinstance(r_data, dict) else r_data
    boards = build_storyboards(args.video, batches, args.out_dir, raw_regions=raw_regions)
    print(json.dumps({"ok": True, "boards": boards}, ensure_ascii=False))


if __name__ == "__main__":
    main()
