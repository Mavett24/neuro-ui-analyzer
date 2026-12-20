import { describe, expect, it } from "vitest";
import { choleskySolve, fitRidge, predictRidge } from "../lib/webcam/ridge";
import {
  CALIBRATION_ORDER,
  CALIBRATION_POINTS,
  VALIDATION_POINTS,
  cleanSamples,
  expand,
  featureNames,
  fitGazeModel,
  lodoError,
  predictGaze,
  modelFromSession,
} from "../lib/webcam/calibration";
import { angleBetween, cmPerPx, pxPerDegree, viewingDistance } from "../lib/webcam/geometry";
import { driftCheck, gateSummary, median, quickCheck, validationStats } from "../lib/webcam/validation";
import { EYES, eyeFeatures, frameSample, framingJump, meanLuma, poseFromMatrix } from "../lib/webcam/features";
import { allClear, qualityChecks } from "../lib/webcam/quality";
import { FpsMeter, OneEuro } from "../lib/webcam/filters";
import { browserSupport, cameraError } from "../lib/webcam/camera";

// Deterministic noise (LCG), so every run sees the same data.
function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32 - 0.5;
  };
}

const W = 1920,
  H = 1080;
// 15.6" 16:9 panel at 1920 x 1080 CSS px, viewer at 60 cm.
const geo = { cmPerPx: cmPerPx(15.6, W, H), distanceCm: 60, widthPx: W, heightPx: H };

// A synthetic viewer: iris offsets move linearly with the target, plus a little curvature on x,
// head pose and lids barely move, and every feature gets small noise.
function viewer(target, n, rand, { noise = 0.002 } = {}) {
  const nx = target.x / W - 0.5,
    ny = target.y / H - 0.5;
  return Array.from({ length: n }, (_, i) => ({
    t: i * 33,
    face: true,
    rU: 0.5 + 0.12 * nx + 0.03 * nx * nx + noise * rand(),
    lU: 0.5 + 0.12 * nx + 0.03 * nx * nx + noise * rand(),
    rV: 0.02 + 0.06 * ny + noise * rand(),
    lV: 0.02 + 0.06 * ny + noise * rand(),
    rOpen: 0.3 - 0.05 * ny + noise * rand(),
    lOpen: 0.3 - 0.05 * ny + noise * rand(),
    yaw: 2 + 0.5 * rand(),
    pitch: -3 + 0.5 * rand(),
    roll: 0.2 * rand(),
    scale: 0.2 + 0.001 * rand(),
    distCm: 58,
    eyeBlinkLeft: 0.05,
    eyeBlinkRight: 0.05,
    eyeLookUpLeft: 0.2,
    eyeLookUpRight: 0.2,
    eyeLookDownLeft: 0.2,
    eyeLookDownRight: 0.2,
    eyeLookInLeft: 0.2,
    eyeLookInRight: 0.2,
    eyeLookOutLeft: 0.2,
    eyeLookOutRight: 0.2,
  }));
}

const calibrationDots = (rand, opts) =>
  CALIBRATION_POINTS.map((p) => {
    const target = { x: p.x * W, y: p.y * H };
    return { target, samples: viewer(target, 30, rand, opts) };
  });

describe("ridge regression", () => {
  it("solves a positive-definite system", () => {
    const x = choleskySolve(
      [
        [4, 2],
        [2, 3],
      ],
      [10, 8]
    );
    expect(x[0]).toBeCloseTo(1.75, 10);
    expect(x[1]).toBeCloseTo(1.5, 10);
  });

  it("recovers a linear function with a tiny penalty", () => {
    const X = [],
      y = [];
    for (let i = 0; i < 50; i++) {
      const a = i / 10,
        b = Math.sin(i);
      X.push([a, b]);
      y.push(3 * a - 2 * b + 5);
    }
    const m = fitRidge(X, y, 1e-9);
    expect(predictRidge(m, [2, 0.5])).toBeCloseTo(3 * 2 - 2 * 0.5 + 5, 4);
  });

  it("shrinks towards the mean as the penalty grows", () => {
    const X = [[0], [1], [2], [3]],
      y = [0, 1, 2, 3];
    const loose = fitRidge(X, y, 1e-6),
      tight = fitRidge(X, y, 10);
    expect(Math.abs(predictRidge(tight, [3]) - 1.5)).toBeLessThan(Math.abs(predictRidge(loose, [3]) - 1.5));
  });

  it("ignores a feature with no spread instead of failing", () => {
    const m = fitRidge(
      [
        [1, 7],
        [2, 7],
        [3, 7],
      ],
      [2, 4, 6],
      1e-9
    );
    expect(predictRidge(m, [4, 7])).toBeCloseTo(8, 4);
  });
});

