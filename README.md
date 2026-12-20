<p align="center">
  <img src="docs/screenshots/banner.webp" alt="The Neuro UI Analyzer homepage, with a pixel brain highlighting attention regions" width="100%">
</p>

<h1 align="center">Neuro UI Analyzer</h1>

<p align="center">
  Predict where attention lands on an interface, check the layout against perception research,<br>
  and see where neuroscience places the functions a design calls on. Every number says what it rests on.
</p>

<p align="center">
  <a href="https://github.com/mavett24/neuro-ui-analyzer/actions/workflows/ci.yml"><img src="https://github.com/mavett24/neuro-ui-analyzer/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-7fee64?labelColor=181818" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Next.js-16-ddffdc?logo=nextdotjs&logoColor=ddffdc&labelColor=181818" alt="Next.js 16">
  <img src="https://img.shields.io/badge/React-19-ddffdc?logo=react&logoColor=ddffdc&labelColor=181818" alt="React 19">
  <img src="https://img.shields.io/badge/ONNX_Runtime-Web-ddffdc?logo=onnx&logoColor=ddffdc&labelColor=181818" alt="ONNX Runtime Web">
  <img src="https://img.shields.io/badge/three.js-r187-ddffdc?logo=threedotjs&logoColor=ddffdc&labelColor=181818" alt="three.js">
</p>

<p align="center">
  <a href="https://neuro-ui-analyzer.vercel.app"><b>Live demo</b></a> ·
  <a href="docs/METHOD.md">Method</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="THIRD_PARTY_NOTICES.md">Data licenses</a>
</p>

<p align="center">
  <img src="docs/screenshots/gaze-playback.webp" alt="Predicted gaze over the first 3 seconds, fixation by fixation" width="820">
  <br><sub>Predicted first 3 seconds of viewing, from a gaze model trained on eye-tracking data.</sub>
</p>

## Why

User testing tells you how real people look at a design, but it's slow and expensive, so most layout decisions are made without it. This tool gives a research-grounded prediction in seconds: where the eyes go first, whether the main action gets seen, and what the layout asks of the viewer.

Every number is an estimate, it says so, and it shows how it was computed. The same image always gives the same reading, so two versions of a design can be compared fairly.

## Features

