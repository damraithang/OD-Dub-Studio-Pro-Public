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
            crop_box, target_w = crop_rect_fn(frame_w, frame_h)
            x0 = max(0, min(frame_w - 1, int(crop_box[0])))
            y0 = max(0, min(frame_h - 1, int(crop_box[1])))
            x1 = max(x0 + 1, min(frame_w, int(crop_box[2])))
            y1 = max(y0 + 1, min(frame_h, int(crop_box[3])))
            rgb_arr = chosen_frame.to_ndarray(format="rgb24")
            strip = Image.fromarray(rgb_arr[y0:y1, x0:x1], mode="RGB")
            if strip.width != target_w and strip.width > 0:
                new_h = max(24, int(round(strip.height * (target_w / float(strip.width)))))
                strip = strip.resize((target_w, new_h), Image.Resampling.BILINEAR)
            last_img = strip
            results[target_sec] = strip.copy()

    return results


def _crop_rect_for_size(width, height):
    if width >= height:
        # Landscape drama: bottom subtitle band (74%..98%)
        y0 = int(height * 0.74)
        y1 = int(height * 0.98)
        target_w = 880
    else:
        # Vertical 9:16 drama: lower-middle subtitle band (64%..92%)
        y0 = int(height * 0.64)
        y1 = int(height * 0.92)
        target_w = 720
    y0 = max(0, min(height - 20, y0))
    y1 = max(y0 + 20, min(height, y1))
    return (0, y0, width, y1), target_w


def build_storyboards(video_path, batches, out_dir):
    from PIL import Image, ImageDraw

    os.makedirs(out_dir, exist_ok=True)
    all_ts = []
    for batch in batches:
        for cue in batch.get("cues", []):
            mid = round((float(cue.get("start", 0)) + float(cue.get("end", 0))) / 2.0, 2)
            all_ts.append(max(0.0, mid))

    frames_by_ts = _extract_frames_pyav(video_path, all_ts, _crop_rect_for_size)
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
    args = parser.parse_args()

    if not os.path.exists(args.video):
        raise FileNotFoundError(f"Video not found: {args.video}")

    payload = json.loads(Path(args.in_json).read_text(encoding="utf-8"))
    batches = payload.get("batches", [])
    boards = build_storyboards(args.video, batches, args.out_dir)
    print(json.dumps({"ok": True, "boards": boards}, ensure_ascii=False))


if __name__ == "__main__":
    main()
