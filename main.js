// Camera -> detect.worker.js -> solver.js (pose) + camera.js (position) -> hold.js -> the avatar on screen.
import * as THREE from 'three';
import { FINGER_BONES, OneEuro, gaze, matchHands, solveHand, solvePose } from './solver.js';
import { ViewFilter, World, anchorWeights, focal, fromView, ray, solvePosition, toView, viewFov } from './camera.js';
import { Sensor } from './sensor.js';
import { LensRun } from './lens.js';
import { Gate, Held, jumped } from './hold.js';
import { Reach, measureArms } from './reach.js';
import { Detector } from './cleaner.js';
import { faceOf } from './face.js';
import * as models from './models.js';
import * as shots from './record.js'; import { Quality } from './quality.js'; import { offline } from './offline.js';

const $ = id => document.getElementById(id), video = $('video'), say = t => { if ($('status').textContent !== t) $('status').textContent = t; $('status').hidden = !t; }; // a screen reader repeats every change
const FPS = 30, quality = new Quality(); // at most 1.5 pixels per CSS pixel: more costs memory and heat
const HEAVY = 10e6; // bytes of a .vrm whose loading peak should not meet the detection worker
for (const id of ['color', 'real', 'apart', 'face', 'hand', 'cutoff']) { // settings survive a restart
  const el = $(id), k = el.type === 'checkbox' ? 'checked' : 'value', old = localStorage.getItem(id);
  if (old !== null) el[k] = k === 'checked' ? old === 'true' : old;
  el.addEventListener('input', () => { localStorage.setItem(id, el[k]); settings(); });
}

// ---- scene: empty, one colour ----
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, alpha: true }); renderer.setPixelRatio(Math.min(devicePixelRatio, quality.step.pixels));
$('view').addEventListener('webglcontextlost', () => { // pictures are not kept in RAM, so start over; but not in the background, and not for ever
  if (Date.now() - Number(sessionStorage.getItem('lost')) < 60000) { quit(); return say('หน่วยความจำการ์ดจอไม่พอ ลองปิดจับนิ้วมือหรือใช้โมเดลที่เล็กลง แล้วเปิดหน้านี้ใหม่'); }
  sessionStorage.setItem('lost', Date.now()); if (wanted) sessionStorage.setItem('resume', 1);
  if (document.hidden) document.addEventListener('visibilitychange', () => location.reload(), { once: true }); else location.reload();
});
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, .05, 60);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8888aa, 1)); const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(1, 2, 3); scene.add(sun);
const world = new World(), sensor = new Sensor(), aim = new THREE.Quaternion(), hips = new THREE.Quaternion(); // aim: of the camera when it took the last frame
const frame = { w: 480, h: 640 }; let f = 1;
function settings() {
  const { clientWidth: w, clientHeight: h } = $('stage');
  f = focal(Number($('fov').value), frame.w, frame.h); $('fovOut').textContent = $('fov').value;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = viewFov(f, frame.w, frame.h, w / h); camera.updateProjectionMatrix();
  const real = $('real').checked, cam = $('cam'); cam.classList.toggle('full', real); document.body.insertBefore(cam, real ? $('stage') : $('status'));
  $('stage').style.background = real ? 'none' : $('color').value;
  Object.assign(bodyFilter, { minCutoff: Number($('cutoff').value) });
}

// ---- avatar ----
const REST = { leftUpperArm: -1.2, rightUpperArm: 1.2 };
const BONES = ['hips', 'spine', 'chest', 'neck', 'head', ...['left', 'right'].flatMap(s => ['UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot'].map(b => s + b)), ...FINGER_BONES];
const ANCHORS = { 11: 'leftUpperArm', 12: 'rightUpperArm', 23: 'leftUpperLeg', 24: 'rightUpperLeg', 27: 'leftFoot', 28: 'rightFoot', 2: 'leftEye', 5: 'rightEye' };
const turnTo = (a, b, k) => a.slerp(b, k), slide = (a, b, k) => a.lerp(b, k), number = (a, b, k) => a + (b - a) * k;
const held = { bones: {}, face: {}, place: new Held(toView(new THREE.Vector3(0, -.8, -3)), slide) };
for (const b of BONES) held.bones[b] = new Held(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), REST[b] ?? 0), turnTo);

