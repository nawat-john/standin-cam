// Puts the avatar's wrists on the person's. Pure math, no DOM. All in camera space: x right, y up, looking along -z, metres.
// Close to the camera the pose model gets a raised forearm's depth badly wrong (measured: wrist 0.20 m away; 0.52 m by the size of the hand),
// and the avatar's arms are not as long as the person's. So the picture says where the wrist is, and the hand's size says how far.
import { MathUtils, Vector3 } from 'three';
import { ray, solvePosition } from './camera.js';
import { OneEuro, aimBone } from './solver.js';

const ARM = { left: [11, 13, 15, 1], right: [12, 14, 16, -1] }, TORSO = [7, 8, 11, 12, 23, 24], PALM = [0, 1, 5, 9, 13, 17];
const { smoothstep, clamp } = MathUtils, FADE = .3, DEPTH = .25 /* seconds */, SOFT = .92;
const inside = p => smoothstep(p.visibility ?? 1, .5, .8) * smoothstep(Math.min(p.x, 1 - p.x, p.y, 1 - p.y), -.3, -.1); // still estimated well a little outside the picture

/** Camera distance of the origin of metric landmarks (MediaPipe axes) that are seen at `image`, or null. lens = {f, w, h}. */
function distance(world, image, ids, { f, w, h }) {
  const t = solvePosition(ids.map(i => ({ P: new Vector3(world[i].x, -world[i].y, -world[i].z), ...ray(image[i], f, w, h), w: ids === PALM ? 1 : inside(image[i]) })));
  return t && -t.z;
}

/** What Reach has to know about an avatar. at(bone) = a new Vector3, its place in the T-pose (VRM 1.0 axes). */
export function measureArms(at) {
  const gap = (a, b) => at(b).sub(at(a)), rig = {};
  for (const s of ['left', 'right']) rig[s] = { hips: at('hips'), spine: gap('hips', 'spine'), chest: gap('spine', 'chest'), shoulder: gap('chest', s + 'UpperArm'),
    upper: gap(s + 'UpperArm', s + 'LowerArm').length(), fore: gap(s + 'LowerArm', s + 'Hand').length() };
  return rig;
}

const S = new Vector3(), W = new Vector3(), E = new Vector3(), n = new Vector3(), g = new Vector3(), v = new Vector3();
/** One arm. Remembers how much it is trusted (k) and how far the wrist is, compared to the shoulder (far), so that neither can jump. */
export class Reach {
  k = 0; steady = new OneEuro(1, 3);
  /**
   * Turns upper arm and forearm of a solved pose so that the wrist lies on its ray; the elbow leans toward its own ray.
   * @param solved result of solvePose (changed in place)  @param rig measureArms()[side]  @param place avatar root
   * @param image, world pose landmarks  @param hand {image, lm: metres} 21 landmarks if this hand was found  @param lens {f, w, h}  @param t seconds
   */
  apply(solved, side, rig, place, image, world, hand, lens, t) {
    const [sh, el, wr, out] = ARM[side], up = side + 'UpperArm', low = side + 'LowerArm', { f, w, h } = lens, q = solved.world;
    if (!q[low]) { this.k = 0; return; }
    const dt = t - (this.t ?? t - 1), body = distance(world, image, TORSO, lens), palm = hand && distance(hand.lm, hand.image, PALM, lens); this.t = t;
    this.k += ((body ? inside(image[wr]) : 0) - this.k) * (1 - Math.exp(-dt / FADE)); if (this.k < .01) return;

    S.copy(rig.hips).add(v.copy(rig.spine).applyQuaternion(q.hips)).add(v.copy(rig.chest).applyQuaternion(q.spine)).add(v.copy(rig.shoulder).applyQuaternion(q.chest)).add(place); if (S.z > -.05) return;
    const { upper: a, fore: b } = rig, r = ray(image[wr], f, w, h), e = ray(image[el], f, w, h), [rx, ry, ex, ey] = this.steady.filter([r.x, r.y, e.x, e.y], t), gg = g.set(rx, ry, -1).lengthSq(), near = S.dot(g) / gg, side2 = S.lengthSq() - near * near * gg; // near: ray depth closest to the shoulder
    if (body) {
      let far = Math.max(.75, (body + world[wr].z) / (body + world[sh].z)); // too near is the usual mistake
      if (palm) far = Math.sqrt(far * clamp((palm + hand.lm[0].z) / (body + world[sh].z), .3, 1.5)); // a fist looks nearer than it is, so ask both
      const fold = (a * a + b * b - 1.75 * a * b - side2) / gg; // an elbow does not close below 30 deg: rather bring the hand forward
      if (fold > 0 && Math.abs(far * -S.z - near) < Math.sqrt(fold)) far = Math.max(.2, (near - Math.sqrt(fold)) / -S.z);
      this.far = this.far ? this.far + (far - this.far) * (1 - Math.exp(-dt / DEPTH)) : far;
    }
    const all = a + b, room = Math.max(0, all - side2 / all) / Math.sqrt(gg); // how far along the ray the arm can reach: a little less than it really can, so that it turns no faster than the hand
    n.copy(W.copy(g).multiplyScalar(clamp(this.far * -S.z, near - room, near + room))).sub(S); let d = n.length() / all; n.normalize();
    d = all * (d < SOFT ? d : 1 - (1 - SOFT) * Math.exp((SOFT - d) / (1 - SOFT))); d = Math.max(d, Math.abs(a - b) + 1e-3); // the last bit of stretch comes slowly, or the elbow snaps
    const u0 = new Vector3(out, 0, 0).applyQuaternion(q[up]), v0 = new Vector3(out, 0, 0).applyQuaternion(q[low]), hold = q[side + 'Hand'] && new Vector3(out, 0, 0).applyQuaternion(q[side + 'Hand']);
    E.copy(u0).multiplyScalar(a).add(S); g.set(ex, ey, -1);
    v.copy(g).multiplyScalar(E.dot(g) / g.lengthSq()); E.lerp(v, inside(image[el])).sub(S); E.y -= .1 * a; // elbows hang: decides when the arm is straight
    E.addScaledVector(n, -E.dot(n)).normalize();
    const cos = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    E.multiplyScalar(Math.sqrt(1 - cos * cos)).addScaledVector(n, cos); v.copy(n).multiplyScalar(d).addScaledVector(E, -a).normalize();
    const rest = new Vector3(out, 0, 0);
    aimBone(solved, up, 'chest', rest, u0.lerp(E, this.k).normalize()); aimBone(solved, low, up, rest, v0.lerp(v, this.k).normalize());
    if (hold) aimBone(solved, side + 'Hand', low, rest, hold);
  }
}
