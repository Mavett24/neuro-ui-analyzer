"""Score the shipped gaze model against human eye tracking on UI screenshots (UEyes).

Runs public/models/unisal.onnx with the same preprocessing as lib/saliency.js on the UEyes test
split, and compares it with a centre-bias baseline fitted on the training split only.

Metrics (Bylinskii et al. 2019; Kummerer et al. 2018):
  IG   information gain over the centre-bias baseline, bits per fixation (> 0 beats the baseline)
  NSS  normalised scanpath saliency at fixated locations
  CC   correlation with the human fixation heatmap
  KLD  KL divergence from the human heatmap to the prediction (lower is better)
  AUC  AUC-Judd

Usage:
  python bench/ueyes_benchmark.py --data /path/to/UEyes_dataset --duration 3

Writes bench/results/ueyes_<duration>s_<images>.json (summary) and .csv (one row per image).
"""

import argparse
import csv
import json
import os
import sys
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

ROOT = Path(__file__).resolve().parent.parent
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)
EPS = 1e-3  # share of probability mass spread uniformly, so no location gets probability zero
CB_GRID = 64  # centre-bias maps are averaged on a 64 x 64 grid in relative coordinates


# ---------- data ----------


def read_info(data_dir):
    """The image list: name, UI type, experiment block and train/test split. It ships as info.csv or
    image_types.csv (semicolon-separated), so the file, delimiter and column names are detected."""
    base = Path(data_dir)
    path = next((p for n in ("info.csv", "image_types.csv") for p in base.rglob(n)), None)
    if path is None:
        raise SystemExit(f"No info.csv or image_types.csv under {base}")
    text = path.read_text(encoding="utf-8-sig")
    delim = csv.Sniffer().sniff(text.splitlines()[0], delimiters=",;\t").delimiter
    rows = list(csv.DictReader(text.splitlines(), delimiter=delim))
    cols = rows[0].keys()

    def col(test):
        for c in cols:
            vals = [str(r[c]).strip().lower() for r in rows[:300]]
            if vals and all(test(v) for v in vals):
                return c
        raise SystemExit(f"Could not identify a column in {path}. Columns: {list(cols)}")

    image = col(lambda v: v.endswith((".png", ".jpg", ".jpeg")))
    split = col(lambda v: v in ("train", "test", "training", "testing", "val"))
    category = col(lambda v: any(k in v for k in ("web", "mobile", "desktop", "poster")))
    def number(v):
        try:
            float(v.replace(",", "."))
            return True
        except ValueError:
            return False

    block = col(number)  # stored as 3 or as 1,00E+01 (comma decimal) depending on the row
    out = []
    for r in rows:
        s = r[split].strip().lower()
        out.append(
            {
                "image": r[image].strip(),
                "split": "test" if s.startswith("test") else "train",
                "category": r[category].strip(),
                "block": int(float(r[block].replace(",", "."))),
            }
        )
    return out, path.parent


def find(base, sub, name):
    p = base / sub / name
    if p.exists():
        return p
    stem = Path(name).stem
    for ext in (".png", ".jpg", ".jpeg"):
        q = base / sub / (stem + ext)
        if q.exists():
            return q
    return None


def fixations_from_fixmap(fixmap):
    """UEyes fixation maps mark each fixated pixel with a small dot. One point per dot."""
    binary = (fixmap > 127).astype(np.uint8)
    n, _, _, centroids = cv2.connectedComponentsWithStats(binary, connectivity=8)
    return centroids[1:]  # (x, y) in fixmap pixels; label 0 is the background


