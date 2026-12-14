// MediaPipe away from the page's thread, so drawing stays smooth while it thinks.
// in: {on: {face, hand}} | {frame: ImageBitmap, ms, less}   out: {ready, mb} | {frame, pose, world, linked, face?, hands?, took, mb} | {error}   mb = WASM memory
import { Link } from './link.js';
import { FaceLandmarker, FilesetResolver, HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';

// MediaPipe reports timings and counts to Google once a minute. This app promises that nothing leaves the device, so only our own server can be reached.
const net = self.fetch; self.fetch = (to, o) => new URL(to.url ?? to, location.href).origin === location.origin ? net(to, o) : Promise.reject(new TypeError('blocked: ' + to));

const root = new URL(import.meta.env.DEV ? '/' : '../', import.meta.url).href; // the built worker sits in assets/
const files = FilesetResolver.forVisionTasks(root + 'wasm', true);
// MediaPipe's loader hands its factory over in a global and takes it away again; a module runs only once, so the second task would find nothing.
const factory = import(/* @vite-ignore */ root + 'wasm/vision_wasm_module_internal.js').then(m => m.default);
const make = {
  pose: async o => PoseLandmarker.createFromOptions(await files, { ...o, minPoseDetectionConfidence: .7, minPosePresenceConfidence: .5 }), // a detection of .5 invents people
  face: async o => FaceLandmarker.createFromOptions(await files, { ...o, outputFaceBlendshapes: true }),
  hand: async o => HandLandmarker.createFromOptions(await files, { ...o, numHands: 2 }),
};
const tasks = {}, wasm = {};
async function want(name) { // switching off = a new worker, see cleaner.js
  if (tasks[name]) return;
  const f = await factory; self.ModuleFactory = async o => wasm[name] = await f(o);
  const canvas = new OffscreenCanvas(1, 1); canvas.addEventListener('webglcontextlost', () => postMessage({ error: 'WebGL context lost' })); // MediaPipe itself goes on in silence
  tasks[name] = await make[name]({ baseOptions: { modelAssetPath: `${root}models/${name === 'pose' ? 'pose_full' : name}.task`, delegate: 'GPU' }, runningMode: 'VIDEO', canvas });
  wasm[name].FS_empty?.('/model.dat'); // the graph has its own copy of the model by now (setup.mjs adds this function)
}
const mb = () => Object.values(wasm).reduce((n, m) => n + m.HEAPU8.buffer.byteLength, 0) / 1e6;

const link = new Link((picture, ms) => { const r = tasks.pose.detectForVideo(picture, ms); return r.landmarks[0] ? { lm: r.landmarks[0], world: r.worldLandmarks[0] } : null; });
let turn = 0, hands = 0, queue = Promise.resolve();
const run = { // pose every time; face and hands take turns
  face: (f, ms) => { const c = tasks.face.detectForVideo(f, ms).faceBlendshapes?.[0]?.categories; return { face: c ? Object.fromEntries(c.map(x => [x.categoryName, x.score])) : null }; }, // {name: score}
  hand: (f, ms) => { const r = tasks.hand.detectForVideo(f, ms); return { hands: { image: r.landmarks, world: r.worldLandmarks } }; },
};
async function handle({ on, frame, ms, less }) {
  if (on) { await want('pose'); if (on.face) await want('face'); if (on.hand) await want('hand'); return postMessage({ ready: true, mb: mb() }); }
  const t0 = performance.now(), r = link.see(frame, ms), out = { pose: r?.lm ?? null, world: r?.world ?? null, linked: !!r?.linked };
  const extra = ['face', 'hand'].filter(n => tasks[n]), n = extra[turn++ % extra.length];
  if (n && !(less && n === 'hand' && hands++ % 2)) Object.assign(out, run[n](frame, ms)); // less: every other turn of the hands is skipped
  postMessage({ ...out, frame, took: performance.now() - t0, mb: mb() }, [frame]); // the frame goes back, so the picture shown is the one that was measured
}
onmessage = e => { queue = queue.then(() => handle(e.data)).catch(err => { e.data.frame?.close(); postMessage({ error: String(err?.message ?? err) }); }); };
