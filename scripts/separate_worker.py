import sys
import os
import json
import argparse
import warnings

warnings.filterwarnings("ignore")

def log(msg):
    print(msg, flush=True)

def load_demucs_model(model_name="htdemucs_6s", device_req="auto", quiet=False):
    import torch
    from demucs.pretrained import get_model

    req = (device_req or "auto").strip().lower()
    if req == "cpu" or (req == "auto" and not torch.cuda.is_available()):
        device = "cpu"
        cpu_count = os.cpu_count() or 8
        if cpu_count >= 48:
            threads = 10
        elif cpu_count >= 32:
            threads = 12
        else:
            threads = min(24, max(4, cpu_count // 2))
        torch.set_num_threads(threads)
    else:
        device = "cuda"

    if not quiet:
        log(f"[Separate {model_name}] Loading Demucs {model_name} on {device}...")
    model = get_model(model_name)
    model.to(device)
    model.eval()
    return model, device


def run_separation_job(model, model_name, device, audio_path, out_path, stems_dir="", meta_path="", vocals_out="", overlap=0.08, show_progress=True, quiet=False):
    if not os.path.exists(audio_path):
        raise FileNotFoundError(f"Input audio not found: {audio_path}")

    import numpy as np
    import soundfile as sf
    import torch
    import torchaudio
    from demucs.apply import apply_model

    sources_list = list(model.sources)
    if not quiet:
        log(f"[Separate {model_name}] Model stems: {sources_list}")

    data, sr = sf.read(audio_path, dtype="float32")
    if data.ndim == 1:
        data = np.stack([data, data], axis=1)
    elif data.shape[1] > 2:
        data = data[:, :2]

    wav = torch.from_numpy(data.T).contiguous()  # (2, samples)
    if sr != model.samplerate:
        if not quiet:
            log(f"[Separate {model_name}] Resampling {sr}Hz -> {model.samplerate}Hz...")
        wav = torchaudio.functional.resample(wav, sr, model.samplerate)

    ref = wav.mean(0)
    mean = ref.mean()
    std = ref.std().clamp(min=1e-8)
    wav_norm = (wav - mean) / std

    if not quiet:
        log(f"[Separate {model_name}] Removing vocals and isolating clean BGM on {device}...")
    with torch.no_grad():
        estimates = apply_model(
            model,
            wav_norm.unsqueeze(0),
            device=device,
            split=True,
            overlap=float(overlap),
            progress=show_progress,
        )[0]  # (num_sources, 2, samples)

    estimates = estimates * std + mean

    kept_stems = []
    instrumental = torch.zeros_like(estimates[0])

    if stems_dir:
        os.makedirs(stems_dir, exist_ok=True)

    for idx, stem_name in enumerate(sources_list):
        if stem_name.lower() == "vocals":
            if vocals_out:
                try:
                    voc_mono = estimates[idx].cpu().mean(dim=0, keepdim=True)
                    if model.samplerate != 16000:
                        voc_mono = torchaudio.functional.resample(voc_mono, model.samplerate, 16000)
                    voc_np = voc_mono.squeeze(0).numpy()
                    v_peak = float(np.max(np.abs(voc_np))) if voc_np.size > 0 else 0.0
                    if v_peak > 0.99:
                        voc_np = voc_np * (0.98 / v_peak)
                    os.makedirs(os.path.dirname(os.path.abspath(vocals_out)), exist_ok=True)
                    sf.write(vocals_out, voc_np, 16000, subtype="PCM_16")
                except Exception as voc_err:
                    if not quiet:
                        log(f"[Separate {model_name}] Failed saving clean vocals stem: {voc_err}")
            if not quiet:
                log(f"[Separate {model_name}] Dropping stem: {stem_name}")
            continue
        kept_stems.append(stem_name)
        stem_tensor = estimates[idx].cpu()
        instrumental = instrumental + stem_tensor

        if stems_dir:
            stem_path = os.path.join(stems_dir, f"{stem_name}.wav")
            sf.write(stem_path, stem_tensor.numpy().T, model.samplerate)

    inst_np = instrumental.cpu().numpy().T
    peak = float(np.max(np.abs(inst_np))) if inst_np.size > 0 else 0.0
    if peak > 0.99:
        inst_np = inst_np * (0.98 / peak)

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    sf.write(out_path, inst_np, model.samplerate)
    if not quiet:
        log(f"[Separate {model_name}] Saved instrumental track ({', '.join(kept_stems)}) -> {out_path}")

    summary = {
        "ok": True,
        "model": model_name,
        "device": device,
        "samplerate": model.samplerate,
        "keptStems": kept_stems,
        "removedStems": ["vocals"],
        "outputPath": out_path,
        "vocalsPath": vocals_out if vocals_out and os.path.exists(vocals_out) else ""
    }
    if meta_path:
        with open(meta_path, "w", encoding="utf-8") as f:
            json.dump(summary, f, ensure_ascii=False, indent=2)
    return summary


def main():
    parser = argparse.ArgumentParser(description="OD Dub Studio Pro Demucs Audio Separator")
    parser.add_argument("--audio", default="", help="Input stereo 44.1kHz WAV path")
    parser.add_argument("--out", default="", help="Output instrumental WAV path (no vocals)")
    parser.add_argument("--vocals-out", default="", help="Optional 16kHz mono isolated vocals WAV output path")
    parser.add_argument("--stems-dir", default="", help="Optional directory to save individual non-vocal stems")
    parser.add_argument("--meta", default="", help="Optional JSON summary output path")
    parser.add_argument("--model", default="htdemucs_6s", help="Demucs model name (htdemucs_6s or htdemucs)")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"], help="Execution device")
    parser.add_argument("--overlap", type=float, default=0.08, help="Segment overlap ratio")
    parser.add_argument("--serve", action="store_true", help="Keep model loaded and process JSON line jobs from stdin")
    args = parser.parse_args()

    model, device = load_demucs_model(args.model, args.device, quiet=args.serve)

    if args.serve:
        print(json.dumps({"ready": True, "model": args.model, "device": device}), flush=True)
        for raw_line in sys.stdin:
            line = raw_line.strip()
            if not line:
                continue
            req_id = None
            try:
                job = json.loads(line)
                req_id = job.get("id")
                summary = run_separation_job(
                    model,
                    args.model,
                    device,
                    job["audio"],
                    job["out"],
                    stems_dir=job.get("stems_dir", ""),
                    meta_path=job.get("meta", ""),
                    vocals_out=job.get("vocals_out", ""),
                    overlap=job.get("overlap", args.overlap),
                    show_progress=False,
                    quiet=True,
                )
                print(json.dumps({"id": req_id, **summary}, ensure_ascii=False), flush=True)
            except Exception as exc:
                print(json.dumps({"id": req_id, "ok": False, "error": str(exc)}, ensure_ascii=False), flush=True)
        return

    if not args.audio or not args.out:
        raise ValueError("--audio and --out are required unless --serve is set")

    run_separation_job(
        model,
        args.model,
        device,
        args.audio,
        args.out,
        stems_dir=args.stems_dir,
        meta_path=args.meta,
        vocals_out=args.vocals_out,
        overlap=args.overlap,
        show_progress=True,
        quiet=False,
    )


if __name__ == "__main__":
    main()
