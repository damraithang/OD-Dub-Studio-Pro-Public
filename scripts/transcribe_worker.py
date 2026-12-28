import sys
import os
import re
import json
import argparse
import warnings

warnings.filterwarnings("ignore")
os.environ["MODELSCOPE_LOG_LEVEL"] = "40"
os.environ["HF_HUB_DISABLE_XET"] = "1"
os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "0"

APP_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS_ROOT = os.path.join(APP_ROOT, "models", "asr")

MS_REPOS = {
    "SenseVoiceSmall": "iic/SenseVoiceSmall",
    "paraformer-zh": "iic/speech_paraformer-large-vad-punc_asr_nat-zh-cn-16k-common-vocab8404-pytorch",
    "fsmn-vad": "iic/speech_fsmn_vad_zh-cn-16k-common-pytorch",
    "ct-punc": "iic/punc_ct-transformer_cn-en-common-vocab471067-large",
}

REQUIRED_EXTS = (".pt", ".yaml", ".json", ".mvn", ".model", ".py", ".txt", ".bin", ".onnx")

MODEL_SPECS = {
    "sensevoice-small": {
        "name": "SenseVoice-Small",
        "desc": "Local SenseVoice-Small fast multilingual/Chinese ASR"
    },
    "paraformer-zh": {
        "name": "Paraformer-zh",
        "desc": "Local Paraformer-zh Chinese ASR with punctuation & timestamps"
    },
    "fsmn-vad": {
        "name": "FSMN_VAD",
        "desc": "Local FSMN-VAD breath-based short segment timestamp splitter"
    },
    "sensevoice-fsmn-vad": {
        "name": "SenseVoice + fsmn_vad",
        "desc": "Combined FSMN-VAD breath segmentation + SenseVoice-Small transcription"
    }
}

def log(msg):
    print(msg, flush=True)

def _is_valid_pt(path, expected_size=0):
    import zipfile
    if not os.path.exists(path):
        return False
    sz = os.path.getsize(path)
    if expected_size > 0 and sz != expected_size:
        return False
    if sz < 100_000:
        return False
    return zipfile.is_zipfile(path)

def _download_file(url, dest_path, expected_size=0, label=""):
    import requests
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    part_path = dest_path + ".part"

    with requests.get(url, stream=True, timeout=(15, 180)) as r:
        r.raise_for_status()
        content_len = int(r.headers.get("Content-Length") or expected_size or 0)
        downloaded = 0
        last_pct = -10
        with open(part_path, "wb") as f:
            for chunk in r.iter_content(chunk_size=1024 * 512):
                if not chunk:
                    continue
                f.write(chunk)
                downloaded += len(chunk)
                if content_len > 10 * 1024 * 1024:
                    pct = int((downloaded * 100) / content_len)
                    if pct >= last_pct + 10:
                        last_pct = pct
                        log(f"[Download] {label}: {pct}% ({downloaded // (1024*1024)}/{content_len // (1024*1024)} MB)")

    if expected_size > 0 and os.path.getsize(part_path) != expected_size:
        raise RuntimeError(f"Size mismatch for {label}: got {os.path.getsize(part_path)}, expected {expected_size}")
    os.replace(part_path, dest_path)

REQUIRED_FILES_BY_REPO = {
    "SenseVoiceSmall": ("config.yaml", "model.pt", "tokens.json"),
    "fsmn-vad": ("config.yaml", "model.pt"),
    "paraformer-zh": ("config.yaml", "model.pt", "tokens.json"),
    "ct-punc": ("config.yaml", "model.pt", "tokens.json"),
}


