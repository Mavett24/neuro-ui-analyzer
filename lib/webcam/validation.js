// Validation, drift check and the Phase 2 go/no-go gate. Pure.
//
// Accuracy is the offset between the mean gaze estimate on a dot and the dot itself; precision is
// the RMS of sample-to-sample angular distances (RMS-S2S), the usual eye-tracker definitions
// (Holmqvist et al., 2012). Both are reported in px and degrees of visual angle.
import { angleBetween } from "./geometry.js";

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
export const median = (arr) => {
  if (!arr.length) return NaN;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// dots: [{ target: {x, y}, gaze: [{x, y}, ...] }] in CSS px of the screen.
export function validationStats(dots, geo) {
  const center = { x: geo.widthPx / 2, y: geo.heightPx / 2 };
  const perDot = dots
    .filter((d) => d.gaze.length >= 2)
    .map((d) => {
      const m = { x: mean(d.gaze.map((g) => g.x)), y: mean(d.gaze.map((g) => g.y)) };
      let s2s = 0;
      for (let i = 1; i < d.gaze.length; i++) s2s += angleBetween(d.gaze[i - 1], d.gaze[i], geo) ** 2;
      return {
        target: d.target,
        mean: m,
        n: d.gaze.length,
        offsetPx: Math.hypot(m.x - d.target.x, m.y - d.target.y),
        offsetDeg: angleBetween(m, d.target, geo),
        precisionDeg: Math.sqrt(s2s / (d.gaze.length - 1)),
        centerDeg: angleBetween(center, d.target, geo),
      };
    });
  if (!perDot.length) return null;
  const accuracyDeg = mean(perDot.map((d) => d.offsetDeg));
  // Baseline: the error you'd get by always answering "the centre of the screen" on the same dots.
  const centerBaselineDeg = mean(perDot.map((d) => d.centerDeg));
  return {
    perDot,
    accuracyPx: mean(perDot.map((d) => d.offsetPx)),
    accuracyDeg,
    worstDeg: Math.max(...perDot.map((d) => d.offsetDeg)),
    precisionDeg: mean(perDot.map((d) => d.precisionDeg)),
    centerBaselineDeg,
    beatsBaseline: accuracyDeg < centerBaselineDeg,
  };
}

// One dot before every design. The offset between where the model puts the gaze and the dot is
// corrected as a constant shift if it is small; otherwise the user recalibrates. "Small" is relative
// to the session's own validation accuracy, since part of any single-dot offset is the model's
// normal error: correct up to 1.5 x that accuracy (and never less than 3 degrees).
export function driftCheck(target, gaze, geo, { validationAccuracyDeg = 2, minSamples = 10 } = {}) {
  if (gaze.length < minSamples) return { action: "retry", n: gaze.length };
  const m = { x: mean(gaze.map((g) => g.x)), y: mean(gaze.map((g) => g.y)) };
  const offsetDeg = angleBetween(m, target, geo);
  const limitDeg = Math.max(3, 1.5 * validationAccuracyDeg);
  return {
    action: offsetDeg <= limitDeg ? "correct" : "recalibrate",
    offset: { x: target.x - m.x, y: target.y - m.y },
    offsetDeg,
    limitDeg,
    n: gaze.length,
  };
}

// The gate: 5 sessions without glasses and 5 with, on the same laptop screen.
export const GATE = { go: 4.5, improve: 6, sessionsPerCondition: 5, glassesTargetDiff: 1 };

export function gateSummary(sessions, G = GATE) {
  const pick = (glasses) =>
    sessions.filter((s) => Boolean(s.glasses) === glasses && Number.isFinite(s.validation?.accuracyDeg));
  const stats = (list) => ({
    n: list.length,
    medianDeg: median(list.map((s) => s.validation.accuracyDeg)),
    centerBaselineDeg: median(list.map((s) => s.validation.centerBaselineDeg)),
  });
  const noGlasses = stats(pick(false));
  const glasses = stats(pick(true));
  let verdict = "incomplete";
  if (noGlasses.n >= G.sessionsPerCondition)
    verdict = noGlasses.medianDeg <= G.go ? "go" : noGlasses.medianDeg <= G.improve ? "improve" : "below";
  const diffDeg = glasses.n && noGlasses.n ? glasses.medianDeg - noGlasses.medianDeg : NaN;
  const screens = [...new Set(sessions.map((s) => s.device?.label).filter(Boolean))];
  return {
    noGlasses,
    glasses,
    diffDeg,
    glassesWithinTarget: Number.isFinite(diffDeg) ? diffDeg <= G.glassesTargetDiff : null,
    verdict,
    mixedScreens: screens.length > 1,
    screens,
  };
}

export const VERDICT_TEXT = {
  incomplete: "Not enough sessions yet: the gate needs 5 without glasses.",
  go: "Go: median accuracy without glasses is 4.5° or better. Phase 3 can start.",
  improve: "Improvement round: between 4.5° and 6°. One week at most, then measure again.",
  below: "Worse than 6°: run the improvement round; if it stays above 6°, scope Phase 3 down to quadrants.",
};
