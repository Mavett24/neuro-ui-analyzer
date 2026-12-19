// Draws what the tracker sees over the camera preview. The canvas has the video's own pixel size and
// is mirrored by CSS together with the video, so drawing uses unmirrored frame coordinates and
// nothing here draws text (it would come out mirrored). Numbers go in the HTML readout instead.
import { EYES } from "../../lib/webcam/features";

const LIME = "#7fee64",
  PHOSPHOR = "#ddffdc",
  PINE = "rgba(62, 74, 60, 0.9)";

function path(ctx, lm, conns, w, h) {
  ctx.beginPath();
  for (const { start, end } of conns) {
    ctx.moveTo(lm[start].x * w, lm[start].y * h);
    ctx.lineTo(lm[end].x * w, lm[end].y * h);
  }
  ctx.stroke();
}

export function drawOverlay(ctx, frame, connections) {
  const { width: w, height: h, raw } = frame;
  if (ctx.canvas.width !== w || ctx.canvas.height !== h) {
    ctx.canvas.width = w;
    ctx.canvas.height = h;
  }
  ctx.clearRect(0, 0, w, h);
  const lm = raw.landmarks;
  if (!lm) return;
  const unit = w / 640;
  ctx.lineWidth = 1.5 * unit;
  ctx.strokeStyle = PINE;
  if (connections?.oval) path(ctx, lm, connections.oval, w, h);
  ctx.strokeStyle = LIME;
  if (connections?.leftEye) path(ctx, lm, connections.leftEye, w, h);
  if (connections?.rightEye) path(ctx, lm, connections.rightEye, w, h);
  ctx.strokeStyle = PHOSPHOR;
  if (connections?.leftIris) path(ctx, lm, connections.leftIris, w, h);
  if (connections?.rightIris) path(ctx, lm, connections.rightIris, w, h);
  // Eye-corner axis and iris centre: the two things the gaze features are measured from.
  ctx.lineWidth = 1 * unit;
  for (const eye of [EYES.r, EYES.l]) {
    const [a, b] = eye.corners.map((i) => lm[i]);
    ctx.strokeStyle = "rgba(127, 238, 100, 0.5)";
    ctx.beginPath();
    ctx.moveTo(a.x * w, a.y * h);
    ctx.lineTo(b.x * w, b.y * h);
    ctx.stroke();
    const c = lm[eye.iris];
    ctx.fillStyle = LIME;
    ctx.beginPath();
    ctx.arc(c.x * w, c.y * h, 2.5 * unit, 0, Math.PI * 2);
    ctx.fill();
  }
}
