// node test.js : synthetic skeletons with known poses must come back as the same bone directions.
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { OneEuro, gaze, matchHands, solveHand, solvePose } from './solver.js';
import { follow, move, pyramid } from './flow.js';
import { apart, palette, search } from './link.js';
import { World, anchorWeights, focal, fromView, ray, solvePosition, toView, viewFov } from './camera.js';
import { Gate, Held, jumped } from './hold.js';
import { Sensor, cameraTurn, phoneTurn } from './sensor.js';
import { LensRun, lensFrom } from './lens.js';
import { Reach, measureArms } from './reach.js';
import { Detector, Plan, RULES } from './cleaner.js';
import { faceOf } from './face.js';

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

// Quality: gives up one step after some slow seconds, and does not swing between two steps.
const { Quality } = await import('./quality.js');
const drive = (rates, n, q = new Quality()) => { const levels = []; for (let i = 0; i < n; i++) { q.see(...rates(q.level, i)); levels.push(q.level); } return { q, levels, steps: levels.filter((l, i) => i && l !== levels[i - 1]).length }; };
assert.equal(drive(() => [30, 30], 300).steps, 0, 'a fast phone is left alone');
assert.equal(drive((_, i) => i % 5 ? [20, 30] : [4, 12], 300).steps, 0, 'single stutters do not count');
assert.deepEqual(drive(() => [8, 20], 12).levels, [0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 3], 'a slow phone goes down in order and stays');
assert.equal(drive(() => [15, 27], 300, Object.assign(new Quality(), { level: 2 })).steps, 0, 'just good enough: nothing moves');
const edge = drive(l => l < 1 ? [10, 22] : [20, 30], 900); assert.ok(edge.steps <= 11 && edge.q.level === 1, `half an hour between two steps: ${edge.steps} changes`);
const cooled = drive((_, i) => i < 30 ? [8, 20] : [25, 30], 120); assert.equal(cooled.q.level, 0, 'back to full quality once the phone is fast again');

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

// Sensors. World: x right, y up; alpha = 0 looks along -z. Where do the camera and the top of its picture point?
const looks = (a, b, g, angle = 0, front = false) => { const q = cameraTurn(phoneTurn(a, b, g), angle, front); return [[0, 0, -1], [0, 1, 0], [1, 0, 0]].map(v => new Vector3(...v).applyQuaternion(q)); };
const c30 = Math.cos(Math.PI / 6);
for (const [what, args, look, top] of [
  ['upright, portrait', [0, 90, 0], [0, 0, -1], [0, 1, 0]], ['turned left 90 deg', [90, 90, 0], [-1, 0, 0], [0, 1, 0]],
  ['30 deg down', [0, 60, 0], [0, -.5, -c30], [0, c30, -.5]], ['30 deg up', [0, 120, 0], [0, .5, -c30], [0, c30, .5]],
  ['flat on a table', [0, 0, 0], [0, -1, 0], [0, 0, -1]],
  ['landscape, top to the left', [0, 0, -90, 90], [1, 0, 0], [0, 1, 0]], ['landscape, top to the right', [0, 0, 90, 270], [-1, 0, 0], [0, 1, 0]],
  ['landscape, 30 deg down', [0, 0, -60, 90], [c30, -.5, 0], [.5, c30, 0]],
  ['front camera', [0, 90, 0, 0, true], [0, 0, 1], [0, 1, 0]], ['front camera, glass 30 deg up', [0, 60, 0, 0, true], [0, .5, c30], [0, c30, -.5]],
  ['front camera, landscape', [0, 0, -90, 90, true], [-1, 0, 0], [0, 1, 0]],
]) { const [l, t, r] = looks(...args); near(l, look, what + ': looks'); near(t, top, what + ': top'); near(r, l.cross(t).toArray(), what + ': right'); }

