import argparse
import json
import os
import numpy as np
import soundfile as sf


def highpass_signal(sig, sr, cutoff=75.0):
    if len(sig) < 32:
        return sig
    try:
        from scipy.signal import butter, sosfiltfilt

        sos = butter(3, cutoff, btype="highpass", fs=sr, output="sos")
        return sosfiltfilt(sos, sig).astype(np.float32)
    except Exception:
        return sig


def extract_lpc_formants(frames, sr, librosa_mod, order=14, f0_hint=None):
    min_f = max(270.0, 1.32 * float(f0_hint)) if f0_hint is not None else 270.0
    f1s, f2s, f3s = [], [], []
    for fr in frames:
        if len(fr) < 256:
            continue
        pre = np.append(fr[0], fr[1:] - 0.97 * fr[:-1]) * np.hamming(len(fr))
        if float(np.sqrt(np.mean(pre * pre))) < 1e-4:
            continue
        try:
            a = librosa_mod.lpc(pre, order=order)
            roots = np.roots(a)
            roots = roots[np.imag(roots) >= 0.01]
            angs = np.arctan2(np.imag(roots), np.real(roots))
            freqs = angs * (sr / (2.0 * np.pi))
            bw = -0.5 * (sr / (2.0 * np.pi)) * np.log(np.abs(roots) + 1e-12)
            valid = sorted([float(f) for f, b in zip(freqs, bw) if min_f <= f <= 4100.0 and b < 460.0])
            if len(valid) >= 3:
                f1s.append(valid[0])
                f2s.append(valid[1])
                f3s.append(valid[2])
        except Exception:
            pass
    if len(f1s) < 2:
        return None
    return float(np.median(f1s)), float(np.median(f2s)), float(np.median(f3s))


def compute_symmetric_score(f0_med, low_ratio, formants=None):
    pitch_score = float(np.clip((f0_med - 190.0) / 42.0, -1.0, 1.0)) if f0_med is not None else 0.0
    low_score = float(np.clip((0.22 - low_ratio) / 0.22, -1.0, 1.0))
    if formants is None:
        if f0_med is None:
            return float(low_score)
        return float(0.55 * pitch_score + 0.45 * low_score)
    _, f2, f3 = formants
    fmt_score = (
        float(np.clip((f3 - 2620.0) / 420.0, -0.6, 0.6)) * 0.65
        + float(np.clip((f2 - 1350.0) / 420.0, -0.4, 0.4)) * 0.35
    )
    if f0_med is None:
        return float(0.62 * low_score + 0.38 * fmt_score)
    return float(0.45 * pitch_score + 0.30 * low_score + 0.25 * fmt_score)