let faces = {}, moving = []; // faces: what the expressions of this avatar follow; moving: everything that glides
let vrm, fingerRest, arms, ankle, hip, old; // old: VRM 0.x, whose bones are turned 180 deg about y
const turned = v => old ? v.set(-v.x, v.y, -v.z) : v, node = b => vrm.humanoid.getNormalizedBoneNode(b);
let wearing = Promise.resolve();
const wear = blob => wearing = wearing.catch(() => {}).then(async () => { // one after another: quick changes must not leave two avatars in the scene
  const rest = blob.size > HEAVY && crew.worker; if (rest) crew.rest(); // large pictures are unpacked whole before they shrink: make room for that
  try { await putOn(blob); } finally { if (rest && wanted && !document.hidden) crew.start(); }
});
async function putOn(blob) {
  if (vrm) { models.dispose(vrm); vrm = null; } // free the old one first: two at once may not fit
  const next = await models.load(blob, renderer); old = next.meta?.metaVersion === '0'; vrm = next;
  faces = faceOf(Object.keys(vrm.expressionManager?.expressionMap ?? {})); held.face = Object.fromEntries([...Object.keys(faces), 'lookX', 'lookY'].map(n => [n, new Held(0, number)]));
  moving = [held.place, ...Object.values(held.bones), ...Object.values(held.face)];
  fingerRest = {}; // direction of every finger bone in the T-pose; a fingertip has no child bone, so it continues the one before
  for (const b of FINGER_BONES) {
    const tip = node(b)?.children.find(c => c.position.lengthSq() > 1e-8);
    fingerRest[b] = tip ? turned(tip.position.clone().normalize()) : fingerRest[b.replace('Distal', /Thumb/.test(b) ? 'Proximal' : 'Intermediate')];
  }
  arms = measureArms(b => (node(b) ?? node('spine')).getWorldPosition(new THREE.Vector3()).sub(vrm.scene.position));
  scene.add(vrm.scene); vrm.scene.updateMatrixWorld(true); ankle = footY(0); hip = node('hips').getWorldPosition(new THREE.Vector3()); room(0); pose(); vrm.scene.updateMatrixWorld(true); vrm.springBoneManager?.setInitState(); vrm.springBoneManager?.reset();
}
const footY = floor => Math.min(node('leftFoot').matrixWorld.elements[13], node('rightFoot').matrixWorld.elements[13]) - floor; // as last drawn
// The room holds the hips, the point the avatar turns about; held.place is the model's origin, hip away from there.
const room = (dt, foot = null) => world.update(dt, fromView(held.place.value).add(hip), gates.body.ever && !gates.body.open, sensor.moving, foot);
function pose() {
  for (const b of BONES) { const n = node(b), q = b === 'hips' ? hips.multiplyQuaternions(world.axes, held.bones.hips.value) : held.bones[b].value; if (n) old ? n.quaternion.set(-q.x, q.y, -q.z, q.w) : n.quaternion.copy(q); }
  vrm.scene.position.copy(world.avatar).sub(hip); camera.position.copy(world.camera); camera.quaternion.copy(world.turn.value);
  sun.position.set(1, 2, 3).applyQuaternion(world.axes); // always from behind the camera
}

// ---- one detection ----
const bodyFilter = new OneEuro(), viewFilter = new ViewFilter(), handFilter = { left: new OneEuro(2, 1), right: new OneEuro(2, 1) };
const gates = { body: new Gate(), left: new Gate(), right: new Gate(), face: new Gate() }, hand = {}, reach = { left: new Reach(), right: new Reach() }; // hand[side] = {lm, image, roll}
const forget = f => { f.x = f.dx = f.t = undefined; }; // whatever comes back must not be averaged with the old place
let before = null, stats = { n: 0, took: 0, since: performance.now() };

const sizeFilter = new OneEuro(.3, .3);
/**
 * Where the avatar must stand so that its joints cover the person's. Uses the avatar's own joints, so its size does not matter.
 * apart: then as far from the camera as the person really is, by MediaPipe's size of a person in metres. A smaller avatar is drawn smaller, about the middle of its anchors.
 * @returns {at, k: how many times farther than covering, c: the anchors' middle in the picture}, or null
 */
