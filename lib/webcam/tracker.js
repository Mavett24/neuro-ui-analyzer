// The live loop: camera -> face tracker -> per-frame sample, frame rate and face brightness.
// Browser only. One instance feeds every view of the lab (overlay, calibration, validation).
import { startCamera, stopCamera } from "./camera.js";
import { createFaceTracker } from "./face.js";
import { faceBox, frameSample, framingJump, meanLuma } from "./features.js";
import { FpsMeter } from "./filters.js";

const LUMA_W = 160,
  LUMA_H = 90,
  LUMA_EVERY = 6; // frames

export class Tracker {
  constructor() {
    this.listeners = new Set();
    this.fps = new FpsMeter();
    this.running = false;
    this.luma = NaN;
    this.frames = 0;
    this.last = null;
    this.detectMs = NaN; // smoothed time per face detection, to tell a slow tracker from a slow camera
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // Starts the camera first (so the preview shows at once), then loads the face model.
  async start(video, { onStatus } = {}) {
    this.video = video;
    onStatus?.("camera");
    const cam = await startCamera(video);
    this.stream = cam.stream;
    this.camera = cam.settings;
    onStatus?.("model");
    const t0 = performance.now();
    try {
      this.face = await createFaceTracker();
    } catch (e) {
      this.stop();
      throw e;
    }
    this.loadMs = performance.now() - t0;
    this.lumaCanvas = document.createElement("canvas");
    this.lumaCanvas.width = LUMA_W;
    this.lumaCanvas.height = LUMA_H;
    this.lumaCtx = this.lumaCanvas.getContext("2d", { willReadFrequently: true });
    this.running = true;
    this.schedule();
    onStatus?.("running");
    return { camera: this.camera, delegate: this.face.delegate, loadMs: this.loadMs };
  }

  schedule() {
    if (!this.running) return;
    const v = this.video;
    if (v.requestVideoFrameCallback) this.handle = v.requestVideoFrameCallback(() => this.step());
    else this.handle = requestAnimationFrame(() => this.step());
  }

  step() {
    if (!this.running) return;
    const v = this.video;
    if (v.readyState >= 2 && v.videoWidth) {
      const now = performance.now();
      const raw = this.face.detect(v, now);
      const ms = performance.now() - now;
      this.detectMs = Number.isFinite(this.detectMs) ? this.detectMs * 0.9 + ms * 0.1 : ms;
      const width = v.videoWidth,
        height = v.videoHeight;
      const sample = frameSample({ ...raw, width, height });
      this.fps.tick(now);
      this.frames++;
      if (raw.landmarks && this.frames % LUMA_EVERY === 0) {
        const box = faceBox(raw.landmarks, LUMA_W, LUMA_H);
        this.lumaCtx.drawImage(v, 0, 0, LUMA_W, LUMA_H);
        const img = this.lumaCtx.getImageData(0, 0, LUMA_W, LUMA_H);
        // Inner half of the face box: skin, not hair or background.
        const inner = { x: box.x + box.w / 4, y: box.y + box.h / 4, w: box.w / 2, h: box.h / 2 };
        this.luma = meanLuma(img.data, LUMA_W, LUMA_H, inner);
      }
      const jump = framingJump(this.last, sample);
      this.last = sample;
      const frame = { raw, sample, width, height, fps: this.fps.fps, detectMs: this.detectMs, luma: this.luma, jump };
      this.listeners.forEach((fn) => fn(frame));
    }
    this.schedule();
  }

  stop() {
    this.running = false;
    if (this.handle != null && this.video?.cancelVideoFrameCallback) this.video.cancelVideoFrameCallback(this.handle);
    else if (this.handle != null) cancelAnimationFrame(this.handle);
    stopCamera(this.stream, this.video);
    this.stream = null;
    this.face?.close();
    this.face = null;
  }
}
