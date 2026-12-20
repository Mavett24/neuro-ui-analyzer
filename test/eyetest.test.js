import { describe, expect, it } from "vitest";
import {
  EYE_TEST,
  analyzeRecording,
  cc,
  centreMap,
  detectFixations,
  fitRect,
  fixationDensity,
  idtThresholdDeg,
  nss,
  regionStats,
  scoreRecordings,
  toImage,
} from "../lib/webcam/eyetest";
import { pxPerDegree } from "../lib/webcam/geometry";

// Deterministic noise.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
}

// 30 Hz samples dwelling on each point for `ms`, with +-noise px jitter.
function record(points, { ms = 400, hz = 30, noise = 6, seed = 1, t0 = 0 } = {}) {
  const r = rng(seed);
  const out = [];
  let t = t0;
  for (const p of points) {
    const end = t + ms;
    for (; t < end; t += 1000 / hz) out.push({ t, x: p.x + r() * noise, y: p.y + r() * noise });
  }
  return out;
}

const geo = { cmPerPx: 0.0225, distanceCm: 55, widthPx: 1536, heightPx: 864 };

describe("mapping the screen to the design", () => {
  it("fits the design whole and centred", () => {
    expect(fitRect(1920, 1080, 1536, 864)).toEqual({ x: 0, y: 0, w: 1536, h: 864 });
    const tall = fitRect(1000, 4000, 1536, 864);
    expect(tall.h).toBe(864);
    expect(tall.w).toBeCloseTo(216);
    expect(tall.x).toBeCloseTo((1536 - 216) / 2);
  });
  it("converts to image coordinates and drops points outside", () => {
    const rect = { x: 100, y: 0, w: 400, h: 200 };
    expect(toImage({ x: 300, y: 100 }, rect)).toEqual({ u: 0.5, v: 0.5 });
    expect(toImage({ x: 50, y: 100 }, rect)).toBeNull();
  });
});

describe("fixation detection (I-DT)", () => {
  it("finds one fixation per dwell", () => {
    const s = record([
      { x: 200, y: 200 },
      { x: 900, y: 300 },
      { x: 500, y: 700 },
    ]);
    const f = detectFixations(s, { dispersionPx: 60 });
    expect(f).toHaveLength(3);
    expect(f[1].x).toBeCloseTo(900, -1);
    expect(f[1].dur).toBeGreaterThanOrEqual(380);
  });
  it("ignores dwells shorter than 100 ms and splits at gaps", () => {
    const short = record([{ x: 200, y: 200 }], { ms: 60 });
    expect(detectFixations(short, { dispersionPx: 60 })).toHaveLength(0);
    const a = record([{ x: 300, y: 300 }], { ms: 300 });
    const b = record([{ x: 300, y: 300 }], { ms: 300, t0: 600, seed: 2 }); // 300 ms blink gap
    expect(detectFixations([...a, ...b], { dispersionPx: 60 })).toHaveLength(2);
  });
  it("sets the threshold from precision, between 2 and 5 degrees", () => {
    expect(idtThresholdDeg(0.4)).toBe(2);
    expect(idtThresholdDeg(1)).toBe(3);
    expect(idtThresholdDeg(2.12)).toBe(5);
  });
});

describe("one recording", () => {
  const rect = { x: 0, y: 0, w: 1536, h: 864 };
  const centre = { x: 768, y: 432 };
  const samples = record([centre, { x: 200, y: 150 }, { x: 1300, y: 700 }], { ms: 500 });
  const rec = analyzeRecording({ samples, rect, geo, accuracyDeg: 3, precisionDeg: 0.5, viewMs: 1500 });
  it("drops the fixation already on the centre cross at onset", () => {
    expect(rec.droppedOnCross).toBe(true);
    expect(rec.fixations).toHaveLength(2);
    expect(rec.fixations[0].u).toBeCloseTo(200 / 1536, 2);
  });
  it("blurs by the session's error in image units", () => {
    expect(rec.sigma.u).toBeCloseTo((3 * pxPerDegree(geo)) / 1536, 6);
    expect(rec.flags.lowAccuracy).toBe(false);
  });
  it("is deterministic", () => {
    const again = analyzeRecording({ samples, rect, geo, accuracyDeg: 3, precisionDeg: 0.5, viewMs: 1500 });
    expect(again).toEqual(rec);
  });
});

