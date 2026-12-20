import { describe, expect, it } from "vitest";
import { calibrate } from "../lib/saliency";

describe("gaze map calibration", () => {
  it("turns a flat map into the UI viewing prior, which peaks in the upper left", () => {
    const w = 64,
      h = 40;
    const out = calibrate({ map: new Float32Array(w * h).fill(1), w, h });
    let best = 0;
    for (let i = 1; i < out.map.length; i++) if (out.map[i] > out.map[best]) best = i;
    const x = (best % w) / w,
      y = Math.floor(best / w) / h;
    // On UEyes, people start top left, as in reading, not at the centre of the screen.
    expect(x).toBeLessThan(0.5);
    expect(y).toBeLessThan(0.35);
    expect(out.map[w * h - 1]).toBeLessThan(0.1 * out.map[best]);
  });

  it("keeps a strong hot spot on top, but softens it", () => {
    const w = 64,
      h = 40;
    const map = new Float32Array(w * h).fill(0.01);
    map[20 * w + 32] = 1;
    const out = calibrate({ map, w, h, method: "test" });
    let best = 0;
    for (let i = 1; i < out.map.length; i++) if (out.map[i] > out.map[best]) best = i;
    expect(Math.abs((best % w) - 32)).toBeLessThanOrEqual(2);
    expect(out.map[20 * w + 40]).toBeGreaterThan(0.05); // blurred and flattened around it
    expect(out.method).toBe("test");
  });
});
