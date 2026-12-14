// node test.js : synthetic skeletons with known poses must come back as the same bone directions.
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { OneEuro, gaze, matchHands, solveHand, solvePose } from './solver.js';
import { anchorWeights, focal, fromView, ray, solvePosition, toView, viewFov } from './camera.js';
import { Gate, Held, jumped } from './hold.js';
import { Detector, Plan, RULES } from './cleaner.js';

const PARENT = { spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck' };
for (const s of ['left', 'right']) Object.assign(PARENT, { [s + 'UpperArm']: 'chest', [s + 'LowerArm']: s + 'UpperArm', [s + 'Hand']: s + 'LowerArm',
  [s + 'UpperLeg']: 'hips', [s + 'LowerLeg']: s + 'UpperLeg', [s + 'Foot']: s + 'LowerLeg' });
const worldQ = (rot, b) => (b ? worldQ(rot, PARENT[b]).multiply(rot[b] ?? new Quaternion()) : new Quaternion());
const dir = (rot, b, rest) => new Vector3(...rest).applyQuaternion(worldQ(rot, b));
const near = (v, e, msg) => assert.ok(v.distanceTo(new Vector3(...e).normalize()) < 1e-3, `${msg}: ${v.toArray().map(n => n.toFixed(3))}`);

// Subject facing the camera in three.js axes (left = +x, front = +z); converted to MediaPipe axes at the end.
function person({ arm = [1, 0, 0], fore = arm, thigh = [0, -1, 0], shin = [0, -1, 0], yaw = 0 } = {}) {
  const P = Array.from({ length: 33 }, () => new Vector3()), step = (a, d, l) => a.clone().add(new Vector3(...d).normalize().multiplyScalar(l));
  P[0].set(0, .64, .10); P[7].set(.07, .64, 0); P[8].set(-.07, .64, 0);
  [[0, 1], [1, -1]].forEach(([o, k]) => {
    const m = ([x, y, z]) => [x * k, y, z];
    P[11 + o].set(.17 * k, .48, 0); P[13 + o] = step(P[11 + o], m(arm), .28); P[15 + o] = step(P[13 + o], m(fore), .25);
    P[17 + o] = step(P[15 + o], m(fore), .08); P[19 + o] = P[17 + o].clone();
    P[23 + o].set(.1 * k, 0, 0); P[25 + o] = step(P[23 + o], m(thigh), .42); P[27 + o] = step(P[25 + o], m(shin), .4);
    P[29 + o] = step(P[27 + o], [0, -1, 0], .05); P[31 + o] = step(P[29 + o], [0, 0, 1], .2);
  });
  return P.map(v => v.applyAxisAngle(new Vector3(0, 1, 0), yaw)).map(v => ({ x: v.x, y: -v.y, z: -v.z, visibility: 1 }));
}

const t = solvePose(person());
for (const [b, q] of Object.entries(t.rot)) if (!['neck', 'head'].includes(b)) assert.ok(q.angleTo(new Quaternion()) < 1e-3, `T-pose should be identity: ${b}`);
near(dir(t.rot, 'head', [0, 0, 1]).setY(0).normalize(), [0, 0, 1], 'head faces camera');

const up = solvePose(person({ arm: [.2, 1, 0], fore: [0, 0, 1] }));
near(dir(up.rot, 'leftUpperArm', [1, 0, 0]), [.2, 1, 0], 'left arm up');
near(dir(up.rot, 'rightUpperArm', [-1, 0, 0]), [-.2, 1, 0], 'right arm up');
near(dir(up.rot, 'leftLowerArm', [1, 0, 0]), [0, 0, 1], 'forearm forward');

const sq = solvePose(person({ thigh: [.2, -.3, 1], shin: [0, -1, -.3] }));
near(dir(sq.rot, 'leftUpperLeg', [0, -1, 0]), [.2, -.3, 1], 'squat thigh');
near(dir(sq.rot, 'rightLowerLeg', [0, -1, 0]), [0, -1, -.3], 'squat shin');
assert.ok(sq.hipHeight < t.hipHeight * .7, 'hips drop in a squat');

const turned = solvePose(person({ yaw: Math.PI / 3 }));
near(dir(turned.rot, 'hips', [0, 0, 1]), [Math.sin(Math.PI / 3), 0, Math.cos(Math.PI / 3)], 'turn left 60 deg');
assert.ok(solvePose(person({ yaw: .4 }), { yawOffset: -.4 }).rot.hips.angleTo(new Quaternion()) < 1e-3, 'yaw knob cancels camera angle');

const hidden = person({ thigh: [0, -.3, 1] }); hidden[25].visibility = .3;
assert.ok(solvePose(hidden).rot.leftUpperLeg, 'occluded limb still follows the estimate');
for (const i of [25, 26, 27, 28]) hidden[i].visibility = .01; // seated at a desk: legs out of frame
const desk = solvePose(hidden);
assert.ok(!desk.rot.leftUpperLeg && desk.hipHeight === desk.legLength, 'out-of-frame legs: no rotation, standing height');

const cropped = person({ yaw: .5 }); // head and shoulders only, with a nonsense body guessed below the picture
for (const i of [23, 24, 25, 26, 27, 28]) { cropped[i].y = -1.5 - .1 * i; cropped[i].visibility = .3; }
const bust = solvePose(cropped);
near(dir(bust.rot, 'hips', [0, 1, 0]), [0, 1, 0], 'no hips in view: stay upright');
near(dir(bust.rot, 'hips', [0, 0, 1]), [Math.sin(.5), 0, Math.cos(.5)], 'and turn with the shoulders');
assert.ok(!bust.rot.leftUpperLeg && bust.hipHeight === bust.legLength, 'no hips in view: legs rest');

const f = new OneEuro(); let out, raw = 0, smooth = 0, prev;
for (let i = 0; i < 200; i++) { const n = (i % 2 ? .01 : -.01); out = f.filter([1 + n], i / 30)[0]; if (i > 50) { raw += .02; smooth += Math.abs(out - prev); } prev = out; }
assert.ok(Math.abs(out - 1) < .01 && smooth < raw * .4, 'filter removes jitter');
// Hands: straight out = identity; a fist curls 3 x 90 deg about the knuckle axis; palm forward = 90 deg of roll shared with the forearm.
function hand(k, curl = 0, roll = 0) {
  const P = [new Vector3()], axis = new Vector3(0, 0, -k);
  for (const [z, len] of [[.03, .03], [.02, .04], [0, .04], [-.01, .04], [-.02, .035]]) {
    let at = new Vector3(z === .03 ? .03 * k : .09 * k, 0, z === 0 ? 0 : z); const d = new Vector3(k, 0, 0); P.push(at.clone());
    for (let i = 0; i < 3; i++) { d.applyAxisAngle(axis, curl); at = at.clone().addScaledVector(d, len); P.push(at); }
  }
  return P.map(v => v.applyAxisAngle(new Vector3(1, 0, 0), roll)).map(v => ({ x: v.x, y: -v.y, z: -v.z }));
}
for (const [side, k] of [['left', 1], ['right', -1]]) {
  let s = solvePose(person()); solveHand(hand(k), side, s);
  for (const b of ['Hand', 'LowerArm', 'IndexProximal', 'LittleDistal']) assert.ok(s.rot[side + b].angleTo(new Quaternion()) < .02, `flat hand: ${side}${b}`);
  s = solvePose(person()); solveHand(hand(k, Math.PI / 3), side, s);
  const down = new Vector3(k, 0, 0).applyQuaternion(s.rot[side + 'IndexProximal']);
  assert.ok(down.y < -.8, `${side} finger curls toward the palm: ${down.y}`);
  s = solvePose(person()); solveHand(hand(k, 0, -Math.PI / 2), side, s);
  assert.ok(Math.abs(s.rot[side + 'LowerArm'].angleTo(new Quaternion()) - Math.PI / 4) < .02 && Math.abs(s.rot[side + 'Hand'].angleTo(new Quaternion()) - Math.PI / 4) < .02, 'roll is shared');
}
const wrists = Array.from({ length: 33 }, () => ({ x: 0, y: 0 })); wrists[15] = { x: .7, y: .5 }; wrists[16] = { x: .3, y: .5 };
assert.deepEqual(matchHands([[{ x: .31, y: .5 }], [{ x: .69, y: .52 }]], wrists), { right: 0, left: 1 });
assert.deepEqual(matchHands([[{ x: .5, y: .95 }]], wrists), {}, 'a hand far from both wrists belongs to someone else');

const g0 = { eyeLookOutLeft: .6, eyeLookInLeft: 0, eyeLookInRight: .6, eyeLookOutRight: 0, eyeLookDownLeft: .2, eyeLookUpLeft: 0, eyeLookDownRight: .2, eyeLookUpRight: 0 };
assert.ok(Math.abs(gaze(g0).x - .6) < 1e-9 && Math.abs(gaze(g0).y - .2) < 1e-9, 'both eyes to the subject\'s left, slightly down');

// Camera: project a body from a known place, then find that place again. Portrait and landscape, near and far, off to the side.
const body = [[.17, 1.4, .02], [-.17, 1.4, 0], [.1, .9, 0], [-.1, .92, -.03], [.03, 1.62, .08], [-.03, 1.62, .08]].map(p => new Vector3(...p));
for (const [w, h] of [[480, 640], [640, 480]]) for (const [x, y, z] of [[0, -1, -3], [.6, -1.1, -1.5], [-.3, -1.5, -.8]]) {
  const f = focal(67, w, h), t = new Vector3(x, y, z);
  const image = P => { const q = P.clone().add(t); return { x: .5 + q.x / -q.z * f * h / w, y: .5 - q.y / -q.z * f }; };
  const solve = noise => solvePosition(body.map((P, i) => { const p = image(P); return { P, ...ray({ x: p.x + noise * (i % 2 ? 1 : -1), y: p.y + noise * (i % 3 ? 1 : -1) }, f, w, h), w: 1 }; }));
  assert.ok(solve(0).distanceTo(t) < 1e-6, 'exact landmarks give the exact place');
  assert.ok(solve(.002).distanceTo(t) < .03 * Math.abs(z), 'small errors stay small');
  assert.ok(fromView(toView(t)).distanceTo(t) < 1e-9);
}
assert.equal(solvePosition([{ P: body[0], x: 0, y: 0, w: 1 }]), null, 'one joint has no depth');
assert.ok(Math.abs(focal(67, 480, 640) * 640 - focal(67, 640, 480) * 480) < 1e-9, 'turning the phone keeps the lens');
const f43 = focal(67, 480, 640); // portrait frame on a taller screen: full height; on a wide screen: cut top and bottom
assert.ok(Math.abs(viewFov(f43, 480, 640, 384 / 832) - 67) < 1e-9 && viewFov(f43, 480, 640, 2) < 30);
const whole = Array.from({ length: 33 }, () => ({ x: .5, y: .5, visibility: 1 })), close = whole.map((p, i) => i > 22 ? { ...p, y: 1.4 } : p);
assert.ok(anchorWeights(whole)[23] === 1 && anchorWeights(whole)[2] < .2 && anchorWeights(close)[23] === 0 && anchorWeights(close)[2] === 1, 'body hangs on the hips, a close-up on the eyes');

// Hold: freeze while lost, do not believe a single frame, then come back without a jump.
const gate = new Gate(), seenAs = [1, 1, 1, 1, 0, 0, 1, 0, 1, 1, 1, 1].map(x => gate.see(!!x));
assert.deepEqual(seenAs, ['wait', 'wait', 'back', 'ok', 'lost', 'lost', 'wait', 'lost', 'wait', 'wait', 'back', 'ok']);
const held = new Held(0, (a, b, k) => a + (b - a) * k); held.set(1);
for (let i = 0; i < 60; i++) held.update(1 / 30);
assert.ok(Math.abs(held.value - 1) < 1e-3, 'reaches the target'); const frozen = held.value;
for (let i = 0; i < 300; i++) held.update(1 / 30);
assert.ok(Math.abs(held.value - frozen) < 1e-3, 'ten seconds without tracking: still there');
held.set(5, true); let biggest = 0, t90 = 0;
for (let i = 1; i <= 45; i++) { const v = held.value; held.set(5); held.update(1 / 30); biggest = Math.max(biggest, held.value - v); if (!t90 && held.value > 4.6) t90 = i / 30; if (i === 1) assert.ok(held.value - v < .4, 'starts gently'); }
assert.ok(biggest < 1.2 && t90 > .2 && t90 < .8, `glides back: largest step ${biggest.toFixed(2)} of 4, 90% after ${t90.toFixed(2)} s`);
assert.ok(jumped(new Vector3(), new Vector3(1.5, 0, 0), .07) && !jumped(new Vector3(), new Vector3(.2, 0, 0), .07));

// Cleaner: replace the worker when it has grown or is old, sooner while nobody is tracked; give up after a few failures in a row.
const plan = new Plan(); plan.begin(0);
assert.equal(plan.due(1, 100, true), '', 'loading is not growth'); assert.equal(plan.due(RULES.warm, 110, true), '');
assert.equal(plan.due(99, 110 + RULES.grown + 1, false), '', 'someone is in the picture: wait'); assert.equal(plan.due(99, 110 + RULES.grown + 1, true), 'grown'); assert.equal(plan.due(99, 110 + RULES.most + 1, false), 'grown');
assert.equal(plan.due(RULES.old + 1, 110, false), ''); assert.equal(plan.due(RULES.old + 1, 110, true), 'old'); assert.equal(plan.due(RULES.oldest + 1, 110, false), 'old');
assert.deepEqual(Array.from({ length: RULES.tries + 1 }, () => plan.failed()), [1, 2, 4, 8, 16, null]);
plan.begin(0); plan.due(RULES.healthy + 1, 0, false); assert.equal(plan.failed(), 1, 'after a good minute it counts from the start');

// Every bitmap is closed or handed over, whatever happens to the worker meanwhile.
const made = [], bitmaps = [], bitmap = () => { const b = { open: true, close() { b.open = false; } }; bitmaps.push(b); return b; }; let cameraOn = true;
globalThis.createImageBitmap = async () => { if (!cameraOn) throw new Error('no picture'); return bitmap(); };
const boss = new Detector(() => { const w = { sent: [], postMessage(m) { w.sent.push(m); }, terminate() { w.dead = true; } }; made.push(w); return w; }, { ready() {}, gone() {}, failed() {}, result(d) { if (d.bad) throw new Error('bad'); } });
const answer = (w, data) => w.onmessage({ data: { mb: 1, ...data } });
boss.want({ face: true, hand: true }); assert.equal(made.length, 0, 'nothing starts by itself'); boss.start(); boss.start(); assert.equal(made.length, 1);
assert.ok(!boss.free); answer(made[0], { ready: true }); assert.ok(boss.free && boss.ready);
await boss.see(null, 1); assert.ok(!boss.free); answer(made[0], { frame: bitmaps[0] }); assert.ok(boss.free && !bitmaps[0].open, 'shown, then closed');
await boss.see(null, 2); assert.throws(() => answer(made[0], { frame: bitmaps[1], bad: true })); assert.ok(boss.free && !bitmaps[1].open, 'closed although drawing failed');
cameraOn = false; await boss.see(null, 3); assert.ok(boss.free, 'no picture: the next one may come'); cameraOn = true;
const late = boss.see(null, 4); boss.want({ face: false, hand: true }); await late; assert.ok(made[0].dead && made.length === 2 && !bitmaps[2].open, 'face off = new worker; the picture for the old one is closed');
answer(made[0], { frame: bitmaps[2] }); assert.ok(!boss.free, 'the old worker has nothing to say');
boss.want({ face: true, hand: true }); assert.equal(made.length, 2, 'face on = same worker'); answer(made[1], { ready: true }); assert.ok(!boss.free, 'still loading the face'); answer(made[1], { ready: true }); assert.ok(boss.free);
boss.stop(); assert.ok(made[1].dead && !boss.free && boss.worker === null);
console.log('all OK');
