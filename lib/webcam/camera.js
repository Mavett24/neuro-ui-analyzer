// Front camera access. Browser only. Nothing is recorded or sent: frames go from the camera to the
// face tracker in memory and are dropped.

export const CAMERA_REQUEST = { width: 1280, height: 720, frameRate: 30 };

// Readable reasons for getUserMedia failures. The browser's own error name is appended, so a
// screenshot of the message says exactly what Chrome reported.
export function cameraError(e) {
  const name = e?.name || "";
  const raw = name ? ` (browser said: ${name}${e?.message ? `, ${e.message}` : ""})` : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return {
      code: "denied",
      message: `Camera access is blocked. Allow it in the address bar, and check that Windows Settings > Privacy & security > Camera lets apps and desktop apps use the camera.${raw}`,
    };
  if (name === "NotFoundError")
    return {
      code: "none",
      message: `Windows isn't showing any camera to the browser. Check the camera privacy switch or key on the laptop, Lenovo Vantage's camera privacy mode, and that the camera is enabled in Device Manager.${raw}`,
    };
  if (name === "NotReadableError" || name === "AbortError")
    return {
      code: "in-use",
      message: `The camera is in use by another app or browser (Teams, Zoom, the Camera app, NVIDIA Broadcast, another browser). Close it and try again.${raw}`,
    };
  if (!navigator.mediaDevices?.getUserMedia)
    return {
      code: "unsupported",
      message: "This browser can't open the camera on this page. Use Chrome or Edge over HTTPS.",
    };
  return { code: "unknown", message: `The camera could not be started.${raw}` };
}

// Starts the camera into `video`. Returns the stream and what the camera actually delivers,
// which can differ from the request (many laptop cameras give 30 fps only at 720p or below).
export async function startCamera(video, req = CAMERA_REQUEST) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        width: { ideal: req.width },
        height: { ideal: req.height },
        frameRate: { ideal: req.frameRate },
      },
    });
  } catch (e) {
    // Some camera drivers reject even "ideal" sizes. Retry with no preferences before giving up.
    if (e?.name !== "OverconstrainedError" && e?.name !== "NotFoundError") throw e;
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
  }
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  const track = stream.getVideoTracks()[0];
  const s = track.getSettings();
  return {
    stream,
    settings: {
      width: s.width ?? video.videoWidth,
      height: s.height ?? video.videoHeight,
      frameRate: s.frameRate ?? null,
      label: track.label || "camera",
      deviceId: s.deviceId || null,
    },
  };
}

// Stops every track, which turns the camera light off.
export function stopCamera(stream, video) {
  stream?.getTracks().forEach((t) => t.stop());
  if (video) video.srcObject = null;
}

// The lab supports Chrome and Edge. Others get a notice instead of a silent failure.
export function browserSupport(ua = typeof navigator !== "undefined" ? navigator.userAgent : "") {
  if (/Firefox\//.test(ua)) return { ok: false, name: "Firefox" };
  if (/Edg\//.test(ua)) return { ok: true, name: "Edge" };
  if (/Chrome\//.test(ua) && !/OPR\//.test(ua)) return { ok: true, name: "Chrome" };
  if (/Safari\//.test(ua)) return { ok: false, name: "Safari" };
  return { ok: false, name: "this browser" };
}