| | |
| --- | --- |
| **Predicted attention**<br>A saliency model trained on human eye tracking, then calibrated and tested on UI eye tracking (UEyes), predicts a gaze heatmap. On held-out UI screenshots it beats a centre-only guess on every UI type ([results](#validation)). A scanpath model turns it into an ordered sequence of fixations over the first 3 seconds, and reports whether and when the primary CTA gets seen. | <img src="docs/screenshots/attention.webp" alt="Attention heatmap and scanpath" width="420"> |
| **Layout diagnostics**<br>Six measures computed straight from the pixels, with no AI: white space, visual clutter, colour palette, left/right balance, CTA contrast and attention on the CTA. Each card shows the data behind its number. | <img src="docs/screenshots/layout.webp" alt="Layout diagnostic cards" width="420"> |
| **Brain regions, as literature context**<br>Seven meta-analytic brain maps from about 13,000 neuroimaging studies, each rescaled to the same peak and weighted by what the design contains. Shown on a rotatable 3D cortex and as MRI slices with region names. It shows where research places those functions, not what a viewer's brain does. | <img src="docs/screenshots/brain.webp" alt="3D brain view" width="420"> |
| **History**<br>Every analysis is saved in the browser. Reopening one restores the exact report instantly, with nothing recomputed and nothing uploaded. | <img src="docs/screenshots/history.webp" alt="History page" width="420"> |

An optional **deep research analysis** sends a downscaled copy to a vision model. It detects content (text, faces, imagery, prices, actions) to add five more brain functions, then writes a review that names the design principle behind each issue.

## How it works

<p align="center">
  <img src="docs/architecture.svg" alt="Architecture: decode, layout heuristics, gaze model and brain weighting run in the browser; the deep analysis is an opt-in server call to Mistral" width="100%">
</p>

1. **Decode.** The screenshot is decoded and downscaled in halving steps, because a single large resize blurs thin text and shifts predicted attention off headlines.
2. **Layout heuristics.** 8 px blocks are classified as empty, detail or imagery. The palette is clustered in OKLab, and filled buttons are scored and returned only above a confidence threshold.
3. **Gaze model.** [UNISAL](https://github.com/rdroste/unisal) runs through ONNX Runtime Web, and its map is calibrated for UIs with three numbers fitted on UEyes training images. The fixation order follows winner-take-all with inhibition of return (Itti, Koch & Niebur, 1998).
4. **Brain weighting.** Measured features become weights on [NeuroQuery](https://neuroquery.org) maps, blended and drawn with Niivue and three.js. Colour processing, choice and working-memory load were removed because the data could not support them (see [METHOD.md](docs/METHOD.md#3-brain-regions-literature-context)).

The full method, with every formula and threshold, is in [docs/METHOD.md](docs/METHOD.md). Design decisions and the data flow are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tech stack

| Area | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router), React 19 |
| In-browser ML | ONNX Runtime Web (WASM) running UNISAL |
| 3D and imaging | three.js for the cortical surface, Niivue for MRI slices |
| Storage | IndexedDB, keyed by a SHA-256 of the image |
| AI review | Mistral API through server routes, streamed |
| Quality | Vitest, ESLint (`next/core-web-vitals`), Prettier, GitHub Actions |

## Getting started

Requires Node.js 20 or newer.

```bash
git clone https://github.com/mavett24/neuro-ui-analyzer.git
cd neuro-ui-analyzer
npm install
npm run dev
```

Open http://localhost:3000. The landing page is at `/` and the analyzer at `/app`.

Everything except the deep research analysis works without any setup. To enable it, copy `.env.example` to `.env.local` and add a key from [Mistral](https://console.mistral.ai/api-keys) (pay-as-you-go, fractions of a cent per analysis):

```bash
MISTRAL_API_KEY=your-key
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm run build` | Production build |
| `npm test` | Run the unit tests |
| `npm run lint` | ESLint |
| `npm run format` | Prettier |
| `npm run check` | Lint, format check and tests, as in CI |

### Deploy

Import the repository in Vercel and add `MISTRAL_API_KEY` under Project Settings, Environment Variables. No other configuration is needed.

## Validation

The attention map is scored against real eye tracking on UIs: [UEyes](https://zenodo.org/records/8010312) (Jiang et al., CHI 2023), 62 people viewing 1,980 screenshots. Results on the 108 held-out test images, first 3 seconds:

| Predictor | Information gain over a centre-only guess (bits per fixation) | NSS | CC | AUC-Judd |
| --- | --- | --- | --- | --- |
| Centre-only guess | 0 | 1.04 | 0.45 | 0.781 |
| UNISAL as trained on photos | −0.51 | 0.95 | 0.38 | 0.761 |
| **UNISAL calibrated for UIs (shipped)** | **+0.25** | **1.30** | **0.54** | **0.815** |
| Other viewers (ceiling) | 0.39 | 1.49 | | |

As trained on photos, the model did worse than guessing the centre. A three-parameter calibration fitted on training images fixed that, and it now beats the centre-only guess on desktop, mobile, web and poster designs. Method, confidence intervals and how to reproduce: [bench/README.md](bench/README.md).

The layout metrics and the brain weights have not been validated against behaviour yet; [docs/METHOD.md](docs/METHOD.md) lists what each one rests on and the next validation steps.

## Testing

The analysis core is pure functions over pixel arrays, so it's tested in Node with synthetic screenshots drawn straight into RGBA buffers. No browser or canvas is needed.

- **Determinism:** the same pixels always produce identical metrics and findings.
- **Layout:** a blank screen, clutter ordering, metric ranges, and a regression test for grey gradients inflating the palette.
- **CTA detection:** finds a labelled filled button at the right position, and returns nothing for blank screens or unlabelled blocks.
- **Scanpath:** the first fixation lands on the peak, targets are visited in order of salience, timing stays within the 3 second window, and the CTA hit is reported.
- **Brain weighting:** every function stays in range with a written reason, content-based functions stay pending until content is detected, the shipped maps match the functions one to one at a common peak, and the removed functions never come back.
- **Attention measures:** fixation share equals area share on a flat map, a box on the hot spot ranks above the rest of the page, and the playback timeline reports one kind of element per moment.

The benchmark in `bench/` is Python and runs outside CI, because it needs the UEyes dataset (see [Validation](#validation)).

CI runs lint, the format check, tests and a production build on every push and pull request.

## Privacy

The gaze model, layout analysis, brain maps and history all run in the browser. Screenshots never leave the device unless the user starts a deep research analysis, which sends a downscaled JPEG to the Mistral API. Mistral AI is based in France and hosts API data in the EU by default, and the project's account is opted out of model training.

## Assumptions and limits

This is a prediction tool, not a measurement of real users.

Every step in [docs/METHOD.md](docs/METHOD.md) is graded by the strength of its evidence: measured, published but applied outside its conditions, or a model choice made for this tool.

- **The gaze model is a population average for still screenshots.** Calibrated on UI eye tracking, it reaches about 64% of what other viewers' gaze predicts, so it is a strong prior, not a recording. It can't see motion, so animated elements are likely underrated.
- **Free viewing only.** The prediction covers the first seconds without a specific task in mind.
- **The brain view is literature context, not a scan or a prediction.** The maps describe where research places each function across a population. How much weight a design gives each one is this tool's rule, set by hand and shown as a formula on every card. The view changes little between designs (a blank splash screen and a dense grid correlate at r = 0.99): the cards carry the differences.
- **Only filled buttons count as CTA candidates.** Ghost buttons and text links are skipped.
- **The deep analysis can misread a screen.** The measured numbers stay the evidence.

## License

The source code is released under the [MIT license](LICENSE).

The model weights and brain data in `public/` keep their original licenses (Apache 2.0, BSD and the MNI notice), listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The two AAL atlas files are under the GNU GPL and are not covered by the MIT license.

## Credits

Built by [Matteo Favetta](https://matteofavetta.com), product designer with an MSc in Applied Cognitive Psychology.

Research behind the tool: Droste, Jiao & Noble (2020) for UNISAL; Jiang et al. (2023) for the UEyes eye-tracking dataset, used under CC BY 4.0 for calibration and validation; Dockès et al. (2020) for NeuroQuery; Itti, Koch & Niebur (1998) for the scanpath model; Tzourio-Mazoyer et al. (2002) for the AAL atlas; and the McConnell Brain Imaging Centre for the ICBM152 template.