// A frame gets the turn the phone had when the light came in, and the phone is calm or not.
const s = new Sensor(), q = new Quaternion(); s.turned(0, null, null, null);
assert.ok(!s.live && s.at(0, q).angleTo(new Quaternion()) === 0 && s.moving === 0, 'no sensor: nothing turns');
for (let i = 0; i < 300; i++) s.turned(i * 16, i * .5, 90, 0);
for (const [t, deg] of [[4000, 125], [4008, 125.25], [4784, 149.5], [9999, 149.5], [3200, 100]]) assert.ok(s.at(t + s.latency, q).angleTo(phoneTurn(deg, 90, 0)) < 1e-3, `history at ${t}`);
for (let i = 0; i < 60; i++) s.shaken(i * 16, { x: .1, y: -.1, z: .1 }, { alpha: 5, beta: 5, gamma: 0 }); assert.equal(s.moving, 0, 'a hand that stands still');
s.shaken(1000, { x: 1, y: 1, z: 0 }, null); assert.equal(s.moving, 1); s.shaken(3000, null, null); assert.equal(s.moving, 0);

// The room. seenBy = what the solver would say about a point that is fixed in the room.
const pan = deg => phoneTurn(deg, 80, 3), inCamera = (w, p) => p.clone().sub(w.camera).applyQuaternion(w.turn.value.clone().invert());
const run = (w, t, n, lost, moving, foot = () => null) => { for (let i = 0; i < n; i++) w.update(1 / 30, typeof t === 'function' ? t(i) : t, lost, moving, foot(i)); };
{ // without a sensor: exactly the camera at the origin of before
  const w = new World(), t = new Vector3(.3, -.8, -3); run(w, t, 30, false, 0); run(w, t, 30, true, 0);
  assert.ok(w.avatar.equals(t) && w.camera.length() === 0 && w.axes.angleTo(new Quaternion()) === 0);
}
{ // whatever the sensor says, the picture is what the solver said; and the room has no jump when still <-> moving flips
  const w = new World(); let big = 0, old;
  for (let i = 0; i < 400; i++) {
    w.turn.set(phoneTurn(i * 3 % 360, 90 + 40 * Math.sin(i / 9), 70 * Math.sin(i / 7)));
    const t = new Vector3(Math.sin(i / 20), -.8, -3 + .5 * Math.cos(i / 15)); w.update(1 / 30, t, false, i >> 4 & 1, Math.sin(i));
    assert.ok(inCamera(w, w.avatar).distanceTo(t) < 1e-9, 'picture unchanged');
  }
  const v = new World(); v.turn.set(pan(0)); run(v, new Vector3(0, -.8, -3), 60, false, 0); old = [v.camera.clone(), v.avatar.clone()];
  for (let i = 0; i < 200; i++) { v.update(1 / 30, new Vector3(i * .02, -.8, -3), false, i >> 3 & 1, null); big = Math.max(big, v.camera.distanceTo(old[0]), v.avatar.distanceTo(old[1])); old = [v.camera.clone(), v.avatar.clone()]; }
  assert.ok(big < .021, `1.99 m in steps of 2 cm, shared: largest step ${big}`);
  assert.ok(v.camera.length() > .8 && v.avatar.x - v.camera.x > 1.9, 'both of them walked');
}
{ // the foot comes down to the floor, a jump stays a jump, a camera that is carried moves and the avatar does not
  const w = new World(), ankle = -.9; w.turn.set(pan(0)); let hop = 0; const t = new Vector3(0, 0, -3), foot = () => w.avatar.y + ankle + hop; // ankle: joint as seen from the avatar's origin
  run(w, t, 600, false, 0, foot); assert.ok(Math.abs(foot()) < .02, `on the floor: ${foot()}`);
  let top = 0; run(w, t, 15, false, 0, i => { hop = .3 * Math.sin(Math.PI * i / 15); top = Math.max(top, foot()); return foot(); }); hop = 0;
  assert.ok(top > .27 && Math.abs(foot()) < .03, `jump of 30 cm: ${top}, then ${foot()}`);
  const a = w.avatar.clone(), c = w.camera.clone(); run(w, i => new Vector3(i * .01, 0, -3), 100, false, 1); assert.ok(w.avatar.distanceTo(a) < 1e-9 && w.camera.distanceTo(c) > .9);
}
{ // lost: the phone pans 30 deg, the avatar stays in the room and leaves the picture to the right side; found again: no jump
  const w = new World(), t = new Vector3(.2, -.8, -3), turnOf = new Quaternion(); w.turn.set(pan(0)); run(w, t, 90, false, 0); const a = w.avatar.clone(), h = w.axes.clone();
  for (let i = 1; i <= 30; i++) { w.turn.set(pan(i)); w.update(1 / 30, t, true, .5, null); } run(w, t, 30, true, 1);
  assert.ok(w.avatar.distanceTo(a) < 1e-9 && w.camera.length() < 1e-9 && w.axes.angleTo(h) < 1e-6, 'stays where it was');
  const seen = inCamera(w, a); assert.ok(Math.abs((Math.atan2(seen.x, -seen.z) - Math.atan2(t.x, -t.z)) * 180 / Math.PI - 30) < 2, `camera turned left, so the avatar is 30 deg further right: ${seen.toArray()}`);
  const there = w.back(t.clone(), turnOf); w.update(1 / 30, there, false, .5, null);
  assert.ok(there.distanceTo(seen) < 1e-6 && w.avatar.distanceTo(a) < 1e-6 && w.axes.clone().multiply(turnOf).angleTo(h) < 1e-3, 'comes back from where it stood');
  w.turn.set(pan(200)); run(w, there, 90, true, 0); assert.equal(w.back(there.clone(), turnOf), null, 'behind the camera');
}
{ // a close-up without hips, phone tilted 30 deg up: the body hangs along gravity, not along the picture
  const q = cameraTurn(phoneTurn(40, 120, 0), 0, false), inv = q.clone().invert(), lm = cropped.map(p => { const v = new Vector3(p.x, -p.y, -p.z).applyQuaternion(inv); return { x: v.x, y: -v.y, z: -v.z, visibility: p.visibility }; });
  const hips = q.clone().multiply(solvePose(lm, { upright: new Vector3(0, 1, 0).applyQuaternion(inv) }).rot.hips);
  near(new Vector3(0, 1, 0).applyQuaternion(hips), [0, 1, 0], 'upright in the room'); near(new Vector3(0, 0, 1).applyQuaternion(hips), [Math.sin(.5), 0, Math.cos(.5)], 'facing is kept');
}

