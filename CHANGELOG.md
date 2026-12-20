# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `bench/`: a benchmark of the shipped gaze model on UEyes, the eye-tracking dataset of 1,980 UI screenshots (Jiang et al., CHI 2023), against a centre-bias baseline and a leave-one-participant-out human ceiling, reported per UI type. Plus a check that the benchmark's Python preprocessing matches the browser's.
- A warning when a tall capture is narrowed below the gaze model's working width.

### Changed

- The brain view is presented as literature context: where research places the functions a design calls on, not a prediction of anyone's brain. It now comes last in the report, after attention and layout.
- Colour processing, choice between options and working-memory load are no longer weighted. Their maps or weights were not supported by the data (details in `docs/METHOD.md`).
- The remaining brain maps are rescaled to a common peak, so a weight means the same brightness for every function.
- Region descriptions describe what studies associate with each region, never what a viewer's brain does with the design.
- Attention on the CTA is reported as the share of predicted fixations that land on it and how it ranks against the rest of the page, instead of a percentage of the peak.
- The playback timeline shows plain occupancy per element type, without function-like intensities.
- Copy no longer says "brain response", "likely to engage" or "before you spend a user test".

### Earlier unreleased work

A research audit of every claim the tool makes. See the grades and the validation plan in `docs/METHOD.md`.

### Changed

- The gaze model's training history is described in full in `docs/METHOD.md`: joint training on video eye tracking and SALICON, then fine-tuning on MIT1003 eye tracking.
- The scanpath holds a 250 ms central fixation before the first saccade, so "CTA seen at" times are no longer early by one fixation.
- The strip under the gaze playback now shows what each moment is spent on, not brain functions, since the fMRI maps have no millisecond resolution.
- The colour card no longer claims V4: its map overlaps object recognition. Reward is now "Value cues" and decision is now "Choice between options", with their caveats on the cards.
- Copy says "likely to engage", "human viewing data" and "match score" where the evidence allows no more. Only WCAG contrast is presented as a published limit.
- The brain scale is described as a descriptive sum of z-scores, not a significance test.

### Fixed

- Cerebellar lobule VI was labelled "anterior lobe". It belongs to the posterior lobe.
- Fusiform and lingual cortex next to the cerebellum showed as "cerebellum" on hover. Surface vertices now take the nearest cortical label, and active points on that border in the MRI slices are named after the nearest cortex (`lib/atlas.js`).

## [1.0.0] - 2026-11-18

Launch. The tool is free to use, open source under the MIT license, and the first public release.

### Added

- Code of conduct, and the app version shown in the landing page footer, read from `package.json`.

### Changed

- The deep research analysis now runs on Mistral (EU-based) instead of Gemini, whose free tier can't be offered to users in the EEA.
- The tool is free to use: the landing page now links straight to the analyzer and to a sample report.

### Removed

- The waitlist form.

## [0.1.0] - 2026-11-14

First working beta.

### Added

- Gaze heatmap from the UNISAL model, running in the browser.
- Predicted scanpath with playback of the first 3 seconds.
- Six pixel-based layout diagnostics with explanations, and filled-button CTA detection with a confidence score.
- Brain view with ten NeuroQuery maps on a 3D cortex and as MRI slices.
- Optional deep research analysis through Gemini: content detection and a streamed written review.
- Landing page with a waitlist form, and a sample design to try the analyzer on.
- History of analyses stored in IndexedDB.
- Mobile-first layout: a bottom tab bar for the report sections, a full-width heatmap with zoom, collapsible metric cards, and touch gestures for the brain viewer (tap to inspect, vertical swipes scroll the page).
- Unit tests for the layout heuristics, CTA detection, scanpath and brain weighting, including a determinism check.
- ESLint, Prettier and a GitHub Actions workflow that lints, tests and builds every push.
- Method, architecture, security and contributing docs, third-party notices and an MIT license.

### Fixed

- CTA detection read thin, antialiased button labels as low contrast, so an accent button could lose to a neutral nav button. Labels are now read from their stroke cores, and a close-scoring accent button wins over a neutral one.
- The CTA hit margin was converted with the wrong aspect ratio, which made it four times too small vertically on wide screenshots.
- "1 hue families" now reads "1 hue family".

[1.0.0]: https://github.com/mavett24/neuro-ui-analyzer/releases/tag/v1.0.0
[0.1.0]: https://github.com/mavett24/neuro-ui-analyzer/commits/main
