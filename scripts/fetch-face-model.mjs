// Downloads the MediaPipe Face Landmarker model into public/models, once, and checks it byte for byte.
// The file is committed like unisal.onnx, so the site never fetches it from anywhere but itself.
//   npm run fetch:face-model
// Source: Google's official copy on Hugging Face (litert-community/MediaPipe-FaceLandmarker),
// Apache 2.0, float16 bundle. The SHA-256 below is the one listed on that model page.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const URL_ = "https://huggingface.co/litert-community/MediaPipe-FaceLandmarker/resolve/main/face_landmarker.task";
const DEST = "public/models/face_landmarker.task";
const SHA256 = "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff";
const BYTES = 3758596;

const sha = (buf) => createHash("sha256").update(buf).digest("hex");

if (existsSync(DEST) && sha(readFileSync(DEST)) === SHA256) {
  console.log(`${DEST} is already present and verified.`);
  process.exit(0);
}

const res = await fetch(URL_);
if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
const buf = Buffer.from(await res.arrayBuffer());
const got = sha(buf);
if (buf.length !== BYTES || got !== SHA256) {
  throw new Error(`Checksum mismatch: got ${buf.length} bytes, sha256 ${got}. Expected ${BYTES} bytes, ${SHA256}.`);
}
writeFileSync(DEST, buf);
console.log(`Saved ${DEST} (${buf.length} bytes, sha256 verified).`);
