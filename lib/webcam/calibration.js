// Calibration: dot layout, sample cleaning, and the gaze model (separate ridge regressions for screen
// x and y). The feature set and regularisation strength are chosen by leave-one-dot-out
// cross-validation: each dot is predicted by a model that never saw it, which is the honest
// estimate of how the model does on a new point. Pure and deterministic.
import { fitRidge, predictRidge } from "./ridge.js";

// 13 dots as fractions of the viewport: a 3 x 3 grid reaching 5% from the edges, plus the 4 points
// between them. Shown in a fixed scrambled order so the next dot can't be anticipated.
const M = 0.05;
const GRID = [M, 0.5, 1 - M];
const INNER = [0.275, 0.725];
export const CALIBRATION_POINTS = [
  ...GRID.flatMap((y) => GRID.map((x) => ({ x, y }))),
  ...INNER.flatMap((y) => INNER.map((x) => ({ x, y }))),
];
export const CALIBRATION_ORDER = [4, 0, 11, 8, 2, 9, 6, 12, 1, 7, 10, 5, 3];

// 5 validation dots, none of them a calibration position.
export const VALIDATION_POINTS = [
  { x: 0.2, y: 0.3 },
  { x: 0.8, y: 0.3 },
  { x: 0.5, y: 0.2 },
  { x: 0.35, y: 0.75 },
  { x: 0.65, y: 0.7 },
];

export const BASE = ["rU", "rV", "lU", "lV", "rOpen", "lOpen", "yaw", "pitch", "roll", "scale"];
const IRIS = ["rU", "rV", "lU", "lV"];
// Second-order terms only on the iris offsets: all pairs of the 10 base features would be 55 more
// coefficients for 13 calibration targets.
const QUAD = IRIS.flatMap((a, i) => IRIS.slice(i).map((b) => [a, b]));
const LOOK = ["eyeLookUpLeft", "eyeLookUpRight", "eyeLookDownLeft", "eyeLookDownRight"].concat([
  "eyeLookInLeft",
  "eyeLookInRight",
  "eyeLookOutLeft",
  "eyeLookOutRight",
]);

// Candidate feature sets, simplest first (ties go to the simpler one).
export const FEATURE_SETS = {
  linear: { linear: BASE, quad: [] },
  quad: { linear: BASE, quad: QUAD },
  look: { linear: [...BASE, ...LOOK], quad: [] },
  quadLook: { linear: [...BASE, ...LOOK], quad: QUAD },
};
export const LAMBDAS = [1e-4, 3e-4, 1e-3, 3e-3, 0.01, 0.03, 0.1, 0.3, 1];

export function featureNames(set) {
  const s = FEATURE_SETS[set];
  return [...s.linear, ...s.quad.map(([a, b]) => `${a}*${b}`)];
}

// Feature vector for one sample, or null if anything it needs is missing.
export function expand(sample, set) {
  const s = FEATURE_SETS[set];
  const out = [];
  for (const k of s.linear) {
    const v = sample[k];
    if (!Number.isFinite(v)) return null;
    out.push(v);
  }
  for (const [a, b] of s.quad) out.push(sample[a] * sample[b]);
  return out;
}

