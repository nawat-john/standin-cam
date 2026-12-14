// node test.js : synthetic skeletons with known poses must come back as the same bone directions.
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { OneEuro, gaze, matchHands, solveHand, solvePose } from './solver.js';
import { anchorWeights, focal, fromView, ray, solvePosition, toView, viewFov } from './camera.js';
import { Gate, Held, jumped } from './hold.js';
import { Reach, measureArms } from './reach.js';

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

// Reach: an avatar of other proportions (narrow, long arms) must put its wrist on the person's, also when the pose model gets the forearm's depth wrong.
const JOINTS = { hips: [0, .8, 0], spine: [0, .9, 0], chest: [0, 1, 0], leftUpperArm: [.08, 1.1, 0], leftLowerArm: [.28, 1.1, 0], leftHand: [.47, 1.1, 0], rightUpperArm: [-.08, 1.1, 0], rightLowerArm: [-.28, 1.1, 0], rightHand: [-.47, 1.1, 0] };
const arms = measureArms(b => new Vector3(...JOINTS[b])), lens = { f: focal(67, 480, 640), w: 480, h: 640 };
const wristOf = (rot, s, k, root) => { const at = new Vector3(), bone = (b, v) => at.add(v.clone().applyQuaternion(worldQ(rot, b)));
  bone(null, arms[s].hips); bone('hips', arms[s].spine); bone('spine', arms[s].chest); bone('chest', arms[s].shoulder); bone(s + 'UpperArm', new Vector3(k * arms[s].upper, 0, 0)); bone(s + 'LowerArm', new Vector3(k * arms[s].fore, 0, 0)); return at.add(root); };
const shot = (P, t) => { const x = P.x + t.x, y = -P.y + t.y, z = -P.z + t.z; return { x: .5 + x / -z * lens.f * lens.h / lens.w, y: .5 - y / -z * lens.f, visibility: P.visibility ?? 1 }; };
/** The person stands at `stand`; the pose model sees the arm as `told`. @returns how far the wrist is off (picture heights), its depth, the pose */
function reachOnce(r, side, k, truth, told, t, { fist = true, vis = 1 } = {}) {
  const stand = new Vector3(0, -.45, -.8), root = new Vector3(0, -1.1, -.55), real = person(truth), world = person(told), i = k === 1 ? 15 : 16; real[i].visibility = vis;
  const image = real.map(p => shot(p, stand)), wrist = real[i], h = hand(k).map(p => ({ x: p.x, y: p.y, z: p.z }));
  const seen = fist && { lm: h, image: h.map(p => shot({ x: p.x + wrist.x, y: p.y + wrist.y, z: p.z + wrist.z }, stand)) }, solved = solvePose(world), plain = solvePose(world);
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
console.log('all OK');
