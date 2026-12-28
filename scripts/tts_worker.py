import argparse
import asyncio
import hashlib
import io
import json
import os
import random
import re
import socket
import sys
import time
import warnings

import numpy as np
import soundfile as sf

warnings.filterwarnings("ignore")

VOICE_MALE = "km-KH-PisethNeural"
VOICE_FEMALE = "km-KH-SreymomNeural"
MODEL_ID_OFFLINE = "facebook/mms-tts-khm"
DEFAULT_MODEL_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "models",
    "tts",
    "mms-tts-khm",
)

KHMER_DIGIT_TRANS = str.maketrans("០១២៣៤៥៦៧៨៩", "0123456789")
KHMER_DIGITS_WORDS = [
    "សូន្យ",
    "មួយ",
    "ពីរ",
    "បី",
    "បួន",
    "ប្រាំ",
    "ប្រាំមួយ",
    "ប្រាំពីរ",
    "ប្រាំបី",
    "ប្រាំបួន",
]
KHMER_TENS_WORDS = {
    1: "ដប់",
    2: "ម្ភៃ",
    3: "សាមសិប",
    4: "សែសិប",
    5: "ហាសិប",
    6: "ហុកសិប",
    7: "ចិតសិប",
    8: "ប៉ែតសិប",
    9: "កៅសិប",
}


def configure_asyncio_policy():
    # Avoid CPython 3.10 Windows ProactorEventLoop __del__ "Event loop is closed" errors with aiohttp/edge-tts
    if sys.platform.startswith("win") and hasattr(asyncio, "WindowsSelectorEventLoopPolicy"):
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())


def log(msg):
    print(msg, flush=True)


def clean_spoken_text(raw):
    s = (
        str(raw or "")
        .replace("\u200b", "")
        .replace("\u200c", "")
        .replace("\u200d", "")
        .replace("\ufeff", "")
        .replace("\u00ad", "")
        .strip()
    )
    s = (
        s.replace("。", " ")
        .replace("，", ", ")
        .replace("？", "?")
        .replace("！", "!")
        .replace("：", ": ")
        .replace("；", "; ")
        .replace("、", ", ")
    )
    s = re.sub(r"\s+", " ", s).strip()
    # Require at least one speakable letter/digit (exclude standalone Khmer punctuation U+17D4..U+17DB such as ។ ៕ ៖ ៗ)
    if not re.search(r"[\u1780-\u17b3\u17e0-\u17e9A-Za-z0-9]", s):
        return ""
    return s


def pick_voice(speaker_gender, voice_mode):
    mode = str(voice_mode or "auto").strip().lower()
    if mode == "male":
        return VOICE_MALE
    if mode == "female":
        return VOICE_FEMALE
    g = str(speaker_gender or "").strip().lower()
    return VOICE_FEMALE if g == "female" else VOICE_MALE


def is_offline_model_ready(model_dir):
    if not model_dir or not os.path.isdir(model_dir):
        return False
    has_cfg = os.path.exists(os.path.join(model_dir, "config.json"))
    has_vocab = os.path.exists(os.path.join(model_dir, "vocab.json"))
    sf_path = os.path.join(model_dir, "model.safetensors")
    pt_path = os.path.join(model_dir, "pytorch_model.bin")
    has_weights = (
        (os.path.exists(sf_path) and os.path.getsize(sf_path) > 1_000_000)
        or (os.path.exists(pt_path) and os.path.getsize(pt_path) > 1_000_000)
    )
    return has_cfg and has_vocab and has_weights