const median = (arr) => {
  if (!arr.length) return NaN;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Cleans one dot's samples: drops frames with no face, blinks (blink score over 0.45, or the eyes
// narrower than 60% of their median opening for this dot), and outliers more than 3.5 robust
// standard deviations (1.4826 x MAD) from the median on any iris or head-pose feature.
export const OUTLIER_KEYS = ["rU", "rV", "lU", "lV", "yaw", "pitch"];
export function cleanSamples(samples, { k = 3.5, blink = 0.45, openRatio = 0.6 } = {}) {
  const withFace = samples.filter((s) => s.face);
  const openMed = median(withFace.map((s) => (s.rOpen + s.lOpen) / 2));
  const awake = withFace.filter(
    (s) =>
      !((s.eyeBlinkLeft ?? 0) > blink || (s.eyeBlinkRight ?? 0) > blink) &&
      (s.rOpen + s.lOpen) / 2 >= openRatio * openMed
  );
  const bounds = OUTLIER_KEYS.map((key) => {
    const vals = awake.map((s) => s[key]);
    const med = median(vals);
    const mad = median(vals.map((v) => Math.abs(v - med))) * 1.4826;
    return [key, med, mad];
  });
  const kept = awake.filter((s) => bounds.every(([key, med, mad]) => !mad || Math.abs(s[key] - med) <= k * mad));
  return {
    kept,
    dropped: {
      noFace: samples.length - withFace.length,
      blink: withFace.length - awake.length,
      outlier: awake.length - kept.length,
    },
  };
}

// dots: [{ target: {x, y} in px, samples: [...] }] (already cleaned).
function rows(dots, set, skip = -1) {
  const X = [],
    tx = [],
    ty = [];
  dots.forEach((d, i) => {
    if (i === skip) return;
    for (const s of d.samples) {
      const f = expand(s, set);
      if (!f) continue;
      X.push(f);
      tx.push(d.target.x);
      ty.push(d.target.y);
    }
  });
  return { X, tx, ty };
}

function meanPrediction(model, dot, set) {
  let sum = 0,
    n = 0;
  for (const s of dot.samples) {
    const f = expand(s, set);
    if (!f) continue;
    sum += predictRidge(model, f);
    n++;
  }
  return n ? sum / n : NaN;
}

// Leave-one-dot-out error for one axis: RMS over dots of (mean prediction - target), in px.
export function lodoError(dots, set, lambda, axis) {
  let sq = 0,
    n = 0;
  for (let i = 0; i < dots.length; i++) {
    const { X, tx, ty } = rows(dots, set, i);
    if (X.length < 3) return Infinity;
    const model = fitRidge(X, axis === "x" ? tx : ty, lambda);
    const pred = meanPrediction(model, dots[i], set);
    if (!Number.isFinite(pred)) continue;
    sq += (pred - dots[i].target[axis]) ** 2;
    n++;
  }
  return n ? Math.sqrt(sq / n) : Infinity;
}

// Fits the gaze model. Picks the feature set and lambda per axis with the lowest leave-one-dot-out
// error, then refits on all dots. Also returns each dot's held-out 2D error with the chosen settings.
export function fitGazeModel(dots, { sets = Object.keys(FEATURE_SETS), lambdas = LAMBDAS } = {}) {
  const usable = dots.filter((d) => d.samples.length > 0);
  if (usable.length < 6) throw new Error(`Only ${usable.length} dots have usable samples; at least 6 are needed.`);
  const choose = (axis) => {
    let best = null;
    for (const set of sets)
      for (const lambda of lambdas) {
        const err = lodoError(usable, set, lambda, axis);
        if (!best || err < best.cvRmsPx - 1e-9) best = { set, lambda, cvRmsPx: err };
      }
    const { X, tx, ty } = rows(usable, best.set);
    return { ...best, features: featureNames(best.set), model: fitRidge(X, axis === "x" ? tx : ty, best.lambda) };
  };
  const x = choose("x"),
    y = choose("y");

  const cvPerDotPx = usable.map((d, i) => {
    const rx = rows(usable, x.set, i),
      ry = rows(usable, y.set, i);
    const mx = fitRidge(rx.X, rx.tx, x.lambda);
    const my = fitRidge(ry.X, ry.ty, y.lambda);
    const px = meanPrediction(mx, d, x.set),
      py = meanPrediction(my, d, y.set);
    return { target: d.target, pred: { x: px, y: py }, errPx: Math.hypot(px - d.target.x, py - d.target.y) };
  });
  return { x, y, cvPerDotPx, dots: usable.length, samples: usable.reduce((a, d) => a + d.samples.length, 0) };
}

export function predictGaze(gm, sample, offset = { x: 0, y: 0 }) {
  const fx = expand(sample, gm.x.set),
    fy = expand(sample, gm.y.set);
  if (!fx || !fy) return null;
  return { x: predictRidge(gm.x.model, fx) + offset.x, y: predictRidge(gm.y.model, fy) + offset.y };
}

// Rebuilds a usable gaze model from a saved session's model summary, so a recent calibration can be
// reused (Phase 3) without fitting again.
export function modelFromSession(session) {
  const m = session?.calibration?.model;
  if (!m?.x?.coef || !m?.y?.coef) return null;
  const axis = (a) => ({ set: a.set, model: { coef: a.coef, intercept: a.intercept, mean: a.mean, sd: a.sd } });
  return { x: axis(m.x), y: axis(m.y) };
}