// Lens angle. Exact first, then whole measurements with everything that goes wrong in a hand: the lens rides on an arc, the person sways,
// landmarks are off by .4% here and another .4% there, the gyro and the accelerometer drift. The same seed every time.
const dummy = [[0, 1.6, .1], [.07, 1.6, 0], [-.07, 1.6, 0], [.18, 1.4, 0], [-.18, 1.4, 0], [.1, .9, 0], [-.1, .9, 0]].map(p => new Vector3(...p)), shot = (q, at, f, w, h) => dummy.map(p => { const v = p.clone().sub(at).applyQuaternion(q.clone().invert()); return { x: .5 + v.x / -v.z * f * h / w, y: .5 - v.y / -v.z * f }; });
for (const [w, h] of [[480, 640], [640, 480]]) for (const fov of [55, 67, 85]) {
  const views = [13, -13].map(yaw => { const q = phoneTurn(yaw, 85, 4), at = new Vector3(0, 1.3, 2.5); return { q, pts: shot(q, at, focal(fov, w, h), w, h) }; });
  assert.ok(Math.abs(lensFrom(...views, new Vector3(), w, h).fov - fov) < .05, `lens ${fov}`);
}
let seed = 1; const rnd = () => (seed = seed * 48271 % 2147483647) / 2147483647, g = s => s * Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
function measureLens({ fov, arc, far, time, half, deaf }) {
  const w = 480, h = 640, f = focal(fov, w, h), s = new Sensor(), r = new LensRun(), q = new Quaternion(), away = new Vector3(), tilt = 90 + g(6), roll = g(4), bias = [g(.1), g(.1), g(.1)];
  let side = 1, start = 0, gyro = 0, off, slope; s.latency = 0; s.path = [];
  for (let k = 0; k < 3600 && r.fov === null; k++) { // 60 Hz; rest 1.3 s, turn, rest on the other side
    const t = k / 60; if (!off || t - start > 1.3 + time) { if (off) { start = t; side = -side; gyro += g(.4); } const all = [g(.004), g(.004)]; off = dummy.map(() => [all[0] + g(.004), all[1] + g(.004)]); slope = [g(.05), g(.05), g(.05)]; away.set(g(.02), 0, g(.02)); }
    const u = Math.min(1, Math.max(0, (t - start - 1.3) / time)), k2 = -2 * half * side * Math.PI / 180, yaw = half * side * (1 - 2 * u ** 3 * (10 - 15 * u + 6 * u * u)), rate = k2 * 30 * (u * (1 - u)) ** 2 / time, push = k2 * (60 * u - 180 * u * u + 120 * u ** 3) / time ** 2;
    const level = phoneTurn(yaw, 90, 0), ahead = new Vector3(0, 0, -1).applyQuaternion(level), left = new Vector3(-1, 0, 0).applyQuaternion(level);
    s.turned(t * 1000, yaw + gyro + g(.03), tilt, roll); s.at(t * 1000, q);
    const a = left.multiplyScalar(arc * push).addScaledVector(ahead, -arc * rate * rate).multiplyScalar(deaf ? 0 : 1).add(new Vector3(...bias.map((b, i) => b + slope[i] * (t - start) + g(.12)))).applyQuaternion(q.clone().invert());
    s.shaken(t * 1000, a, null); if (k % 4) continue;
    const pts = shot(phoneTurn(yaw, tilt, roll), ahead.multiplyScalar(arc).add(away).add(new Vector3(0, 1.3, far)), f, w, h), lm = [];
    [0, 7, 8, 11, 12, 23, 24].forEach((n, i) => { lm[n] = { x: pts[i].x + (off[i][0] + g(.003)) * h / w, y: pts[i].y + off[i][1] + g(.003), visibility: 1 }; });
    r.see(lm, q, t * 1000, s.path, w, h);
  }
  return r.fov ? Math.abs(Math.tan(fov * Math.PI / 360) / Math.tan(r.fov * Math.PI / 360) - 1) * 100 : null;
}
const many = o => { const all = Array.from({ length: 150 }, () => { const fov = 55 + 30 * rnd(); return measureLens({ fov, half: fov * .17 + 2 * rnd(), far: 2 + 1.2 * rnd(), time: 1 + rnd(), arc: .5 * rnd(), ...o }); }), ok = all.filter(x => x !== null).sort((a, b) => a - b); return { median: ok[ok.length >> 1] ?? null, p95: ok[Math.floor(ok.length * .95)], done: ok.length / all.length }; };
const honest = many({}), deaf = many({ deaf: true, arc: .4 }); if (process.argv.includes('-v')) console.log('lens, % of focal length', honest, 'accelerometer silent', deaf);
assert.ok(honest.median < 2.5 && honest.p95 < 7 && honest.done > .75, `lens measured: ${JSON.stringify(honest)}`);
assert.ok(deaf.median > 10, 'and this is why the accelerometer is needed');
{ const s = new Sensor(); s.path = []; s.turned(0, 0, 90, 0); s.shaken(1, { x: 0, y: 0, z: 0 }, null); assert.equal(s.path.length, 0, 'a phone that only ever says zero has no accelerometer: the run is refused'); }
// Reach: an avatar of other proportions (narrow, long arms) must put its wrist on the person's, also when the pose model gets the forearm's depth wrong.
const JOINTS = { hips: [0, .8, 0], spine: [0, .9, 0], chest: [0, 1, 0], leftUpperArm: [.08, 1.1, 0], leftLowerArm: [.28, 1.1, 0], leftHand: [.47, 1.1, 0], rightUpperArm: [-.08, 1.1, 0], rightLowerArm: [-.28, 1.1, 0], rightHand: [-.47, 1.1, 0] };
const arms = measureArms(b => new Vector3(...JOINTS[b])), lens = { f: focal(67, 480, 640), w: 480, h: 640 };
const wristOf = (rot, s, k, root) => { const at = new Vector3(), bone = (b, v) => at.add(v.clone().applyQuaternion(worldQ(rot, b)));
  bone(null, arms[s].hips); bone('hips', arms[s].spine); bone('spine', arms[s].chest); bone('chest', arms[s].shoulder); bone(s + 'UpperArm', new Vector3(k * arms[s].upper, 0, 0)); bone(s + 'LowerArm', new Vector3(k * arms[s].fore, 0, 0)); return at.add(root); };