describe("calibration", () => {
  it("lays out 13 calibration dots reaching the edges and 5 new validation dots", () => {
    expect(CALIBRATION_POINTS).toHaveLength(13);
    expect([...CALIBRATION_ORDER].sort((a, b) => a - b)).toEqual([...Array(13).keys()]);
    const xs = CALIBRATION_POINTS.map((p) => p.x);
    expect(Math.min(...xs)).toBeLessThanOrEqual(0.05);
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(0.95);
    expect(VALIDATION_POINTS).toHaveLength(5);
    for (const v of VALIDATION_POINTS)
      expect(CALIBRATION_POINTS.some((c) => Math.hypot(c.x - v.x, c.y - v.y) < 0.05)).toBe(false);
  });

  it("builds second-order terms on the iris offsets only", () => {
    const names = featureNames("quad");
    expect(names).toContain("rU*lV");
    expect(names.some((n) => n.includes("yaw*"))).toBe(false);
    const s = { rU: 2, rV: 3, lU: 5, lV: 7, rOpen: 1, lOpen: 1, yaw: 0, pitch: 0, roll: 0, scale: 1 };
    const f = expand(s, "quad");
    expect(f).toHaveLength(names.length);
    expect(f[names.indexOf("rU*lV")]).toBe(14);
    expect(expand({ ...s, yaw: null }, "linear")).toBeNull();
  });

  it("drops frames without a face, blinks and outliers", () => {
    const rand = rng(3);
    const samples = viewer({ x: 960, y: 540 }, 30, rand);
    samples[3] = { t: 99, face: false };
    samples[5] = { ...samples[5], eyeBlinkLeft: 0.9 };
    samples[7] = { ...samples[7], rOpen: 0.05, lOpen: 0.05 };
    samples[9] = { ...samples[9], rU: 0.9 };
    const { kept, dropped } = cleanSamples(samples);
    expect(dropped).toEqual({ noFace: 1, blink: 2, outlier: 1 });
    expect(kept).toHaveLength(26);
  });

  it("can keep outliers (validation) while still dropping blinks", () => {
    const samples = viewer({ x: 960, y: 540 }, 30, rng(4));
    samples[9] = { ...samples[9], rU: 0.9 };
    samples[5] = { ...samples[5], eyeBlinkRight: 0.9 };
    expect(cleanSamples(samples, { k: Infinity }).kept).toHaveLength(29);
  });

  it("fits a model whose held-out error is small on a clean synthetic viewer", () => {
    const gm = fitGazeModel(calibrationDots(rng(7)));
    const cv = gm.cvPerDotPx.map((c) => c.errPx);
    expect(Math.max(...cv)).toBeLessThan(60);
    // The x curvature needs the quadratic iris terms.
    expect(gm.x.set.startsWith("quad")).toBe(true);
    const target = { x: 0.35 * W, y: 0.75 * H };
    const preds = viewer(target, 20, rng(11)).map((s) => predictGaze(gm, s));
    const m = { x: median(preds.map((p) => p.x)), y: median(preds.map((p) => p.y)) };
    expect(angleBetween(m, target, geo)).toBeLessThan(1.5);
  });

  it("is deterministic: same data, same model", () => {
    const a = fitGazeModel(calibrationDots(rng(5)));
    const b = fitGazeModel(calibrationDots(rng(5)));
    expect(a.x.model.coef).toEqual(b.x.model.coef);
    expect(a.y.lambda).toBe(b.y.lambda);
  });

  it("reports a worse held-out error when the data is noisier", () => {
    const clean = lodoError(calibrationDots(rng(2)), "linear", 0.01, "y");
    const noisy = lodoError(calibrationDots(rng(2), { noise: 0.03 }), "linear", 0.01, "y");
    expect(noisy).toBeGreaterThan(clean);
  });

  it("refuses to fit with too few dots", () => {
    expect(() => fitGazeModel(calibrationDots(rng(1)).slice(0, 4))).toThrow(/at least 6/);
  });

  it("applies a drift offset to predictions", () => {
    const gm = fitGazeModel(calibrationDots(rng(9)));
    const s = viewer({ x: 960, y: 540 }, 1, rng(9))[0];
    const a = predictGaze(gm, s),
      b = predictGaze(gm, s, { x: 10, y: -5 });
    expect(b.x - a.x).toBeCloseTo(10, 9);
    expect(b.y - a.y).toBeCloseTo(-5, 9);
  });
});

