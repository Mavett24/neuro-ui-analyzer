# Method

How every number in the report is produced, what each one assumes, and how strong the evidence behind it is. The code is the source of truth. File references point to where each step lives.

The guiding rule: every output is an estimate, it says so, and the same image always gives the same reading.

## How claims are graded

Each step below carries one of four grades, and the wording in the app follows the grade.

| Grade | Meaning |
| --- | --- |
| Evidence | A peer-reviewed source supports the step directly, under the same conditions. |
| Evidence, outside its conditions | A source supports it, but this tool applies it where the source did not test it (meta-analytic brain maps applied to the content of a UI). |
| Model choice | A formula or parameter set for this tool. The reasoning is given, but no data has fitted it yet. |
| Out of scope | The tool does not answer this, and says so. |

The chain from screenshot to brain view has five steps:

1. Pixels to image features. They measure the image, not a viewer. **Evidence.**
2. Pixels to predicted gaze. **Evidence, measured on UIs:** calibrated on UEyes training images and scored on held-out ones (below).
3. Features to function weights. **Model choice.** This is the weakest link.
4. Functions to brain locations, from meta-analysis. **Evidence.** The inference runs from function to region (forward), never from an active region to a mental state (reverse inference, Poldrack 2006).
5. Combining and display. **Model choice.**

## 1. Predicted attention

**Gaze map** (`lib/saliency.js`)