def read_logs(log_dir, seconds, sizes, screen=(1920, 1200)):
    """Per-participant gaze points from the raw Gazepoint logs: {image: {participant: [(x, y), ...]}}
    in relative image coordinates, first `seconds` of viewing only.

    Follows UEyes' own conversion (data_processing/generate_heatmaps.py): BPOGX/BPOGY are fractions
    of a 1920 x 1200 screen on which the image was shown letterboxed, rows with BPOGV = 1 are kept,
    and the TIME column counts seconds since the image appeared. `sizes` maps image name to (w, h)."""
    sw, sh = screen
    out = {}
    for path in sorted(Path(log_dir).glob("*_fixations.csv")):
        user = path.stem.split("_")[1].lower()
        with open(path, newline="", encoding="utf-8", errors="replace") as f:
            reader = csv.DictReader(f)
            tcol = next((c for c in reader.fieldnames if c.startswith("TIME(")), None)
            for row in reader:
                try:
                    img = row["MEDIA_NAME"]
                    if row.get("BPOGV") != "1" or img not in sizes:
                        continue
                    bx, by, t = max(0.0, float(row["BPOGX"])), max(0.0, float(row["BPOGY"])), float(row[tcol])
                except (KeyError, ValueError, TypeError):
                    continue
                if t > seconds:
                    continue
                iw, ih = sizes[img]
                if sw / sh >= iw / ih:
                    size_x, size_y = ih / sh * sw, ih
                else:
                    size_x, size_y = iw, iw / sw * sh
                x = bx * size_x - (size_x - iw) / 2
                y = by * size_y - (size_y - ih) / 2
                if 0 < x < iw and 0 < y < ih:
                    out.setdefault(img, {}).setdefault(user, []).append((x / iw, y / ih))
    return out


def blurred_density(points_xy, w, h, sigma):
    m = np.zeros((h, w))
    for x, y in points_xy:
        m[min(h - 1, int(y * h)), min(w - 1, int(x * w))] += 1
    m = cv2.GaussianBlur(m, (0, 0), sigma)
    return to_density(m)


# ---------- model, mirroring lib/saliency.js ----------


def browser_size(w, h):
    tw = 384
    th = max(32, round(h / w * tw / 32) * 32)
    if th > 1024:
        tw = max(96, round(w / h * 1024 / 32) * 32)
        th = 1024
    return tw, th