def extract_cue_features(seg, sr, clean_vocals=False):
    if len(seg) < 1024:
        return None
    if len(seg) < 2048:
        seg = np.pad(seg, (0, 2048 - len(seg)))
    seg_hp = highpass_signal(seg, sr, 75.0)

    try:
        import librosa

        work = seg_hp
        if not clean_vocals and len(work) > 4096:
            work = librosa.effects.harmonic(work, margin=1.5)

        rms = librosa.feature.rms(y=work, frame_length=1024, hop_length=256, center=False)[0]
        if len(rms) == 0 or float(np.max(rms)) < 1e-4:
            return None
        zcr = librosa.feature.zero_crossing_rate(work, frame_length=1024, hop_length=256, center=False)[0]
        f0 = librosa.yin(
            work, fmin=70, fmax=415, sr=sr, frame_length=1024, hop_length=256, center=False, trough_threshold=0.1
        )
        stft_pow = np.abs(librosa.stft(work, n_fft=2048, win_length=1024, hop_length=256, center=False))
        n_fr = min(len(rms), len(zcr), len(f0), stft_pow.shape[1] if stft_pow.ndim == 2 else 0)
        if n_fr <= 0:
            return None

        rms = rms[:n_fr]
        zcr = zcr[:n_fr]
        f0 = f0[:n_fr]
        stft_pow = stft_pow[:, :n_fr] ** 2
        freqs = librosa.fft_frequencies(sr=sr, n_fft=2048)

        thr = max(1e-4, float(np.percentile(rms, 45)), 0.18 * float(np.max(rms)))
        cand = (rms >= thr) & (zcr < 0.28) & (f0 > 72.0) & (f0 < 405.0)
        if np.sum(cand) < 2:
            cand = (rms >= thr) & (f0 > 72.0) & (f0 < 405.0)
        idxs = np.where(cand)[0]
        if len(idxs) == 0:
            # Unpitched or ultra-short energy burst: keep spectral low-ratio only
            loud = np.where(rms >= thr)[0]
            if len(loud) == 0:
                return None
            pow_v = stft_pow[:, loud]
            e_low = float(np.sum(pow_v[(freqs >= 75) & (freqs <= 195)]))
            e_band = float(np.sum(pow_v[(freqs >= 75) & (freqs <= 520)]))
            lr = e_low / (e_band + 1e-9)
            return {
                "f0_med": None,
                "f0_p25": None,
                "low_ratio": float(lr),
                "formants": None,
                "emb": np.zeros(13, dtype=np.float32),
                "emb_unit": np.zeros(13, dtype=np.float32),
                "score": compute_symmetric_score(None, lr, None),
            }

        clean_f0 = []
        for k in idxs:
            fk = float(f0[k])
            if fk < 158.0 and 4.0 * fk < (sr * 0.48):
                e1 = float(np.sum(stft_pow[(freqs >= fk - 16.0) & (freqs <= fk + 16.0), k]))
                e2 = float(np.sum(stft_pow[(freqs >= 2.0 * fk - 22.0) & (freqs <= 2.0 * fk + 22.0), k]))
                e3 = float(np.sum(stft_pow[(freqs >= 3.0 * fk - 28.0) & (freqs <= 3.0 * fk + 28.0), k]))
                e4 = float(np.sum(stft_pow[(freqs >= 4.0 * fk - 34.0) & (freqs <= 4.0 * fk + 34.0), k]))
                if e2 > 1e-9 and e1 < 0.08 * e2 and e3 < 0.10 * e2 and e4 > 0.12 * e2:
                    fk = 2.0 * fk
            clean_f0.append(fk)

        clean_f0_arr = np.array(clean_f0, dtype=np.float32)
        f0_med = float(np.median(clean_f0_arr))
        f0_p25 = float(np.percentile(clean_f0_arr, 25))
        pow_v = stft_pow[:, idxs]
        e_low = float(np.sum(pow_v[(freqs >= 75) & (freqs <= 195)]))
        e_band = float(np.sum(pow_v[(freqs >= 75) & (freqs <= 520)]))
        low_ratio = e_low / (e_band + 1e-9)

        top_k = idxs[np.argsort(rms[idxs])[-8:]]
        frm_list = [work[k * 256 : k * 256 + 640] for k in top_k if k * 256 + 640 <= len(work)]
        formants = extract_lpc_formants(frm_list, sr, librosa, f0_hint=f0_med) if frm_list else None

        mel_pow = librosa.feature.melspectrogram(S=pow_v, sr=sr, n_mels=40, fmin=65, fmax=min(7600.0, sr * 0.48))
        mfcc = librosa.feature.mfcc(S=librosa.power_to_db(mel_pow + 1e-10), n_mfcc=14)[1:14]
        emb = np.mean(mfcc, axis=1).astype(np.float32)
        emb_norm_raw = float(np.linalg.norm(emb))
        emb_unit = (emb / emb_norm_raw).astype(np.float32) if emb_norm_raw > 1e-9 else np.zeros(13, dtype=np.float32)

        score = compute_symmetric_score(f0_med, low_ratio, formants)

        return {
            "f0_med": f0_med,
            "f0_p25": f0_p25,
            "low_ratio": float(low_ratio),
            "formants": formants,
            "emb": emb,
            "emb_unit": emb_unit,
            "score": score,
        }
    except Exception:
        frame_len = 1024
        hop = 256
        win = np.hanning(frame_len)
        min_lag = int(sr / 390)
        max_lag = int(sr / 72)
        frames = [seg_hp[i : i + frame_len] for i in range(0, len(seg_hp) - frame_len + 1, hop)]
        if not frames:
            return None
        rms_arr = np.array([float(np.sqrt(np.mean(fr * fr))) for fr in frames])
        if float(np.max(rms_arr)) < 1e-4:
            return None
        thr = max(1e-4, float(np.percentile(rms_arr, 45)), 0.18 * float(np.max(rms_arr)))
        f0s = []
        low_ratios = []
        freqs = np.fft.rfftfreq(2048, 1.0 / sr)
        for fr, r in zip(frames, rms_arr):
            if r < thr:
                continue
            spec = np.fft.rfft((fr - np.mean(fr)) * win, n=2048)
            mag2 = np.abs(spec) ** 2
            e_low = float(np.sum(mag2[(freqs >= 75) & (freqs <= 195)]))
            e_band = float(np.sum(mag2[(freqs >= 75) & (freqs <= 520)]))
            if e_band > 1e-12:
                low_ratios.append(e_low / e_band)
            acf = np.fft.irfft(mag2)[:frame_len]
            if acf[0] <= 1e-9:
                continue
            sub = (acf / acf[0])[min_lag : max_lag + 1]
            best_rel = int(np.argmax(sub))
            if float(sub[best_rel]) >= 0.40:
                fk = sr / (min_lag + best_rel)
                if fk < 158.0 and 4.0 * fk < (sr * 0.48):
                    e1 = float(np.sum(mag2[(freqs >= fk - 16.0) & (freqs <= fk + 16.0)]))
                    e2 = float(np.sum(mag2[(freqs >= 2.0 * fk - 22.0) & (freqs <= 2.0 * fk + 22.0)]))
                    e3 = float(np.sum(mag2[(freqs >= 3.0 * fk - 28.0) & (freqs <= 3.0 * fk + 28.0)]))
                    e4 = float(np.sum(mag2[(freqs >= 4.0 * fk - 34.0) & (freqs <= 4.0 * fk + 34.0)]))
                    if e2 > 1e-9 and e1 < 0.08 * e2 and e3 < 0.10 * e2 and e4 > 0.12 * e2:
                        fk = 2.0 * fk
                f0s.append(fk)
        f0_med = float(np.median(f0s)) if len(f0s) >= 2 else None
        f0_p25 = float(np.percentile(f0s, 25)) if len(f0s) >= 2 else None
        lr = float(np.median(low_ratios)) if low_ratios else 0.18
        return {
            "f0_med": f0_med,
            "f0_p25": f0_p25,
            "low_ratio": lr,
            "formants": None,
            "emb": np.zeros(13, dtype=np.float32),
            "emb_unit": np.zeros(13, dtype=np.float32),
            "score": compute_symmetric_score(f0_med, lr, None),
        }


