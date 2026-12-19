// Copies the browser runtimes from node_modules into public/ so the site serves them itself and no
// page depends on an outside CDN. Runs automatically after npm install, which keeps the copies in
// step with the installed versions.
//   ONNX Runtime Web (UNISAL gaze model)  -> public/ort
//   MediaPipe Tasks Vision (webcam lab)    -> public/mediapipe
import { cpSync, mkdirSync } from "node:fs";

const copies = [
  ["node_modules/onnxruntime-web/dist/", "public/ort/", ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"]],
  // FilesetResolver.forVisionTasks("/mediapipe") loads exactly these two files (checked in 1.5.0).
  [
    "node_modules/@mediapipe/tasks-vision/wasm/",
    "public/mediapipe/",
    ["vision_wasm_internal.js", "vision_wasm_internal.wasm"],
  ],
];

for (const [src, dest, files] of copies) {
  mkdirSync(dest, { recursive: true });
  for (const f of files) cpSync(src + f, dest + f);
  console.log(`Copied ${files.length} files to ${dest}`);
}
