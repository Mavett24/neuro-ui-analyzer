// Front camera access. Browser only. Nothing is recorded or sent: frames go from the camera to the
// face tracker in memory and are dropped.

export const CAMERA_REQUEST = { width: 1280, height: 720, frameRate: 30 };

// Readable reasons for getUserMedia failures.
export function cameraError(e) {
  const name = e?.name || "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return { code: "denied", message: "Camera permission was denied. Allow it in the address bar and try again." };
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return { code: "none", message: "No camera was found on this device." };
  if (name === "NotReadableError" || name === "AbortError")
    return {
      code: "in-use",
      message: "The camera is in use by another app (Teams, Zoom, the Camera app). Close it and try again.",
    };
  if (!navigator.mediaDevices?.getUserMedia)
    return {
      code: "unsupported",
      message: "This browser can't open the camera on this page. Use Chrome or Edge over HTTPS.",
    };
  return { code: "unknown", message: e?.message || "The camera could not be started." };
}

// Starts the camera into `video`. Returns the stream and what the camera actually delivers,
// which can differ from the request (many laptop cameras give 30 fps only at 720p or below).
export async function startCamera(video, req = CAMERA_REQUEST) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: "user",
      width: { ideal: req.width },
      height: { ideal: req.height },
      frameRate: { ideal: req.frameRate },
    },
  });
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