function locate(rot, lm, body, linked, t) {
  const saved = BONES.map(b => node(b)?.quaternion.clone());
  for (const b of BONES) { const n = node(b), q = rot[b] ?? held.bones[b].target ?? held.bones[b].value; if (n) old ? n.quaternion.set(-q.x, q.y, -q.z, q.w) : n.quaternion.copy(q); }
  vrm.humanoid.normalizedHumanBonesRoot.updateWorldMatrix(true, true);
  const w = anchorWeights(lm, linked), points = Object.entries(ANCHORS).flatMap(([i, b]) => {
    const n = node(b); return n && w[i] > 0 ? [{ i, P: n.getWorldPosition(new THREE.Vector3()).sub(vrm.scene.position), ...ray(lm[i], f, frame.w, frame.h), w: w[i] }] : [];
  });
  const shoulders = ['leftUpperArm', 'rightUpperArm'].reduce((z, b) => z + node(b).getWorldPosition(new THREE.Vector3()).z - vrm.scene.position.z, 0) / 2;
  BONES.forEach((b, i) => saved[i] && node(b).quaternion.copy(saved[i]));
  const at = solvePosition(points); if (!at) return null; if (!$('apart').checked) return { at, k: 1 };
  const mid = ps => ps.reduce((m, p) => m.addScaledVector(p.P, p.w), new THREE.Vector3()).divideScalar(ps.reduce((n, p) => n + p.w, 0));
  const person = points.map(p => { const q = body[p.i]; return { ...p, P: new THREE.Vector3(q.x, -q.y, -q.z) }; }), them = solvePosition(person), m = mid(points);
  if (!them) return { at, k: 1 };
  const own = (body[11].z + body[12].z) / 2 - them.z, its = -shoulders - at.z; // distance of the shoulders: how far away somebody feels
  const c = m.clone().add(at), k = Math.exp(sizeFilter.filter([Math.log(THREE.MathUtils.clamp(own / its, .5, 3))], t)[0]);
  return { at: c.clone().multiplyScalar(k).sub(m), k, c: { x: .5 + c.x / -c.z * f * frame.h / frame.w, y: .5 - c.y / -c.z * f } };
}
/** The picture as the avatar sees it: shrunk by k about c, so that hands reach for where the person's are, at the avatar's size. */
const shrink = (lm, { k, c }) => k === 1 ? lm : lm.map(p => ({ ...p, x: c.x + (p.x - c.x) / k, y: c.y + (p.y - c.y) / k }));

