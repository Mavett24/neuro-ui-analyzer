# Benchmark: predicted gaze vs human eye tracking on UIs

How well the app's attention map predicts where people actually look at interfaces, measured on
[UEyes](https://zenodo.org/records/8010312) (Jiang et al., CHI 2023): 1,980 screenshots of webpages,
desktop apps, mobile apps and posters, viewed by 62 people with a Gazepoint eye tracker. The dataset
is CC BY 4.0.

## Results (first 3 seconds, 108 held-out test images)

| Predictor | Information gain over centre-only guess, bits per fixation | NSS | CC | AUC-Judd |
| --- | --- | --- | --- | --- |
| Centre-only guess (mean human map per UI type, training images) | 0 by definition | 1.04 | 0.45 | 0.781 |
| UNISAL as trained on photos | −0.51 (95% CI −0.66 to −0.35) | 0.95 | 0.38 | 0.761 |
| **UNISAL, calibrated (what the app ships)** | **+0.25 (0.19 to 0.32)** | **1.30** | **0.54** | **0.815** |
| Other viewers (leave-one-participant-out ceiling) | 0.39 (0.31 to 0.47) | 1.49 | | |

Calibrated, the model reaches about 64% of the information gain that other people's gaze gives, and
beats the centre-only guess on every UI type:

| UI type | Raw UNISAL | Calibrated | Other viewers |
| --- | --- | --- | --- |
| Desktop | −0.15 | +0.33 | 0.48 |
| Mobile | −0.84 | +0.24 | 0.35 |
| Poster | −0.72 | +0.20 | 0.39 |
| Web | −0.33 | +0.23 | 0.35 |

Values are information gain in bits per fixation. Full numbers, with confidence intervals, are in
`results/ueyes_3s_test.json`; one row per image in `results/ueyes_3s_test.csv`.

## What the calibration is

UNISAL ranks locations reasonably, but its map is too sharp to read as a probability on UIs, and it
expects the centre bias of photos. `calibrate.py` fits three numbers on 600 training images:

    q = blur(unisal, sigma) ^ a * prior ^ b        sigma = 0.02 map widths, a = 0.4, b = 0.75

where `prior` is the mean human heatmap over all training images. One prior for every UI type,
because the app does not know the type. The prior peaks in the upper left of the screen, not in the
centre. The fit never sees a test image. `lib/saliency.js` applies the same formula in the
browser; the Python and JavaScript versions agree to within 1e-7.

## How to reproduce

```sh
pip install -r bench/requirements.txt
# Download UEyes_dataset.zip (12.9 GB) from https://zenodo.org/records/8010312 and unzip it.
# Only images/, eyetracker_logs/, saliency_maps/heatmaps_3s/, saliency_maps/fixmaps_3s/ and
# image_types.csv are used.
python bench/calibrate.py --data /path/to/UEyes_dataset            # writes lib/calibration.json
python bench/ueyes_benchmark.py --data /path/to/UEyes_dataset --images test
python bench/ueyes_benchmark.py --data /path/to/UEyes_dataset --images all   # raw model, all images
python bench/parity_check.py some_screenshot.png --chrome /path/to/chrome   # browser vs Python input
```

## Method notes

- **Fixations** are UEyes' raw gaze points, converted from screen to image coordinates exactly as
  UEyes' own `generate_heatmaps.py` does (1920 x 1200 screen, letterboxed image, BPOGV = 1, first 3 s).
  They land on the published fixation maps pixel for pixel.
- **Information gain** compares the log-probability each predictor gives the fixated locations with
  the centre-only guess (Kümmerer, Wallis & Bethge, ECCV 2018). Positive means more informative.
  It is the metric that rewards a model for being right about how likely, not only how ranked.
- **Ceiling.** For each person, the other viewers' gaze (blurred, mixed 70:30 with the centre prior,
  both chosen to score best) predicts theirs. With about 9 viewers per image this is a lower bound on
  what is achievable.
- **Preprocessing parity.** `parity_check.py` runs the downscale code from `lib/saliency.js` in
  headless Chrome; the resulting predictions correlate at 0.995 or higher with the Python ones.
- **All images.** `--images all` scores the raw model on all 1,980 images, with each image's
  centre-only guess built from the blocks it was not shown in. The calibrated model is scored on the
  test split only, because it was fitted on training images. On all images the raw model scores
  −0.39 bits per fixation (95% CI −0.42 to −0.35), against 0.49 for other viewers, and ranks
  locations about as well as the centre-only guess (AUC-Judd 0.767 vs 0.765). The test split tells
  the same story. Results in `results/ueyes_3s_all.json`.

## Limits

- Free viewing of still screenshots for 3 seconds. No task, no scrolling, no motion.
- 108 test images, 27 per UI type: per-type intervals are wide.
- The calibration is three numbers; a model trained on UI eye tracking (for example a DeepGaze MSDB
  head adapted on UEyes) could close more of the gap to the ceiling.
