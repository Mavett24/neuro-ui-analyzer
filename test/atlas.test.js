import { describe, expect, it } from "vitest";
import { describePoint, labelAt, nearestCortical } from "../lib/atlas";

// A 1 mm atlas, 20 voxels a side, origin at 0 mm: fusiform (56) in the top half, cerebellum
// lobule VI (100) in the bottom half, so the border runs at z = 10 mm.
function atlas() {
  const n = 20;
  const data = new Uint8Array(n * n * n);
  for (let z = 0; z < n; z++) for (let i = 0; i < n * n; i++) data[z * n * n + i] = z >= 10 ? 56 : 100;
  return { data, dims: [n, n, n], origin: [0, 0, 0], step: 1 };
}

describe("atlas lookup", () => {
  it("reads the label at a point", () => {
    expect(labelAt(atlas(), [5, 5, 15])).toBe(56);
    expect(labelAt(atlas(), [5, 5, 5])).toBe(100);
    expect(labelAt(atlas(), [50, 5, 5])).toBe(0);
  });

  it("finds the nearest cortex within one map voxel (4 mm), and nothing further away", () => {
    expect(nearestCortical(atlas(), [5, 5, 7])).toBe(56);
    expect(nearestCortical(atlas(), [5, 5, 2])).toBe(0);
  });

  it("names an active point on the border after the cortex, and leaves inactive points alone", () => {
    expect(describePoint(atlas(), [5, 5, 8], true).name).toBe("Fusiform gyrus / cerebellum border");
    expect(describePoint(atlas(), [5, 5, 8], false).name).toMatch(/^Cerebellum/);
    expect(describePoint(atlas(), [5, 5, 1], true).name).toMatch(/^Cerebellum/);
  });
});
