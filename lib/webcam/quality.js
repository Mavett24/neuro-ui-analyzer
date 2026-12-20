// Live quality checks shown over the camera view and required before calibration.
// Each check is pass, warn or fail with the measured value, so the user sees why, not just that.

export const LIMITS = {
  maxAngleDeg: 15, // yaw and pitch, "roughly frontal"
  distanceCm: [50, 70], // PRD seating range; outside it by up to 5 cm is a warning
  distanceSlackCm: 5,
  faceWidth: [0.12, 0.45], // share of frame width, used when there is no distance estimate
  lumaMin: 70, // mean face luma (0..255): below this the iris edge gets noisy
  lumaMax: 225, // above this the face is blown out
  // Lowered from the PRD's 25 / 20 (Dec 2026): the gate laptop (Legion S7) tops out near 17 fps, and
  // accuracy, the gate metric, barely depends on frame rate once each dot has enough frames
  // (CalibrationFlow keeps collecting until it does). Phase 3 fixation detection is coarser at 15 Hz.
  fpsPass: 15,
  fpsFail: 10, // below this a dot can't gather enough frames in reasonable time
};

const check = (id, label, status, value) => ({ id, label, status, value });

export function qualityChecks({ sample, luma, fps }, L = LIMITS) {
  const face = Boolean(sample?.face);
  const out = [check("face", "One face found", face ? "pass" : "fail", face ? "yes" : "no face")];
  if (!face) return out;

  const worst = Math.max(Math.abs(sample.yaw ?? 99), Math.abs(sample.pitch ?? 99));
  out.push(
    check(
      "frontal",
      "Head roughly frontal",
      worst <= L.maxAngleDeg ? "pass" : worst <= L.maxAngleDeg * 1.5 ? "warn" : "fail",
      `yaw ${fmt(sample.yaw)}°, pitch ${fmt(sample.pitch)}°`
    )
  );

  if (Number.isFinite(sample.distCm) && sample.distCm > 0) {
    const [lo, hi] = L.distanceCm;
    const d = sample.distCm;
    const status =
      d >= lo && d <= hi ? "pass" : d >= lo - L.distanceSlackCm && d <= hi + L.distanceSlackCm ? "warn" : "fail";
    out.push(check("distance", "Distance 50 to 70 cm (estimated)", status, `${Math.round(d)} cm`));
  } else {
    const [lo, hi] = L.faceWidth;
    const fw = sample.faceW;
    out.push(
      check(
        "distance",
        "Face size in range",
        fw >= lo && fw <= hi ? "pass" : "fail",
        `${Math.round(fw * 100)}% of frame`
      )
    );
  }

  if (Number.isFinite(luma)) {
    const status =
      luma < L.lumaMin * 0.75 || luma > 245 ? "fail" : luma < L.lumaMin || luma > L.lumaMax ? "warn" : "pass";
    out.push(check("light", "Enough light on the face", status, `${Math.round(luma)} / 255`));
  }

  if (Number.isFinite(fps)) {
    const status = fps >= L.fpsPass ? "pass" : fps >= L.fpsFail ? "warn" : "fail";
    out.push(check("fps", `Tracking ${L.fpsPass} fps or more`, status, `${fps.toFixed(1)} fps`));
  }
  return out;
}

// Ready for calibration when nothing fails. Warnings are shown but allowed.
export const allClear = (checks) => checks.length > 1 && checks.every((c) => c.status !== "fail");

function fmt(v) {
  return Number.isFinite(v) ? Math.round(v) : "?";
}
