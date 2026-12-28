import argparse
import json
import os
import re
import sys
import warnings

warnings.filterwarnings("ignore")
os.environ["HF_HUB_DISABLE_XET"] = "1"
os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "0"
os.environ["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"

APP_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NLLB_REPO_ID = "JustFrederik/nllb-200-distilled-600M-ct2-int8"
NLLB_MODEL_DIR = os.path.join(APP_ROOT, "models", "translate", "nllb-200-ct2-int8")


def log(msg):
    print(msg, flush=True)


def is_model_ready(model_dir=NLLB_MODEL_DIR):
    model_bin = os.path.join(model_dir, "model.bin")
    tok_json = os.path.join(model_dir, "tokenizer.json")
    spm_model = os.path.join(model_dir, "sentencepiece.bpe.model")
    return (
        os.path.exists(model_bin)
        and os.path.getsize(model_bin) > 100_000_000
        and os.path.exists(tok_json)
        and os.path.exists(spm_model)
    )


def get_status():
    has_ct2 = False
    has_transformers = False
    cuda = False
    cuda_count = 0

    try:
        import ctranslate2
        has_ct2 = True
        cuda_count = int(ctranslate2.get_cuda_device_count())
        cuda = cuda_count > 0
    except Exception:
        pass

    try:
        import transformers  # noqa: F401
        has_transformers = True
    except Exception:
        pass

    return {
        "ok": has_ct2 and has_transformers,
        "ctranslate2": has_ct2,
        "transformers": has_transformers,
        "cuda": cuda,
        "cudaCount": cuda_count,
        "ready": is_model_ready(),
        "modelDir": NLLB_MODEL_DIR,
        "repoId": NLLB_REPO_ID,
    }


NLLB_MODEL_FILES = [
    "config.json",
    "model.bin",
    "sentencepiece.bpe.model",
    "shared_vocabulary.txt",
    "special_tokens_map.json",
    "tokenizer.json",
    "tokenizer_config.json",
]


def _download_file(url, dest_path, label=""):
    import requests

    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    part_path = dest_path + ".part"
    with requests.get(url, stream=True, timeout=(20, 180)) as r:
        r.raise_for_status()
        total = int(r.headers.get("Content-Length") or 0)
        downloaded = 0
        last_pct = -10
        with open(part_path, "wb") as f:
            for chunk in r.iter_content(chunk_size=1024 * 512):
                if not chunk:
                    continue
                f.write(chunk)
                downloaded += len(chunk)
                if total > 5 * 1024 * 1024:
                    pct = int((downloaded * 100) / total)
                    if pct >= last_pct + 10:
                        last_pct = pct
                        log(f"[NLLB-200] {label}: {pct}% ({downloaded // (1024*1024)}/{total // (1024*1024)} MB)")
    os.replace(part_path, dest_path)


def setup_model():
    if is_model_ready():
        log(f"[NLLB-200] Offline translation model already ready -> {NLLB_MODEL_DIR}")
        return get_status()

    os.makedirs(NLLB_MODEL_DIR, exist_ok=True)
    log(f"[NLLB-200] Downloading {NLLB_REPO_ID} (~645 MB) into {NLLB_MODEL_DIR}...")
    for fname in NLLB_MODEL_FILES:
        dest = os.path.join(NLLB_MODEL_DIR, fname)
        if os.path.exists(dest) and os.path.getsize(dest) > 0:
            if fname != "model.bin" or os.path.getsize(dest) > 100_000_000:
                continue
        url = f"https://huggingface.co/{NLLB_REPO_ID}/resolve/main/{fname}"
        _download_file(url, dest, label=fname)

    if not is_model_ready():
        raise RuntimeError(f"NLLB-200 model files incomplete in {NLLB_MODEL_DIR}")

    log(f"[NLLB-200] Download complete and ready -> {NLLB_MODEL_DIR}")
    return get_status()


def detect_nllb_src_lang(text):
    s = str(text or "")
    if re.search(r"[\u4e00-\u9fff]", s):
        return "zho_Hans"
    if re.search(r"[\u3040-\u30ff]", s):
        return "jpn_Jpan"
    if re.search(r"[\uac00-\ud7af]", s):
        return "kor_Hang"
    if re.search(r"[A-Za-z]", s):
        return "eng_Latn"
    return "zho_Hans"


def should_skip_translation(text):
    s = str(text or "").strip()
    if not s:
        return True
    # Pure punctuation, whitespace, or digits
    cleaned = re.sub(r"[\s\d.,!?;:'\"()\[\]{}\-_/\\~@#$%^&*+=<>|。，！？；：「」『』（）【】…—·។៕៖ៗ៘៙៚]+", "", s)
    if len(cleaned) == 0:
        return True
    if re.search(r"[\u1780-\u17b3\u17e0-\u17e9]", s) and not re.search(r"[\u4e00-\u9fff]", s):
        return True
    return False


def translate_items(input_path, output_path):
    if not is_model_ready():
        raise RuntimeError(
            "Offline NLLB-200 model is not installed yet. Click 'តម្លើង NLLB-200 Offline' in Settings first."
        )

    import ctranslate2
    from transformers import AutoTokenizer

    with open(input_path, "r", encoding="utf-8") as f:
        payload = json.load(f)

    items = payload.get("items", [])
    cuda_count = int(ctranslate2.get_cuda_device_count())
    device = "cuda" if cuda_count > 0 else "cpu"
    log(f"[NLLB-200] Loading {NLLB_MODEL_DIR} on {device} for {len(items)} cue(s)...")

    translator = ctranslate2.Translator(NLLB_MODEL_DIR, device=device, compute_type="default")
    tokenizer = AutoTokenizer.from_pretrained(NLLB_MODEL_DIR, local_files_only=True)

    results = [str(it.get("text") or "").strip() for it in items]
    grouped = {}
    for idx, it in enumerate(items):
        text = str(it.get("text") or "").strip()
        if should_skip_translation(text):
            continue
        src_lang = detect_nllb_src_lang(text)
        grouped.setdefault(src_lang, []).append((idx, text))

    batch_size = 16
    for src_lang, entries in grouped.items():
        tokenizer.src_lang = src_lang
        for start in range(0, len(entries), batch_size):
            batch = entries[start : start + batch_size]
            tokenized = [
                tokenizer.convert_ids_to_tokens(tokenizer.encode(text))
                for _, text in batch
            ]
            target_prefixes = [["khm_Khmr"]] * len(batch)
            outputs = translator.translate_batch(
                tokenized,
                target_prefix=target_prefixes,
                beam_size=4,
                repetition_penalty=1.35,
                no_repeat_ngram_size=3,
                max_decoding_length=112,
            )
            for (orig_idx, _), out in zip(batch, outputs):
                hyp = out.hypotheses[0] if out.hypotheses else []
                if hyp and hyp[0] == "khm_Khmr":
                    hyp = hyp[1:]
                decoded = tokenizer.decode(
                    tokenizer.convert_tokens_to_ids(hyp),
                    skip_special_tokens=True,
                ).strip()
                if decoded:
                    results[orig_idx] = decoded

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "ok": True,
                "device": device,
                "translations": results,
            },
            f,
            ensure_ascii=False,
            indent=2,
        )
    log(f"[NLLB-200] Translated {len(items)} cue(s) to Khmer on {device}.")


def main():
    parser = argparse.ArgumentParser(description="OD Dub Studio Pro Offline NLLB-200 Translator")
    parser.add_argument("--mode", required=True, choices=["status", "setup", "translate"])
    parser.add_argument("--in", dest="input_path", help="Input JSON path")
    parser.add_argument("--out", dest="output_path", help="Output JSON path")
    args = parser.parse_args()

    if args.mode == "status":
        print(json.dumps(get_status()), flush=True)
        return

    if args.mode == "setup":
        status = setup_model()
        if args.output_path:
            os.makedirs(os.path.dirname(os.path.abspath(args.output_path)), exist_ok=True)
            with open(args.output_path, "w", encoding="utf-8") as f:
                json.dump(status, f, ensure_ascii=False, indent=2)
        print(json.dumps(status), flush=True)
        return

    if args.mode == "translate":
        if not args.input_path or not args.output_path:
            raise ValueError("--in and --out are required for translate mode")
        translate_items(args.input_path, args.output_path)


if __name__ == "__main__":
    main()
