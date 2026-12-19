"""Calibrate the gaze model's map as a probability, on UEyes training images, and test it on the
held-out test split.

UNISAL ranks locations well but was trained on photos, so its map can be too sharp, or centred
differently, to read as a probability of fixation on UIs. This fits three numbers on the training
split, the way DeepGaze MSDB adapts its dataset-bias parameters (Kummerer et al., ICCV 2025):

    q(x) proportional to blur(unisal, sigma)(x) ** a  *  centre(x) ** b

where centre is the mean human heatmap over all training images (one map for every UI type, since
the app cannot know the type). It then reports information gain on the test split for the raw model
and the calibrated one, both against the same centre-only baseline.

Usage: python bench/calibrate.py --data /path/to/UEyes_dataset --duration 3
Writes bench/results/calibration_<duration>s.json and lib/calibration.json (used by the app).
"""

import argparse
import json
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from ueyes_benchmark import (  # noqa: E402
    CB_GRID,
    EPS,
    ROOT,
    Unisal,
    bootstrap_ci,
    find,
    load_gray,
    load_rgb,
    read_info,
    read_logs,
)

SIGMAS = (0.0, 0.01, 0.02, 0.04)  # blur, in map widths
EXPONENTS_A = (0.3, 0.4, 0.5, 0.6, 0.7, 0.85, 1.0)
EXPONENTS_B = (0.0, 0.25, 0.5, 0.75, 1.0, 1.5)
FIT_WIDTH = 96  # fitting runs on a coarser grid; the parameters are resolution-independent


def log_density(logits):
    m = logits.max()
    p = np.exp(logits - m)
    p /= p.sum()
    p = (1 - EPS) * p + EPS / p.size
    return np.log2(p)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True)
    ap.add_argument("--duration", default="3", choices=["1", "3", "7"])
    ap.add_argument("--model", default=str(ROOT / "public/models/unisal.onnx"))
    ap.add_argument("--fit-images", type=int, default=600, help="training images used for the fit")
    args = ap.parse_args()

    info, base = read_info(args.data)
    images, maps = base / "images", base / "saliency_maps"
    heat_dir = f"heatmaps_{args.duration}s"

    # One centre-bias map from all training images, in relative coordinates.
    cb = 0
    n = 0
    for row in info:
        if row["split"] != "train":
            continue
        hp = find(maps, heat_dir, row["image"])
        if hp is None:
            continue
        hm = cv2.resize(load_gray(hp).astype(np.float64), (CB_GRID, CB_GRID), interpolation=cv2.INTER_AREA)
        cb = cb + hm / (hm.sum() + 1e-12)
        n += 1
    cb /= n

    sizes = {}
    for row in info:
        ip = find(images, "", row["image"])
        if ip is not None:
            arr = cv2.imdecode(np.frombuffer(ip.read_bytes(), np.uint8), cv2.IMREAD_UNCHANGED)
            if arr is not None:
                sizes[row["image"]] = (arr.shape[1], arr.shape[0])
    logs = read_logs(base / "eyetracker_logs", int(args.duration), sizes)

    rng = np.random.default_rng(0)
    train = [r for r in info if r["split"] == "train" and r["image"] in logs]
    train = [train[i] for i in sorted(rng.choice(len(train), min(args.fit_images, len(train)), replace=False))]
    test = [r for r in info if r["split"] == "test" and r["image"] in logs]

    model = Unisal(args.model)

    def prepare(row):
        pred = model(load_rgb(find(images, "", row["image"])))
        h, w = pred.shape
        fw, fh = FIT_WIDTH, max(8, round(h / w * FIT_WIDTH))
        small = cv2.resize(pred, (fw, fh), interpolation=cv2.INTER_AREA)
        logc = np.log(cv2.resize(cb, (fw, fh), interpolation=cv2.INTER_LINEAR) + 1e-12)
        pts = [xy for q in logs[row["image"]].values() for xy in q]
        xs = np.clip((np.array([p[0] for p in pts]) * fw).astype(int), 0, fw - 1)
        ys = np.clip((np.array([p[1] for p in pts]) * fh).astype(int), 0, fh - 1)
        blurred = {}
        for s in SIGMAS:
            b = cv2.GaussianBlur(small, (0, 0), s * fw) if s > 0 else small
            blurred[s] = np.log(np.clip(b, 1e-9, None) / b.max())
        base_ll = log_density(logc)[ys, xs]
        return {"blurred": blurred, "logc": logc, "xs": xs, "ys": ys, "base": base_ll}

    print(f"Preparing {len(train)} training and {len(test)} test images", file=sys.stderr)
    tr = [prepare(r) for r in train]
    te = [prepare(r) for r in test]

    def gain(data, s, a, b):
        # mean over images of the information gain per fixation, in bits
        return float(np.mean([(log_density(a * d["blurred"][s] + b * d["logc"])[d["ys"], d["xs"]] - d["base"]).mean()
                              for d in data]))

    best = None
    for s in SIGMAS:
        for a in EXPONENTS_A:
            for b in EXPONENTS_B:
                g = gain(tr, s, a, b)
                if best is None or g > best[0]:
                    best = (g, s, a, b)
        print(f"sigma {s}: best so far {best}", file=sys.stderr)
    _, s, a, b = best

    def per_image(data, s, a, b):
        return [float((log_density(a * d["blurred"][s] + b * d["logc"])[d["ys"], d["xs"]] - d["base"]).mean())
                for d in data]

    raw = per_image(te, 0.0, 1.0, 0.0)
    cal = per_image(te, s, a, b)
    cats = sorted({r["category"] for r in test})
    by_cat = {}
    for c in cats:
        idx = [i for i, r in enumerate(test) if r["category"] == c]
        by_cat[c] = {"images": len(idx), "raw_ig": float(np.mean([raw[i] for i in idx])),
                     "calibrated_ig": float(np.mean([cal[i] for i in idx]))}
    result = {
        "dataset": "UEyes (Jiang et al., CHI 2023), CC BY 4.0",
        "duration_s": int(args.duration),
        "fit": f"{len(train)} training images; tested on the {len(test)}-image test split",
        "params": {"sigma": s, "a": a, "b": b},
        "baseline": "centre bias: mean human heatmap over all training images",
        "test_ig_raw": {"mean": float(np.mean(raw)), "ci95": bootstrap_ci(raw)},
        "test_ig_calibrated": {"mean": float(np.mean(cal)), "ci95": bootstrap_ci(cal)},
        "by_category": by_cat,
    }
    out = ROOT / "bench/results"
    out.mkdir(parents=True, exist_ok=True)
    (out / f"calibration_{args.duration}s.json").write_text(json.dumps(result, indent=2))
    # The app's copy: the three numbers and the centre map on a 32 x 32 grid.
    small_cb = cv2.resize(cb, (32, 32), interpolation=cv2.INTER_AREA)
    small_cb /= small_cb.max()
    (ROOT / "lib/calibration.json").write_text(json.dumps({
        "source": f"bench/calibrate.py on UEyes {args.duration}s training images",
        "sigma": s, "a": a, "b": b,
        "centre": {"w": 32, "h": 32, "values": [round(float(v), 4) for v in small_cb.ravel()]},
    }))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