def stepped_downscale(img, tw, th):
    """Halve while the image is at least twice the target, then one final resize, as saliency.js does."""
    cur = img
    while cur.shape[1] >= tw * 2 and cur.shape[0] >= th * 2:
        cur = cv2.resize(cur, (-(-cur.shape[1] // 2), -(-cur.shape[0] // 2)), interpolation=cv2.INTER_AREA)
    return cv2.resize(cur, (tw, th), interpolation=cv2.INTER_AREA)


class Unisal:
    def __init__(self, path):
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = os.cpu_count() or 1
        self.session = ort.InferenceSession(str(path), opts, providers=["CPUExecutionProvider"])

    def __call__(self, rgb):
        tw, th = browser_size(rgb.shape[1], rgb.shape[0])
        x = stepped_downscale(rgb, tw, th).astype(np.float32) / 255.0
        x = ((x - MEAN) / STD).transpose(2, 0, 1)[None]
        out = self.session.run(None, {"image": x})[0].reshape(th, tw)
        return out.astype(np.float64)


def box_blur(src, r):
    """Same as boxBlur in lib/saliency.js: separable mean filter, averaging only pixels that exist."""
    out = src
    for axis in (1, 0):
        a = np.moveaxis(out, axis, -1)
        n = a.shape[-1]
        c = np.concatenate([np.zeros(a.shape[:-1] + (1,)), np.cumsum(a, axis=-1)], axis=-1)
        lo = np.clip(np.arange(n) - r, 0, n)
        hi = np.clip(np.arange(n) + r + 1, 0, n)
        a = (c[..., hi] - c[..., lo]) / (hi - lo)
        out = np.moveaxis(a, -1, axis)
    return out


def calibrated(pred, cal):
    """Same as calibrate() in lib/saliency.js, with the parameters from lib/calibration.json."""
    h, w = pred.shape
    m = pred
    if cal["sigma"] > 0:
        sigma = cal["sigma"] * w
        r = max(1, round((np.sqrt((12 * sigma * sigma) / 3 + 1) - 1) / 2))
        m = box_blur(box_blur(box_blur(pred, r), r), r)
    c = cal["centre"]
    grid = np.array(c["values"], dtype=np.float64).reshape(c["h"], c["w"])
    cy = np.clip((np.arange(h) + 0.5) / h * c["h"] - 0.5, 0, c["h"] - 1)
    cx = np.clip((np.arange(w) + 0.5) / w * c["w"] - 0.5, 0, c["w"] - 1)
    y0, x0 = np.floor(cy).astype(int), np.floor(cx).astype(int)
    y1, x1 = np.minimum(c["h"] - 1, y0 + 1), np.minimum(c["w"] - 1, x0 + 1)
    fy, fx = (cy - y0)[:, None], (cx - x0)[None, :]
    centre = (grid[np.ix_(y0, x0)] * (1 - fx) + grid[np.ix_(y0, x1)] * fx) * (1 - fy) + (
        grid[np.ix_(y1, x0)] * (1 - fx) + grid[np.ix_(y1, x1)] * fx
    ) * fy
    q = np.power(np.maximum(m, 1e-9), cal["a"]) * np.power(np.maximum(centre, 1e-9), cal["b"])
    return q / q.max()


# ---------- metrics ----------


def to_density(m):
    m = np.clip(m, 0, None)
    s = m.sum()
    p = m / s if s > 0 else np.full(m.shape, 1.0 / m.size)
    return (1 - EPS) * p + EPS / m.size


def grid_points(points, src_w, src_h, w, h):
    xs = np.clip((points[:, 0] + 0.5) / src_w * w, 0, w - 1).astype(int)
    ys = np.clip((points[:, 1] + 0.5) / src_h * h, 0, h - 1).astype(int)
    return xs, ys


def nss(pred, xs, ys):
    z = (pred - pred.mean()) / (pred.std() + 1e-12)
    return float(z[ys, xs].mean())


def cc(pred, gt):
    a = pred - pred.mean()
    b = gt - gt.mean()
    return float((a * b).sum() / (np.sqrt((a * a).sum() * (b * b).sum()) + 1e-12))


def kld(pred, gt):
    p = pred / (pred.sum() + 1e-12)
    q = gt / (gt.sum() + 1e-12)
    return float((q * np.log(np.finfo(float).eps + q / (p + np.finfo(float).eps))).sum())


def auc_judd(pred, xs, ys):
    s = (pred - pred.min()) / (pred.max() - pred.min() + 1e-12)
    fix_vals = s[ys, xs]
    thresholds = np.sort(fix_vals)[::-1]
    n_fix, n_px = len(fix_vals), s.size
    tp, fp = [0.0], [0.0]
    for t in thresholds:
        above = (s >= t).sum()
        hit = (fix_vals >= t).sum()
        tp.append(hit / n_fix)
        fp.append((above - hit) / (n_px - n_fix))
    tp.append(1.0)
    fp.append(1.0)
    return float(np.trapezoid(tp, fp) if hasattr(np, "trapezoid") else np.trapz(tp, fp))


def info_gain(p_model, p_base, xs, ys):
    return float((np.log2(p_model[ys, xs]) - np.log2(p_base[ys, xs])).mean())


# ---------- run ----------


def load_rgb(path):
    img = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError(f"Cannot read {path}")
    return cv2.cvtColor(img, cv2.COLOR_BGR2RGB)


def load_gray(path):
    return cv2.imread(str(path), cv2.IMREAD_GRAYSCALE)


def bootstrap_ci(values, n=2000, seed=0):
    v = np.asarray(values, dtype=float)
    if len(v) < 2:
        return [float("nan"), float("nan")]
    rng = np.random.default_rng(seed)
    means = v[rng.integers(0, len(v), (n, len(v)))].mean(1)
    return [float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5))]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True, help="UEyes dataset folder (contains info.csv)")
    ap.add_argument("--duration", default="3", choices=["1", "3", "7"], help="viewing duration in seconds")
    ap.add_argument("--model", default=str(ROOT / "public/models/unisal.onnx"))
    ap.add_argument("--images", default="all", choices=["all", "test"],
                    help="all: every image, leave-one-block-out baseline; test: official test split only")
    ap.add_argument("--limit", type=int, default=0, help="score only the first N images (quick runs)")
    ap.add_argument("--out", default=str(ROOT / "bench/results"))
    args = ap.parse_args()

    info, base = read_info(args.data)
    maps = base / "saliency_maps"
    if not (maps / f"fixmaps_{args.duration}s").exists():
        maps = next(p for p in base.rglob(f"fixmaps_{args.duration}s")).parent
    images = base / "images"
    fix_dir, heat_dir = f"fixmaps_{args.duration}s", f"heatmaps_{args.duration}s"

    # Centre bias: the mean human heatmap per UI type, in relative coordinates, from other images only.
    # Two versions: from the training split (for the official test split), and leave-one-block-out
    # (for scoring all 1,980 images: each image's baseline comes from the blocks it was not shown in).
    # UNISAL never saw UEyes, so scoring it on every image is fair; only the baseline needs holding out.
    sums, counts = {}, {}
    for row in info:
        hp = find(maps, heat_dir, row["image"])
        if hp is None:
            continue
        hm = cv2.resize(load_gray(hp).astype(np.float64), (CB_GRID, CB_GRID), interpolation=cv2.INTER_AREA)
        hm /= hm.sum() + 1e-12
        for key in ((row["category"], row["block"]), (row["category"], row["split"])):
            sums[key] = sums.get(key, 0) + hm
            counts[key] = counts.get(key, 0) + 1
    if not sums:
        raise SystemExit("No heatmaps found: check the --data folder.")

    def centre(category, block=None):
        if block is None:  # training split only
            return sums[(category, "train")] / counts[(category, "train")]
        keys = [k for k in sums if k[0] == category and isinstance(k[1], int) and k[1] != block]
        return sum(sums[k] for k in keys) / sum(counts[k] for k in keys)

    log_dir = base / "eyetracker_logs"
    sizes = {}
    if log_dir.exists():
        for row in info:
            ip = find(images, "", row["image"])
            if ip is not None:
                with open(ip, "rb") as fh:
                    arr = cv2.imdecode(np.frombuffer(fh.read(), np.uint8), cv2.IMREAD_UNCHANGED)
                if arr is not None:
                    sizes[row["image"]] = (arr.shape[1], arr.shape[0])
    logs = read_logs(log_dir, int(args.duration), sizes) if log_dir.exists() else {}
    if logs:
        print(f"Raw fixations for {len(logs)} images from {log_dir}", file=sys.stderr)
    SIGMAS = (0.02, 0.035, 0.05, 0.07, 0.1)  # ceiling blur, in grid widths; the best one is reported
    LAMBDAS = (0.3, 0.5, 0.7, 0.9)  # weight of the other viewers' map against the centre prior

    cal_path = ROOT / "lib/calibration.json"
    # The calibration was fitted on training images, so it is scored on the test split only.
    cal = json.loads(cal_path.read_text()) if cal_path.exists() and args.images == "test" else None

    model = Unisal(args.model)
    test = info if args.images == "all" else [r for r in info if r["split"] == "test"]
    if args.limit:
        test = test[: args.limit]
    rows = []
    for i, row in enumerate(test, 1):
        ip, fp, hp = find(images, "", row["image"]), find(maps, fix_dir, row["image"]), find(maps, heat_dir, row["image"])
        if not (ip and fp and hp):
            continue
        rgb = load_rgb(ip)
        fixmap, heat = load_gray(fp), load_gray(hp).astype(np.float64)
        people = logs.get(row["image"], {})
        pred = model(rgb)
        h, w = pred.shape
        if people:  # raw gaze points, per participant
            allpts = [xy for pts in people.values() for xy in pts]
            xs = np.clip((np.array([p[0] for p in allpts]) * w).astype(int), 0, w - 1)
            ys = np.clip((np.array([p[1] for p in allpts]) * h).astype(int), 0, h - 1)
        else:  # fall back to the dots of the published fixation map
            pts = fixations_from_fixmap(fixmap)
            if len(pts) == 0:
                continue
            xs, ys = grid_points(pts, fixmap.shape[1], fixmap.shape[0], w, h)
        if len(xs) == 0:
            continue
        gt = cv2.resize(heat, (w, h), interpolation=cv2.INTER_AREA)
        block = row["block"] if args.images == "all" else None
        base_map = cv2.resize(centre(row["category"], block), (w, h), interpolation=cv2.INTER_LINEAR)
        p_model, p_base = to_density(pred), to_density(base_map)
        cal_map = calibrated(pred, cal) if cal else None
        rec = {"image": row["image"], "category": row["category"], "split": row["split"],
               "fixations": int(len(xs)), "participants": len(people)}
        for name, m, p in (("unisal", pred, p_model), ("centre", base_map, p_base)):
            rec[f"{name}_nss"] = nss(m, xs, ys)
            rec[f"{name}_cc"] = cc(m, gt)
            rec[f"{name}_kld"] = kld(m, gt)
            rec[f"{name}_auc"] = auc_judd(m, xs, ys)
        rec["unisal_ig"] = info_gain(p_model, p_base, xs, ys)
        if cal_map is not None:
            rec["calibrated_nss"] = nss(cal_map, xs, ys)
            rec["calibrated_cc"] = cc(cal_map, gt)
            rec["calibrated_kld"] = kld(cal_map, gt)
            rec["calibrated_auc"] = auc_judd(cal_map, xs, ys)
            rec["calibrated_ig"] = info_gain(to_density(cal_map), p_base, xs, ys)
        # Ceiling: how well other people's gaze predicts each person's (leave one participant out).
        # A map from a handful of people is noisy, so as is standard for this "gold standard" it is
        # mixed with the centre prior; the blur and the mixing weight that score best are reported.
        if len(people) >= 3:
            for sg in SIGMAS:
                gains = {lam: [] for lam in LAMBDAS}
                z = []
                for user, pts in people.items():
                    others = [xy for u, q in people.items() if u != user for xy in q]
                    if not pts or not others:
                        continue
                    dens = blurred_density(others, w, h, sg * w)
                    px = np.clip((np.array([p[0] for p in pts]) * w).astype(int), 0, w - 1)
                    py = np.clip((np.array([p[1] for p in pts]) * h).astype(int), 0, h - 1)
                    for lam in LAMBDAS:
                        mix = lam * dens[py, px] + (1 - lam) * p_base[py, px]
                        gains[lam].extend(np.log2(mix) - np.log2(p_base[py, px]))
                    zz = (dens - dens.mean()) / (dens.std() + 1e-12)
                    z.extend(zz[py, px])
                for lam in LAMBDAS:
                    rec[f"human_ig_{sg}_{lam}"] = float(np.mean(gains[lam])) if gains[lam] else float("nan")
                rec[f"human_nss_{sg}"] = float(np.mean(z)) if z else float("nan")
        rows.append(rec)
        if i % 25 == 0:
            print(f"{i}/{len(test)} images", file=sys.stderr)

    if not rows:
        raise SystemExit("No test images could be scored: check the folder layout.")

    best = None
    if any(k.startswith("human_ig_") for r in rows for k in r):
        combos = [(sg, lam) for sg in SIGMAS for lam in LAMBDAS]
        sg, lam = max(combos, key=lambda c: np.nanmean([r.get(f"human_ig_{c[0]}_{c[1]}", np.nan) for r in rows]))
        best = f"{sg}_{lam}"
        best_sigma = sg

    def summary(subset):
        out = {"images": len(subset)}
        for key in ("unisal_ig", "unisal_nss", "centre_nss", "unisal_cc", "centre_cc", "unisal_kld", "centre_kld",
                    "unisal_auc", "centre_auc"):
            vals = [r[key] for r in subset]
            out[key] = {"mean": float(np.mean(vals)), "ci95": bootstrap_ci(vals)}
        out["unisal_beats_centre_ig_share"] = float(np.mean([r["unisal_ig"] > 0 for r in subset]))
        if "calibrated_ig" in subset[0]:
            for key in ("calibrated_ig", "calibrated_nss", "calibrated_cc", "calibrated_kld", "calibrated_auc"):
                vals = [r[key] for r in subset]
                out[key] = {"mean": float(np.mean(vals)), "ci95": bootstrap_ci(vals)}
        withh = [r for r in subset if f"human_ig_{best}" in r and not np.isnan(r[f"human_ig_{best}"])]
        if withh:
            hig = [r[f"human_ig_{best}"] for r in withh]
            out["human_ig"] = {"mean": float(np.mean(hig)), "ci95": bootstrap_ci(hig)}
            hn = [r[f"human_nss_{best_sigma}"] for r in withh]
            out["human_nss"] = {"mean": float(np.mean(hn)), "ci95": bootstrap_ci(hn)}
            m_ig = float(np.mean([r["unisal_ig"] for r in withh]))
            out["unisal_share_of_human_ig"] = m_ig / out["human_ig"]["mean"] if out["human_ig"]["mean"] > 0 else None
        return out

    cats = sorted({r["category"] for r in rows})
    result = {
        "dataset": "UEyes (Jiang et al., CHI 2023), CC BY 4.0",
        "images": "all 1,980 images, leave-one-block-out baseline" if args.images == "all" else "official test split",
        "duration_s": int(args.duration),
        "model": "UNISAL, weights_ft_mit1003, as shipped in public/models/unisal.onnx",
        "calibrated": cal and {k: cal[k] for k in ("sigma", "a", "b", "source")},
        "calibration_note": "fitted on training images: compare calibrated scores on the test split only",
        "baseline": "centre bias: mean human heatmap per UI type from images the scored image was not shown with",
        "eval_grid": "model output resolution (384 px wide)",
        "fixations": "raw Gazepoint gaze points (BPOG, letterbox-corrected as in UEyes), first N seconds" if logs else "fixation map dots",
        "ceiling": (f"leave-one-participant-out human map, Gaussian blur {best.split('_')[0]} grid widths, "
                    f"mixed {best.split('_')[1]} : {1 - float(best.split('_')[1]):.1f} with the centre prior") if best else None,
        "overall": summary(rows),
        "by_category": {c: summary([r for r in rows if r["category"] == c]) for c in cats},
    }
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    stem = out / f"ueyes_{args.duration}s_{args.images}"
    stem.with_suffix(".json").write_text(json.dumps(result, indent=2))
    with open(stem.with_suffix(".csv"), "w", newline="") as f:
        fields = list(dict.fromkeys(k for r in rows for k in r))
        wr = csv.DictWriter(f, fieldnames=fields)
        wr.writeheader()
        wr.writerows(rows)

    def line(name, s):
        f = lambda k: f"{s[k]['mean']:.3f}"
        ceil = f"  human IG {f('human_ig')}" if "human_ig" in s else ""
        if "calibrated_ig" in s:
            ceil = f"  calibrated IG {f('calibrated_ig')} NSS {f('calibrated_nss')} CC {f('calibrated_cc')}" + ceil
        return (
            f"{name:<14}{s['images']:>5}  IG {f('unisal_ig'):>7} bits{ceil}  NSS {f('unisal_nss')} vs {f('centre_nss')}"
            f"  CC {f('unisal_cc')} vs {f('centre_cc')}  AUC {f('unisal_auc')} vs {f('centre_auc')}"
        )

    print(f"UEyes {args.duration}s, UNISAL vs centre bias")
    print(line("all", result["overall"]))
    for c in cats:
        print(line(c, result["by_category"][c]))
    print(f"Wrote {stem}.json and {stem}.csv")


if __name__ == "__main__":
    main()