function detected({ pose: lm, world: body, linked, face, hands, ms }) {
  const t = ms / 1000; let trust, place;
  world.turn.set(sensor.at(ms, aim)); if (lens) measure(linked ? null : lm, ms);
  if (lm && vrm) {
    if (!gates.body.open) { forget(bodyFilter); forget(sizeFilter); }
    const flat = bodyFilter.filter(body.flatMap(p => [p.x, p.y, p.z]), t);
    const solved = solvePose(body.map((p, i) => ({ x: flat[3 * i], y: flat[3 * i + 1], z: flat[3 * i + 2], visibility: p.visibility })), { upright: new THREE.Vector3(0, 1, 0).applyQuaternion(aim.clone().invert()) });
    const spot = locate(solved.rot, lm, body, linked, t); place = spot?.at; const at = place?.clone().add(hip).applyQuaternion(aim); // in the room, or a quick pan looks like a jump
    if (place && before && jumped(at, before.at, t - before.t)) gates.body.see(false);
    trust = gates.body.see(!!place); const swap = !!before && before.linked !== linked; if (place) before = { at, t, lm, linked }; // swap: arms now come from memory, or no longer
    if (trust === 'ok' || trust === 'back') {
      if (trust === 'back') { viewFilter.reset(); const p = world.back(fromView(held.place.value).add(hip), held.bones.hips.value); held.place.value = toView(p?.sub(hip) ?? place); }
      if (hands) { const found = matchHands(hands.image, lm); for (const s of ['left', 'right']) seeHand(s, hands.world[found[s]], hands.image[found[s]], t); }
      const view = viewFilter.filter(toView(place), t), glass = { f, ...frame }; held.place.set(view, trust === 'back');
      for (const s of ['left', 'right']) { reach[s].apply(solved, s, arms[s], fromView(view), shrink(lm, spot), body, hand[s]?.lm && { ...hand[s], image: shrink(hand[s].image, spot) }, glass, t); wearHand(s, solved); }
      for (const b of BONES) if (solved.rot[b]) held.bones[b].set(solved.rot[b], trust === 'back' || swap || solved.glide?.includes(b));
    }
  } else { trust = gates.body.see(false); before = null; }
  if (face !== undefined && vrm) {
    const g = gates.face.see(!!face);
    if (g === 'ok' || g === 'back') {
      const b = face, look = gaze(b);
      for (const n in faces) held.face[n].set(faces[n](b), g === 'back');
      held.face.lookX.set(THREE.MathUtils.clamp(look.x, -1, 1) * 90, g === 'back'); held.face.lookY.set(THREE.MathUtils.clamp(look.y, -1, 1) * 90, g === 'back');
    } else if (g === 'lost') { for (const n in faces) if (/blink/i.test(n)) held.face[n].set(0); } // hold the look, but not closed eyes
  }
  return trust;
}
function seeHand(s, lm, image, t) {
  const g = gates[s].see(!!lm); if (g === 'lost' || g === 'wait') { hand[s] && (hand[s].lm = null); return forget(handFilter[s]); }
  const x = handFilter[s].filter(lm.flatMap(p => [p.x, p.y, p.z]), t);
  hand[s] = { lm: Array.from({ length: 21 }, (_, i) => ({ x: x[3 * i], y: x[3 * i + 1], z: x[3 * i + 2] })), image, glide: g === 'back' };
}
/** Adds the fine hand to a body pose. Hands are looked at every other time, so the last one is used again; a lost hand keeps its shape and twist. */
function wearHand(s, solved) {
  const h = hand[s], arm = solved.rot[s + 'LowerArm']; if (!h || !arm) return;
  if (h.lm) {
    const plain = arm.clone(); solveHand(h.lm, s, solved, fingerRest); h.roll = plain.invert().multiply(solved.rot[s + 'LowerArm']);
    if (h.glide) { (solved.glide ??= []).push(s + 'LowerArm', s + 'Hand', ...FINGER_BONES.filter(b => b.startsWith(s))); h.glide = false; }
  } else { if (h.roll) arm.multiply(h.roll); delete solved.rot[s + 'Hand']; }
}

// ---- worker ----
const ctx = $('cam').getContext('2d'); let lastMs = 0;
const crew = new Detector(() => new Worker(new URL('./detect.worker.js', import.meta.url), { type: 'module' }), {
  ready: () => { if (wanted) say(''); }, result: seen,
  gone: () => { for (const g of Object.values(gates)) g.see(false); }, // hold, and glide to wherever the person is by then
  failed: (e, again) => { if (!again) quit(); say('จับภาพไม่ได้: ' + e + (again ? ' กำลังลองใหม่…' : '')); },
});
function seen(d) {
  const trust = detected({ ...d, ms: lastMs }), c = $('cam');
  if (c.width !== d.frame.width || c.height !== d.frame.height) { c.width = d.frame.width; c.height = d.frame.height; }
  ctx.drawImage(d.frame, 0, 0);
  if (d.pose && !$('real').checked) { ctx.fillStyle = '#ffb454'; for (const p of d.pose) if (p.visibility > .5) ctx.fillRect(p.x * c.width - 5, p.y * c.height - 5, 10, 10); }
  if (video.srcObject || video.src) say(lens ? lens.text : trust !== 'lost' ? '' : gates.body.ever ? 'มองไม่เห็นตัวคน ค้างท่าไว้' : 'ยืนให้เห็นไหล่ทั้งสองข้างในภาพ');
  stats.n++; stats.took += d.took; const s = (performance.now() - stats.since) / 1000;
  if (s > 2) {
    const page = performance.memory?.usedJSHeapSize; // Chrome only; a page cannot see the worker's own heap or the GPU
    $('stats').textContent = `จับภาพ ${(stats.n / s).toFixed(0)} ครั้ง/วินาที · ${(stats.took / stats.n).toFixed(0)} ms · วาด ${(stats.drawn / s).toFixed(0)} fps${quality.level ? ` · ลดคุณภาพขั้น ${quality.level}` : ''} · RAM ตัวจับภาพ ${d.mb.toFixed(0)} MB${page ? ` หน้าเว็บ ${(page / 1e6).toFixed(0)} MB` : ''} (ไม่รวมการ์ดจอ)`;
    adapt(stats.n / s, stats.drawn / s); stats = { n: 0, took: 0, drawn: 0, since: performance.now() };
  }
}
const choose = () => { crew.want({ face: $('face').checked, hand: $('hand').checked }); if (!$('hand').checked) for (const s of ['left', 'right']) if (hand[s]) hand[s].lm = null; };
function adapt(detect, draw) { if (quality.see(detect, draw)) { renderer.setPixelRatio(Math.min(devicePixelRatio, quality.step.pixels)); if (vrm) renderer.render(scene, camera); } }
async function look() {
  if (video.readyState < 2 || video.paused) return; crew.tend(!gates.body.open); if (!crew.free) return;
  const { videoWidth: w, videoHeight: h } = video; if (w !== frame.w || h !== frame.h) { Object.assign(frame, { w, h }); settings(); }
  const k = quality.step.side / Math.max(w, h); lastMs = Math.max(performance.now(), lastMs + 1);
  await crew.see(video, lastMs, k < 1 ? { resizeWidth: Math.round(w * k), resizeHeight: Math.round(h * k) } : {}, quality.step.less);
}

