// Phase 3, "Test with your eyes": compare measured gaze on a design with the predicted gaze map.
// Pure and deterministic: the same samples always give the same fixations and scores.
//
// Pipeline: raw gaze samples in screen px -> fixations (I-DT, Salvucci & Goldberg, 2000) ->
// image coordinates -> a measured heatmap (fixations blurred by the session's error) -> CC and NSS
// against UNISAL and against a centre-only baseline (Bylinskii et al., 2019) -> dwell, first look
// and visiting order per region, next to the predicted scanpath.
import { regionAt, zone, TYPE_LABEL } from "../scanpath.js";
import { pxPerDegree } from "./geometry.js";

export const EYE_TEST = {
  viewMs: 5000,
  viewChoices: [3000, 5000, 10000],
  crossMs: 1000,
  // A calibration is used for a test only if its validation accuracy is this good and beats the
  // centre-only guess. The gate sessions showed that some calibrations fail (9.6 deg, no better than
  // the centre), so every test checks its own calibration instead of trusting the gate median.
  maxAccuracyDeg: 4.5,
  // A calibration this recent can be reused, after a 5-dot check that corrects for posture and
  // must itself reach maxAccuracyDeg (validation.js quickCheck). The PRD said 10 minutes with a
  // single drift dot; the 5-dot check measures accuracy directly, so the window can be longer.
  reuseMs: 30 * 60 * 1000,
  minFixMs: 100,
  maxGapMs: 120, // a longer gap in the samples (blink, face lost) ends a fixation
  // I-DT dispersion threshold from the session's precision (RMS sample-to-sample): 3x precision,
  // kept between 2 and 5 degrees. Lab trackers use about 1 degree; webcam samples are noisier.
  idtFactor: 3,
  idtMinDeg: 2,
  idtMaxDeg: 5,
  minFps: 15,
  coarseWidthShare: 0.4, // a design shown narrower than this share of the screen is flagged coarse
};

const REGION_ORDER = ["cta", "detail", "imagery", "empty"];

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
export const medianOf = (arr) => {
  if (!arr.length) return NaN;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// The design is shown whole, centred, with no scrolling: the largest rect that fits the screen.
export function fitRect(imgW, imgH, screenW, screenH) {
  const s = Math.min(screenW / imgW, screenH / imgH);
  const w = imgW * s,
    h = imgH * s;
  return { x: (screenW - w) / 2, y: (screenH - h) / 2, w, h };
}

// Screen px -> image coordinates (0..1). Null outside the displayed image.
export function toImage(p, rect) {
  const u = (p.x - rect.x) / rect.w,
    v = (p.y - rect.y) / rect.h;
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? { u, v } : null;
}

export function idtThresholdDeg(precisionDeg, E = EYE_TEST) {
  const p = Number.isFinite(precisionDeg) ? precisionDeg : 1;
  return Math.min(E.idtMaxDeg, Math.max(E.idtMinDeg, E.idtFactor * p));
}

function sampleStep(samples) {
  const d = [];
  for (let i = 1; i < samples.length; i++) d.push(samples[i].t - samples[i - 1].t);
  return d.length ? medianOf(d) : 33;
}

// Dispersion-threshold identification. samples: [{ t, x, y }] sorted by t, in screen px.
// A fixation is the longest run of samples, at least minMs long, whose dispersion
// (x range + y range) stays under the threshold. Gaps over maxGapMs end a run.
export function detectFixations(samples, { dispersionPx, minMs = EYE_TEST.minFixMs, maxGapMs = EYE_TEST.maxGapMs }) {
  const n = samples.length;
  if (!n) return [];
  const step = sampleStep(samples);
  const out = [];
  const spread = (a, b) => {
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (let k = a; k <= b; k++) {
      const s = samples[k];
      if (s.x < x0) x0 = s.x;
      if (s.x > x1) x1 = s.x;
      if (s.y < y0) y0 = s.y;
      if (s.y > y1) y1 = s.y;
    }
    return x1 - x0 + (y1 - y0);
  };
  const linked = (k) => samples[k + 1].t - samples[k].t <= maxGapMs;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && linked(j) && samples[j].t - samples[i].t + step < minMs) j++;
    if (samples[j].t - samples[i].t + step < minMs || spread(i, j) > dispersionPx) {
      i++;
      continue;
    }
    while (j + 1 < n && linked(j) && spread(i, j + 1) <= dispersionPx) j++;
    const run = samples.slice(i, j + 1);
    out.push({
      start: samples[i].t,
      end: samples[j].t + step,
      dur: samples[j].t - samples[i].t + step,
      x: mean(run.map((s) => s.x)),
      y: mean(run.map((s) => s.y)),
      n: run.length,
    });
    i = j + 1;
  }
  return out;
}

