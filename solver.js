// MediaPipe pose world landmarks -> local rotations for three-vrm normalized bones (T-pose, axes = world).
// Pure math, no DOM: shared by the page and the node test.
import { Matrix4, Quaternion, Vector3 } from 'three';

// Landmark indices, subject's own left/right.
const L = { sh: 11, el: 13, wr: 15, ix: 19, pk: 17, hip: 23, kn: 25, an: 27, heel: 29, toe: 31 };
const SIDES = [['left', 0, 1], ['right', 1, -1]];

// MediaPipe: x right in image, y down, z away from camera. Three: x right, y up, z toward viewer.
// A subject facing the camera then faces +Z, which is how a VRM 1.0 avatar faces.
const toVec = p => new Vector3(p.x, -p.y, -p.z);
const mid = (a, b) => a.clone().add(b).multiplyScalar(0.5);

/** World rotation whose X axis follows `left` and Y axis is as close to `up` as possible. */
function basis(left, up) {
  const x = left.clone().normalize();
  const z = x.clone().cross(up).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, z.clone().cross(x), z));
}

/** The smallest swing that takes a limb from its rest direction to `dir` (both unit vectors, dir in world axes). */
export function aimBone({ rot, world }, bone, parent, rest, dir) {
  const base = world[parent], q = new Quaternion().setFromUnitVectors(rest, dir.clone().applyQuaternion(base.clone().invert()));
  rot[bone] = q; world[bone] = base.clone().multiply(q);
}

/**
 * @param lm 33 world landmarks {x,y,z,visibility}
 * @param knobs {yawOffset (rad), minVisibility, upright = away from gravity, as the camera sees it}
 * @returns {{rot: Object<string, Quaternion>, hipHeight: number, legLength: number}}
 *   rot = local rotation per VRM bone; hipHeight / legLength in the subject's metres.
 *   Occluded limbs score 0.1-0.5 but are still estimated well, so only out-of-frame limbs (<0.1) are left out of rot.
 *   world = the same bones as world rotations (solveHand needs the forearm).
 *   Without both ankles the squat depth is unknown, so hipHeight reports standing.
 */
export function solvePose(lm, { yawOffset = 0, minVisibility = 0.1, upright = new Vector3(0, 1, 0) } = {}) {
  const p = lm.map(toVec);
  if (yawOffset) p.forEach(v => v.applyAxisAngle(new Vector3(0, 1, 0), yawOffset));
  const seen = (...ids) => ids.every(i => (lm[i].visibility ?? 1) >= minVisibility);
  const rot = {}, world = {};
  const put = (bone, parent, q) => { world[bone] = q; rot[bone] = world[parent] ? world[parent].clone().invert().multiply(q) : q.clone(); };

  const hipMid = mid(p[L.hip], p[L.hip + 1]), shMid = mid(p[L.sh], p[L.sh + 1]);
  // Someone at a desk shows no hips and the estimate can even be upside down: stand upright and face where the shoulders face.
  const hipsSeen = [L.hip, L.hip + 1].every(i => (lm[i].visibility ?? 1) >= .5), up = hipsSeen ? shMid.clone().sub(hipMid) : upright;
  const across = p[L.sh].clone().sub(p[L.sh + 1]);
  put('hips', null, basis(hipsSeen ? p[L.hip].clone().sub(p[L.hip + 1]) : across.clone().addScaledVector(up, -across.dot(up)), up));
  const chest = basis(across, up);
  put('spine', 'hips', world.hips.clone().slerp(chest, 0.5));
  put('chest', 'spine', chest);
  // Head from ears + nose. The face is tilted ~20 deg from the ear-nose line, so level it out.
  if (seen(0, 7, 8)) {
    const ear = p[7].clone().sub(p[8]), fwd = p[0].clone().sub(mid(p[7], p[8]));
    const head = basis(ear, fwd.clone().cross(ear).normalize());
    head.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.35));
    put('neck', 'chest', chest.clone().slerp(head, 0.4));
    put('head', 'neck', head);
  }
  const solved = { rot, world }, aim = (bone, parent, rest, from, to) => aimBone(solved, bone, parent, rest, to.clone().sub(from).normalize());
  const down = new Vector3(0, -1, 0);
  for (const [s, o, k] of SIDES) {
    const j = n => p[L[n] + o], ok = (...n) => seen(...n.map(x => L[x] + o)), out = new Vector3(k, 0, 0);
    if (ok('sh', 'el')) {
      aim(s + 'UpperArm', 'chest', out, j('sh'), j('el'));
      if (ok('wr')) {
        aim(s + 'LowerArm', s + 'UpperArm', out, j('el'), j('wr'));
        if (ok('ix', 'pk')) aim(s + 'Hand', s + 'LowerArm', out, j('wr'), mid(j('ix'), j('pk')));
      }
    }
    if (hipsSeen && ok('hip', 'kn')) {
      aim(s + 'UpperLeg', 'hips', down, j('hip'), j('kn'));
      if (ok('an')) {
        aim(s + 'LowerLeg', s + 'UpperLeg', down, j('kn'), j('an'));
        if (ok('heel', 'toe')) aim(s + 'Foot', s + 'LowerLeg', new Vector3(0, 0, 1), j('heel'), j('toe'));
      }
    }
  }
  const foot = Math.min(p[L.an].y, p[L.an + 1].y);
  const len = o => p[L.hip + o].distanceTo(p[L.kn + o]) + p[L.kn + o].distanceTo(p[L.an + o]);
  const legLength = (len(0) + len(1)) / 2;
  return { rot, world, hipHeight: hipsSeen && seen(L.an, L.an + 1) ? hipMid.y - foot : legLength, legLength };
}