The screenshot goes into [UNISAL](https://github.com/rdroste/unisal) (Droste et al., 2020). The exported model is the authors' `weights_ft_mit1003.pth` checkpoint, with no retraining. UNISAL was first trained jointly on eye tracking over video (DHF1K, Hollywood-2, UCF Sports) and on SALICON for still images (Jiang et al., 2015), which records mouse-contingent viewing rather than eye movements (mouse data are more spread out than eye data, Tavakoli et al., 2017). That checkpoint was then fine-tuned on MIT1003 (Judd et al., 2009): eye tracking from 15 people free-viewing 1,003 natural photos for 3 seconds each. The export runs with the model's SALICON image prior. No UIs were in any of the training data. It runs in the browser through ONNX Runtime Web (WASM, single thread).

- Input is resized to 384 px wide (sides rounded to multiples of 32, height capped at 1024 px) and normalized with ImageNet statistics.
- Resizing happens in halving steps. A single large canvas resize aliases thin text, and the model is sensitive to that: in testing it pulled predicted attention off headlines.
- The raw map is then calibrated for UIs (`calibrate` in `lib/saliency.js`): `q = blur(map, 0.02 widths) ^ 0.4 × prior ^ 0.75`, where `prior` is the mean human heatmap over UEyes training images. The three numbers were fitted by `bench/calibrate.py` on 600 training images.
- If the model can't load, a contrast-based fallback runs instead and the UI labels it as such.

**How well it predicts gaze on UIs** (`bench/`, full method and numbers in `bench/README.md`)

Scored on the 108 held-out test images of [UEyes](https://zenodo.org/records/8010312) (Jiang et al., 2023: 62 people, 1,980 UI screenshots, CC BY 4.0), first 3 seconds, against a centre-only guess built from training images:

| Predictor | Information gain, bits per fixation | NSS | CC | AUC-Judd |
| --- | --- | --- | --- | --- |
| Centre-only guess | 0 | 1.04 | 0.45 | 0.781 |
| UNISAL as trained | −0.51 (95% CI −0.66 to −0.35) | 0.95 | 0.38 | 0.761 |
| UNISAL calibrated (shipped) | +0.25 (0.19 to 0.32) | 1.30 | 0.54 | 0.815 |
| Other viewers (ceiling) | 0.39 (0.31 to 0.47) | 1.49 | | |

As trained on photos, the model was worse than guessing the centre: its map was too sharp to read as a probability, and it expected the centre bias of photos, while the UI prior peaks in the upper left. Calibrated, it beats the centre-only guess on every UI type (desktop +0.33, mobile +0.24, poster +0.20, web +0.23 bits) and reaches about 64% of the information gain of other people's gaze. Information gain is the main metric because it scores how likely a fixation was predicted to be, not only its rank (Kümmerer, Wallis & Bethge, 2018).

**Scanpath** (`lib/scanpath.js`)

The order of fixations in the first 3 seconds, from the classic winner-take-all and inhibition-of-return model (Itti, Koch & Niebur, 1998):

1. Start at the centre of the first screen, as after a central fixation cross (central fixation bias, Tatler 2007), and stay there for 250 ms, one ordinary fixation (Rayner 2009). This fixation is not listed, because it lands on whatever is at the centre.
2. Jump to the most salient point, weighted by a mild preference for nearby targets (Gaussian, sigma 0.32 image widths), since short saccades dominate in scene viewing (Tatler & Vincent 2009).
3. Suppress the area just fixated, with a Gaussian of sigma 0.07 image widths on desktop and 0.16 on a phone. That is about 2.3° of visual angle on a 13-inch laptop at 50 cm, 3.3° on a 24-inch monitor at 60 cm, and about 2° on a phone held at 30 cm.
4. Repeat until 3 seconds or 14 fixations.

Saccade time is `30 + 110 × distance` ms (distance in image widths), close to the saccadic main sequence (Bahill, Clark & Stark 1975). Fixation duration runs from 190 to 400 ms, in line with scene viewing (Rayner 2009); that it grows with salience is a model choice, with weak evidence behind it. The CTA counts as seen when a fixation lands inside its box or within 0.01 image widths of it.

The timeline under the playback shows what each moment is spent on: the type of element each predicted fixation lands on, or that the eyes are jumping. It is plain occupancy (on or off), derived from the predicted fixations only, so it says nothing about effort or brain activity.

**Grades:** the gaze map is Evidence, measured on UIs (free viewing, 3 s, still screenshots). Start point and saccade timing are Evidence. Inhibition of return is a Model choice: people do refixate in scene viewing (Smith & Henderson 2009), so predicted paths are tidier than real ones. The 3 second window matches MIT1003's viewing time, so the gaze map describes the same span.

**Assumes:** free viewing with no task; a still image, so animation is underrated; and a population average, not one person's gaze.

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
| Attention on CTA | Share of the predicted fixations that land inside the CTA box (the map is proportional to a fixation density, so the box's share of its total is the expected fraction of fixations), and how the box's average ranks against the rest of the page. Status: good when the box is more attended than 90% of the page, a note above 70%. | Share: inherits the gaze map's grade. The 90% and 70% limits: Model choice |

The good, note and warn limits (white space under 25%, six or more hue families, and so on) are working defaults set for this tool. Only the 3:1 contrast limit is published.

**Assumes:** only filled buttons count as CTA candidates (ghost buttons and text links are skipped), and the limits are general guidance, not rules for every kind of screen.

## 3. Brain regions: literature context

This section shows where the neuroimaging literature places the functions a design calls on. It is not a scan, and it is not a prediction of any viewer's brain. The report shows it last, after the evidence that can be checked against behaviour.

**Maps** (`public/brain/`)

Seven maps from [NeuroQuery](https://neuroquery.org) (Dockès et al., 2020), a model fitted on the full text of 13,459 neuroimaging publications that predicts a meta-analytic z-map for any query. The maps are model predictions from the literature, not raw scan data, and NeuroQuery's own usage notes say a prediction comes with no statistical test. They are stored on the 4 mm MNI grid as 8-bit values, which drops negative values (deactivations are rarely reported in the coordinate literature these maps come from). They are drawn on the ICBM152 cortical surface (the right hemisphere's shape mirrors the left, its data are real right-hemisphere data) and as MRI slices with AAL region names.

**Each map is rescaled to the same peak** (z = 16 on a common scale; each map's original peak is kept in `terms.json` as `maxZ`). Before this, a map's loudness depended on how strongly the literature reports it: face perception peaks at z = 33 and working memory at z = 14, so the same weight produced very different amounts of colour. Now a weight of 1 means the same brightness for every function. This is a display choice (Model choice), and the display threshold (3 on the common scale) is relative to each map's peak.

**Checks on the maps.** Each map's strongest peaks, read from the shipped data and labelled with the shipped atlas:

| Function (query) | Strongest peaks, MNI mm | Matches the expected region? |
| --- | --- | --- |
| Visual processing ("visual perception") | (-10, -86, 0) calcarine cortex, V1 | Yes |
| Attention ("attention") | (18, -66, 48) superior parietal; (-34, -54, 44) inferior parietal | Yes, the dorsal attention network (Corbetta & Shulman 2002) |
| Reading ("reading words") | (-46, -46, -20) left inferior temporal, near the visual word form area; left inferior frontal | Yes, left-lateralised |
| Face perception ("face perception") | (38, -54, -24) fusiform face area; (38, -82, -20) occipital face area | Yes |
| Object recognition ("object recognition") | (-50, -66, -16) and (46, -66, -12) lateral occipital | Yes |
| Scene perception ("scene perception") | (26, -46, -20) parahippocampal and fusiform border; (14, -58, 4) near retrosplenial cortex | Yes |
| Value cues ("reward") | (10, 6, -8) and (-10, 6, -4) ventral striatum | Yes |

**Removed on purpose.** Earlier versions also weighted three more maps. They were removed because the data could not support them:

| Removed | Why |
| --- | --- |
| Colour processing ("color") | Its map does not isolate colour-selective cortex: its peak is the object-recognition peak, and 94% of its variance is explained by the visual, object and attention maps (R² = 0.94). It added colour to the brain without adding information. Palette stays in the layout check. |
| Choice between options ("decision") | Its map is mostly the reward map plus motion terms, and its weight came from Hick's law applied to free viewing, where no choice is made. The number of competing actions stays available from the deep analysis. |
| Working memory load | Its weight came from visual complexity, and visual complexity is not working-memory load: a dense but familiar dashboard can be easy, a sparse but unfamiliar screen hard. Nothing in a screenshot measures load. Visual complexity stays in the layout check as a property of the image. |

**Region names.** The face and scene maps peak on the fusiform gyrus next to the cerebellum, where a strict atlas lookup names the cerebellum. On the cortical surface, the 105 vertices the atlas projection labelled as cerebellum take the label of the nearest cortical vertex (all within 3.5 mm). In the MRI slices, an active point inside the cerebellum is named after the nearest cortex within 4 mm, one map voxel, as a border (`lib/atlas.js`).

**Region descriptions** (`lib/regions.js`) summarise what studies associate with each region, phrased as literature ("studies link it to..."), never as what a viewer's brain does with this design. The tooltip on the 3D brain names which functions' maps put a highlight there. This keeps the inference forward, from function to region (Poldrack 2006).

**Weights** (`lib/brain.js`)

Which functions a design gives the viewer something to do for. These are Model choices: set by hand from the direction of the evidence, not fitted to data. The reason for each weight is shown on its card. All weights are clamped to 0 to 1.

| Function | Weight | Basis |
| --- | --- | --- |
| Visual processing | `0.5 + 1.2 × RMS contrast + edge density / 40` | V1's response rises with contrast (Boynton et al. 1999) |
| Attention and visual search | `0.25 + edge density / 20 + (1 − balance) / 4` | More competing detail, more search (Rosenholtz et al. 2007). The balance term has no direct source. |
| Reading | text amount (0 to 1) | The visual word form area responds to text |
| Face perception | `0.5 × faces` | Face areas respond to a face being present. Count is a rough proxy. |
| Object recognition | object imagery share | |
| Scene perception | scene imagery share | |
| Value cues | `value cues / 3` (prices, discounts, ratings, badges) | Contested: product preference engages the nucleus accumbens, but excessive prices engage the insula (Knutson et al. 2007), so a price can signal cost as well as reward. |

Edge density is in percent. The first two come from pixels. The other five need content detection, so they stay pending until the deep analysis runs.

**Display.** The displayed map is the weighted sum of the rescaled term maps. It is a descriptive scale, not a z-score or a significance test. The colour scale tops out at the 99.5th percentile of each design's own active voxels, so one hot spot doesn't flatten everything else, and values below 3 (or a quarter of the top) are not coloured.

**Assumes:** a population average of where research places each function, not one person's brain. And no brain is recorded.

## 4. Deep research analysis (opt-in)

Two server routes call the Mistral API with a downscaled JPEG (longest side 1024 px) plus the measured metrics.

- `/api/features` returns content as plain numbers (text amount, faces, imagery shares, value cues, choices). The model never decides anything about the brain: `lib/brain.js` maps those numbers to weights. These numbers are the model's ratings and counts, not yet checked against human annotation.
- `/api/review` streams a written review. It is told to treat the metrics as evidence, name the principle behind each issue (Hick's law, Fitts's law, Gestalt, hierarchy) and say when the image contradicts a metric.

Models are tried in order: Mistral Small first, because it answers in seconds, then Mistral Medium. A model that sends nothing within 12 seconds is skipped. Results are cached per image hash, which is what keeps a re-uploaded image's reading identical; temperature 0 alone would not guarantee it.

**Assumes:** vision models misread screens sometimes. The measured numbers stay the evidence.

## 5. Known limits

- **The brain view changes little between designs, by construction.** Before the deep analysis only visual processing and attention are weighted, and both maps barely move: a blank splash screen and a dense grid of thumbnails give maps that correlate at r = 0.99. After a typical deep analysis the map still correlates at r = 0.97 with the pixel-only version. The function cards carry the differences; the brain view shows where those functions sit. The report says so next to the brain.
- **The pixel-based weights saturate.** Visual processing and attention reach 1.00 on almost any busy page.
- **Adding functions adds coloured area.** Because the display is a sum, the deep analysis colours more of the brain partly because more maps are added.
- **Face counts saturate** at two faces.
- **The gaze model was trained on photos and video.** Section 1 reports how it does on UI eye tracking.

## 6. Validation plan

Each step turns a Model choice into evidence.

1. **Gaze accuracy on UIs. Done** (section 1, `bench/`). UNISAL scored on UEyes against a centre-only guess and a leave-one-participant-out human ceiling, per UI type, with information gain, NSS, CC, AUC-Judd and KL divergence.
2. **Adapt to UIs. Done, minimally:** a three-parameter calibration fitted on the training split. Next: adapt a model built for this (a DeepGaze MSDB head on UEyes) and ship it only if it beats the calibrated UNISAL on the test split.
3. **Scanpath order** against recorded UEyes scanpaths: per-fixation likelihood for probabilistic models, MultiMatch and ScanMatch for order.
4. **Calibrate the pixel features** as percentiles across the UEyes screenshots, which removes the saturation and gives "compared with typical UIs" a measured meaning.
5. **CTA detector:** precision and recall at the 0.34 threshold on 100 labelled screenshots, and a calibrated probability in place of the match score.
6. **CTA attention against behaviour:** time to first click on the CTA in a find-the-button task, across design variants, against the predicted fixation share.
7. **Vision-model features:** agreement with human annotation on 50 screenshots (Cohen's kappa for counts, ICC for ratings).

## References

- Bahill, A. T., Clark, M. R., & Stark, L. (1975). The main sequence, a tool for studying human eye movements. *Mathematical Biosciences*, 24, 191-204.
- Boynton, G. M., Demb, J. B., Glover, G. H., & Heeger, D. J. (1999). Neuronal basis of contrast discrimination. *Vision Research*, 39, 257-269.
- Bylinskii, Z., Judd, T., Oliva, A., Torralba, A., & Durand, F. (2019). What do different evaluation metrics tell us about saliency models? *IEEE TPAMI*, 41(3), 740-757.
- Corbetta, M., & Shulman, G. L. (2002). Control of goal-directed and stimulus-driven attention in the brain. *Nature Reviews Neuroscience*, 3, 201-215.
- Dockès, J., et al. (2020). NeuroQuery, comprehensive meta-analysis of human brain mapping. *eLife*, 9, e53385.
- Droste, R., Jiao, J., & Noble, J. A. (2020). Unified image and video saliency modeling. *ECCV*.
- Fitts, P. M. (1954). The information capacity of the human motor system in controlling the amplitude of movement. *Journal of Experimental Psychology*, 47(6), 381-391.
- Hick, W. E. (1952). On the rate of gain of information. *Quarterly Journal of Experimental Psychology*, 4(1), 11-26.
- Itti, L., Koch, C., & Niebur, E. (1998). A model of saliency-based visual attention for rapid scene analysis. *IEEE TPAMI*, 20(11), 1254-1259.
- Jiang, M., Huang, S., Duan, J., & Zhao, Q. (2015). SALICON: Saliency in context. *CVPR*.
- Jiang, Y., Leiva, L. A., Rezazadegan Tavakoli, H., Houssel, P. R. B., Kylmälä, J., & Oulasvirta, A. (2023). UEyes: Understanding visual saliency across user interface types. *CHI*.
- Kümmerer, M., Wallis, T. S. A., & Bethge, M. (2018). Saliency benchmarking made easy: Separating models, maps and metrics. *ECCV*.
- Kümmerer, M., Khanuja, H. S., & Bethge, M. (2025). Modeling saliency dataset bias. *ICCV*.
- Judd, T., Ehinger, K., Durand, F., & Torralba, A. (2009). Learning to predict where humans look. *ICCV*.
- Knutson, B., Rick, S., Wimmer, G. E., Prelec, D., & Loewenstein, G. (2007). Neural predictors of purchases. *Neuron*, 53(1), 147-156.
- Mack, M. L., & Oliva, A. (2004). Computational estimation of visual complexity. *Annual Object, Perception, Attention and Memory Conference*.
- Poldrack, R. A. (2006). Can cognitive processes be inferred from neuroimaging data? *Trends in Cognitive Sciences*, 10(2), 59-63.
- Rayner, K. (2009). Eye movements and attention in reading, scene perception, and visual search. *Quarterly Journal of Experimental Psychology*, 62(8), 1457-1506.
- Rosenholtz, R., Li, Y., & Nakano, L. (2007). Measuring visual clutter. *Journal of Vision*, 7(2), 17.
- Smith, T. J., & Henderson, J. M. (2009). Facilitation of return during scene viewing. *Visual Cognition*, 17(6-7), 1083-1108.
- Tatler, B. W. (2007). The central fixation bias in scene viewing. *Journal of Vision*, 7(14), 4.
- Tatler, B. W., & Vincent, B. T. (2009). The prominence of behavioural biases in eye guidance. *Visual Cognition*, 17(6-7), 1029-1054.
- Tavakoli, H. R., Ahmed, F., Borji, A., & Laaksonen, J. (2017). Saliency revisited: Analysis of mouse movements versus fixations. *CVPR*.
- Tzourio-Mazoyer, N., et al. (2002). Automated anatomical labeling of activations in SPM. *NeuroImage*, 15(1), 273-289.
- W3C (2023). Web Content Accessibility Guidelines 2.2, SC 1.4.11 Non-text Contrast.
