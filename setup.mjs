// Puts MediaPipe's models and WASM into public/. They are downloads, so they are not committed.
import fs from 'node:fs';
const base = 'https://storage.googleapis.com/mediapipe-models/';
const models = { pose_full: 'pose_landmarker/pose_landmarker_full', face: 'face_landmarker/face_landmarker', hand: 'hand_landmarker/hand_landmarker' };
fs.mkdirSync('public/models', { recursive: true }); fs.mkdirSync('public/wasm', { recursive: true });
for (const [name, path] of Object.entries(models)) {
  const to = `public/models/${name}.task`; if (fs.existsSync(to)) continue;
  const r = await fetch(`${base}${path}/float16/1/${path.split('/')[1]}.task`); if (!r.ok) throw new Error(`${r.status} ${r.url}`);
  fs.writeFileSync(to, Buffer.from(await r.arrayBuffer())); console.log('downloaded', to);
}
for (const f of ['vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm']) fs.copyFileSync(`node_modules/@mediapipe/tasks-vision/wasm/${f}`, `public/wasm/${f}`);