describe("screen geometry", () => {
  it("converts CSS pixels to centimetres from the diagonal", () => {
    // 15.6" at 16:9 is 34.5 x 19.4 cm.
    expect(cmPerPx(15.6, 1920, 1080) * 1920).toBeCloseTo(34.53, 1);
  });

  it("gives the same physical size whatever the display scaling", () => {
    // A 4K panel at 250% scaling reports 1536 x 864 CSS px; at 100% it would be 3840 x 2160.
    expect(cmPerPx(15.6, 1536, 864) * 1536).toBeCloseTo(cmPerPx(15.6, 3840, 2160) * 3840, 6);
  });

  it("measures visual angle from the eye", () => {
    const c = { x: W / 2, y: H / 2 };
    expect(angleBetween(c, c, geo)).toBe(0);
    const ppd = pxPerDegree(geo);
    expect(angleBetween(c, { x: c.x + ppd, y: c.y }, geo)).toBeCloseTo(1, 2);
    // The same pixel offset spans a smaller angle away from the centre.
    expect(angleBetween({ x: 0, y: c.y }, { x: ppd, y: c.y }, geo)).toBeLessThan(1);
  });

  it("prefers a measured distance, then the camera estimate, then 60 cm", () => {
    expect(viewingDistance({ measuredCm: 55, estimatedCm: 70 })).toEqual({ cm: 55, method: "measured" });
    expect(viewingDistance({ estimatedCm: 70 })).toEqual({ cm: 70, method: "camera estimate" });
    expect(viewingDistance({ estimatedCm: 5 })).toEqual({ cm: 60, method: "default" });
  });
});