def build_speaker_clusters(feats):
    valid_embs = [f["emb"] for f in feats if f and float(np.linalg.norm(f["emb"])) > 1e-6]
    emb_dim = len(valid_embs[0]) if valid_embs else 13
    if len(valid_embs) >= 4:
        ep_mean = np.mean(valid_embs, axis=0)
        for f in feats:
            if f and float(np.linalg.norm(f["emb"])) > 1e-6:
                v = f["emb"] - 0.35 * ep_mean
                n = float(np.linalg.norm(v))
                f["emb_norm"] = v / n if n > 1e-9 else np.zeros(emb_dim, dtype=np.float32)
            elif f:
                f["emb_norm"] = np.zeros(emb_dim, dtype=np.float32)
    else:
        for f in feats:
            if f:
                n = float(np.linalg.norm(f["emb"]))
                f["emb_norm"] = f["emb"] / n if n > 1e-9 else np.zeros(emb_dim, dtype=np.float32)

    clusters = []
    cue_cluster_idx = [-1] * len(feats)

    for i, f in enumerate(feats):
        if not f or float(np.linalg.norm(f["emb_norm"])) < 1e-6 or f["f0_med"] is None:
            continue
        best_c = -1
        best_sim = 0.72
        for c_idx, cl in enumerate(clusters):
            sim = float(np.dot(f["emb_norm"], cl["centroid"]))
            max_f0_diff = 65.0 if sim >= 0.80 else 45.0
            if abs(f["f0_med"] - cl["mean_f0"]) > max_f0_diff:
                continue
            if abs(f["score"]) >= 0.48 and abs(cl["mean_score"]) >= 0.48:
                if (f["score"] > 0) != (cl["mean_score"] > 0):
                    continue
            if sim >= best_sim:
                best_sim = sim
                best_c = c_idx

        if best_c == -1:
            clusters.append({
                "sum_emb": f["emb_norm"].copy(),
                "centroid": f["emb_norm"].copy(),
                "f0s": [f["f0_med"]],
                "scores": [f["score"]],
                "mean_f0": f["f0_med"],
                "mean_score": f["score"],
                "members": [i],
            })
            cue_cluster_idx[i] = len(clusters) - 1
        else:
            cl = clusters[best_c]
            cl["sum_emb"] = cl["sum_emb"] + f["emb_norm"]
            n = float(np.linalg.norm(cl["sum_emb"]))
            cl["centroid"] = cl["sum_emb"] / n if n > 1e-9 else cl["centroid"]
            cl["f0s"].append(f["f0_med"])
            cl["scores"].append(f["score"])
            cl["mean_f0"] = float(np.median(cl["f0s"]))
            cl["mean_score"] = float(np.median(cl["scores"]))
            cl["members"].append(i)
            cue_cluster_idx[i] = best_c

    return clusters, cue_cluster_idx