def int_to_khmer_words(num):
    if num < 0:
        return "ដក " + int_to_khmer_words(-num)
    if num < 10:
        return KHMER_DIGITS_WORDS[num]
    if num < 100:
        t, u = divmod(num, 10)
        return KHMER_TENS_WORDS[t] + (KHMER_DIGITS_WORDS[u] if u else "")
    if num < 1000:
        h, rem = divmod(num, 100)
        prefix = KHMER_DIGITS_WORDS[h] + "រយ"
        return prefix + (int_to_khmer_words(rem) if rem else "")
    if num < 10000:
        k, rem = divmod(num, 1000)
        prefix = KHMER_DIGITS_WORDS[k] + "ពាន់"
        return prefix + (" " + int_to_khmer_words(rem) if rem else "")
    return " ".join(KHMER_DIGITS_WORDS[int(ch)] for ch in str(num))


def normalize_khmer_for_mms(raw, known_chars):
    s = str(raw or "").translate(KHMER_DIGIT_TRANS)
    # Expand Khmer iteration sign ៗ cleanly because mms-tts-khm vocab does not include ៗ
    s = re.sub(r"([\u1780-\u17d3]+)ៗ", r"\1 \1", s)
    s = re.sub(r"\d+", lambda m: " " + int_to_khmer_words(int(m.group(0))) + " ", s)
    s = re.sub(r"[។៕,.!?;:\"'()\[\]{}/\\|…]+", " ", s)
    filtered = "".join(ch if ch in known_chars else " " for ch in s)
    return re.sub(r"\s+", " ", filtered).strip()


def parse_rate_to_multiplier(rate_str):
    m = re.match(r"^\s*([+-]?\d+)\s*%?\s*$", str(rate_str or "+5%"))
    if not m:
        return 1.05
    pct = max(-35, min(60, int(m.group(1))))
    return max(0.75, min(1.5, 1.0 + pct / 100.0))


def trim_waveform_to_wav(y, sr, out_wav_path):
    y = np.asarray(y, dtype=np.float32)
    peak = float(np.max(np.abs(y))) if len(y) else 0.0
    if peak > 1.5:
        y = y / 32768.0
        peak = float(np.max(np.abs(y))) if len(y) else 0.0
    if peak < 0.005:
        raise RuntimeError("Synthesized TTS audio was empty/silent")
    if peak > 0.98:
        y = y * (0.95 / peak)

    thresh = max(0.012, peak * 0.03)
    nz = np.where(np.abs(y) > thresh)[0]
    if len(nz) > 0:
        lead_pad = int(0.025 * sr)
        trail_pad = int(0.045 * sr)
        start_i = max(0, int(nz[0]) - lead_pad)
        end_i = min(len(y), int(nz[-1]) + trail_pad)
        y = y[start_i:end_i]

    if len(y) < int(0.05 * sr):
        raise RuntimeError("Synthesized TTS audio was too short/empty")

    sf.write(out_wav_path, y, sr, subtype="PCM_16")
    return round(len(y) / float(sr), 3)


def trim_mp3_bytes_to_wav(mp3_bytes, out_wav_path):
    import av

    samples = []
    sr = 24000
    with av.open(io.BytesIO(mp3_bytes), format="mp3") as container:
        for frame in container.decode(audio=0):
            sr = frame.sample_rate
            arr = frame.to_ndarray()
            if arr.ndim > 1:
                arr = np.mean(arr, axis=0)
            samples.append(arr)

    if not samples:
        raise RuntimeError("Decoded empty Edge-TTS audio")

    y = np.concatenate(samples).astype(np.float32)
    return trim_waveform_to_wav(y, sr, out_wav_path)


def trim_mp3_silence_to_wav(raw_mp3_path, out_wav_path):
    with open(raw_mp3_path, "rb") as f:
        return trim_mp3_bytes_to_wav(f.read(), out_wav_path)