describe("validation, drift and gate", () => {
  const dots = VALIDATION_POINTS.map((p) => ({ target: { x: p.x * W, y: p.y * H } }));

  it("scores perfect gaze as zero error and still reports the centre baseline", () => {
    const v = validationStats(
      dots.map((d) => ({ ...d, gaze: [d.target, d.target, d.target] })),
      geo
    );
    expect(v.accuracyDeg).toBeCloseTo(0, 6);
    expect(v.precisionDeg).toBeCloseTo(0, 6);
    expect(v.centerBaselineDeg).toBeGreaterThan(3);
    expect(v.beatsBaseline).toBe(true);
  });

  it("separates accuracy (offset) from precision (spread)", () => {
    const ppd = pxPerDegree(geo);
    const shifted = validationStats(
      dots.map((d) => ({ ...d, gaze: Array(5).fill({ x: d.target.x + 2 * ppd, y: d.target.y }) })),
      geo
    );
    expect(shifted.accuracyDeg).toBeGreaterThan(1.6);
    expect(shifted.precisionDeg).toBeCloseTo(0, 6);
    const jitter = validationStats(
      dots.map((d) => ({
        ...d,
        gaze: [-1, 1, -1, 1].map((s) => ({ x: d.target.x + s * ppd, y: d.target.y })),
      })),
      geo
    );
    expect(jitter.accuracyDeg).toBeCloseTo(0, 1);
    expect(jitter.precisionDeg).toBeGreaterThan(1.5);
  });

  it("flags a model that does no better than guessing the centre", () => {
    const v = validationStats(
      dots.map((d) => ({
        ...d,
        gaze: [
          { x: W / 2, y: H / 2 },
          { x: W / 2, y: H / 2 },
        ],
      })),
      geo
    );
    expect(v.beatsBaseline).toBe(false);
  });

  it("corrects a small drift and asks to recalibrate after a large one", () => {
    const c = { x: W / 2, y: H / 2 };
    const ppd = pxPerDegree(geo);
    const near = Array(20).fill({ x: c.x + ppd, y: c.y });
    const small = driftCheck(c, near, geo, { validationAccuracyDeg: 2 });
    expect(small.action).toBe("correct");
    expect(small.offset.x).toBeCloseTo(-ppd, 6);
    const far = Array(20).fill({ x: c.x + 6 * ppd, y: c.y });
    expect(driftCheck(c, far, geo, { validationAccuracyDeg: 2 }).action).toBe("recalibrate");
    expect(driftCheck(c, near.slice(0, 3), geo).action).toBe("retry");
  });

  it("applies the gate thresholds to the median without glasses", () => {
    const s = (deg, glasses = false) => ({ glasses, device: { label: "Legion 5" }, validation: { accuracyDeg: deg } });
    expect(gateSummary([s(4), s(4), s(4), s(4)]).verdict).toBe("incomplete");
    expect(gateSummary([s(3), s(4), s(4.4), s(9), s(9)]).verdict).toBe("go");
    expect(gateSummary([s(5), s(5), s(5.5), s(4), s(9)]).verdict).toBe("improve");
    expect(gateSummary([s(7), s(7), s(7), s(4), s(9)]).verdict).toBe("below");
    const g = gateSummary([s(4), s(4), s(4), s(4), s(4), s(4.8, true), s(5.2, true)]);
    expect(g.diffDeg).toBeCloseTo(1, 6);
    expect(g.glassesWithinTarget).toBe(true);
  });

  it("warns when sessions come from different screens", () => {
    const g = gateSummary([
      { device: { label: "Legion 5" }, validation: { accuracyDeg: 4 } },
      { device: { label: "Daily laptop" }, validation: { accuracyDeg: 4 } },
    ]);
    expect(g.mixedScreens).toBe(true);
  });
});

// Builds a 478-point landmark array with the eye points placed for a given iris position.
function face({ iris = [0.5, 0], open = 0.3 } = {}) {
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const place = (eye, cx) => {
    const [a, b] = eye.corners;
    const left = cx - 0.05,
      right = cx + 0.05; // eye width 0.1 of the frame
    // Corner order differs between eyes in MediaPipe; the features must not care.
    lm[a] = { x: eye === EYES.r ? left : right, y: 0.5, z: 0 };
    lm[b] = { x: eye === EYES.r ? right : left, y: 0.5, z: 0 };
    eye.upper.forEach((i, k) => (lm[i] = { x: left + 0.025 * (k + 1), y: 0.5 - (open * 0.1 * 16) / 9 / 2, z: 0 }));
    eye.lower.forEach((i, k) => (lm[i] = { x: left + 0.025 * (k + 1), y: 0.5 + (open * 0.1 * 16) / 9 / 2, z: 0 }));
    lm[eye.iris] = { x: left + iris[0] * 0.1, y: 0.5 + (iris[1] * 0.1 * 16) / 9, z: 0 };
  };
  place(EYES.r, 0.4);
  place(EYES.l, 0.6);
  return lm;
}

