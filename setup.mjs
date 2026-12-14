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
const wasm = 'vision_wasm_module_internal';
fs.copyFileSync(`node_modules/@mediapipe/tasks-vision/wasm/${wasm}.wasm`, `public/wasm/${wasm}.wasm`);
// Two leaks in MediaPipe's loader (DESIGN.md, 12), mended here because nothing outside can reach them.
let loader = fs.readFileSync(`node_modules/@mediapipe/tasks-vision/wasm/${wasm}.js`, 'utf8');
const mend = (what, to) => { if (loader.match(what)?.length !== 1) throw new Error(`MediaPipe changed, look at this again: ${what}`); loader = loader.replace(what, to); };
// 1. Every texture, framebuffer and fence gets a new number and none is ever used again, so the tables grow with every frame for ever.
//    Hand out free numbers again, as a GL driver does. `counter` stays above all of them: glGetProgramiv checks it.
mend(/getNewId: table => \{[\s\S]*?return ret;\s*\}/g, 'getNewId: table => { var ret = 1; while (table[ret]) ret++; GL.counter = Math.max(GL.counter, ret + 1); return ret; }');
// 2. The model file stays open, so deleting it frees nothing. Let the worker empty it once the graph has its copy.
mend(/Module\["FS_unlink"\] = FS_unlink;/g, '$& Module["FS_empty"] = path => MEMFS.resizeFileStorage(FS.lookupPath(path).node, 0);');
fs.writeFileSync(`public/wasm/${wasm}.js`, loader);
