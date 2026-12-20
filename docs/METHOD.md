# Method

How every number in the report is produced, what each one assumes, and how strong the evidence behind it is. The code is the source of truth. File references point to where each step lives.

The guiding rule: every output is an estimate, it says so, and the same image always gives the same reading.

## How claims are graded

Each step below carries one of four grades, and the wording in the app follows the grade.

| Grade | Meaning |
| --- | --- |
| Evidence | A peer-reviewed source supports the step directly, under the same conditions. |
| Evidence, outside its conditions | A source supports it, but this tool applies it where the source did not test it (a gaze model trained on photos and video, run on UIs). |
| Model choice | A formula or parameter set for this tool. The reasoning is given, but no data has fitted it yet. |
| Out of scope | The tool does not answer this, and says so. |

The chain from screenshot to brain view has five steps:

1. Pixels to image features. They measure the image, not a viewer. **Evidence.**
2. Pixels to predicted gaze. **Evidence, outside its conditions.**
3. Features to function weights. **Model choice.** This is the weakest link.
4. Functions to brain locations, from meta-analysis. **Evidence.** The inference runs from function to region (forward), never from an active region to a mental state (reverse inference, Poldrack 2006).
5. Combining and display. **Model choice.**

## 1. Predicted attention

**Gaze map** (`lib/saliency.js`)