def compute_echo_metrics(y, sr, cues, clean_vocals=False):
    pcts = [0] * len(cues)
    if len(cues) == 0 or len(y) < int(0.3 * sr):
        return pcts
    try:
        import librosa
        from scipy.signal import butter, sosfiltfilt

        sos = butter(3, [320.0, 3500.0], btype="bandpass", fs=sr, output="sos")
        sp = sosfiltfilt(sos, y).astype(np.float32)

        S = np.abs(librosa.stft(sp, n_fft=512, win_length=320, hop_length=160, center=False))
        freqs = librosa.fft_frequencies(sr=sr, n_fft=512)
        band_mask = (freqs >= 320.0) & (freqs <= 3500.0)
        mid_mask = freqs[band_mask] <= 2100.0
        P_sp = (S[band_mask, :]) ** 2
        if P_sp.shape[1] < 20:
            return pcts

        raw_rms = np.sqrt(np.mean(np.maximum(1e-12, P_sp), axis=0))
        bg_floor_ratio = float(np.percentile(raw_rms, 10) / (np.percentile(raw_rms, 85) + 1e-9))

        if not clean_vocals and P_sp.shape[1] >= 15:
            bg_psd = np.percentile(P_sp, 15, axis=1, keepdims=True)
            P_clean = np.maximum(0.002 * P_sp + 1e-11, P_sp - 1.25 * bg_psd)
        else:
            P_clean = np.maximum(1e-11, P_sp)

        rms_all = np.sqrt(np.mean(P_clean, axis=0))
        kernel = np.array([0.25, 0.50, 0.25], dtype=np.float32)
        rms_sm = np.convolve(rms_all, kernel, mode="same")
        db_all = 20.0 * np.log10(rms_sm + 1e-7)
        floor_db = float(np.percentile(db_all, 10))
        S_clean = np.sqrt(P_clean)

        scores = [0.0] * len(cues)
        has_dry_evidence = [False] * len(cues)
        is_unmeasured = [True] * len(cues)

        for i, cue in enumerate(cues):
            start = max(0.0, float(cue.get("start") or 0.0))
            end = max(start + 0.1, float(cue.get("end") or (start + 1.0)))
            next_start = float(cues[i + 1].get("start") or 9999.0) if i + 1 < len(cues) else 9999.0

            sf_i = max(0, int(start * sr / 160))
            ef_i = min(len(db_all), int(end * sr / 160))
            fn_i = min(len(db_all), int((next_start - 0.04) * sr / 160))
            if ef_i - sf_i < 16:
                continue

            c_db = db_all[sf_i:ef_i]
            pk = float(np.percentile(c_db, 88))
            if pk < -65.0 or (pk - floor_db) < 14.0:
                continue

            ab = np.where(db_all[sf_i : min(fn_i, ef_i + 3)] >= pk - 6.5)[0]
            offsets = []
            if len(ab) > 0:
                k_end = sf_i + int(ab[-1])
                if min(fn_i, k_end + 36) - (k_end + 6) >= 12:
                    offsets.append(("end", k_end, min(fn_i, k_end + 36)))

            ext_end = min(fn_i, ef_i + 36)
            min_mid_gap = 22 if clean_vocals else 26
            for k in range(sf_i + 2, min(ef_i + 2, ext_end - min_mid_gap)):
                if db_all[k] >= pk - 6.0 and db_all[k] >= db_all[k - 1] and db_all[k] > db_all[k + 1]:
                    if db_all[k + 4] < db_all[k] - 2.5:
                        offsets.append(("mid", k, min(ext_end, k + 30)))

            best_ev = 0.0
            saw_clean_offset = False
            strong_dry_decay = False

            for kind, k, lim in offsets:
                ref_pk = float(np.max(db_all[max(sf_i, k - 8) : k + 1]))
                t_a = k + 6
                t_b = min(lim, k + 28)
                if t_b - t_a < 10:
                    continue

                tail_db = db_all[t_a:t_b]
                full_after = db_all[k + 5 : t_b]
                half = len(tail_db) // 2

                # Guard against a new syllable starting inside the tail window
                if float(np.max(full_after)) > ref_pk - 4.2:
                    continue
                med_early = float(np.median(tail_db[:half]))
                med_late = float(np.median(tail_db[half:]))
                # Allow slapback echo bounce if it stays well below main vocal level
                if med_late > med_early + 1.5 and (med_late > ref_pk - 9.0 or med_late > med_early + 5.5):
                    continue
                if float(np.median(tail_db[-5:])) > float(np.median(tail_db)) + 2.2 and float(np.median(tail_db[-5:])) > ref_pk - 9.5:
                    continue
                if kind == "mid":
                    rebound_lim = db_all[k] - (3.8 if clean_vocals else 5.0)
                    if float(np.max(full_after)) > rebound_lim or (med_late > med_early + 0.8 and med_late > ref_pk - 10.0):
                        continue

                saw_clean_offset = True
                is_unmeasured[i] = False
                drop_med = float(ref_pk - np.median(tail_db))
                drop_late = float(ref_pk - np.median(tail_db[-5:]))
                tail_above_floor = float(np.median(tail_db)) - floor_db
                if drop_med >= 23.0 or drop_late >= 26.0 or tail_above_floor < 4.5:
                    strong_dry_decay = True

                ref_vec = np.mean(S_clean[:, max(sf_i, k - 8) : k + 1], axis=1)
                tail_vec = np.mean(S_clean[:, t_a:t_b], axis=1)
                sim_full = float(np.dot(ref_vec, tail_vec) / (np.linalg.norm(ref_vec) * np.linalg.norm(tail_vec) + 1e-9))
                sim_mid = float(
                    np.dot(ref_vec[mid_mask], tail_vec[mid_mask])
                    / (np.linalg.norm(ref_vec[mid_mask]) * np.linalg.norm(tail_vec[mid_mask]) + 1e-9)
                )
                sim = max(sim_full, 0.96 * sim_mid)

                p_tail = tail_vec ** 2
                top3_frac = float(np.sum(np.sort(p_tail)[-3:]) / (np.sum(p_tail) + 1e-12))

                if sim < 0.68 or top3_frac > 0.50 or tail_above_floor < 4.5:
                    ev = 0.0
                else:
                    drop_sc = float(np.clip((21.5 - drop_med) / 10.5, 0.0, 1.0))
                    late_sc = float(np.clip((25.5 - drop_late) / 12.0, 0.0, 1.0))
                    sim_sc = float(np.clip((sim - 0.68) / 0.24, 0.0, 1.0))
                    ev = (0.55 * drop_sc + 0.45 * late_sc) * (0.55 + 0.45 * sim_sc)

                if not clean_vocals and bg_floor_ratio >= 0.14:
                    ev *= 0.65

                if ev > best_ev:
                    best_ev = ev

            if saw_clean_offset and (strong_dry_decay or best_ev < 0.12):
                has_dry_evidence[i] = True
            scores[i] = float(best_ev)

        thresh = 0.28 if clean_vocals else 0.32
        for i, sc in enumerate(scores):
            if sc >= thresh:
                pcts[i] = 10

        # Propagate echo across tight dialogue gaps only when a cue had no gap or borderline slow tail
        for _ in range(2):
            new_pcts = list(pcts)
            for i in range(len(cues)):
                if new_pcts[i] > 0 or has_dry_evidence[i]:
                    continue
                if not is_unmeasured[i] and scores[i] < 0.12:
                    continue
                neigh = []
                for nb in (i - 1, i + 1):
                    if 0 <= nb < len(cues) and pcts[nb] >= 10:
                        lo_idx, hi_idx = min(i, nb), max(i, nb)
                        gap = max(0.0, float(cues[hi_idx].get("start") or 0.0) - float(cues[lo_idx].get("end") or 0.0))
                        if gap <= 0.62:
                            neigh.append(pcts[nb])
                if neigh:
                    new_pcts[i] = 10
            pcts = new_pcts
    except Exception:
        return [0] * len(cues)
    return pcts