// ---- drawing ----
let last = 0;
function step(dt) {
  for (const h of moving) h.update(dt);
  room(dt, sensor.live ? footY(ankle) : null); pose(); for (const n in faces) vrm.expressionManager.setValue(n, held.face[n].value);
  if (vrm.lookAt) { vrm.lookAt.yaw = held.face.lookX.value; vrm.lookAt.pitch = held.face.lookY.value; }
  const d = Math.min(dt, .25), n = Math.max(1, Math.ceil(d * 60)); for (let i = 0; i < n; i++) vrm.update(d / n); // springs need short steps
  renderer.render(scene, camera); shots.drawn();
}
function loop(now) {
  requestAnimationFrame(loop); if (now - last < 1000 / FPS - 4) return;
  const dt = (now - last) / 1000; last = now; stats.drawn = (stats.drawn ?? 0) + 1; look(); if (vrm) step(dt);
}

// ---- buttons ----
let facing = localStorage.getItem('facing') ?? 'user', wanted = false, awake;
const TROUBLE = {
  NotAllowedError: 'ยังไม่ได้อนุญาตให้ใช้กล้อง แตะไอคอนหน้าที่อยู่เว็บ อนุญาตกล้อง แล้วลองอีกครั้ง', NotFoundError: 'ไม่พบกล้องในเครื่องนี้',
  NotReadableError: 'กล้องถูกแอปอื่นใช้อยู่ ปิดแอปนั้นแล้วกดเปิดกล้องอีกครั้ง', TypeError: 'เบราว์เซอร์นี้เปิดกล้องไม่ได้ ใช้ Chrome และเปิดผ่าน https',
};
let opening = 0; const end = stream => { for (const t of stream?.getTracks() ?? []) t.stop(); };
function stop() { opening++; shots.stop(); sensor.stop(); end(video.srcObject); video.srcObject = null; awake?.release(); awake = null; }
async function start() {
  stop(); say('กำลังเปิดกล้อง…'); measured(''); sensor.listen(facing === 'user'); gates.body = new Gate(); const me = opening; // another camera, another place: start over from what is on the screen
  prepared.then(() => me === opening && crew.start());
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } });
    if (me !== opening) return end(stream); video.srcObject = stream; // stopped or started again meanwhile: no camera may stay on
    await video.play(); wanted = true; localStorage.setItem('seen', 1); $('hint').hidden = true; $('cam').hidden = false; if (!crew.ready) say('กำลังเตรียมตัวจับภาพ ครั้งแรกใช้เวลาสักครู่…'); $('start').textContent = 'ปิดกล้อง';
    for (const el of [$('stage'), $('cam')]) el.classList.toggle('mirror', facing === 'user');
    const lock = await navigator.wakeLock?.request('screen').catch(() => null); if (me === opening) awake = lock; else lock?.release();
  } catch (e) { if (me !== opening) return; wanted = false; stop(); $('cam').hidden = true; $('start').textContent = 'เปิดกล้อง'; say(TROUBLE[e.name] ?? 'เปิดกล้องไม่ได้: ' + e.message); }
}
function quit() { wanted = false; stop(); crew.stop(); $('cam').hidden = true; $('start').textContent = 'เปิดกล้อง'; say(''); }
$('start').onclick = () => wanted ? quit() : start();
$('flip').onclick = () => { facing = facing === 'user' ? 'environment' : 'user'; localStorage.setItem('facing', facing); recall(); if (wanted) start(); };
// Every camera has its own lens angle: set by hand, or measured by turning the phone.
const recall = () => { $('fov').value = localStorage.getItem('fov.' + facing) ?? $('fov').defaultValue; settings(); }; recall();
$('fov').addEventListener('input', () => { localStorage.setItem('fov.' + facing, $('fov').value); settings(); });
let lens = null;
function measured(text) { lens = sensor.path = null; $('lens').textContent = 'วัดมุมเลนส์'; if (text) $('lensOut').textContent = text; }
function measure(lm, ms) {
  lens.see(lm, aim, ms - sensor.latency, sensor.path, frame.w, frame.h); if (lens.fov === null) return;
  if (lens.fov) { $('fov').value = lens.fov; $('fov').dispatchEvent(new Event('input')); }
  measured(lens.fov ? `วัดได้ ${lens.fov.toFixed(1)}° วัดซ้ำควรต่างกันไม่เกิน 3°` : 'วัดไม่สำเร็จ คนต้องยืนนิ่ง และมือถือต้องหมุนอยู่กับที่'); $('sheet').open || $('sheet').showModal();
}
$('lens').onclick = () => {
  if (lens) return measured(''); if (!wanted) return measured('เปิดกล้องก่อน'); if (!sensor.live) return measured('เครื่องนี้ไม่มีเซนเซอร์การหมุน หรือยังไม่ได้อนุญาต');
  measured(''); lens = new LensRun(); sensor.path = []; $('lens').textContent = 'หยุดวัด'; $('sheet').close();
};
document.addEventListener('visibilitychange', () => { if (document.hidden) { stop(); crew.stop(); } else if (wanted) start(); }); // no camera and no detection while nobody looks: Android ends the biggest page first
$('version').textContent = 'ver. ' + VERSION; $('more').onclick = () => $('sheet').showModal(); $('close').onclick = () => $('sheet').close();
$('sheet').onclick = e => { if (e.target === $('sheet')) $('sheet').close(); };
$('face').onchange = $('hand').onchange = choose;