const film = (P, t) => { const x = P.x + t.x, y = -P.y + t.y, z = -P.z + t.z; return { x: .5 + x / -z * lens.f * lens.h / lens.w, y: .5 - y / -z * lens.f, visibility: P.visibility ?? 1 }; };
/** The person stands at `stand`; the pose model sees the arm as `told`. @returns how far the wrist is off (picture heights), its depth, the pose */
function reachOnce(r, side, k, truth, told, t, { fist = true, vis = 1 } = {}) {
  const stand = new Vector3(0, -.45, -.8), root = new Vector3(0, -1.1, -.55), real = person(truth), world = person(told), i = k === 1 ? 15 : 16; real[i].visibility = vis;
  const image = real.map(p => film(p, stand)), wrist = real[i], h = hand(k).map(p => ({ x: p.x, y: p.y, z: p.z }));
  const seen = fist && { lm: h, image: h.map(p => film({ x: p.x + wrist.x, y: p.y + wrist.y, z: p.z + wrist.z }, stand)) }, solved = solvePose(world), plain = solvePose(world);
  r.apply(solved, side, arms[side], root, image, world, seen, lens, t);
  const at = wristOf(solved.rot, side, k, root), p = { x: .5 + at.x / -at.z * lens.f * lens.h / lens.w, y: .5 - at.y / -at.z * lens.f };
  return { off: Math.hypot((p.x - image[i].x) * lens.w / lens.h, p.y - image[i].y), far: -at.z, solved, plain };
}
for (const [side, k] of [['left', 1], ['right', -1]]) {
  const up = { arm: [.5, -1, 0], fore: [0, 1, 0] }, wrong = { arm: [.5, -1, 0], fore: [0, .6, 1] }; let got; const r = new Reach();
  for (let i = 0; i < 40; i++) got = reachOnce(r, side, k, up, wrong, i / 25);
  assert.ok(got.off < .005, `${side} wrist covers the person's: ${got.off}`); assert.ok(got.far > .38, `the hand is not in front of the lens: ${got.far}`);
  assert.ok(got.solved.world[side + 'Hand'].angleTo(worldQ(got.solved.rot, side + 'Hand')) < 1e-6, 'rot and world agree');
  for (let i = 40; i < 80; i++) got = reachOnce(r, side, k, up, wrong, i / 25, { vis: .1 });
  for (const b of ['UpperArm', 'LowerArm']) assert.ok(got.solved.rot[side + b].angleTo(got.plain.rot[side + b]) < .02, 'a wrist nobody sees is left to the solver');
  // Sweep the straight arm through the end of its reach and out of the picture: no step is much larger than the person's own (1.5 deg).
  let last = null, most = 0; const sweep = new Reach();
  for (let i = 0; i < 120; i++) {
    const a = -1.2 + i * .026, d = [Math.cos(a), Math.sin(a), .2], { solved: { world: q } } = reachOnce(sweep, side, k, { arm: d, fore: d }, { arm: d, fore: d }, i / 25), dirs = ['UpperArm', 'LowerArm'].map(b => new Vector3(k, 0, 0).applyQuaternion(q[side + b]));
    if (last && i > 12) most = Math.max(most, ...dirs.map((v, j) => v.angleTo(last[j]) * 57.3)); last = dirs;
  }
  assert.ok(most < 6, `the arm does not snap: ${most.toFixed(1)} deg in one step`);
}
{ const eye = new Held(1, (a, b, k) => a + (b - a) * k); eye.set(1); for (let i = 0; i < 60; i++) eye.update(1 / 30); eye.set(0); for (let i = 0; i < 15; i++) eye.update(1 / 30); assert.ok(eye.value < .01, 'zero is a target too: shut eyes open again'); }