The screenshot goes into [UNISAL](https://github.com/rdroste/unisal) (Droste et al., 2020). The exported model is the authors' `weights_ft_mit1003.pth` checkpoint, with no retraining. UNISAL was first trained jointly on eye tracking over video (DHF1K, Hollywood-2, UCF Sports) and on SALICON for still images (Jiang et al., 2015), which records mouse-contingent viewing rather than eye movements (mouse data are more spread out than eye data, Tavakoli et al., 2017). That checkpoint was then fine-tuned on MIT1003 (Judd et al., 2009): eye tracking from 15 people free-viewing 1,003 natural photos for 3 seconds each. The export runs with the model's SALICON image prior. No UIs were in any of the training data. It runs in the browser through ONNX Runtime Web (WASM, single thread).

- Input is resized to 384 px wide (sides rounded to multiples of 32, height capped at 1024 px) and normalized with ImageNet statistics.
- Resizing happens in halving steps. A single large canvas resize aliases thin text, and the model is sensitive to that: in testing it pulled predicted attention off headlines.
- If the model can't load, a contrast-based fallback runs instead and the UI labels it as such.

**Scanpath** (`lib/scanpath.js`)

The order of fixations in the first 3 seconds, from the classic winner-take-all and inhibition-of-return model (Itti, Koch & Niebur, 1998):

1. Start at the centre of the first screen, as after a central fixation cross (central fixation bias, Tatler 2007), and stay there for 250 ms, one ordinary fixation (Rayner 2009). This fixation is not listed, because it lands on whatever is at the centre.
2. Jump to the most salient point, weighted by a mild preference for nearby targets (Gaussian, sigma 0.32 image widths), since short saccades dominate in scene viewing (Tatler & Vincent 2009).
3. Suppress the area just fixated, with a Gaussian of sigma 0.07 image widths on desktop and 0.16 on a phone. That is about 2.3° of visual angle on a 13-inch laptop at 50 cm, 3.3° on a 24-inch monitor at 60 cm, and about 2° on a phone held at 30 cm.
4. Repeat until 3 seconds or 14 fixations.

Saccade time is `30 + 110 × distance` ms (distance in image widths), close to the saccadic main sequence (Bahill, Clark & Stark 1975). Fixation duration runs from 190 to 400 ms, in line with scene viewing (Rayner 2009); that it grows with salience is a model choice, with weak evidence behind it. The CTA counts as seen when a fixation lands inside its box or within 0.01 image widths of it.

The strip under the playback shows what each moment is spent on: the type of what each fixation lands on, and when the eyes are jumping. It is derived from the fixations only. It is not a brain signal, because the brain maps come from fMRI, which cannot resolve events at this speed.

**Grades:** the gaze map is Evidence, outside its conditions. Start point and saccade timing are Evidence. Inhibition of return is a Model choice: people do refixate in scene viewing (Smith & Henderson 2009), so predicted paths are tidier than real ones. The 3 second window matches MIT1003's viewing time, so the gaze map describes the same span.

**Assumes:** free viewing with no task; a still image, so animation is underrated; and a model trained on video and photos, which makes it a prior for UIs, not a recording.

## 2. Layout diagnostics

All computed from pixels, with no AI (`lib/heuristics.js`). The image is analyzed at 512 px wide in 8 px blocks.

| Metric | How it's computed | Grade |
| --- | --- | --- |
| White space | Share of 8 px blocks that are flat and match one of the page's background colours. | Evidence (measures the image) |
| Visual clutter | `100 × min(1, 2.2 × edge density + 0.4 × occupied area + 0.12 × colour variety)`. On calm pages, photo areas are partly discounted, so a quiet hero image doesn't read as clutter. | Edge density as a clutter index: Evidence (Mack & Oliva 2004; Rosenholtz, Li & Nakano 2007). The weights: Model choice, tuned so a splash screen lands under 10 and a packed news page over 70. |
| Colour palette | Flat fills are clustered in OKLab (distance 0.055 merges shades). Chroma under 0.04 counts as neutral. Hues within 32° form one family. Gradients and imagery are excluded, which is why a monochrome page with photos reads as 0 hue families. | Evidence (measures the image) |
| Left / right balance | Detail weight in the left half against the right half, where 1 means equal. | Evidence (measures the image) |
| Primary CTA | `lib/cta.js` looks for a filled region with straight edges, button proportions, a contrasting label inside and a different colour around it. The label colour is read from its stroke cores, because small text is antialiased into the fill. Each candidate gets a match score, a product of six hand-weighted factors. Below 0.34 the answer is "no CTA found" rather than a guess. When a saturated button and a neutral one score within 20% of each other, the saturated one wins: by convention the primary action carries the accent colour. | Detection: Model choice. The score is not a calibrated probability. |
| CTA contrast | Checked against WCAG 2.2 SC 1.4.11 (3:1 for UI components). | Evidence |
| Attention on CTA | Highest predicted attention inside the CTA box, as a percentage of the page's peak. | Inherits the gaze map's grade |

The good, note and warn limits (white space under 25%, six or more hue families, and so on) are working defaults set for this tool. Only the 3:1 contrast limit is published.

**Assumes:** only filled buttons count as CTA candidates (ghost buttons and text links are skipped), and the limits are general guidance, not rules for every kind of screen.

## 3. Brain regions

**Maps** (`public/brain/`)

Ten maps from [NeuroQuery](https://neuroquery.org) (Dockès et al., 2020), a model fitted on the full text of 13,459 neuroimaging publications that predicts a meta-analytic z-map for any query. The maps are model predictions from the literature, not raw scan data. They are stored on the 4 mm MNI grid as 8-bit values, which drops negative values, so deactivations never show. They are drawn on the ICBM152 cortical surface (the right hemisphere's shape mirrors the left, its data are real right-hemisphere data) and as MRI slices with AAL region names.

**Checks on the maps.** Each map's strongest peaks, read from the shipped data and labelled with the shipped atlas:

| Function (query) | Strongest peaks, MNI mm | Matches the expected region? |
| --- | --- | --- |
| Visual processing ("visual perception") | (-10, -86, 0) calcarine cortex, V1 | Yes |
| Attention ("attention") | (18, -66, 48) superior parietal; (-34, -54, 44) inferior parietal | Yes, the dorsal attention network (Corbetta & Shulman 2002) |
| Working memory ("working memory") | (26, 2, 52) superior frontal; (-30, 2, 56) middle frontal; (34, -50, 36) parietal | Yes |
| Reading ("reading words") | (-46, -46, -20) left inferior temporal, near the visual word form area; left inferior frontal | Yes, left-lateralised |
| Face perception ("face perception") | (38, -54, -24) fusiform face area; (38, -82, -20) occipital face area | Yes |
| Object recognition ("object recognition") | (-50, -66, -16) and (46, -66, -12) lateral occipital | Yes |
| Scene perception ("scene perception") | (26, -46, -20) parahippocampal and fusiform border; (14, -58, 4) near retrosplenial cortex | Yes |
| Value cues ("reward") | (10, 6, -8) and (-10, 6, -4) ventral striatum | Yes |
| Choice between options ("decision") | The same striatal peaks as reward, plus the supplementary motor area | Partly: value-based choice, no clear cingulate or orbitofrontal peak |
| Colour processing ("color") | (-50, -66, -16), the same peak as object recognition | No: the map does not isolate colour-selective cortex |

The maps overlap. Colour correlates spatially with object recognition at r = 0.86 and with visual processing at 0.83; reward and decision correlate at 0.64. NeuroQuery's top contributing terms for "color" are visual, parietal, fusiform and object, and for "decision" they include motion, a sign that perceptual decision tasks are mixed in.

**Region names.** The face and scene maps peak on the fusiform gyrus next to the cerebellum, where a strict atlas lookup names the cerebellum. On the cortical surface, the 105 vertices the atlas projection labelled as cerebellum take the label of the nearest cortical vertex (all within 3.5 mm). In the MRI slices, an active point inside the cerebellum is named after the nearest cortex within 4 mm, one map voxel, as a border (`lib/atlas.js`).

**Weights** (`lib/brain.js`)

How much a design is estimated to ask of each function. These are Model choices: set by hand from the direction of the evidence, not fitted to data. The reason for each weight is shown on its card. All weights are clamped to 0 to 1.

| Function | Weight | Basis |
| --- | --- | --- |
| Visual processing | `0.5 + 1.2 × RMS contrast + edge density / 40` | V1's response rises with contrast (Boynton et al. 1999) |
| Attention and visual search | `0.25 + edge density / 20 + (1 − balance) / 4` | More competing detail, more search (Rosenholtz et al. 2007). The balance term has no direct source. |
| Working memory load | `edge density / 18 + hue families / 12 + 0.25 if white space < 25%` | A hypothesis: visual complexity as a proxy for load. Free viewing does not clearly load working memory, and this is the weight most in need of testing against measured workload. |
| Colour processing | `0.1 + 0.4 × min(1, hue families / 5) + 0.5 × coloured area` | Reasonable direction. Its map is weak (see above). |
| Reading | text amount (0 to 1) | The visual word form area responds to text |
| Face perception | `0.5 × faces` | Face areas respond to a face being present. Count is a rough proxy. |
| Object recognition | object imagery share | |
| Scene perception | scene imagery share | |
| Value cues | `value cues / 3` (prices, discounts, ratings, badges) | Contested: product preference engages the nucleus accumbens, but excessive prices engage the insula (Knutson et al. 2007), so a price can signal cost as well as reward. |
| Choice between options | `log2(choices + 1) / 4` | After Hick's law, which describes choice time once a choice is made. Free viewing involves no choice, so this counts options competing for one. |

Edge density is in percent. The first four come from pixels. The last six need content detection, so they stay pending until the deep analysis runs.

**Display.** The displayed map is the weighted sum of the term maps. A sum of z-maps is not itself a z-score, so the scale is descriptive, not a significance test. The colour scale tops out at the 99.5th percentile of each design's own active voxels, so one hot spot doesn't flatten everything else, and values below 3 (or a quarter of the top) are not coloured.

**Assumes:** a population average of where research places each function, not one person's brain. And no brain is recorded.

## 4. Deep research analysis (opt-in)

Two server routes call the Mistral API with a downscaled JPEG (longest side 1024 px) plus the measured metrics.

- `/api/features` returns content as plain numbers (text amount, faces, imagery shares, value cues, choices). The model never decides anything about the brain: `lib/brain.js` maps those numbers to weights. These numbers are the model's ratings and counts, not yet checked against human annotation.
- `/api/review` streams a written review. It is told to treat the metrics as evidence, name the principle behind each issue (Hick's law, Fitts's law, Gestalt, hierarchy) and say when the image contradicts a metric.

Models are tried in order: Mistral Small first, because it answers in seconds, then Mistral Medium. A model that sends nothing within 12 seconds is skipped. Results are cached per image hash, which is what keeps a re-uploaded image's reading identical; temperature 0 alone would not guarantee it.

**Assumes:** vision models misread screens sometimes. The measured numbers stay the evidence.

## 5. Known limits

- **Before the deep analysis, the brain view changes little between designs.** The four pixel-based maps overlap, and their weights move together, so a blank splash screen and a busy shop page give maps that correlate at r = 0.96. The function cards carry the differences; the brain view shows where those functions sit.
- **The pixel-based weights saturate.** Visual processing reaches 1.00 on almost any real screen, and attention and working memory reach it on any busy page.
- **Adding functions adds coloured area.** Because the display is a sum, the deep analysis colours more of the brain partly because more maps are added.
- **Face and choice counts saturate** at two faces and fifteen actions.

## 6. Validation plan

Each step turns a Model choice into evidence.

1. **Gaze accuracy on UIs.** Score UNISAL on the test split of [UEyes](https://userinterfaces.aalto.fi/ueyeschi23) (Jiang et al. 2023: 62 participants, 1,980 UI screenshots, CC-BY 4.0) with AUC-Judd, NSS, CC and KL divergence (Bylinskii et al. 2019), per UI type, against a centre-bias baseline.
2. **Fine-tune if needed** on the UEyes training split, and ship whichever model scores better, with both numbers shown.
3. **Scanpath order** against recorded UEyes scanpaths, compared on areas of interest.
4. **Calibrate the pixel features** as percentiles across the UEyes screenshots, which removes the saturation and gives "compared with typical UIs" a measured meaning.
5. **Normalise and combine the maps** Stouffer-style (`Σwz / √Σw²`) over per-map normalised values, with a fixed colour scale across designs and a contrast view against a typical UI.
6. **CTA detector:** precision and recall at the 0.34 threshold on 100 labelled screenshots, and a calibrated probability in place of the match score.
7. **Vision-model features:** agreement with human annotation on 50 screenshots (Cohen's kappa for counts, ICC for ratings).
8. **Working memory weight against measured workload:** EEG-decoded workload on the same UIs, the one step that needs participants and hardware.

## 7. Webcam eye tracking (lab, experimental)

A hidden sandbox at `/lab` measures real gaze with the laptop webcam, and "Test with your eyes" on a report (section 8) uses the same tracker to compare measured gaze with the predicted map. The accuracy gate below passed on 20 December 2026: median 3.3° without glasses over 5 sessions on the Legion S7 (15.6"), against a 4.5° target. Everything runs in the browser and no frame is kept.

**Face and iris tracking** (`lib/webcam/face.js`, `lib/webcam/features.js`)

MediaPipe Face Landmarker (Tasks Vision 1.5.0, Apache 2.0) returns 478 landmarks including both irises, 52 blendshape scores and a head transform per frame. Frames reach it unmirrored; only the preview is mirrored. From each frame the lab keeps: the iris centre's position inside each eye, in eye widths along and across the corner-to-corner line; lid openness (mean lid gap over eye width); head yaw, pitch and roll from the transform; face scale (outer eye-corner distance over frame width); and the blendshape scores. **Evidence** for the landmarks (Google's model cards); the features are standard geometric choices.

**Distance.** MediaPipe's transform gives a distance in centimetres, but it assumes a camera field of view the browser cannot read, so it is a rough estimate. A tape-measured distance entered before calibration takes precedence, and every session stores which one it used. Every degree figure scales with this distance. **Model choice.**

**Calibration and gaze model** (`lib/webcam/calibration.js`, `lib/webcam/ridge.js`)

13 dots (a 3 x 3 grid reaching 5% from the screen edges and the 4 points between), shown in a fixed scrambled order. The user clicks each dot while looking at it; samples from 300 ms after the click are kept for at least 1 s, and longer (up to 2.5 s) until the dot has 24 frames with a face, so a slow laptop gets as much data per dot as a fast one. Frames with no face, blinks (blink score over 0.45, or eyes below 60% of their median opening) and outliers beyond 3.5 robust standard deviations on any iris or head feature are dropped.

Screen x and y are fitted by separate ridge regressions (Hoerl & Kennard, 1970) on standardised features. Four feature sets are tried, from the 10 base features up to base plus second-order iris terms plus MediaPipe's own eye-direction blendshapes, each with 9 regularisation strengths. Second-order terms are limited to the iris offsets: all pairs of the base features would be 55 extra coefficients for 13 targets. The set and strength are chosen by leave-one-dot-out cross-validation, so each dot is judged by a model that never saw it. **Model choice**, tested on synthetic data in `test/webcam.test.js`.

**Validation** (`lib/webcam/validation.js`)

5 new dots, none at a calibration position; the first 0.5 s is skipped (saccade and settling) and the next 1 s is scored, extended the same way to 24 face frames. Blinks are removed but outliers are not, so the numbers are not flattered. Accuracy is the angle between the mean gaze estimate and the dot; precision is the RMS of sample-to-sample angles (Holmqvist et al., 2012). Both are reported in pixels and degrees of visual angle, with the eye assumed in front of the screen centre. Each session also reports a centre-only baseline: the error of always answering "the centre of the screen" on the same dots. A session that doesn't beat it is marked as failed.

**Pixels to degrees** (`lib/webcam/geometry.js`). The user enters the screen diagonal once. The browser reports screen size in CSS pixels, which already include Windows display scaling, and the panel's aspect ratio is the same in CSS and physical pixels, so centimetres per CSS pixel is the diagonal over the pixel diagonal at any scaling.

**Drift check.** One dot at the centre. The offset is corrected as a constant shift if it is within 1.5 times the session's validation accuracy (at least 3°); beyond that the user recalibrates.

**Frame rate.** Tracking at 15 fps or more passes the pre-check, 10 to 15 fps warns, below 10 fails. The PRD asked for 25; the gate laptop reaches about 17. Accuracy, the gate metric, comes from the mean estimate per dot and barely depends on frame rate once each dot has enough frames. Precision (sample-to-sample) does depend on it, so it is only comparable between sessions at similar rates; every session stores its median frame rate and detection time. **Model choice.**

**Live dot.** Smoothed with a One Euro filter (Casiez et al., 2012). Raw estimates are what is stored and scored.

**The gate.** 5 sessions without glasses and 5 with, on one laptop screen. Median accuracy without glasses of 4.5° or better: go. 4.5° to 6°: one improvement round. Worse: improvement round, then quadrant-level analysis only. The glasses difference is reported and does not block.

**Network.** MediaPipe Tasks sends usage metrics (not images) to Google by default, with no option to turn it off. The `/lab` and `/app` routes send `Content-Security-Policy: connect-src 'self' blob: data:`, so the browser blocks every request that would leave the site, including that one. `blob:` and `data:` addresses exist only inside the tab (the MRI viewer loads the brain map it builds through one). The analyzer only calls its own API routes, so it loses nothing.

**Assumes:** a laptop screen with the camera centred above it, a still head during the dots, 50 to 70 cm viewing distance, and no camera effects (Windows Studio Effects automatic framing is flagged as a sudden change in face scale).

## 8. Test with your eyes (experimental)

A button under the attention map records a few seconds of real gaze on the design and puts it next to the prediction. `lib/webcam/eyetest.js` holds the analysis; it is pure and deterministic, tested in `test/eyetest.test.js`.

**Flow.** A consent screen first; the camera and tracker load only when the user turns the camera on, and from that click the page stays fullscreen until the design closes. A calibration from the last 30 minutes on the same screen is offered for reuse if it passed its own check; otherwise the 13-dot calibration and 5-dot validation from section 7 run. **Each calibration must reach 4.5° and beat the centre-only baseline** before a test, because the gate sessions showed that single calibrations can fail (two of five were 7.6° and 9.6°, the second no better than the centre). A failing one can still be used, but the test is marked low accuracy. Then a fixation cross for 1 s and the design fullscreen, fitted whole with no scrolling, for 5 s (3 or 10 selectable). The camera stops as soon as the design closes. **Model choice.**

**Quick check instead of a single drift dot.** The PRD and the lab use one centre dot before a test, corrected if within 1.5 times the session's mean validation error. In testing that rule failed after most good calibrations: one dot is a noisy measurement, and a single dot's error often exceeds 1.5 times a mean taken over five. A reused calibration now gets a quick check instead: the 5 validation dots again (just looking, about 7 s), the constant shift since the calibration estimated from all of them, and each dot scored with the shift estimated from the other four (leave-one-out, so the correction doesn't grade itself). It passes at 4.5°, the same bar as the calibration, and the shift is then applied for the test. Right after a calibration (under 2 minutes) the check is skipped, because the validation has just measured the same thing. Every check, passed or failed, is saved with the calibration. **Model choice**, tested in `test/webcam.test.js`.

**Fixations.** Dispersion-threshold identification (I-DT; Salvucci & Goldberg, 2000): the longest runs of at least 100 ms whose x range plus y range stays under a threshold. The threshold is 3 times the session's precision, kept between 2° and 5° (lab trackers use about 1°; webcam samples are noisier). Gaps over 120 ms (blinks, face lost) end a fixation. The fixation already under way when the design appears is on the cross and is not counted, as the predicted scanpath leaves out its own starting fixation. Fixations outside the displayed image are dropped. Labelled approximate in the report. **Model choice** on standard grounds.

**Measured map.** Fixations weighted by duration, blurred with a Gaussian of the larger of 1° or the session's validation accuracy, on the same grid as the predicted map. With several recordings, each counts equally. For display only, values under 10% of the peak are not drawn.

**Scores.** CC (Pearson correlation between the predicted and measured maps) and NSS (the predicted map in standard units, averaged at the measured fixations), the usual saliency benchmark metrics (Bylinskii et al., 2019). Both are also computed for a centre-only baseline, a Gaussian at the image centre with a sigma of a quarter of each side. A prediction that cannot beat the centre adds nothing for that design. **Evidence** for the metrics; the baseline's width is a **model choice**.

**Regions.** Each fixation is labelled with the region map and CTA box the report already uses (section 2), the same way as the predicted fixations. The report gives each region's share of looking time, time to first look and the order of first looks, measured and predicted. The predicted scanpath covers 3 s and the measurement the whole view, which the report states.

**Storage and sharing.** Each test is saved on the analysis record in the browser's history: the gaze samples (screen px and time), fixations, calibration quality and scores, never images. A test can be exported as JSON and imported on the same design (matched by the image's hash), so several people's tests combine into one map: someone else opens the live site, uploads the same image, runs the test and sends the file.

**Assumes:** everything in section 7, plus a design that is readable when fitted to the screen. A design shown narrower than 40% of the screen (a phone screen or a very tall page) is flagged as coarse.

## References

- Bahill, A. T., Clark, M. R., & Stark, L. (1975). The main sequence, a tool for studying human eye movements. *Mathematical Biosciences*, 24, 191-204.
- Boynton, G. M., Demb, J. B., Glover, G. H., & Heeger, D. J. (1999). Neuronal basis of contrast discrimination. *Vision Research*, 39, 257-269.
- Bylinskii, Z., Judd, T., Oliva, A., Torralba, A., & Durand, F. (2019). What do different evaluation metrics tell us about saliency models? *IEEE TPAMI*, 41(3), 740-757.
- Casiez, G., Roussel, N., & Vogel, D. (2012). 1€ filter: A simple speed-based low-pass filter for noisy input in interactive systems. *CHI*.
- Corbetta, M., & Shulman, G. L. (2002). Control of goal-directed and stimulus-driven attention in the brain. *Nature Reviews Neuroscience*, 3, 201-215.
- Dockès, J., et al. (2020). NeuroQuery, comprehensive meta-analysis of human brain mapping. *eLife*, 9, e53385.
- Droste, R., Jiao, J., & Noble, J. A. (2020). Unified image and video saliency modeling. *ECCV*.
- Fitts, P. M. (1954). The information capacity of the human motor system in controlling the amplitude of movement. *Journal of Experimental Psychology*, 47(6), 381-391.
- Hick, W. E. (1952). On the rate of gain of information. *Quarterly Journal of Experimental Psychology*, 4(1), 11-26.
- Hoerl, A. E., & Kennard, R. W. (1970). Ridge regression: Biased estimation for nonorthogonal problems. *Technometrics*, 12(1), 55-67.
- Holmqvist, K., Nyström, M., & Mulvey, F. (2012). Eye tracker data quality: What it is and how to measure it. *ETRA*.
- Itti, L., Koch, C., & Niebur, E. (1998). A model of saliency-based visual attention for rapid scene analysis. *IEEE TPAMI*, 20(11), 1254-1259.
- Jiang, M., Huang, S., Duan, J., & Zhao, Q. (2015). SALICON: Saliency in context. *CVPR*.
- Jiang, Y., Leiva, L. A., Rezazadegan Tavakoli, H., Houssel, P. R. B., Kylmälä, J., & Oulasvirta, A. (2023). UEyes: Understanding visual saliency across user interface types. *CHI*.
- Judd, T., Ehinger, K., Durand, F., & Torralba, A. (2009). Learning to predict where humans look. *ICCV*.
- Knutson, B., Rick, S., Wimmer, G. E., Prelec, D., & Loewenstein, G. (2007). Neural predictors of purchases. *Neuron*, 53(1), 147-156.
- Mack, M. L., & Oliva, A. (2004). Computational estimation of visual complexity. *Annual Object, Perception, Attention and Memory Conference*.
- Poldrack, R. A. (2006). Can cognitive processes be inferred from neuroimaging data? *Trends in Cognitive Sciences*, 10(2), 59-63.
- Rayner, K. (2009). Eye movements and attention in reading, scene perception, and visual search. *Quarterly Journal of Experimental Psychology*, 62(8), 1457-1506.
- Rosenholtz, R., Li, Y., & Nakano, L. (2007). Measuring visual clutter. *Journal of Vision*, 7(2), 17.
- Salvucci, D. D., & Goldberg, J. H. (2000). Identifying fixations and saccades in eye-tracking protocols. *ETRA*.
- Smith, T. J., & Henderson, J. M. (2009). Facilitation of return during scene viewing. *Visual Cognition*, 17(6-7), 1083-1108.
- Tatler, B. W. (2007). The central fixation bias in scene viewing. *Journal of Vision*, 7(14), 4.
- Tatler, B. W., & Vincent, B. T. (2009). The prominence of behavioural biases in eye guidance. *Visual Cognition*, 17(6-7), 1029-1054.
- Tavakoli, H. R., Ahmed, F., Borji, A., & Laaksonen, J. (2017). Saliency revisited: Analysis of mouse movements versus fixations. *CVPR*.
- Tzourio-Mazoyer, N., et al. (2002). Automated anatomical labeling of activations in SPM. *NeuroImage*, 15(1), 273-289.
- W3C (2023). Web Content Accessibility Guidelines 2.2, SC 1.4.11 Non-text Contrast.