class OfflineMmsTts:
    def __init__(self, model_dir):
        if not is_offline_model_ready(model_dir):
            raise RuntimeError(
                f"Offline Khmer TTS model not found in '{model_dir}'. Download it in Settings -> សំឡេងខ្មែរ TTS first."
            )
        import torch
        from transformers import AutoTokenizer, VitsModel

        self.torch = torch
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        log(f"[Offline TTS] Loading facebook/mms-tts-khm from '{model_dir}' on {self.device}...")
        self.tokenizer = AutoTokenizer.from_pretrained(model_dir, local_files_only=True)
        self.model = VitsModel.from_pretrained(model_dir, local_files_only=True).to(self.device)
        self.model.eval()
        self.sr = int(getattr(self.model.config, "sampling_rate", 16000) or 16000)
        self.known_chars = set(self.tokenizer.get_vocab().keys()) - {"<unk>"}

    def synthesize_to_wav(self, text, target_voice, rate, out_wav_path):
        norm_text = normalize_khmer_for_mms(text, self.known_chars)
        if not norm_text:
            raise RuntimeError("No synthesizable Khmer characters left for offline MMS-TTS")

        self.model.speaking_rate = parse_rate_to_multiplier(rate)
        inputs = self.tokenizer(norm_text, return_tensors="pt").to(self.device)
        with self.torch.no_grad():
            wav = self.model(**inputs).waveform.squeeze().cpu().numpy().astype(np.float32)

        is_female = target_voice == VOICE_FEMALE
        if is_female and len(wav) > 256:
            try:
                import librosa

                wav = librosa.effects.pitch_shift(wav, sr=self.sr, n_steps=4.8).astype(np.float32)
            except Exception:
                pass

        dur = trim_waveform_to_wav(wav, self.sr, out_wav_path)
        voice_tag = "mms-khm-offline-female" if is_female else "mms-khm-offline-male"
        return voice_tag, dur


def setup_offline_model(model_dir):
    if is_offline_model_ready(model_dir):
        log(f"[Offline TTS] Model already installed at '{model_dir}'.")
        return model_dir

    from transformers import AutoTokenizer, VitsModel

    os.makedirs(model_dir, exist_ok=True)
    log(f"[Offline TTS] Downloading {MODEL_ID_OFFLINE} (~145 MB) into '{model_dir}'...")
    tok = AutoTokenizer.from_pretrained(MODEL_ID_OFFLINE)
    mdl = VitsModel.from_pretrained(MODEL_ID_OFFLINE)
    tok.save_pretrained(model_dir)
    mdl.save_pretrained(model_dir)
    log(f"[Offline TTS] Model saved cleanly to '{model_dir}'. Ready for 100% offline use.")
    return model_dir


def find_vocal_onset(y_hp, sr, cs, ce):
    s = max(0, int(cs * sr))
    e = min(len(y_hp), int(ce * sr))
    seg = y_hp[s:e]
    hop = int(0.05 * sr)
    win = int(0.10 * sr)
    if len(seg) < win + hop:
        return cs

    rms = np.array([float(np.sqrt(np.mean(seg[i : i + win] ** 2))) for i in range(0, len(seg) - win + 1, hop)])
    if len(rms) < 4:
        return cs

    peak = float(np.percentile(rms, 95))
    floor = float(np.percentile(rms, 25))
    if peak < 1e-4 or peak < floor * 1.8:
        return cs

    strong = np.where(rms >= floor + 0.32 * (peak - floor))[0]
    if len(strong) == 0:
        return cs

    diffs = np.diff(strong)
    big_gaps = np.where(diffs * 0.05 >= 1.2)[0]
    onset_idx = strong[big_gaps[-1] + 1] if len(big_gaps) > 0 else strong[0]
    return round(min(ce - 0.3, cs + onset_idx * 0.05), 2)


def build_cue_cache_path(out_dir, engine_tag, voice, rate, text):
    digest = hashlib.sha1(f"{engine_tag}|{voice}|{rate}|{text}".encode("utf-8")).hexdigest()[:16]
    return os.path.join(out_dir, f"cue_{digest}.wav")


def get_cached_wav_duration(wav_path):
    if not (wav_path and os.path.exists(wav_path) and os.path.getsize(wav_path) > 512):
        return None
    try:
        info = sf.info(wav_path)
        dur = float(info.duration or 0.0)
        return round(dur, 3) if dur > 0.02 else None
    except Exception:
        return None


