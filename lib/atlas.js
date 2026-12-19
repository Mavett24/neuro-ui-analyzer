// The AAL atlas as a plain lookup table, for naming the point under the crosshair.
// The activation maps are 4 mm and smoothed, so a hotspot can sit across a region border. The face and
// scene maps peak on the fusiform gyrus right next to the cerebellum, where a strict lookup would report
// "cerebellum". When an activated point falls in the cerebellum, the nearest cortical label within one
// map voxel (4 mm) is reported as a border instead.

import { REGIONS } from "./regions";

const CEREBELLUM_FIRST = 91; // AAL labels 91 to 116 are cerebellum and vermis
export const MAP_VOXEL_MM = 4;

export const isCerebellum = (label) => label >= CEREBELLUM_FIRST;

// atlas: { data: Uint8Array, dims: [nx, ny, nz], origin: [x0, y0, z0] mm, step: mm per voxel }
export function labelAt(atlas, mm) {
  const { data, dims, origin, step } = atlas;
  const i = Math.round((mm[0] - origin[0]) / step),
    j = Math.round((mm[1] - origin[1]) / step),
    k = Math.round((mm[2] - origin[2]) / step);
  if (i < 0 || j < 0 || k < 0 || i >= dims[0] || j >= dims[1] || k >= dims[2]) return 0;
  return data[(k * dims[1] + j) * dims[0] + i];
}

// Nearest non-cerebellar label within `radius` mm, or 0. Ties go to the first found, scanning
// outward in shells, so the result is deterministic.
export function nearestCortical(atlas, mm, radius = MAP_VOXEL_MM) {
  const r = Math.round(radius / atlas.step);
  for (let d = 1; d <= r; d++)
    for (let dz = -d; dz <= d; dz++)
      for (let dy = -d; dy <= d; dy++)
        for (let dx = -d; dx <= d; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== d) continue;
          if (dx * dx + dy * dy + dz * dz > r * r) continue;
          const s = atlas.step;
          const l = labelAt(atlas, [mm[0] + dx * s, mm[1] + dy * s, mm[2] + dz * s]);
          if (l && !isCerebellum(l)) return l;
        }
  return 0;
}

// The region to show for a point. `active` says whether the point is above the display threshold.
export function describePoint(atlas, mm, active) {
  const label = labelAt(atlas, mm);
  const region = REGIONS[label] || null;
  if (!region || !active || !isCerebellum(label)) return region;
  const near = REGIONS[nearestCortical(atlas, mm)];
  if (!near) return region;
  return {
    name: `${near.name} / cerebellum border`,
    side: near.side,
    about: `${near.about} The maps are ${MAP_VOXEL_MM} mm and smoothed, so activation on this border most likely comes from the ${near.name.split(" (")[0].toLowerCase()}, not the cerebellum.`,
  };
}

let cache;
// Loads public/brain/aal.nii.gz (uint8 NIfTI-1, axis-aligned sform) once.
export function loadAtlas() {
  if (!cache) {
    cache = fetch("/brain/aal.nii.gz")
      .then((r) => new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())
      .then(parseNifti)
      .catch((e) => {
        cache = null;
        throw e;
      });
  }
  return cache;
}

export function parseNifti(buf) {
  const v = new DataView(buf);
  const le = v.getInt32(0, true) === 348;
  const dims = [1, 2, 3].map((n) => v.getInt16(40 + n * 2, le));
  const offset = Math.round(v.getFloat32(108, le));
  const row = (o) => [0, 1, 2, 3].map((n) => v.getFloat32(o + n * 4, le));
  const [sx, sy, sz] = [row(280), row(296), row(312)];
  return {
    data: new Uint8Array(buf, offset, dims[0] * dims[1] * dims[2]),
    dims,
    origin: [sx[3], sy[3], sz[3]],
    step: sx[0],
  };
}