describe("face features", () => {
  it("measures the iris position in eye widths, the same way for both eyes", () => {
    const lm = face({ iris: [0.7, 0.1] });
    for (const eye of [EYES.r, EYES.l]) {
      const e = eyeFeatures(lm, 1280, 720, eye);
      expect(e.u).toBeCloseTo(0.7, 6);
      expect(e.v).toBeCloseTo(0.1, 6);
    }
  });

  it("measures lid openness relative to eye width", () => {
    expect(eyeFeatures(face({ open: 0.3 }), 1280, 720, EYES.r).open).toBeCloseTo(0.3, 6);
    expect(eyeFeatures(face({ open: 0.1 }), 1280, 720, EYES.l).open).toBeCloseTo(0.1, 6);
  });

  it("recovers head angles from the transform, column- or row-major", () => {
    const r = (d) => (d * Math.PI) / 180;
    const [p, y, z] = [r(10), r(-20), r(5)];
    const Rx = [
      [1, 0, 0],
      [0, Math.cos(p), -Math.sin(p)],
      [0, Math.sin(p), Math.cos(p)],
    ];
    const Ry = [
      [Math.cos(y), 0, Math.sin(y)],
      [0, 1, 0],
      [-Math.sin(y), 0, Math.cos(y)],
    ];
    const Rz = [
      [Math.cos(z), -Math.sin(z), 0],
      [Math.sin(z), Math.cos(z), 0],
      [0, 0, 1],
    ];
    const mul = (A, B) => A.map((row) => B[0].map((_, j) => row.reduce((s, v, k) => s + v * B[k][j], 0)));
    const R = mul(Rz, mul(Ry, Rx));
    const t = [1, -2, -58];
    const M = [
      [...R[0], t[0]],
      [...R[1], t[1]],
      [...R[2], t[2]],
      [0, 0, 0, 1],
    ];
    const colMajor = [0, 1, 2, 3].flatMap((c) => M.map((row) => row[c]));
    const rowMajor = M.flat();
    for (const data of [colMajor, rowMajor]) {
      const pose = poseFromMatrix(data);
      expect(pose.pitch).toBeCloseTo(10, 6);
      expect(pose.yaw).toBeCloseTo(-20, 6);
      expect(pose.roll).toBeCloseTo(5, 6);
      expect(pose.distanceCm).toBeCloseTo(58, 6);
    }
  });

  it("builds a flat sample, and a no-face sample when there is no face", () => {
    const s = frameSample({
      t: 12.34,
      landmarks: face({ iris: [0.6, 0] }),
      blendshapes: [{ categoryName: "eyeBlinkLeft", score: 0.2 }],
      matrix: null,
      width: 1280,
      height: 720,
    });
    expect(s.face).toBe(true);
    expect(s.rU).toBeCloseTo(0.6, 5);
    expect(s.eyeBlinkLeft).toBe(0.2);
    expect(s.eyeBlinkRight).toBeNull();
    expect(frameSample({ t: 1, landmarks: null, width: 1, height: 1 })).toEqual({ t: 1, face: false });
  });

  it("flags a sudden zoom but not a normal head movement", () => {
    const a = { face: true, t: 0, scale: 0.2 };
    expect(framingJump(a, { face: true, t: 33, scale: 0.25 })).toBe(true);
    expect(framingJump(a, { face: true, t: 33, scale: 0.205 })).toBe(false);
    expect(framingJump(a, { face: true, t: 900, scale: 0.25 })).toBe(false);
  });

  it("averages luma inside a box", () => {
    const w = 4,
      h = 2;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) rgba.set(i % w < 2 ? [255, 255, 255, 255] : [0, 0, 0, 255], i * 4);
    expect(meanLuma(rgba, w, h)).toBeCloseTo(127.5, 6);
    expect(meanLuma(rgba, w, h, { x: 0, y: 0, w: 2, h: 2 })).toBeCloseTo(255, 6);
  });
});

describe("quality checks", () => {
  const good = { face: true, yaw: 3, pitch: -5, distCm: 60, faceW: 0.2 };
  it("passes a frontal, well-lit face at 30 fps", () => {
    const c = qualityChecks({ sample: good, luma: 140, fps: 30 });
    expect(c.every((x) => x.status === "pass")).toBe(true);
    expect(allClear(c)).toBe(true);
  });

  it("passes from 15 fps, warns between 10 and 15 and fails below 10", () => {
    const fps = (v) => qualityChecks({ sample: good, luma: 140, fps: v }).find((x) => x.id === "fps").status;
    expect(fps(16.7)).toBe("pass");
    expect(fps(12)).toBe("warn");
    expect(fps(9)).toBe("fail");
  });

  it("fails without a face, or when turned away", () => {
    expect(allClear(qualityChecks({ sample: { face: false }, luma: 140, fps: 30 }))).toBe(false);
    expect(allClear(qualityChecks({ sample: { ...good, yaw: 40 }, luma: 140, fps: 30 }))).toBe(false);
  });
});