describe("map scores", () => {
  const w = 48,
    h = 27;
  it("density sums to 1", () => {
    const d = fixationDensity([{ u: 0.2, v: 0.3, dur: 200 }], w, h, { u: 0.05, v: 0.08 });
    expect(d.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 5);
  });
  it("CC is 1 for the same map and near 0 for unrelated ones", () => {
    const a = centreMap(w, h);
    expect(cc(a, a)).toBeCloseTo(1, 6);
    const r = rng(7);
    const noise = Float32Array.from({ length: w * h }, () => r());
    expect(Math.abs(cc(a, noise))).toBeLessThan(0.15);
  });
  it("NSS is high when fixations sit on the peak and negative off it", () => {
    const a = centreMap(w, h);
    expect(nss(a, w, h, [{ u: 0.5, v: 0.5 }])).toBeGreaterThan(1.5);
    expect(nss(a, w, h, [{ u: 0.02, v: 0.02 }])).toBeLessThan(0);
  });
});

describe("regions and scoring", () => {
  // Left half text or detail (0), right half imagery (2); a CTA box bottom left.
  const cols = 20,
    rows = 10;
  const regions = { cols, rows, kinds: Uint8Array.from({ length: cols * rows }, (_, i) => (i % cols < 10 ? 0 : 2)) };
  const cta = { box: { x: 0.05, y: 0.8, w: 0.15, h: 0.1 } };
  const predicted = {
    fixations: [
      { type: "imagery", start: 300 },
      { type: "detail", start: 700 },
    ],
  };
  const lists = [
    [
      { u: 0.8, v: 0.3, start: 250, end: 600, dur: 350 },
      { u: 0.3, v: 0.3, start: 650, end: 900, dur: 250 },
      { u: 0.1, v: 0.85, start: 950, end: 1200, dur: 250 },
    ],
  ];
  it("reports dwell, first look and order next to the prediction", () => {
    const r = regionStats(lists, { regions, cta, aspect: 2, predicted });
    expect(r.measuredOrder).toEqual(["imagery", "detail", "cta"]);
    expect(r.predictedOrder).toEqual(["imagery", "detail"]);
    expect(r.sameFirst).toBe(true);
    const img = r.rows.find((x) => x.type === "imagery");
    expect(img.dwellShare).toBeCloseTo(350 / 850, 6);
    expect(r.rows.find((x) => x.type === "cta").predictedFirstMs).toBeNull();
  });
  it("scores a prediction that matches the gaze above the centre baseline", () => {
    const w = 40,
      h = 20;
    // A "prediction" peaked where the fixations are.
    const map = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        map[y * w + x] = Math.exp(-(((x + 0.5) / w - 0.8) ** 2 + ((y + 0.5) / h - 0.3) ** 2) / 0.01);
    const rec = { fixations: lists[0], sigma: { u: 0.04, v: 0.08 } };
    const s = scoreRecordings([rec], { saliency: { map, w, h }, regions, cta, predicted });
    expect(s.unisal.nss).toBeGreaterThan(s.centre.nss);
    expect(s.path.fixations).toHaveLength(3);
    const twice = scoreRecordings([rec, rec], { saliency: { map, w, h }, regions, cta, predicted });
    expect(twice.unisal.cc).toBeCloseTo(s.unisal.cc, 6);
    expect(twice.path).toBeNull();
    expect(scoreRecordings([rec], { saliency: { map, w, h }, regions, cta, predicted })).toEqual(s);
  });
});

describe("eye test settings", () => {
  it("requires a calibration at least as good as the gate target", () => {
    expect(EYE_TEST.maxAccuracyDeg).toBe(4.5);
    expect(EYE_TEST.viewChoices).toContain(EYE_TEST.viewMs);
  });
});
