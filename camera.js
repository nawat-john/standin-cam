// Where is the camera? Pure math, no DOM. Axes are three.js camera space: x right, y up, looking along -z.
import { Matrix3, MathUtils, Vector3 } from 'three';
import { OneEuro } from './solver.js';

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

const seen = p => p.x > -.05 && p.x < 1.05 && p.y > -.05 && p.y < 1.05 ? MathUtils.smoothstep(p.visibility ?? 1, .3, .7) : 0;
/** Weights of shoulders, hips, ankles and eyes: the whole body hangs on torso and feet, a close-up on the face, and it fades between them. */
export function anchorWeights(lm) {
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