const STOCK = 'โมเดลตัวอย่าง';
async function refresh() { $('model').replaceChildren(...[STOCK, ...await models.list()].map(n => new Option(n, n === STOCK ? '' : n))); $('model').value = localStorage.getItem('model') ?? ''; if ($('model').selectedIndex < 0) $('model').value = ''; $('delete').disabled = !$('model').value; }
/** Puts on a model from the shelf; a broken one falls back to the sample. */
async function use(name) {
  say('กำลังเปิดโมเดล…');
  try { await wear((name && await models.read(name)) || await (await fetch('./sample.vrm')).blob()); localStorage.setItem('model', name); say(''); }
  catch (e) { if (!name) throw e; await use(''); say('เปิดโมเดลไม่ได้: ' + e.message); }
  await refresh();
}
$('model').onchange = () => use($('model').value);
$('delete').onclick = async () => { await models.remove($('model').value); await use(''); };
$('file').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return; say('กำลังเปิดโมเดล…');
  try { await wear(file); await models.save(file); localStorage.setItem('model', file.name); await refresh(); say(''); }
  catch (err) { await use(localStorage.getItem('model') ?? ''); say('เปิดโมเดลไม่ได้: ' + err.message); }
};

new ResizeObserver(settings).observe($('stage')); settings(); $('hint').hidden = !!localStorage.getItem('seen');
const prepared = offline(() => !wanted && !document.querySelector('dialog[open]')).then(choose); // the models are fetched once: first into the cache, then from there
await use(localStorage.getItem('model') ?? '').catch(e => say('เปิดโมเดลไม่ได้: ' + e.message));
if (sessionStorage.getItem('resume')) { sessionStorage.removeItem('resume'); start(); } else prepared.then(() => document.hidden || crew.start()); // after the avatar: both at once is the highest peak
requestAnimationFrame(loop);
if (import.meta.env.DEV) window.app = { world, sensor, get before() { return before; }, get f() { return f; }, held, gates, camera, frame, node, renderer, video, get vrm() { return vrm; } }; // for check.mjs
if (import.meta.env.DEV) window.crew = crew;
window.ready = true; shots.offer();