def ensure_local_repo_with_status(key):
    import requests
    repo_id = MS_REPOS[key]
    local_dir = os.path.join(MODELS_ROOT, key)
    os.makedirs(local_dir, exist_ok=True)

    pt_path = os.path.join(local_dir, "model.pt")
    req_files = REQUIRED_FILES_BY_REPO.get(key, ("config.yaml", "model.pt"))
    has_part = any(f.endswith(".part") for f in os.listdir(local_dir))
    all_req_exist = all(os.path.exists(os.path.join(local_dir, rel)) for rel in req_files)
    if not has_part and all_req_exist and _is_valid_pt(pt_path):
        return local_dir, False

    log(f"[ModelScope] Fetching file list for {repo_id}...")
    api_url = f"https://www.modelscope.cn/api/v1/models/{repo_id}/repo/files?Revision=master&Recursive=True"
    resp = requests.get(api_url, timeout=20)
    resp.raise_for_status()
    data = resp.json()
    entries = data.get("Data", {}).get("Files", [])

    downloaded_any = False
    for entry in entries:
        if entry.get("Type") == "tree":
            continue
        rel_path = entry.get("Path", "")
        if not rel_path or rel_path.startswith(("example/", "fig/", "image/", ".")):
            continue
        if not rel_path.lower().endswith(REQUIRED_EXTS):
            continue

        expected_size = int(entry.get("Size") or 0)
        dest_path = os.path.join(local_dir, rel_path)
        is_pt = rel_path.lower().endswith(".pt")
        already_ok = (
            _is_valid_pt(dest_path, expected_size)
            if is_pt
            else (os.path.exists(dest_path) and (expected_size == 0 or os.path.getsize(dest_path) == expected_size))
        )
        if already_ok:
            continue

        file_url = f"https://www.modelscope.cn/models/{repo_id}/resolve/master/{rel_path}"
        if expected_size > 1024 * 1024:
            log(f"[ModelScope] Downloading {key}/{rel_path} ({expected_size // (1024*1024)} MB)...")
        _download_file(file_url, dest_path, expected_size=expected_size, label=f"{key}/{rel_path}")
        downloaded_any = True

    if not _is_valid_pt(pt_path):
        raise RuntimeError(f"Model weights missing or corrupted after download: {pt_path}")

    log(f"[ModelScope] Ready: {local_dir}")
    return local_dir, downloaded_any


def ensure_local_repo(key):
    local_dir, _ = ensure_local_repo_with_status(key)
    return local_dir

