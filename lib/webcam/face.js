// MediaPipe Face Landmarker, loaded on demand. Browser only.
// The package (and its 13.8 MB WebAssembly runtime) is imported dynamically, so it lands in its own
// chunk and never loads on Analyzer pages. Both the runtime and the model are served by this site
// (public/mediapipe, public/models): nothing comes from a CDN.
//
// MediaPipe Tasks also posts usage metrics (not images) to Google by default. The /lab route sends a
// Content-Security-Policy with connect-src 'self' (next.config.mjs), so the browser blocks that request
// and nothing leaves the device.

export const MEDIAPIPE_VERSION = "1.5.0";
export const WASM_BASE = "/mediapipe";
export const MODEL_PATH = "/models/face_landmarker.task";

export async function createFaceTracker({ wasmBase = WASM_BASE, modelPath = MODEL_PATH } = {}) {
  const head = await fetch(modelPath, { method: "HEAD" }).catch(() => null);
  if (!head?.ok) throw new Error(`The face model is missing (${modelPath}). Run npm run fetch:face-model.`);

  const { FilesetResolver, FaceLandmarker } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks(wasmBase);
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: modelPath, delegate },
    runningMode: "VIDEO",
    numFaces: 1,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  });

  // GPU (WebGL) first; any failure falls back to CPU (WASM).
  let landmarker,
    delegate = "GPU",
    gpuError = null;
  try {
    landmarker = await FaceLandmarker.createFromOptions(fileset, options("GPU"));
  } catch (e) {
    gpuError = e?.message || String(e);
    delegate = "CPU";
    try {
      landmarker = await FaceLandmarker.createFromOptions(fileset, options("CPU"));
    } catch (e2) {
      // MediaPipe errors carry a C++ stack trace; the first line says what went wrong.
      const first = String(e2?.message || e2).split("\n")[0];
      throw new Error(`The face tracker could not start: ${first}`);
    }
  }

  let last = -1;
  return {
    delegate,
    gpuError,
    version: MEDIAPIPE_VERSION,
    connections: {
      leftEye: FaceLandmarker.FACE_LANDMARKS_LEFT_EYE,
      rightEye: FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE,
      leftIris: FaceLandmarker.FACE_LANDMARKS_LEFT_IRIS,
      rightIris: FaceLandmarker.FACE_LANDMARKS_RIGHT_IRIS,
      oval: FaceLandmarker.FACE_LANDMARKS_FACE_OVAL,
    },
    // Timestamps must strictly increase in VIDEO mode.
    detect(video, t) {
      const ts = t > last ? t : last + 0.01;
      last = ts;
      const r = landmarker.detectForVideo(video, ts);
      return {
        t: ts,
        landmarks: r.faceLandmarks?.[0] || null,
        blendshapes: r.faceBlendshapes?.[0]?.categories || null,
        matrix: r.facialTransformationMatrixes?.[0]?.data || null,
      };
    },
    close() {
      landmarker.close();
    },
  };
}