// Face. An unknown model gets the standard expressions it has, a VRoid one its parts, a perfect-sync one the 52 values.
const smiling = { eyeBlinkLeft: .7, eyeBlinkRight: .1, jawOpen: .2, mouthSmileLeft: .8, mouthSmileRight: .6, browDownLeft: .3, cheekPuff: .4 }, expr = names => Object.fromEntries(Object.entries(faceOf(names)).map(([n, f]) => [n, f(smiling)]));
assert.deepEqual(Object.keys(expr(['happy', 'neutral', 'blinkLeft'])).sort(), ['blinkLeft', 'happy']); assert.ok(Math.abs(expr(['happy']).happy - .7) < 1e-9);
{ const r = expr(['happy', 'smile', 'blinkLeft', 'blinkRight']); assert.ok(!('happy' in r) && r.blinkLeft === 1 && r.blinkRight === 0, 'a smile neither shuts the eyes nor hides a wink'); }
{ const all = 'BrowDownLeft BrowDownRight BrowInnerUp BrowOuterUpLeft BrowOuterUpRight CheekPuff CheekSquintLeft CheekSquintRight EyeBlinkLeft EyeBlinkRight EyeSquintLeft EyeSquintRight EyeWideLeft EyeWideRight JawForward JawLeft JawOpen JawRight MouthClose MouthDimpleLeft MouthDimpleRight MouthFrownLeft MouthFrownRight MouthFunnel MouthLeft MouthLowerDownLeft MouthLowerDownRight MouthPressLeft MouthPressRight MouthPucker MouthRight MouthRollLower'.split(' ');
  const r = expr([...all, 'happy', 'aa', 'EyeLookUpLeft']); assert.ok(Object.keys(r).length === all.length && r.CheekPuff === .4 && r.EyeBlinkLeft === 1 && r.MouthPucker === 0, 'perfect sync'); }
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