describe("filters and browser support", () => {
  it("smooths jitter and still settles on a new value", () => {
    const f = new OneEuro();
    let out = 0;
    for (let i = 0; i < 300; i++) out = f.filter(i % 2 ? 105 : 95, i * 33);
    expect(Math.abs(out - 100)).toBeLessThan(5);
    for (let i = 300; i < 400; i++) out = f.filter(500, i * 33);
    expect(out).toBeCloseTo(500, 0);
  });

  it("measures frame rate", () => {
    const m = new FpsMeter();
    for (let i = 0; i <= 60; i++) m.tick(i * 33.3);
    expect(m.fps).toBeCloseTo(30, 0);
  });

  it("supports Chrome and Edge and gives others a notice", () => {
    const chrome =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36";
    expect(browserSupport(chrome)).toEqual({ ok: true, name: "Chrome" });
    expect(browserSupport(chrome + " Edg/143.0").name).toBe("Edge");
    expect(browserSupport("Mozilla/5.0 (Windows NT 10.0; rv:146.0) Gecko/20100101 Firefox/146.0").ok).toBe(false);
  });
});

describe("camera errors", () => {
  it("names the cause and keeps the browser's own error", () => {
    const none = cameraError({ name: "NotFoundError", message: "Requested device not found" });
    expect(none.code).toBe("none");
    expect(none.message).toContain("NotFoundError, Requested device not found");
    expect(cameraError({ name: "NotReadableError" }).code).toBe("in-use");
    expect(cameraError({ name: "NotAllowedError" }).code).toBe("denied");
  });
});

describe("reusing a saved calibration", () => {
  it("rebuilds a model that predicts exactly like the original", () => {
    const dots = calibrationDots(rng(11));
    const gm = fitGazeModel(dots);
    const summary = (a) => ({
      set: a.set,
      lambda: a.lambda,
      coef: a.model.coef,
      intercept: a.model.intercept,
      mean: a.model.mean,
      sd: a.model.sd,
    });
    const rebuilt = modelFromSession(
      JSON.parse(JSON.stringify({ calibration: { model: { x: summary(gm.x), y: summary(gm.y) } } }))
    );
    const s = dots[3].samples[0];
    const a = predictGaze(gm, s),
      b = predictGaze(rebuilt, s);
    expect(b.x).toBeCloseTo(a.x, 9);
    expect(b.y).toBeCloseTo(a.y, 9);
    expect(modelFromSession({})).toBeNull();
  });
});

describe("quick check before a design test", () => {
  const geo = { cmPerPx: 0.0225, distanceCm: 55, widthPx: 1536, heightPx: 864 };
  const targets = [
    { x: 307, y: 259 },
    { x: 1229, y: 259 },
    { x: 768, y: 173 },
    { x: 538, y: 648 },
    { x: 998, y: 605 },
  ];
  const r = rng(3);
  const around = (p, dx, dy, spread = 10) =>
    Array.from({ length: 20 }, () => ({ x: p.x + dx + r() * spread, y: p.y + dy + r() * spread }));
  it("corrects a shift of the whole picture, even a large one", () => {
    const c = quickCheck(
      targets.map((t) => ({ target: t, gaze: around(t, 160, -90) })),
      geo
    );
    expect(c.action).toBe("correct");
    expect(c.uncorrectedDeg).toBeGreaterThan(4);
    expect(c.accuracyDeg).toBeLessThan(0.5);
    expect(c.offset.x).toBeCloseTo(-160, -1);
  });
  it("asks for a recalibration when the errors don't share one direction", () => {
    const scattered = [
      [300, 0],
      [-300, 0],
      [0, 280],
      [0, -280],
      [250, 250],
    ];
    const c = quickCheck(
      targets.map((t, i) => ({ target: t, gaze: around(t, ...scattered[i]) })),
      geo
    );
    expect(c.action).toBe("recalibrate");
  });
  it("retries when fewer than 4 dots have samples", () => {
    const c = quickCheck(
      targets.map((t, i) => ({ target: t, gaze: i < 3 ? around(t, 0, 0) : [] })),
      geo
    );
    expect(c.action).toBe("retry");
  });
});