const FINGERS = { Thumb: 1, Index: 5, Middle: 9, Ring: 13, Little: 17 }; // first landmark of each finger
const SEGMENTS = { Thumb: ['Metacarpal', 'Proximal', 'Distal'], other: ['Proximal', 'Intermediate', 'Distal'] };
export const FINGER_BONES = ['left', 'right'].flatMap(s => Object.keys(FINGERS).flatMap(f => (SEGMENTS[f] ?? SEGMENTS.other).map(b => s + f + b)));

/**
 * Wrist and finger rotations from 21 hand world landmarks; overwrites the coarse Hand rotation of solvePose.
 * @param side 'left' | 'right', the subject's own
 * @param solved result of solvePose (changed in place)
 * @param rest {bone: Vector3} rest direction of each finger bone in the avatar's T-pose; default: straight out along the arm
 */
export function solveHand(lm, side, solved, rest = {}, { yawOffset = 0 } = {}) {
  const arm = side + 'LowerArm', hand = side + 'Hand', k = side === 'left' ? 1 : -1;
  if (!solved.world[arm]) return;
  const p = lm.map(toVec);
  if (yawOffset) p.forEach(v => v.applyAxisAngle(new Vector3(0, 1, 0), yawOffset));
  // T-pose palm faces down: fingers along the arm, index finger toward the front (+Z), back of the hand up.
  const x = p[9].clone().sub(p[0]).multiplyScalar(k).normalize(), y = p[5].clone().sub(p[17]).cross(x).normalize();
  const palm = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y)));
  // Half of the roll goes to the forearm, as in a real arm, so the wrist does not wring.
  const local = solved.world[arm].clone().invert().multiply(palm);
  const roll = new Quaternion(local.x, 0, 0, local.w);
  if (roll.lengthSq() > 1e-6) {
    const half = new Quaternion().slerp(roll.normalize(), .5);
    solved.rot[arm].multiply(half); solved.world[arm].multiply(half); local.premultiply(half.invert());
  }
  solved.rot[hand] = local; solved.world[hand] = palm;
  for (const [f, i] of Object.entries(FINGERS)) {
    const base = palm.clone();
    (SEGMENTS[f] ?? SEGMENTS.other).forEach((seg, j) => {
      const bone = side + f + seg, dir = p[i + j + 1].clone().sub(p[i + j]).normalize().applyQuaternion(base.clone().invert());
      const q = new Quaternion().setFromUnitVectors(rest[bone] ?? new Vector3(k, 0, 0), dir);
      solved.rot[bone] = q; base.multiply(q);
    });
  }
}

/** Which detected hand is which: nearest pose wrist in the image. The model's own left/right label flips with mirrored cameras. */
export function matchHands(hands, pose, maxDist = .2) {
  const d = (h, i) => Math.hypot(h[0].x - pose[i].x, h[0].y - pose[i].y), out = {};
  const pairs = hands.flatMap((h, n) => [['left', 15], ['right', 16]].map(([side, i]) => ({ n, side, d: d(h, i) }))).sort((a, b) => a.d - b.d);
  for (const c of pairs) if (c.d < maxDist && !(c.side in out) && !Object.values(out).includes(c.n)) out[c.side] = c.n;
  return out;
}

/** Gaze in -1..1 from ARKit scores: x toward the subject's left, y down. */
export const gaze = b => ({ x: ((b.eyeLookOutLeft - b.eyeLookInLeft) + (b.eyeLookInRight - b.eyeLookOutRight)) / 2,
  y: ((b.eyeLookDownLeft - b.eyeLookUpLeft) + (b.eyeLookDownRight - b.eyeLookUpRight)) / 2 });

/** One-Euro filter over a flat number array. minCutoff down = smoother at rest, beta up = less lag when fast. */
export class OneEuro {
  constructor(minCutoff = 1.2, beta = 0.6, dCutoff = 1) { Object.assign(this, { minCutoff, beta, dCutoff }); }
  filter(x, t) {
    if (!this.x || t <= this.t) { this.x ??= [...x]; this.dx ??= x.map(() => 0); this.t ??= t; return [...this.x]; }
    const dt = t - this.t, a = fc => 1 / (1 + 1 / (2 * Math.PI * fc * dt)), ad = a(this.dCutoff);
    this.t = t;
    for (let i = 0; i < x.length; i++) {
      this.dx[i] += ad * ((x[i] - this.x[i]) / dt - this.dx[i]);
      this.x[i] += a(this.minCutoff + this.beta * Math.abs(this.dx[i])) * (x[i] - this.x[i]);
    }
    return [...this.x];
  }
}
