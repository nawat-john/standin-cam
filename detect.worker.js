// MediaPipe away from the page's thread, so drawing stays smooth while it thinks.
// in: {on: {face, hand}} | {frame: ImageBitmap, ms, less}   out: {ready} | {frame, pose, world, face?, hands?, took} | {error}
import { FaceLandmarker, FilesetResolver, HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';

const root = new URL(import.meta.env.DEV ? '/' : '../', import.meta.url).href; // the built worker sits in assets/
const files = FilesetResolver.forVisionTasks(root + 'wasm', true);
// MediaPipe's loader hands its factory over in a global and takes it away again; a module runs only once, so the second task would find nothing.
const factory = import(/* @vite-ignore */ root + 'wasm/vision_wasm_module_internal.js').then(m => m.default);
const make = {
  pose: async o => PoseLandmarker.createFromOptions(await files, { ...o, minPoseDetectionConfidence: .7, minPosePresenceConfidence: .7 }), // .5 invents people
  face: async o => FaceLandmarker.createFromOptions(await files, { ...o, outputFaceBlendshapes: true }),
  hand: async o => HandLandmarker.createFromOptions(await files, { ...o, numHands: 2 }),
};
const tasks = {};
async function want(name, on) { // a task that is switched off gives its memory back
  if (!on) { tasks[name]?.close(); delete tasks[name]; return; }
  if (tasks[name]) return;
  self.ModuleFactory = await factory;
  tasks[name] = await make[name]({ baseOptions: { modelAssetPath: `${root}models/${name === 'pose' ? 'pose_full' : name}.task`, delegate: 'GPU' }, runningMode: 'VIDEO' });
}

let turn = 0, hands = 0, queue = Promise.resolve();
const run = { // pose every time; face and hands take turns
  face: (f, ms) => ({ face: tasks.face.detectForVideo(f, ms).faceBlendshapes?.[0]?.categories ?? null }),
  hand: (f, ms) => { const r = tasks.hand.detectForVideo(f, ms); return { hands: { image: r.landmarks, world: r.worldLandmarks } }; },
};
async function handle({ on, frame, ms, less }) {
  if (on) { await want('pose', true); await want('face', on.face); await want('hand', on.hand); return postMessage({ ready: true }); }
  const t0 = performance.now(), r = tasks.pose.detectForVideo(frame, ms), out = { pose: r.landmarks[0] ?? null, world: r.worldLandmarks[0] ?? null };
  const extra = ['face', 'hand'].filter(n => tasks[n]), n = extra[turn++ % extra.length];
  if (n && !(less && n === 'hand' && hands++ % 2)) Object.assign(out, run[n](frame, ms)); // less: every other turn of the hands is skipped
  postMessage({ ...out, frame, took: performance.now() - t0 }, [frame]); // the frame goes back, so the picture shown is the one that was measured
}
onmessage = e => { queue = queue.then(() => handle(e.data)).catch(err => { e.data.frame?.close(); postMessage({ error: String(err?.message ?? err) }); }); };
