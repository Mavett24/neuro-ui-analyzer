// Screen geometry: CSS pixels to centimetres to degrees of visual angle.
//
// The user enters the screen diagonal once. Its CSS-pixel size comes from the browser, which already
// includes Windows display scaling, so cm per CSS pixel = diagonal / hypot(width, height) holds at
// any scaling (the aspect ratio of the panel is the same in physical and CSS pixels).
// The eye is assumed to sit straight in front of the screen centre at the viewing distance.

export const DEFAULT_DISTANCE_CM = 60;

export function cmPerPx(diagonalIn, widthPx, heightPx) {
  if (!(diagonalIn > 0) || !(widthPx > 0) || !(heightPx > 0)) throw new Error("Screen size is required");
  return (diagonalIn * 2.54) / Math.hypot(widthPx, heightPx);
}

// geo: { cmPerPx, distanceCm, widthPx, heightPx } (the screen, in CSS px).
// Angle in degrees between two screen points as seen from the eye.
export function angleBetween(a, b, geo) {
  const cx = geo.widthPx / 2,
    cy = geo.heightPx / 2;
  const v = (p) => [(p.x - cx) * geo.cmPerPx, (p.y - cy) * geo.cmPerPx, geo.distanceCm];
  const [p, q] = [v(a), v(b)];
  const dot = p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const cross = Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]);
  // atan2 stays exact for tiny angles, where acos of a dot product loses precision.
  return (Math.atan2(cross, dot) * 180) / Math.PI;
}

// Pixels spanned by one degree at the screen centre: used to size the fixation threshold and blur.
export function pxPerDegree(geo) {
  return (2 * geo.distanceCm * Math.tan(Math.PI / 360)) / geo.cmPerPx;
}

// Viewing distance used for the degree numbers: a measured value wins, then the camera estimate,
// then the 60 cm default. The method is stored with the session so the numbers can be audited.
export function viewingDistance({ measuredCm, estimatedCm } = {}) {
  if (measuredCm >= 25 && measuredCm <= 150) return { cm: measuredCm, method: "measured" };
  if (estimatedCm >= 25 && estimatedCm <= 150) return { cm: estimatedCm, method: "camera estimate" };
  return { cm: DEFAULT_DISTANCE_CM, method: "default" };
}
