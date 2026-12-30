import argparse
import json
import sys
from pathlib import Path

THUMBNAIL_PRESETS = {
    "fb_reels_1080x1920": {"size": (1080, 1920), "mode": "contain_blur"},
    "fb_reels_fill_1080x1920": {"size": (1080, 1920), "mode": "cover"},
    "fb_4x5_1080x1350": {"size": (1080, 1350), "mode": "contain_blur"},
    "fb_1280x720": {"size": (1280, 720), "mode": "contain_blur"},
    "fb_1200x630": {"size": (1200, 630), "mode": "contain_blur"},
}


def resolve_preset_spec(preset: str):
    key = str(preset or "").strip().lower()
    if key in THUMBNAIL_PRESETS:
        return THUMBNAIL_PRESETS[key], key
    return None, "original"


def _save_image_file(im, dest_path: Path, target_ext: str):
    ext = (target_ext or dest_path.suffix or ".jpg").lower()
    if ext in (".jpg", ".jpeg"):
        im.convert("RGB").save(dest_path, format="JPEG", quality=95)
    elif ext == ".webp":
        im.convert("RGB").save(dest_path, format="WEBP", quality=95)
    else:
        im.save(dest_path, format="PNG")


def compose_thumbnail_canvas(im, target_w: int, target_h: int, mode: str = "contain_blur"):
    from PIL import Image, ImageEnhance, ImageFilter, ImageOps

    rgb = im.convert("RGB")
    src_w, src_h = rgb.size
    if src_w <= 0 or src_h <= 0:
        return rgb

    src_ratio = src_w / float(src_h)
    tgt_ratio = target_w / float(target_h)

    # Full-bleed edge-to-edge crop when requested ("cover") or aspect ratio already matches closely
    if mode == "cover" or abs(src_ratio - tgt_ratio) / tgt_ratio <= 0.14:
        return ImageOps.fit(rgb, (target_w, target_h), method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))

    # Cinematic blurred backdrop so the full poster fits exact target size
    # with zero cropped faces, weapons, or Khmer titles and zero solid bars.
    blur_radius = max(20, int(round(max(target_w, target_h) * 0.022)))
    bg = ImageOps.fit(rgb, (target_w, target_h), method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))
    bg = bg.filter(ImageFilter.GaussianBlur(radius=blur_radius))
    bg = ImageEnhance.Brightness(bg).enhance(0.55)
    bg = ImageEnhance.Color(bg).enhance(1.18)

    scale = min(target_w / float(src_w), target_h / float(src_h))
    fg_w = max(1, int(round(src_w * scale)))
    fg_h = max(1, int(round(src_h * scale)))
    fg = rgb.resize((fg_w, fg_h), Image.Resampling.LANCZOS)

    pos_x = (target_w - fg_w) // 2
    pos_y = (target_h - fg_h) // 2

    canvas = bg.convert("RGBA")
    shadow_layer = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    shadow_rect = Image.new("RGBA", (fg_w, fg_h), (0, 0, 0, 175))
    shadow_layer.paste(shadow_rect, (pos_x, pos_y))
    shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=18))
    canvas = Image.alpha_composite(canvas, shadow_layer)
    canvas.paste(fg.convert("RGBA"), (pos_x, pos_y))
    return canvas.convert("RGB")


def resize_image_to_preset(src_path, dest_path, preset="fb_reels_1080x1920", target_ext=None):
    from PIL import Image

    src = Path(src_path)
    dst = Path(dest_path)
    ext = (target_ext or dst.suffix or src.suffix or ".jpg").lower()
    spec, normalized_preset = resolve_preset_spec(preset)

    with Image.open(src) as im:
        if spec is not None:
            tw, th = spec["size"]
            out_im = compose_thumbnail_canvas(im, tw, th, mode=spec["mode"])
        else:
            out_im = im.convert("RGB") if ext in (".jpg", ".jpeg") else im.copy()
        w, h = out_im.size
        _save_image_file(out_im, dst, ext)

    return {"ok": True, "path": str(dst), "width": w, "height": h, "preset": normalized_preset}


def main():
    parser = argparse.ArgumentParser(description="Resize translated image to Facebook Reels/Thumbnail preset")
    parser.add_argument("--in", dest="in_path", required=True)
    parser.add_argument("--out", dest="out_path", required=True)
    parser.add_argument("--preset", default="fb_reels_1080x1920")
    args = parser.parse_args()

    res = resize_image_to_preset(args.in_path, args.out_path, preset=args.preset)
    print(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