def analyze_cues(y, sr, cues, clean_vocals=False):
    feats = []
    for cue in cues:
        start = max(0.0, float(cue.get("start") or 0.0))
        end = max(start + 0.1, float(cue.get("end") or (start + 1.0)))
        s_idx = max(0, int(start * sr))
        e_idx = min(len(y), int(end * sr))
        feats.append(extract_cue_features(y[s_idx:e_idx], sr, clean_vocals=clean_vocals))

    clusters, cue_cluster_idx = build_speaker_clusters(feats)
    genders = ["Unknown"] * len(cues)
    confs = ["low"] * len(cues)

    for i, f in enumerate(feats):
        if not f:
            continue
        sc = f["score"]
        med = f["f0_med"]
        p25 = f.get("f0_p25")
        lr = f["low_ratio"]
        fm = f["formants"]
        octave_split = bool(p25 is not None and med is not None and p25 <= 160.0 and med >= 1.80 * p25)
        has_chest_drop = bool(octave_split or (p25 is not None and p25 <= 178.0 and (med is None or med < 265.0)))
        ambiguous_shout = bool(
            med is not None
            and med >= 175.0
            and (
                lr >= 0.22
                or has_chest_drop
                or (fm is not None and fm[0] <= 460.0 and lr >= 0.10)
                or (fm is not None and fm[2] <= 2480.0 and lr >= 0.10)
            )
        )

        if sc >= 0.48 and not ambiguous_shout:
            genders[i] = "Female"
            confs[i] = "high"
        elif sc >= 0.18:
            genders[i] = "Female"
            confs[i] = "medium" if not ambiguous_shout else "low"
        elif sc <= -0.45:
            genders[i] = "Male"
            confs[i] = "high"
        elif sc <= -0.16:
            genders[i] = "Male"
            confs[i] = "medium"

        if octave_split and p25 <= 155.0 and genders[i] != "Male":
            genders[i] = "Unknown"
            confs[i] = "low"

    # Vocal-tract MFCC prototype rescue for expressive/shouting males and Unknown cues
    male_vecs = [
        (i, f["emb_unit"])
        for i, f in enumerate(feats)
        if f and genders[i] == "Male" and f["score"] <= -0.24 and (f["f0_med"] or 999.0) <= 178.0
    ]
    female_vecs = [
        (i, f["emb_unit"])
        for i, f in enumerate(feats)
        if f
        and genders[i] == "Female"
        and confs[i] == "high"
        and f["score"] >= 0.50
        and (f["f0_med"] or 0.0) >= 225.0
        and (f["formants"] is None or f["formants"][0] >= 445.0)
    ]

    def top_mean_sim(cue_idx, vec, ref_pairs):
        if not ref_pairs or float(np.linalg.norm(vec)) < 1e-6:
            return 0.0
        sims = sorted(
            (float(np.dot(vec, r)) for k, r in ref_pairs if k != cue_idx and float(np.linalg.norm(r)) > 1e-6),
            reverse=True,
        )
        if not sims:
            return 0.0
        return float(np.mean(sims[:3]))

    if len(male_vecs) >= 2:
        for i, f in enumerate(feats):
            if not f or genders[i] == "Male":
                continue
            fm = f["formants"]
            med = f["f0_med"] or 0.0
            if genders[i] == "Female" and confs[i] == "high" and med >= 265.0 and (fm is None or fm[0] >= 470.0):
                continue
            sim_m = top_mean_sim(i, f["emb_unit"], male_vecs)
            sim_f = top_mean_sim(i, f["emb_unit"], female_vecs) if len(female_vecs) >= 2 else 0.0
            margin = sim_m - sim_f if len(female_vecs) >= 2 else sim_m
            if genders[i] == "Unknown":
                if (sim_m >= 0.78 and margin >= 0.03) or f["low_ratio"] >= 0.28:
                    genders[i] = "Male"
                    confs[i] = "medium"
                elif len(female_vecs) >= 2 and sim_f >= 0.84 and sim_f - sim_m >= 0.05 and med >= 195.0:
                    genders[i] = "Female"
                    confs[i] = "medium"
            elif genders[i] == "Female":
                if confs[i] == "low" and sim_m >= 0.76 and (len(female_vecs) < 2 or margin >= 0.03):
                    genders[i] = "Male"
                    confs[i] = "medium"
                elif med <= 255.0 and sim_m >= 0.86 and (len(female_vecs) < 2 or margin >= 0.05) and (fm is None or fm[0] <= 465.0):
                    genders[i] = "Male"
                    confs[i] = "medium"

    # Multi-cue speaker cluster consensus: fill Unknown cues AND stabilize outlier flips inside same speaker cluster
    conf_w = {"high": 2.5, "medium": 1.5, "low": 0.6}
    for cl in clusters:
        members = cl["members"]
        if len(members) < 2:
            continue
        mw, fw = 0.0, 0.0
        for m in members:
            w = conf_w.get(confs[m], 0.5)
            if genders[m] == "Male":
                mw += w
            elif genders[m] == "Female":
                fw += w
        cl_gender = None
        if len(members) >= 3 and mw >= 2.0 * max(0.1, fw) and mw >= 3.0 and cl["mean_score"] <= 0.18:
            cl_gender = "Male"
        elif len(members) >= 3 and fw >= 2.0 * max(0.1, mw) and fw >= 3.0 and cl["mean_score"] >= -0.10:
            cl_gender = "Female"
        elif cl["mean_score"] >= 0.24:
            cl_gender = "Female"
        elif cl["mean_score"] <= -0.22:
            cl_gender = "Male"

        if not cl_gender:
            continue
        for m in members:
            if genders[m] == "Unknown":
                genders[m] = cl_gender
                confs[m] = "medium"
            elif len(members) >= 3 and genders[m] != cl_gender and confs[m] != "high":
                genders[m] = cl_gender
                confs[m] = "medium"

    # Symmetric short-gap continuity for Unknown or low-confidence flips across continuous monologue turns
    for i in range(len(cues)):
        if (genders[i] != "Unknown" and confs[i] != "low") or not feats[i]:
            continue
        best_sim = 0.66
        best_g = None
        for nb in (i - 1, i + 1):
            if nb < 0 or nb >= len(cues) or not feats[nb] or genders[nb] == "Unknown":
                continue
            if confs[nb] == "low":
                continue
            lo_idx, hi_idx = min(i, nb), max(i, nb)
            gap = max(0.0, float(cues[hi_idx].get("start") or 0.0) - float(cues[lo_idx].get("end") or 0.0))
            max_gap = 0.75 if genders[i] == "Unknown" else 0.35
            if gap > max_gap:
                continue
            if feats[i]["f0_med"] is not None and feats[nb]["f0_med"] is not None:
                if abs(feats[i]["f0_med"] - feats[nb]["f0_med"]) > 58.0:
                    continue
            sim = float(np.dot(feats[i]["emb_norm"], feats[nb]["emb_norm"]))
            req_sim = best_sim if genders[i] == "Unknown" else max(best_sim, 0.74)
            if sim >= req_sim:
                best_sim = sim
                best_g = genders[nb]
        if best_g:
            genders[i] = best_g
            confs[i] = "medium"

    # Gentle low-confidence fallback for borderline pitches
    for i, f in enumerate(feats):
        if genders[i] == "Unknown" and f and f["f0_med"] is not None:
            if f["f0_med"] >= 195.0 and f["low_ratio"] <= 0.18:
                genders[i] = "Female"
                confs[i] = "low"
            elif f["f0_med"] <= 178.0:
                genders[i] = "Male"
                confs[i] = "low"

    echo_pcts = compute_echo_metrics(y, sr, cues, clean_vocals=clean_vocals)

    results = []
    for i, f in enumerate(feats):
        c_idx = cue_cluster_idx[i]
        results.append({
            "gender": genders[i],
            "confidence": confs[i],
            "speakerCluster": f"S{c_idx + 1}" if c_idx >= 0 else "",
            "echoPct": int(echo_pcts[i]) if i < len(echo_pcts) else 0,
            "score": round(f["score"], 3) if f else None,
            "f0Hz": round(f["f0_med"], 1) if f and f["f0_med"] is not None else None,
            "f0LowHz": round(f["f0_p25"], 1) if f and f["f0_p25"] is not None else None,
            "f3Hz": round(f["formants"][2], 0) if f and f["formants"] is not None else None,
            "lowRatio": round(f["low_ratio"], 3) if f else None,
        })
    return results