def cleanup_unused_cue_wavs(out_dir, results):
    used = {os.path.abspath(r["audioPath"]) for r in results if r and r.get("audioPath")}
    try:
        for name in os.listdir(out_dir):
            if not name.endswith(".wav"):
                continue
            full = os.path.abspath(os.path.join(out_dir, name))
            if full not in used:
                try:
                    os.remove(full)
                except OSError:
                    pass
    except OSError:
        pass


async def synthesize_with_retry(text, voice, rate, out_wav_path, connector=None, allow_alt_voice=False):
    import edge_tts

    delays = [0.6, 1.4, 2.6]
    alt_voice = VOICE_FEMALE if voice == VOICE_MALE else VOICE_MALE
    punct_text = text if text.endswith(("។", ".", "?", "!", "…")) else f"{text}។"
    stripped_text = re.sub(r"[។៕?!.,…]+$", "", text).strip() or text
    sanitized_text = re.sub(r"\s+", " ", re.sub(r"[^\u1780-\u17e9A-Za-z0-9\s.,?!។៖ៗ\-']", " ", text)).strip()
    if not re.search(r"[\u1780-\u17b3\u17e0-\u17e9A-Za-z0-9]", sanitized_text):
        sanitized_text = ""

    candidate_texts = []
    for cand in (text, stripped_text, sanitized_text, punct_text):
        if cand and cand not in candidate_texts:
            candidate_texts.append(cand)
    while len(candidate_texts) < 3:
        candidate_texts.append(text)

    attempts = [(voice, cand) for cand in candidate_texts]
    if allow_alt_voice:
        attempts.append((alt_voice, text))

    last_err = None
    for attempt_idx, (chosen_voice, attempt_text) in enumerate(attempts):
        try:
            kwargs = {
                "rate": rate,
                "max_retries": 2,
                "retry_delay": 0.8,
                "connect_timeout": 10,
                "receive_timeout": 15,
            }
            if connector is not None:
                kwargs["connector"] = connector
            comm = edge_tts.Communicate(attempt_text, chosen_voice, **kwargs)
            audio_buf = bytearray()
            async for chunk in comm.stream():
                if chunk.get("type") == "audio":
                    audio_buf.extend(chunk["data"])
            if len(audio_buf) > 200:
                dur = trim_mp3_bytes_to_wav(bytes(audio_buf), out_wav_path)
                return chosen_voice, dur
            raise RuntimeError("Generated TTS stream was empty")
        except Exception as err:
            last_err = err
            if attempt_idx < len(attempts) - 1:
                await asyncio.sleep(delays[min(attempt_idx, len(delays) - 1)] + random.uniform(0.05, 0.35))
    raise RuntimeError(f"Edge-TTS failed after {len(attempts)} attempts: {last_err}")


def apply_vocal_onset_alignment(cues, results, align_audio):
    if not (align_audio and os.path.exists(align_audio)):
        return
    try:
        y, sr = sf.read(align_audio, dtype="float32")
        if y.ndim > 1:
            y = np.mean(y, axis=1)
        y_hp = np.diff(y, prepend=y[0])
        snapped_count = 0
        for idx, res in enumerate(results):
            if not res or res.get("skipped"):
                continue
            cue = cues[idx]
            cs = max(0.0, float(cue.get("start") or 0.0))
            ce = max(cs + 0.2, float(cue.get("end") or cs + 1.0))
            cue_dur = ce - cs
            raw_dur = float(res.get("duration") or 0.0)
            if cue_dur > 2.6 and raw_dur < cue_dur * 0.55:
                onset = find_vocal_onset(y_hp, sr, cs, ce)
                if onset - cs >= 1.2 and (ce - onset) >= min(0.5, raw_dur * 0.4):
                    res["playStart"] = onset
                    res["snapped"] = True
                    snapped_count += 1
        if snapped_count > 0:
            log(f"[Khmer TTS] Auto-snapped {snapped_count} delayed cue(s) to real vocal onset.")
    except Exception as err:
        log(f"[Khmer TTS] Vocal onset alignment skipped: {err}")


