// Where is the camera? Pure math, no DOM. Axes are three.js camera space: x right, y up, looking along -z.
import { Matrix3, MathUtils, Quaternion, Vector3 } from 'three';
import { OneEuro } from './solver.js';
import { Held } from './hold.js';

/** Focal length in frame heights. fovLong = lens angle across the longer side, so it stays the same when the phone is turned. */
export const focal = (fovLong, w, h) => Math.max(w, h) / h / 2 / Math.tan(MathUtils.degToRad(fovLong) / 2);

/** Vertical FOV (deg) for a view of another aspect that the w x h frame covers, like CSS object-fit: cover. */
export const viewFov = (f, w, h, viewAspect) => 2 * MathUtils.radToDeg(Math.atan(Math.min(1, w / h / viewAspect) / 2 / f));

/** Landmark (0..1, y down) -> slope of its ray from the camera. */
export const ray = (p, f, w, h) => ({ x: (p.x - .5) * w / h / f, y: (.5 - p.y) / f });

/**
 * Translation that puts joints P (model space) on their rays: (P + t) projects to (x, y). Least squares, three unknowns.
 * The rotation is not solved on purpose: full PnP fits a little better by inventing 5-17 deg of camera tilt (DESIGN.md, 2).
 * @param points [{P: Vector3, x, y, w}]  @returns Vector3, or null when the points cannot tell
 */
export function solvePosition(points) {
  let n = 0, sx = 0, sy = 0, sq = 0, a = 0, b = 0, c = 0;
  for (const { P, x, y, w } of points) { // tx + x tz = -Px - x Pz ; ty + y tz = -Py - y Pz
    const u = -P.x - x * P.z, v = -P.y - y * P.z;
    n += w; sx += w * x; sy += w * y; sq += w * (x * x + y * y); a += w * u; b += w * v; c += w * (x * u + y * v);
  }
  const m = new Matrix3().set(n, 0, sx, 0, n, sy, sx, sy, sq);
  if (n < .5 || Math.abs(m.determinant()) < 1e-9 * n ** 3) return null;
  const t = new Vector3(a, b, c).applyMatrix3(m.invert());
  return t.z < -.1 && t.z > -50 ? t : null;
}

const near = (p, g) => p.x > -g && p.x < 1 + g && p.y > -g && p.y < 1 + g ? MathUtils.smoothstep(p.visibility ?? 1, .3, .7) : 0;
/** @param linked the part of the body outside the picture is known from memory (link.js), so it counts too
 * Weights of shoulders, hips, ankles and eyes: the whole body hangs on torso and feet, a close-up on the face, and it fades between them. */
export function anchorWeights(lm, linked = false) {
  const seen = p => near(p, linked ? 1 : .05);
  const hips = Math.min(seen(lm[23]), seen(lm[24])), eyes = 1 - .9 * hips, arms = .4 + .6 * hips; // avatars have narrow shoulders: fully trusted, they pull the avatar too near and its face off the person's
  return { 11: arms * seen(lm[11]), 12: arms * seen(lm[12]), 23: hips, 24: hips, 27: .5 * hips * seen(lm[27]), 28: .5 * hips * seen(lm[28]), 2: eyes * seen(lm[2]), 5: eyes * seen(lm[5]) };
}

/** Position <-> (ray x, ray y, log distance). Depth is the noisy axis; filtered alone it cannot push the model sideways off the person. */
export const toView = t => new Vector3(t.x / -t.z, t.y / -t.z, Math.log(-t.z));
export const fromView = v => { const z = Math.exp(v.z); return new Vector3(v.x * z, v.y * z, -z); };

export class ViewFilter {
  side = new OneEuro(2, 4); depth = new OneEuro(.4, .6);
  reset() { for (const f of [this.side, this.depth]) f.x = f.dx = f.t = undefined; }
  filter(v, t) { return new Vector3(...this.side.filter([v.x, v.y], t), this.depth.filter([v.z], t)[0]); }
}

const SINK = 4, RISE = .5; // seconds; slow down to the floor so that a jump stays a jump, quick out of it
/**
 * Camera and avatar in one room: y up, floor at 0. A picture only tells where the avatar is as seen from the camera, and that is always kept exactly;
 * who of the two moved is the phone's sensors' word. Without sensors the camera stays at the origin.
 */
export class World {
  turn = new Held(new Quaternion(), (a, b, k) => a.slerp(b, k)); // the camera's, drawn as late as everything else
  camera = new Vector3(); avatar = new Vector3();
  axes = new Quaternion(); // of the camera that last saw the person: what the solver said is in these, so a lost person stays in the room while the camera turns away
  #to = new Vector3(); #now = new Vector3(); #back = new Quaternion();
  /** @param t camera -> avatar (the point it turns about: the hips) in camera axes  @param moving 0..1 how much the phone moves  @param foot height of the lower foot as last drawn, or null */
  update(dt, t, lost, moving, foot) {
    this.turn.update(dt); if (!lost) this.axes.copy(this.turn.value);
    this.#now.copy(t).applyQuaternion(this.axes);
    if (!lost) this.camera.add(this.#to.sub(this.#now).multiplyScalar(moving));
    if (foot !== null) this.camera.y -= foot * (1 - Math.exp(-dt / (foot > 0 ? SINK : RISE))); // both move, so the picture does not
    this.#to.copy(this.#now); this.avatar.copy(this.camera).add(this.#now);
  }
  /** Found again: the held place and turn, as the camera sees them from where it looks now. @returns t, or null when that is behind the camera */
  back(t, hips) {
    this.#back.copy(this.turn.value).invert().multiply(this.axes); this.axes.copy(this.turn.value);
    hips.premultiply(this.#back); t.applyQuaternion(this.#back); return t.z < -.1 ? t : null;
  }
}