// One recording -> its fixations in image coordinates, plus what is needed to score it later.
// samples: [{ t (ms since the design appeared), x, y }] in screen px, face frames only.
export function analyzeRecording({ samples, rect, geo, accuracyDeg, precisionDeg, viewMs }, E = EYE_TEST) {
  const ppd = pxPerDegree(geo);
  const thresholdDeg = idtThresholdDeg(precisionDeg, E);
  const all = detectFixations(samples, { dispersionPx: thresholdDeg * ppd, minMs: E.minFixMs, maxGapMs: E.maxGapMs });
  // The fixation already under way when the design appears is on the centre cross, not a choice.
  // The predicted scanpath leaves out its own initial centre fixation the same way.
  const step = sampleStep(samples);
  const onCross = all.length && samples.length && all[0].start === samples[0].t && samples[0].t <= 1.5 * step;
  const fixations = [];
  let outside = 0;
  for (const f of onCross ? all.slice(1) : all) {
    const p = toImage(f, rect);
    if (!p) {
      outside++;
      continue;
    }
    fixations.push({
      u: +p.u.toFixed(4),
      v: +p.v.toFixed(4),
      start: Math.round(f.start),
      end: Math.round(f.end),
      dur: Math.round(f.dur),
    });
  }
  // Blur: the larger of 1 degree or the session's measured error, as a share of the displayed image.
  const sigmaPx = Math.max(1, Number.isFinite(accuracyDeg) ? accuracyDeg : 1) * ppd;
  const inImage = samples.filter((s) => toImage(s, rect)).length;
  return {
    fixations,
    droppedOnCross: Boolean(onCross),
    fixationsOutside: outside,
    sigma: { u: sigmaPx / rect.w, v: sigmaPx / rect.h },
    thresholdDeg,
    samplesInImage: samples.length ? inImage / samples.length : 0,
    coverageMs: samples.length ? Math.min(viewMs, samples[samples.length - 1].t - samples[0].t) : 0,
    flags: {
      coarse: rect.w < E.coarseWidthShare * geo.widthPx,
      lowAccuracy: !(accuracyDeg <= E.maxAccuracyDeg),
      fewFixations: fixations.length < 3,
    },
  };
}

// Separable Gaussian blur, edges renormalised so mass near the border isn't lost.
function blur1d(src, w, h, sigma, horizontal) {
  const r = Math.max(1, Math.ceil(3 * sigma));
  const k = new Float32Array(2 * r + 1);
  for (let i = -r; i <= r; i++) k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  const out = new Float32Array(w * h);
  const len = horizontal ? w : h;
  for (let a = 0; a < (horizontal ? h : w); a++)
    for (let b = 0; b < len; b++) {
      let s = 0,
        ws = 0;
      for (let d = -r; d <= r; d++) {
        const c = b + d;
        if (c < 0 || c >= len) continue;
        const idx = horizontal ? a * w + c : c * w + a;
        s += src[idx] * k[d + r];
        ws += k[d + r];
      }
      out[horizontal ? a * w + b : b * w + a] = s / ws;
    }
  return out;
}

// Duration-weighted fixation density on a w x h grid, summing to 1.
export function fixationDensity(fixations, w, h, sigma) {
  const grid = new Float32Array(w * h);
  let total = 0;
  for (const f of fixations) {
    const x = Math.min(w - 1, Math.max(0, Math.floor(f.u * w)));
    const y = Math.min(h - 1, Math.max(0, Math.floor(f.v * h)));
    grid[y * w + x] += f.dur;
    total += f.dur;
  }
  if (!total) return grid;
  const out = blur1d(blur1d(grid, w, h, Math.max(0.5, sigma.u * w), true), w, h, Math.max(0.5, sigma.v * h), false);
  let s = 0;
  for (let i = 0; i < out.length; i++) s += out[i];
  for (let i = 0; i < out.length; i++) out[i] /= s || 1;
  return out;
}

export function normalizeMax(map) {
  let m = 0;
  for (let i = 0; i < map.length; i++) if (map[i] > m) m = map[i];
  const out = new Float32Array(map.length);
  for (let i = 0; i < map.length; i++) out[i] = m ? map[i] / m : 0;
  return out;
}

// Centre-only baseline: a Gaussian at the image centre, sigma a quarter of each side.
export function centreMap(w, h) {
  const out = new Float32Array(w * h);
  const sx = w / 4,
    sy = h / 4;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = (x + 0.5 - w / 2) / sx,
        dy = (y + 0.5 - h / 2) / sy;
      out[y * w + x] = Math.exp(-(dx * dx + dy * dy) / 2);
    }
  return out;
}

// Pearson correlation between two maps of the same size. 1 = same shape, 0 = unrelated.
export function cc(a, b) {
  const n = a.length;
  if (n !== b.length || !n) return NaN;
  let ma = 0,
    mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let sab = 0,
    saa = 0,
    sbb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma,
      db = b[i] - mb;
    sab += da * db;
    saa += da * da;
    sbb += db * db;
  }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : NaN;
}

