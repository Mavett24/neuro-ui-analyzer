// Turns one MediaPipe Face Landmarker result into the numbers the gaze model and the overlay use.
// Pure: takes plain arrays and objects, so it runs in Node tests. Landmarks are normalised to the
// frame (0..1), so every distance is first converted to pixels to keep x and y on the same scale.
//
// Eyes are named from the subject's point of view, as MediaPipe names them: the right eye is on the
// left of an unmirrored frame. Frames reach the model unmirrored; only the preview is mirrored.

// Indices in the 478-point mesh (468 face points + 10 iris points).
// Lid pairs are vertically opposite points on the upper and lower lid, inner to outer.
export const EYES = {
  r: { corners: [33, 133], upper: [160, 159, 158], lower: [144, 145, 153], iris: 468, ring: [469, 470, 471, 472] },
  l: { corners: [263, 362], upper: [387, 386, 385], lower: [373, 374, 380], iris: 473, ring: [474, 475, 476, 477] },
};

// MediaPipe blendshapes used as signals. eyeLook* are the model's own gaze-direction estimates.
export const BLENDSHAPES = [
  "eyeBlinkLeft",
  "eyeBlinkRight",
  "eyeLookUpLeft",
  "eyeLookUpRight",
  "eyeLookDownLeft",
  "eyeLookDownRight",
  "eyeLookInLeft",
  "eyeLookInRight",
  "eyeLookOutLeft",
  "eyeLookOutRight",
  "eyeSquintLeft",
  "eyeSquintRight",
  "browDownLeft",
  "browDownRight",
];

const deg = (r) => (r * 180) / Math.PI;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function px(lm, i, w, h) {
  const p = lm[i];
  return [p.x * w, p.y * h];
}

// Iris position inside the eye opening, in eye widths.
// u runs from the eye corner on the left of the frame (0) to the one on the right (1), so both eyes
// share one direction. v is the distance below the corner-to-corner line (positive = down).
// open is the mean lid gap over the eye width.
export function eyeFeatures(lm, w, h, eye) {
  let [a, b] = eye.corners.map((i) => px(lm, i, w, h));
  if (a[0] > b[0]) [a, b] = [b, a];
  const ax = b[0] - a[0],
    ay = b[1] - a[1];
  const len2 = ax * ax + ay * ay || 1;
  const len = Math.sqrt(len2);
  const c = px(lm, eye.iris, w, h);
  const dx = c[0] - a[0],
    dy = c[1] - a[1];
  const u = (dx * ax + dy * ay) / len2;
  const v = (ax * dy - ay * dx) / len2;
  let gap = 0;
  for (let k = 0; k < eye.upper.length; k++) {
    const up = px(lm, eye.upper[k], w, h),
      lo = px(lm, eye.lower[k], w, h);
    gap += Math.hypot(up[0] - lo[0], up[1] - lo[1]);
  }
  return { u, v, open: gap / eye.upper.length / len, width: len, iris: c };
}

// MediaPipe returns the facial transformation as a flat 4x4. It is column-major (translation in
// 12..14); if a build ever returns it row-major, the translation shows up in 3, 7, 11 instead and
// the matrix is transposed first. Angles use R = Rz(roll) * Ry(yaw) * Rx(pitch), in degrees.
// The translation is in centimetres of the canonical face model, so -tz is the distance from the
// camera, under MediaPipe's assumed camera field of view (the browser can't read the real one).
export function poseFromMatrix(data) {
  if (!data || data.length < 16) return null;
  let m = data;
  const colT = Math.abs(m[12]) + Math.abs(m[13]) + Math.abs(m[14]);
  const rowT = Math.abs(m[3]) + Math.abs(m[7]) + Math.abs(m[11]);
  if (rowT > colT) m = [0, 1, 2, 3].flatMap((c) => [0, 1, 2, 3].map((r) => data[r * 4 + c]));
  const r = (row, col) => m[col * 4 + row];
  return {
    yaw: deg(Math.asin(clamp(-r(2, 0), -1, 1))),
    pitch: deg(Math.atan2(r(2, 1), r(2, 2))),
    roll: deg(Math.atan2(r(1, 0), r(0, 0))),
    tx: m[12],
    ty: m[13],
    tz: m[14],
    distanceCm: Math.abs(m[14]),
  };
}

// Blendshape list ([{categoryName, score}]) to a name -> score map with only the ones used here.
export function blendshapeMap(categories) {
  const out = {};
  if (!categories) return out;
  for (const c of categories) if (BLENDSHAPES.includes(c.categoryName)) out[c.categoryName] = c.score;
  return out;
}

// Face box in pixels from all landmarks.
export function faceBox(lm, w, h) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of lm) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x: x0 * w, y: y0 * h, w: (x1 - x0) * w, h: (y1 - y0) * h };
}

const round = (v, d = 5) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

// One flat, JSON-friendly sample per frame. This is what the feature log, calibration and
// validation store, so the gaze model can be refit offline from an export.
export function frameSample({ t, landmarks, blendshapes, matrix, width, height }) {
  if (!landmarks || landmarks.length < 478) return { t: round(t, 1), face: false };
  const r = eyeFeatures(landmarks, width, height, EYES.r);
  const l = eyeFeatures(landmarks, width, height, EYES.l);
  const pose = poseFromMatrix(matrix) || {};
  const bs = blendshapeMap(blendshapes);
  const [ra] = EYES.r.corners.map((i) => px(landmarks, i, width, height));
  const [la] = EYES.l.corners.map((i) => px(landmarks, i, width, height));
  const box = faceBox(landmarks, width, height);
  const s = {
    t: round(t, 1),
    face: true,
    rU: round(r.u),
    rV: round(r.v),
    lU: round(l.u),
    lV: round(l.v),
    rOpen: round(r.open),
    lOpen: round(l.open),
    yaw: round(pose.yaw, 3),
    pitch: round(pose.pitch, 3),
    roll: round(pose.roll, 3),
    // Outer-corner distance over frame width: grows as the face comes closer.
    scale: round(Math.hypot(ra[0] - la[0], ra[1] - la[1]) / width),
    distCm: round(pose.distanceCm, 2),
    faceW: round(box.w / width),
  };
  for (const name of BLENDSHAPES) s[name] = round(bs[name] ?? null, 4);
  return s;
}

// Mean luma (Rec. 601, 0..255) of an RGBA buffer inside a box given in buffer pixels.
export function meanLuma(rgba, w, h, box = { x: 0, y: 0, w, h }) {
  const x0 = clamp(Math.floor(box.x), 0, w - 1),
    y0 = clamp(Math.floor(box.y), 0, h - 1);
  const x1 = clamp(Math.ceil(box.x + box.w), x0 + 1, w),
    y1 = clamp(Math.ceil(box.y + box.h), y0 + 1, h);
  let sum = 0,
    n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      sum += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      n++;
    }
  return n ? sum / n : 0;
}

// Windows Studio Effects "Automatic framing" (and similar camera apps) crop and zoom the frame,
// which looks like the face suddenly changing size with no head movement. People can't move their
// head that fast: a change in face scale of more than 12% within 150 ms is flagged.
export function framingJump(prev, next, { maxChange = 0.12, withinMs = 150 } = {}) {
  if (!prev?.face || !next?.face || !prev.scale || !next.scale) return false;
  const dt = next.t - prev.t;
  if (dt <= 0 || dt > withinMs) return false;
  return Math.abs(next.scale / prev.scale - 1) > maxChange;
}