def process_batch_offline(cues, out_dir, voice_mode="auto", rate="+5%", align_audio=None, model_dir=DEFAULT_MODEL_DIR):
    os.makedirs(out_dir, exist_ok=True)
    engine = OfflineMmsTts(model_dir)
    total = len(cues)
    spoken_total = sum(1 for c in cues if clean_spoken_text(c.get("kmText") or c.get("text") or ""))
    done_count = 0
    results = [None] * total
    failed_cues = []

    for idx, cue in enumerate(cues):
        text = clean_spoken_text(cue.get("kmText") or cue.get("text") or "")
        cue_id = str(cue.get("id") or f"cue_{idx}")
        if not text:
            results[idx] = {
                "id": cue_id,
                "index": idx,
                "skipped": True,
                "audioPath": "",
                "duration": 0.0,
                "voice": "",
                "playStart": float(cue.get("start") or 0.0),
                "snapped": False,
            }
            continue

        voice = pick_voice(cue.get("speakerGender"), voice_mode)
        out_path = build_cue_cache_path(out_dir, "mms", voice, rate, text)
        cached_dur = get_cached_wav_duration(out_path)

        try:
            if cached_dur is not None:
                used_voice = "mms-khm-offline-female" if voice == VOICE_FEMALE else "mms-khm-offline-male"
                dur = cached_dur
            else:
                used_voice, dur = engine.synthesize_to_wav(text, voice, rate, out_path)
            done_count += 1
            if done_count % 5 == 0 or done_count == max(1, spoken_total):
                log(f"[Offline TTS] Synthesized {done_count}/{max(1, spoken_total)} line(s)...")
            results[idx] = {
                "id": cue_id,
                "index": idx,
                "skipped": False,
                "audioPath": out_path,
                "duration": dur,
                "voice": used_voice,
                "playStart": float(cue.get("start") or 0.0),
                "snapped": False,
            }
        except Exception as err:
            err_msg = str(err)
            log(f"[ERROR] [Offline TTS] Cue {cue_id} failed: {err_msg}")
            failed_cues.append((cue_id, err_msg))

    if failed_cues:
        first_id, first_err = failed_cues[0]
        raise RuntimeError(
            f"Offline MMS-TTS failed for {len(failed_cues)}/{max(1, spoken_total)} spoken cue(s) (first failed {first_id}: {first_err})"
        )

    apply_vocal_onset_alignment(cues, results, align_audio)
    cleanup_unused_cue_wavs(out_dir, results)
    return results