def _run_gender_job(audio_path, input_json, output_json, clean_vocals=False, echo_only=False):
    with open(input_json, "r", encoding="utf-8") as f:
        cues = json.load(f)

    y, sr = sf.read(audio_path, dtype="float32")
    if y.ndim > 1:
        y = np.mean(y, axis=1)

    if echo_only:
        echo_pcts = compute_echo_metrics(y, sr, cues, clean_vocals=clean_vocals)
        results = [{"echoPct": int(p)} for p in echo_pcts]
    else:
        results = analyze_cues(y, sr, cues, clean_vocals=clean_vocals)

    os.makedirs(os.path.dirname(os.path.abspath(output_json)), exist_ok=True)
    with open(output_json, "w", encoding="utf-8") as f:
        json.dump({"ok": True, "results": results}, f, ensure_ascii=False, indent=2)
    return len(results)


def main():
    import sys

    parser = argparse.ArgumentParser(description="Acoustic Vocal Gender & Speaker-Continuity Detector")
    parser.add_argument("--audio", default="", help="Path to 16kHz mono WAV file")
    parser.add_argument("--in", dest="input_json", default="", help="Cues JSON path")
    parser.add_argument("--out", dest="output_json", default="", help="Output JSON path")
    parser.add_argument("--clean-vocals", action="store_true", help="Input audio is already isolated clean vocals")
    parser.add_argument("--echo-only", action="store_true", help="Only compute fast echo/reverb percentage per cue")
    parser.add_argument("--serve", action="store_true", help="Keep librosa/scipy warm and read JSON jobs from stdin")
    args = parser.parse_args()

    if args.serve:
        try:
            import librosa  # noqa: F401
            from scipy.signal import butter, sosfiltfilt  # noqa: F401
        except Exception:
            pass
        print(json.dumps({"ready": True}), flush=True)
        for raw_line in sys.stdin:
            line = raw_line.strip()
            if not line:
                continue
            req_id = None
            try:
                job = json.loads(line)
                req_id = job.get("id")
                count = _run_gender_job(
                    job["audio"],
                    job["in"],
                    job["out"],
                    clean_vocals=bool(job.get("clean_vocals")),
                    echo_only=bool(job.get("echo_only")),
                )
                print(json.dumps({"id": req_id, "ok": True, "count": count}), flush=True)
            except Exception as exc:
                print(json.dumps({"id": req_id, "ok": False, "error": str(exc)}), flush=True)
        return

    if not args.audio or not args.input_json or not args.output_json:
        raise ValueError("--audio, --in, and --out are required unless --serve is set")

    _run_gender_job(args.audio, args.input_json, args.output_json, clean_vocals=args.clean_vocals, echo_only=args.echo_only)


if __name__ == "__main__":
    main()