// Normalised scanpath saliency: the predicted map in standard units, averaged at the fixations.
// 0 = chance, above 0 = the map is higher than average where people actually looked.
export function nss(map, w, h, fixations) {
  if (!fixations.length) return NaN;
  let m = 0;
  for (let i = 0; i < map.length; i++) m += map[i];
  m /= map.length;
  let v = 0;
  for (let i = 0; i < map.length; i++) v += (map[i] - m) ** 2;
  const sd = Math.sqrt(v / map.length);
  if (!sd) return NaN;
  let s = 0;
  for (const f of fixations) {
    const x = Math.min(w - 1, Math.max(0, Math.floor(f.u * w)));
    const y = Math.min(h - 1, Math.max(0, Math.floor(f.v * h)));
    s += (map[y * w + x] - m) / sd;
  }
  return s / fixations.length;
}

// Per region: share of looking time, time to first look and visiting order, measured and predicted.
// lists: one fixation list per recording. Predicted values come from the predicted scanpath (3 s).
export function regionStats(lists, { regions, cta, aspect, predicted }) {
  const types = REGION_ORDER.filter((t) => t !== "cta" || cta);
  const typeOf = (f) => regionAt(regions, cta, f.u, f.v, aspect);
  const dwell = Object.fromEntries(types.map((t) => [t, 0]));
  const firsts = Object.fromEntries(types.map((t) => [t, []]));
  let total = 0;
  for (const list of lists) {
    const seen = {};
    for (const f of list) {
      const t = typeOf(f);
      if (!(t in dwell)) continue;
      dwell[t] += f.dur;
      total += f.dur;
      if (!(t in seen)) seen[t] = f.start;
    }
    for (const t of Object.keys(seen)) firsts[t].push(seen[t]);
  }
  const predFirst = {};
  for (const f of predicted?.fixations || []) if (!(f.type in predFirst)) predFirst[f.type] = f.start;
  const rows = types.map((t) => ({
    type: t,
    label: TYPE_LABEL[t],
    dwellShare: total ? dwell[t] / total : 0,
    firstMs: firsts[t].length ? Math.round(medianOf(firsts[t])) : null,
    seenBy: firsts[t].length,
    predictedFirstMs: t in predFirst ? Math.round(predFirst[t]) : null,
  }));
  const order = (key) =>
    rows
      .filter((r) => r[key] !== null)
      .sort((a, b) => a[key] - b[key])
      .map((r) => r.type);
  const measuredOrder = order("firstMs");
  const predictedOrder = order("predictedFirstMs");
  return {
    rows,
    measuredOrder,
    predictedOrder,
    sameFirst: Boolean(measuredOrder.length && measuredOrder[0] === predictedOrder[0]),
    recordings: lists.length,
  };
}

// A single recording as a path the gaze player can replay, in the predicted path's shape.
export function measuredPath(fixations, { regions, cta, aspect }) {
  const out = fixations.map((f, i) => {
    const prev = fixations[i - 1];
    return {
      i,
      x: f.u,
      y: f.v,
      start: f.start,
      saccade: prev ? Math.max(0, f.start - prev.end) : 0,
      dur: f.dur,
      end: f.end,
      value: 1,
      type: regionAt(regions, cta, f.u, f.v, aspect),
      zone: zone(f.u, f.v),
    };
  });
  return {
    fixations: out,
    duration: out.length ? out[out.length - 1].end : 0,
    ctaHit: out.find((f) => f.type === "cta") || null,
  };
}

// Scores one or more recordings of the same design against the prediction and the centre baseline.
// Each recording counts equally in the combined map, however many fixations it has.
export function scoreRecordings(recordings, { saliency, regions, cta, predicted }) {
  const { map, w, h } = saliency;
  const aspect = w / h;
  const density = new Float32Array(w * h);
  for (const r of recordings) {
    const d = fixationDensity(r.fixations, w, h, r.sigma);
    for (let i = 0; i < d.length; i++) density[i] += d[i] / recordings.length;
  }
  const measured = normalizeMax(density);
  const fixations = recordings.flatMap((r) => r.fixations);
  const centre = centreMap(w, h);
  const unisal = { cc: cc(map, measured), nss: nss(map, w, h, fixations) };
  const baseline = { cc: cc(centre, measured), nss: nss(centre, w, h, fixations) };
  return {
    measured: { map: measured, w, h, method: "measured gaze" },
    fixations: fixations.length,
    unisal,
    centre: baseline,
    beatsCentre: { cc: unisal.cc > baseline.cc, nss: unisal.nss > baseline.nss },
    regions: regionStats(
      recordings.map((r) => r.fixations),
      { regions, cta, aspect, predicted }
    ),
    path: recordings.length === 1 ? measuredPath(recordings[0].fixations, { regions, cta, aspect }) : null,
  };
}