async def process_batch_online(
    cues,
    out_dir,
    voice_mode="auto",
    rate="+5%",
    align_audio=None,
    allow_offline_fallback=True,
    model_dir=DEFAULT_MODEL_DIR,
):
    import aiohttp

    os.makedirs(out_dir, exist_ok=True)
    connector = aiohttp.TCPConnector(family=socket.AF_INET, limit=16, ttl_dns_cache=300)
    sem = asyncio.Semaphore(8)
    total = len(cues)
    spoken_total = sum(1 for c in cues if clean_spoken_text(c.get("kmText") or c.get("text") or ""))
    done_count = 0
    cached_hits = 0
    results = [None] * total
    failed_items = []
    non_empty_count = 0

    try:
        async def synthesize_one(idx, cue, allow_alt_voice, paced=True, active_connector=None):
            nonlocal done_count, cached_hits
            text = clean_spoken_text(cue.get("kmText") or cue.get("text") or "")
            cue_id = str(cue.get("id") or f"cue_{idx}")
            voice = pick_voice(cue.get("speakerGender"), voice_mode)
            out_path = build_cue_cache_path(out_dir, "edge", voice, rate, text)
            cached_dur = get_cached_wav_duration(out_path)
            conn_to_use = active_connector if active_connector is not None else connector

            if cached_dur is not None:
                used_voice = voice
                dur = cached_dur
                cached_hits += 1
            elif paced:
                async with sem:
                    await asyncio.sleep(random.uniform(0.01, 0.03))
                    used_voice, dur = await synthesize_with_retry(
                        text,
                        voice,
                        rate,
                        out_path,
                        connector=conn_to_use,
                        allow_alt_voice=allow_alt_voice,
                    )
            else:
                used_voice, dur = await synthesize_with_retry(
                    text,
                    voice,
                    rate,
                    out_path,
                    connector=conn_to_use,
                    allow_alt_voice=allow_alt_voice,
                )

            done_count += 1
            if done_count % 5 == 0 or done_count == max(1, spoken_total):
                log(f"[Khmer TTS] Synthesized {done_count}/{max(1, spoken_total)} line(s)...")

            results[idx] = {
                "id": cue_id,
                "index": idx,
                "skipped": False,
                "audioPath": out_path,
                "duration": dur,
                "voice": used_voice,
                "playStart": float(cue.get("start") or 0.0),
                "snapped": False,
            }

        async def worker(idx, cue):
            nonlocal non_empty_count
            text = clean_spoken_text(cue.get("kmText") or cue.get("text") or "")
            cue_id = str(cue.get("id") or f"cue_{idx}")
            if not text:
                results[idx] = {
                    "id": cue_id,
                    "index": idx,
                    "skipped": True,
                    "audioPath": "",
                    "duration": 0.0,
                    "voice": "",
                    "playStart": float(cue.get("start") or 0.0),
                    "snapped": False,
                }
                return

            non_empty_count += 1
            try:
                await synthesize_one(idx, cue, allow_alt_voice=False, paced=True)
            except Exception as err:
                failed_items.append((idx, cue, str(err)))

        await asyncio.gather(*(worker(i, c) for i, c in enumerate(cues)))

        still_failed = []
        if failed_items:
            log(f"[Khmer TTS] Cooling down 1.0s and retrying {len(failed_items)} transient cue(s) (wave 2)...")
            await asyncio.sleep(1.0)
            retry_sem = asyncio.Semaphore(3)
            retry_conn = aiohttp.TCPConnector(family=socket.AF_INET, limit=4, ttl_dns_cache=300)
            retry_failed = []

            async def retry_one(idx, cue, prev_err):
                async with retry_sem:
                    await asyncio.sleep(random.uniform(0.05, 0.14))
                    try:
                        await synthesize_one(
                            idx,
                            cue,
                            allow_alt_voice=False,
                            paced=False,
                            active_connector=retry_conn,
                        )
                    except Exception as err:
                        err_msg = str(err) or prev_err
                        retry_failed.append((idx, cue, err_msg))

            try:
                await asyncio.gather(*(retry_one(idx, cue, prev_err) for idx, cue, prev_err in failed_items))
            finally:
                await retry_conn.close()

            wave3_failed = []
            if retry_failed:
                log(f"[Khmer TTS] Cooling down 1.8s and sequentially retrying {len(retry_failed)} stubborn cue(s) (wave 3)...")
                await asyncio.sleep(1.8)
                seq_conn = aiohttp.TCPConnector(family=socket.AF_INET, limit=1, ttl_dns_cache=300)
                try:
                    for idx, cue, prev_err in retry_failed:
                        await asyncio.sleep(0.4)
                        try:
                            await synthesize_one(
                                idx,
                                cue,
                                allow_alt_voice=False,
                                paced=False,
                                active_connector=seq_conn,
                            )
                        except Exception as err:
                            err_msg = str(err) or prev_err
                            wave3_failed.append((idx, cue, err_msg))
                finally:
                    await seq_conn.close()

            if wave3_failed and not allow_offline_fallback:
                log(f"[Khmer TTS] Strict Edge-TTS mode: cooling down 4.5s for final recovery of {len(wave3_failed)} cue(s) (wave 4)...")
                await asyncio.sleep(4.5)
                wave4_conn = aiohttp.TCPConnector(family=socket.AF_INET, limit=1, force_close=True, ttl_dns_cache=60)
                wave4_failed = []
                try:
                    for idx, cue, prev_err in wave3_failed:
                        await asyncio.sleep(0.8)
                        try:
                            await synthesize_one(
                                idx,
                                cue,
                                allow_alt_voice=False,
                                paced=False,
                                active_connector=wave4_conn,
                            )
                        except Exception as err:
                            err_msg = str(err) or prev_err
                            wave4_failed.append((idx, cue, err_msg))
                finally:
                    await wave4_conn.close()
                wave3_failed = wave4_failed

            if wave3_failed:
                if allow_offline_fallback and is_offline_model_ready(model_dir):
                    log(f"[Khmer TTS] Switching {len(wave3_failed)} Edge-TTS failed cue(s) to Offline MMS-TTS fallback to prevent silent lines...")
                    offline_engine = OfflineMmsTts(model_dir)
                    for idx, cue, prev_err in wave3_failed:
                        cue_id = str(cue.get("id") or f"cue_{idx}")
                        text = clean_spoken_text(cue.get("kmText") or cue.get("text") or "")
                        voice = pick_voice(cue.get("speakerGender"), voice_mode)
                        out_path = build_cue_cache_path(out_dir, "mms", voice, rate, text)
                        try:
                            used_voice, dur = offline_engine.synthesize_to_wav(text, voice, rate, out_path)
                            done_count += 1
                            if done_count % 5 == 0 or done_count == max(1, spoken_total):
                                log(f"[Khmer TTS] Synthesized {done_count}/{max(1, spoken_total)} line(s)...")
                            results[idx] = {
                                "id": cue_id,
                                "index": idx,
                                "skipped": False,
                                "audioPath": out_path,
                                "duration": dur,
                                "voice": used_voice,
                                "playStart": float(cue.get("start") or 0.0),
                                "snapped": False,
                            }
                        except Exception as err:
                            err_msg = str(err) or prev_err
                            still_failed.append((cue_id, err_msg))
                else:
                    for idx, cue, err_msg in wave3_failed:
                        cue_id = str(cue.get("id") or f"cue_{idx}")
                        still_failed.append((cue_id, err_msg))

        if still_failed:
            for cue_id, err_msg in still_failed:
                log(f"[ERROR] [Khmer TTS] Spoken cue {cue_id} failed after all retries: {err_msg}")
            first_id, first_err = still_failed[0]
            raise RuntimeError(
                f"Failed to synthesize Khmer voice for {len(still_failed)}/{max(1, non_empty_count)} spoken cue(s) "
                f"(first failed {first_id}: {first_err})"
            )

        if cached_hits > 0:
            log(f"[Khmer TTS] Reused {cached_hits} cached Khmer audio line(s).")
    finally:
        await connector.close()
        await asyncio.sleep(0.02)

    apply_vocal_onset_alignment(cues, results, align_audio)
    cleanup_unused_cue_wavs(out_dir, results)
    return results