def _configure_device_threads(device_req):
    import torch

    req = (device_req or "auto").strip().lower()
    if req == "cpu" or (req == "auto" and not torch.cuda.is_available()):
        cpu_count = os.cpu_count() or 8
        threads = min(10, max(4, cpu_count // 6)) if cpu_count >= 32 else min(12, max(4, cpu_count // 4))
        torch.set_num_threads(threads)
        return "cpu"
    return "cuda:0"


_MODEL_CACHE = {}


def _evict_other_heavy_asr(keep_name, device):
    if not str(device).startswith("cuda"):
        return
    drop_keys = [
        k for k in list(_MODEL_CACHE.keys())
        if k[1] == device and k[0] in ("sensevoice", "paraformer") and k[0] != keep_name
    ]
    if not drop_keys:
        return
    import torch
    for k in drop_keys:
        _MODEL_CACHE.pop(k, None)
    torch.cuda.empty_cache()


def load_sensevoice_model(device):
    cache_key = ("sensevoice", device)
    if cache_key in _MODEL_CACHE:
        return _MODEL_CACHE[cache_key]
    _evict_other_heavy_asr("sensevoice", device)
    from funasr import AutoModel
    sv_dir = ensure_local_repo("SenseVoiceSmall")
    model_py = os.path.join(sv_dir, "model.py")
    if os.path.exists(model_py):
        model = AutoModel(
            model=sv_dir,
            trust_remote_code=True,
            remote_code=model_py,
            device=device,
            disable_update=True,
            disable_pbar=True,
        )
    else:
        model = AutoModel(
            model=sv_dir,
            device=device,
            disable_update=True,
            disable_pbar=True,
        )
    _MODEL_CACHE[cache_key] = model
    return model


def load_vad_model(device):
    cache_key = ("vad", device)
    if cache_key in _MODEL_CACHE:
        return _MODEL_CACHE[cache_key]
    from funasr import AutoModel
    vad_dir = ensure_local_repo("fsmn-vad")
    vad = AutoModel(
        model=vad_dir,
        max_single_segment_time=5500,
        max_end_silence_time=450,
        device=device,
        disable_update=True,
        disable_pbar=True,
    )
    _MODEL_CACHE[cache_key] = vad
    return vad


def load_paraformer_model(device):
    cache_key = ("paraformer", device)
    if cache_key in _MODEL_CACHE:
        return _MODEL_CACHE[cache_key]
    _evict_other_heavy_asr("paraformer", device)
    from funasr import AutoModel
    pf_dir = ensure_local_repo("paraformer-zh")
    vad_dir = ensure_local_repo("fsmn-vad")
    punc_dir = ensure_local_repo("ct-punc")
    model = AutoModel(
        model=pf_dir,
        vad_model=vad_dir,
        punc_model=punc_dir,
        device=device,
        disable_update=True,
        disable_pbar=True,
    )
    _MODEL_CACHE[cache_key] = model
    return model

def clean_sensevoice_text(raw):
    cleaned = re.sub(r"<\|[^|>]*\|>", "", str(raw or "")).strip()
    return re.sub(r"\s+", " ", cleaned).strip()

def get_audio_duration(audio_path):
    import soundfile as sf
    info = sf.info(audio_path)
    return float(info.frames) / float(info.samplerate) if info.samplerate else 0.0

def load_audio_chunk_or_full(audio_path):
    import soundfile as sf
    import numpy as np
    data, sr = sf.read(audio_path, dtype="float32")
    if data.ndim > 1:
        data = np.mean(data, axis=1)
    return data, sr

def split_speech_segments_with_vad(vad_model, audio_path):
    res = vad_model.generate(input=audio_path)
    segments = []
    if res and isinstance(res, list) and len(res) > 0:
        val = res[0].get("value", [])
        for pair in val:
            if isinstance(pair, (list, tuple)) and len(pair) >= 2:
                s_ms, e_ms = int(pair[0]), int(pair[1])
                if e_ms > s_ms + 80:
                    segments.append((s_ms, e_ms))
    return segments

def _batched_sensevoice_generate(asr, items, device, max_items, max_padded_samples, progress_cb=None):
    """Run SenseVoice in length-bucketed in-memory batches, falling back per-item on error."""
    if not items:
        return []

    indexed = list(enumerate(items))
    indexed.sort(key=lambda pair: len(pair[1]))

    results = [""] * len(items)
    total = len(indexed)
    pos = 0
    done = 0

    while pos < total:
        batch_indices = []
        batch_arrays = []
        batch_max_len = 0

        while pos < total and len(batch_arrays) < max_items:
            orig_idx, arr = indexed[pos]
            cand_max_len = max(batch_max_len, len(arr))
            cand_padded = (len(batch_arrays) + 1) * cand_max_len
            if batch_arrays and cand_padded > max_padded_samples:
                break
            batch_indices.append(orig_idx)
            batch_arrays.append(arr)
            batch_max_len = cand_max_len
            pos += 1

        try:
            res = asr.generate(
                input=batch_arrays,
                cache={},
                language="zh",
                use_itn=True,
                batch_size=len(batch_arrays),
            )
            if not res or len(res) != len(batch_indices):
                raise RuntimeError("Batch output count mismatch")
            for idx_pos, item_res in enumerate(res):
                results[batch_indices[idx_pos]] = clean_sensevoice_text(
                    item_res.get("text", "") if isinstance(item_res, dict) else ""
                )
        except Exception:
            if str(device).startswith("cuda"):
                try:
                    import torch
                    torch.cuda.empty_cache()
                except Exception:
                    pass
            for idx_pos, arr in enumerate(batch_arrays):
                try:
                    single_res = asr.generate(input=[arr], cache={}, language="zh", use_itn=True, batch_size=1)
                    txt = clean_sensevoice_text(
                        single_res[0].get("text", "") if single_res and isinstance(single_res[0], dict) else ""
                    )
                except Exception:
                    txt = ""
                results[batch_indices[idx_pos]] = txt

        done += len(batch_indices)
        if progress_cb:
            progress_cb(done, total)

    return results


def run_sensevoice_small(audio_path, device):
    import numpy as np

    log(f"[ASR] Loading SenseVoice-Small on {device}...")
    model = load_sensevoice_model(device)

    data, sr = load_audio_chunk_or_full(audio_path)
    if sr <= 0 or len(data) == 0:
        return []
    total_dur = len(data) / float(sr)
    chunk_sec = 22.0
    cues = []

    if total_dur <= chunk_sec + 2:
        mono = np.ascontiguousarray(data, dtype=np.float32)
        res = model.generate(input=[mono], cache={}, language="zh", use_itn=True, batch_size=1)
        txt = clean_sensevoice_text(res[0].get("text", "") if res else "")
        if txt:
            cues.append({"start": 0.0, "end": round(max(0.5, total_dur), 2), "text": txt})
        return cues

    step_samples = int(chunk_sec * sr)
    spans = []
    chunks = []
    pos = 0
    while pos < len(data):
        end_pos = min(len(data), pos + step_samples)
        chunks.append(np.ascontiguousarray(data[pos:end_pos], dtype=np.float32))
        spans.append((round(pos / sr, 2), round(end_pos / sr, 2)))
        pos = end_pos

    is_cuda = str(device).startswith("cuda")
    texts = _batched_sensevoice_generate(
        model,
        chunks,
        device,
        max_items=4 if is_cuda else 2,
        max_padded_samples=int(68.0 * sr) if is_cuda else int(46.0 * sr),
    )
    for (s_sec, e_sec), txt in zip(spans, texts):
        if txt:
            cues.append({"start": s_sec, "end": e_sec, "text": txt})
    return cues

def run_paraformer_zh(audio_path, device):
    log(f"[ASR] Loading Paraformer-zh (with FSMN-VAD + CT-Punc + Timestamps) on {device}...")
    model = load_paraformer_model(device)
    res = model.generate(input=audio_path, batch_size_s=300, sentence_timestamp=True)
    cues = []
    if res and isinstance(res, list):
        item = res[0]
        sentence_info = item.get("sentence_info") or []
        if sentence_info:
            for sent in sentence_info:
                txt = str(sent.get("text", "")).strip()
                start_ms = sent.get("start", 0)
                end_ms = sent.get("end", start_ms + 1500)
                if txt:
                    cues.append({
                        "start": round(start_ms / 1000.0, 2),
                        "end": round(max(start_ms / 1000.0 + 0.2, end_ms / 1000.0), 2),
                        "text": txt
                    })
        elif item.get("text"):
            dur = get_audio_duration(audio_path)
            cues.append({
                "start": 0.0,
                "end": round(max(0.5, dur), 2),
                "text": str(item.get("text", "")).strip()
            })
    return cues

def run_fsmn_vad_only(audio_path, device):
    log(f"[ASR] Loading FSMN-VAD breath segmentation model on {device}...")
    vad = load_vad_model(device)
    segments = split_speech_segments_with_vad(vad, audio_path)
    cues = []
    for idx, (s_ms, e_ms) in enumerate(segments, 1):
        cues.append({
            "start": round(s_ms / 1000.0, 2),
            "end": round(e_ms / 1000.0, 2),
            "text": f"[Speech Segment #{idx}]"
        })
    return cues

def run_sensevoice_plus_fsmn_vad(audio_path, device):
    import numpy as np

    log(f"[ASR] Loading FSMN-VAD + SenseVoice-Small combined pipeline on {device}...")
    vad = load_vad_model(device)
    asr = load_sensevoice_model(device)

    segments = split_speech_segments_with_vad(vad, audio_path)
    log(f"[ASR] FSMN-VAD detected {len(segments)} breath-aligned speech segments.")
    if not segments:
        return []

    data, sr = load_audio_chunk_or_full(audio_path)
    if sr <= 0 or len(data) == 0:
        return []
    pad_samples = int(0.06 * sr)

    valid_spans = []
    slices = []
    for s_ms, e_ms in segments:
        s_idx = max(0, int((s_ms / 1000.0) * sr) - pad_samples)
        e_idx = min(len(data), int((e_ms / 1000.0) * sr) + pad_samples)
        if e_idx <= s_idx:
            continue
        slices.append(np.ascontiguousarray(data[s_idx:e_idx], dtype=np.float32))
        valid_spans.append((round(s_ms / 1000.0, 2), round(e_ms / 1000.0, 2)))

    if not slices:
        return []

    is_cuda = str(device).startswith("cuda")
    last_logged = 0

    def on_progress(done, total):
        nonlocal last_logged
        if done == total or (done - last_logged) >= 80:
            last_logged = done
            log(f"[ASR] Transcribed segment {done}/{total}")

    texts = _batched_sensevoice_generate(
        asr,
        slices,
        device,
        max_items=16 if is_cuda else 8,
        max_padded_samples=int(48.0 * sr) if is_cuda else int(24.0 * sr),
        progress_cb=on_progress,
    )

    cues = []
    for (s_sec, e_sec), txt in zip(valid_spans, texts):
        if txt:
            cues.append({
                "start": s_sec,
                "end": e_sec,
                "text": txt
            })
    return cues

def check_or_download_models():
    import torch
    from funasr import AutoModel

    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    status = {}

    log("[Model Setup] Step 1/4: Verifying SenseVoice-Small...")
    _, sv_dl = ensure_local_repo_with_status("SenseVoiceSmall")
    if sv_dl:
        load_sensevoice_model(device)
    status["sensevoice-small"] = True

    log("[Model Setup] Step 2/4: Verifying FSMN-VAD...")
    vad_dir, vad_dl = ensure_local_repo_with_status("fsmn-vad")
    if vad_dl:
        AutoModel(model=vad_dir, device=device, disable_update=True)
    status["fsmn-vad"] = True

    log("[Model Setup] Step 3/4: Verifying Paraformer-zh + CT-Punc...")
    pf_dir, pf_dl = ensure_local_repo_with_status("paraformer-zh")
    punc_dir, punc_dl = ensure_local_repo_with_status("ct-punc")
    if pf_dl or punc_dl or vad_dl:
        AutoModel(model=pf_dir, vad_model=vad_dir, punc_model=punc_dir, device=device, disable_update=True)
    status["paraformer-zh"] = True

    status["sensevoice-fsmn-vad"] = True
    return status

def run_transcribe_task(audio_path, model_id, device, out_path=""):
    if not audio_path or not os.path.exists(audio_path):
        raise FileNotFoundError(f"Audio file not found: {audio_path}")

    if model_id == "sensevoice-small":
        cues = run_sensevoice_small(audio_path, device)
    elif model_id == "paraformer-zh":
        cues = run_paraformer_zh(audio_path, device)
    elif model_id == "fsmn-vad":
        cues = run_fsmn_vad_only(audio_path, device)
    else:
        cues = run_sensevoice_plus_fsmn_vad(audio_path, device)

    payload = {
        "ok": True,
        "model": model_id,
        "device": device,
        "cues": cues
    }
    if out_path:
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
    return payload


def main():
    parser = argparse.ArgumentParser(description="OD Dub Studio Pro Local FunASR Worker")
    parser.add_argument("--mode", choices=["transcribe", "setup", "status"], default="transcribe")
    parser.add_argument("--audio", help="Path to 16k mono WAV file")
    parser.add_argument("--model", default="sensevoice-fsmn-vad", choices=list(MODEL_SPECS.keys()))
    parser.add_argument("--out", help="Path to output JSON file")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"], help="Execution device")
    parser.add_argument("--serve", action="store_true", help="Keep models loaded and process JSON line jobs from stdin")
    args = parser.parse_args()

    if args.mode == "status":
        import torch
        import funasr
        print(json.dumps({
            "ok": True,
            "python": sys.version.split()[0],
            "torch": torch.__version__,
            "cuda": torch.cuda.is_available(),
            "funasr": getattr(funasr, "__version__", "installed")
        }))
        return

    if args.mode == "setup":
        status = check_or_download_models()
        result = {"ok": True, "models": status}
        if args.out:
            with open(args.out, "w", encoding="utf-8") as f:
                json.dump(result, f, ensure_ascii=False, indent=2)
        log("[Model Setup] All 4 local ASR models verified and ready.")
        return

    import torch
    import funasr  # noqa: F401
    device = _configure_device_threads(args.device)

    if args.serve:
        print(json.dumps({"ready": True, "device": device, "cuda": torch.cuda.is_available()}), flush=True)
        for raw_line in sys.stdin:
            line = raw_line.strip()
            if not line:
                continue
            req_id = None
            try:
                job = json.loads(line)
                req_id = job.get("id")
                req_model = job.get("model") or args.model
                summary = run_transcribe_task(
                    job.get("audio", ""),
                    req_model,
                    device,
                    out_path=job.get("out", ""),
                )
                print(
                    json.dumps(
                        {
                            "id": req_id,
                            "ok": True,
                            "model": summary["model"],
                            "device": summary["device"],
                            "cueCount": len(summary.get("cues", [])),
                        },
                        ensure_ascii=False,
                    ),
                    flush=True,
                )
            except Exception as exc:
                print(json.dumps({"id": req_id, "ok": False, "error": str(exc)}, ensure_ascii=False), flush=True)
        return

    payload = run_transcribe_task(args.audio, args.model, device, out_path=args.out or "")
    if not args.out:
        print(json.dumps(payload, ensure_ascii=False))

if __name__ == "__main__":
    main()
