import { describe, expect, it } from "vitest";
import { computeScanpath } from "../lib/scanpath";
import { saliency } from "./fixtures";

const map = () =>
  saliency(64, 40, [
    [0.2, 0.3, 1],
    [0.7, 0.6, 0.8],
    [0.5, 0.8, 0.5],
  ]);

describe("predicted scanpath", () => {
  it("lands the first fixation on the most salient spot", () => {
    const [first] = computeScanpath(map()).fixations;
    expect(first.x).toBeCloseTo(0.2, 1);
    expect(first.y).toBeCloseTo(0.3, 1);
  });

  it("holds a central fixation before the first saccade", () => {
    const [first] = computeScanpath(map()).fixations;
    expect(first.saccade).toBeGreaterThan(0);
    expect(first.start).toBeGreaterThanOrEqual(250 + first.saccade);
  });

  it("moves on after each fixation (inhibition of return)", () => {
    const { fixations } = computeScanpath(map());
    for (let i = 1; i < fixations.length; i++) {
      const a = fixations[i - 1],
        b = fixations[i];
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.01);
    }
  });

  it("visits the strong targets in order of salience", () => {
    const [a, b, c] = computeScanpath(map()).fixations;
    expect([a, b, c].map((f) => Math.round(f.y * 10) / 10)).toEqual([0.3, 0.6, 0.8]);
  });

  it("stays inside the three second window with ordered, non-overlapping fixations", () => {
    const { fixations, duration } = computeScanpath(map());
    expect(duration).toBeLessThanOrEqual(3000);
    for (let i = 1; i < fixations.length; i++) expect(fixations[i].start).toBeGreaterThanOrEqual(fixations[i - 1].end);
  });

  it("flags when and where the CTA is first seen", () => {
    const cta = { box: { x: 0.65, y: 0.55, w: 0.1, h: 0.1 } };
    const { ctaHit } = computeScanpath(map(), { cta });
    expect(ctaHit).not.toBeNull();
    expect(ctaHit.i).toBe(1);
  });

  it("counts a fixation just above the button as a CTA hit, with the same margin on both axes", () => {
    // A 2:1 map with its peak 0.008 image widths above the button (0.016 of the height).
    const map = saliency(64, 32, [[0.3, 0.6, 1]]);
    const cta = { box: { x: 0.23, y: 0.616, w: 0.1, h: 0.04 } };
    const { ctaHit } = computeScanpath(map, { cta });
    expect(ctaHit).not.toBeNull();
    expect(ctaHit.i).toBe(0);
  });

  it("is deterministic and handles an empty map", () => {
    expect(computeScanpath(map())).toEqual(computeScanpath(map()));
    expect(computeScanpath({ w: 8, h: 8, map: new Float32Array(64) })).toEqual({
      fixations: [],
      duration: 0,
      ctaHit: null,
    });
  });
});

describe("attention measures", () => {
  it("gives a box on a flat map a fixation share equal to its area", async () => {
    const { massInBox, rankOfBox } = await import("../lib/saliency");
    const w = 100,
      h = 50;
    const sal = { map: new Float32Array(w * h).fill(1), w, h };
    const box = { x: 0.1, y: 0.2, w: 0.2, h: 0.4 };
    expect(massInBox(sal, box)).toBeCloseTo(0.08, 5);
    expect(rankOfBox(sal, box)).toBe(0);
  });

  it("ranks a box on the hot spot above the rest of the page", async () => {
    const { massInBox, rankOfBox } = await import("../lib/saliency");
    const w = 100,
      h = 50;
    const map = new Float32Array(w * h).fill(0.01);
    for (let y = 10; y < 20; y++) for (let x = 10; x < 30; x++) map[y * w + x] = 1;
    const sal = { map, w, h };
    const box = { x: 0.1, y: 0.2, w: 0.2, h: 0.2 };
    expect(massInBox(sal, box)).toBeGreaterThan(0.8);
    expect(rankOfBox(sal, box)).toBeGreaterThan(0.95);
  });

  it("reports one kind of element per moment in the timeline", async () => {
    const { traceAt } = await import("../lib/scanpath");
    const path = { fixations: [{ start: 300, saccade: 50, end: 600, type: "cta" }] };
    expect(traceAt(path, 260)).toEqual({ saccade: 1, detail: 0, imagery: 0, empty: 0, cta: 0 });
    expect(traceAt(path, 400)).toEqual({ saccade: 0, detail: 0, imagery: 0, empty: 0, cta: 1 });
    expect(Object.values(traceAt(path, 900)).every((v) => v === 0)).toBe(true);
  });
});