async def synthesize_single_managed(text, voice, rate, out_wav_path):
    import aiohttp

    connector = aiohttp.TCPConnector(family=socket.AF_INET, limit=4, ttl_dns_cache=300)
    try:
        return await synthesize_with_retry(
            text, voice, rate, out_wav_path, connector=connector, allow_alt_voice=False
        )
    finally:
        await connector.close()
        await asyncio.sleep(0.02)


def main():
    configure_asyncio_policy()

    parser = argparse.ArgumentParser(description="OD Dub Studio Pro Khmer TTS Worker (Online + Offline MMS-TTS)")
    parser.add_argument("--mode", choices=["batch", "single", "status", "setup"], default="batch")
    parser.add_argument("--engine", choices=["auto", "edge-online", "mms-offline"], default="auto")
    parser.add_argument("--model-dir", dest="model_dir", default=DEFAULT_MODEL_DIR)
    parser.add_argument("--in", dest="input_json", help="Input cues JSON")
    parser.add_argument("--out-dir", dest="out_dir", help="Directory for cue audio WAVs")
    parser.add_argument("--out", dest="output_path", help="Output JSON or single WAV path")
    parser.add_argument("--voice-mode", default="auto", choices=["auto", "male", "female"])
    parser.add_argument("--rate", default="+5%")
    parser.add_argument("--align-audio", dest="align_audio", default="", help="Optional 16k WAV to snap delayed cues")
    parser.add_argument("--text", help="Text for single mode")
    parser.add_argument("--gender", default="Male", help="Speaker gender for single mode")
    args = parser.parse_args()

    if args.mode == "status":
        import torch

        print(
            json.dumps(
                {
                    "ok": True,
                    "offlineReady": is_offline_model_ready(args.model_dir),
                    "modelDir": args.model_dir,
                    "cuda": bool(torch.cuda.is_available()),
                }
            )
        )
        return

    if args.mode == "setup":
        installed_dir = setup_offline_model(args.model_dir)
        print(json.dumps({"ok": True, "offlineReady": True, "modelDir": installed_dir}))
        return

    if not args.output_path:
        raise ValueError("--out is required for batch and single modes")

    if args.mode == "single":
        cleaned = clean_spoken_text(args.text or "")
        if not cleaned:
            raise ValueError("No spoken Khmer text to synthesize.")
        voice = pick_voice(args.gender, args.voice_mode)
        os.makedirs(os.path.dirname(os.path.abspath(args.output_path)), exist_ok=True)
        if args.engine == "mms-offline":
            engine = OfflineMmsTts(args.model_dir)
            used_voice, dur = engine.synthesize_to_wav(cleaned, voice, args.rate, args.output_path)
        else:
            try:
                used_voice, dur = asyncio.run(synthesize_single_managed(cleaned, voice, args.rate, args.output_path))
            except Exception as err:
                if args.engine == "auto" and is_offline_model_ready(args.model_dir):
                    log(f"[Khmer TTS] Edge-TTS failed ({err}); falling back to Offline MMS-TTS...")
                    engine = OfflineMmsTts(args.model_dir)
                    used_voice, dur = engine.synthesize_to_wav(cleaned, voice, args.rate, args.output_path)
                else:
                    raise
        print(json.dumps({"ok": True, "audioPath": args.output_path, "duration": dur, "voice": used_voice}))
        return

    if not args.input_json or not args.out_dir:
        raise ValueError("--in and --out-dir are required for batch mode")

    with open(args.input_json, "r", encoding="utf-8") as f:
        cues = json.load(f)

    log(f"[Khmer TTS] Synthesizing {len(cues)} cue(s) (engine={args.engine}, mode={args.voice_mode}, rate={args.rate})...")
    if args.engine == "mms-offline":
        items = process_batch_offline(
            cues,
            args.out_dir,
            voice_mode=args.voice_mode,
            rate=args.rate,
            align_audio=args.align_audio or None,
            model_dir=args.model_dir,
        )
    else:
        items = asyncio.run(
            process_batch_online(
                cues,
                args.out_dir,
                voice_mode=args.voice_mode,
                rate=args.rate,
                align_audio=args.align_audio or None,
                allow_offline_fallback=(args.engine == "auto"),
                model_dir=args.model_dir,
            )
        )

    payload = {"ok": True, "items": items}
    os.makedirs(os.path.dirname(os.path.abspath(args.output_path)), exist_ok=True)
    with open(args.output_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    log(f"[Khmer TTS] Completed synthesis for {sum(1 for x in items if x and not x.get('skipped'))} spoken cue(s).")


if __name__ == "__main__":
    main()