// A body moved between two pictures: its surface tells by how much; its colours tell where it went.
{
  const w = 120, h = 160, pic = f => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([...f(x, y), 255], 4 * (y * w + x)); return d; };
  const cloth = (x, y) => { const v = 120 + 40 * Math.sin(x / 5 + y / 9) + 40 * Math.cos(y / 6 - x / 11) + 20 * Math.sin(x * y / 300); return [v, v, v]; };
  const body = Array.from({ length: 33 }, () => ({ x: .5, y: .5, z: 0, visibility: 1 })); for (const [i, x, y] of [[11, .7, .3], [12, .3, .3], [23, .65, .8], [24, .35, .8], [13, .8, .5], [14, .2, .5]]) Object.assign(body[i], { x, y });
  const A = pyramid(pic(cloth), w, h), s = follow(A, pyramid(pic((x, y) => cloth(x - 7.3, y + 4.6)), w, h), body), [x, y] = move(s, 60, 80);
  assert.ok(Math.abs(x - 67.3) < .3 && Math.abs(y - 75.4) < .3, 'surface followed'); assert.equal(follow(A, pyramid(pic(() => [90, 90, 90]), w, h), body), null, 'nothing to follow on a wall');
  const coat = (dx, dy) => pic((x, y) => Math.abs(x - 60 - dx) < 24 && Math.abs(y - 88 - dy) < 40 ? [200, 30, 30] : [60, 90, 120]), here = { a: 1, b: 0, x: 0, y: 0 }, table = palette(coat(0, 0), w, h, body);
  const l = search(table, coat(-16, 20), w, h, here, body); assert.ok(Math.abs(l.x + 16) < 6 && Math.abs(l.y - 20) < 6, 'coat found again'); assert.equal(search(table, coat(300, 0), w, h, here, body), null, 'no coat, nobody');
  assert.equal(apart(body, body, w, h), 0);
}
console.log('all OK');
