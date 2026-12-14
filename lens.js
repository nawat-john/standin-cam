// The lens angle, measured: someone stands still, the phone turns in place, the gyro knows by how much, and the shift in the picture gives the focal length.
// Carrying the phone along an arc looks like a wider turn (40 cm in front of the hip at 2.5 m: 16% wrong), so the accelerometer's word on how far the lens moved is taken off.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { focal, ray } from './camera.js';

const POINTS = [0, 7, 8, 11, 12, 23, 24], TORSO = .5; // head, shoulders, hips ; metres from the shoulders to the hips, only for the correction above
const CALM = 600, LEGS = 4; // ms of standing still ; turns that must agree
const rayOf = (p, f, w, h, out) => { const r = ray(p, f, w, h); return out.set(r.x, r.y, -1); };

/** @param a, b {q: camera's turn, pts: [{x, y}]}  @param moved Vector3, lens at b - lens at a  @returns {fov, miss: frame heights, far: m} */
export function lensFrom(a, b, moved, w, h) {
  const v = new Vector3(), back = b.q.clone().invert(), y = i => a.pts[i], torso = Math.hypot((y(3).x + y(4).x - y(5).x - y(6).x) * w / h, y(3).y + y(4).y - y(5).y - y(6).y) / 2;
  const miss = fov => {
    const f = focal(fov, w, h), far = TORSO * f / torso; let sum = 0;
    a.pts.forEach((p, i) => { rayOf(p, f, w, h, v).multiplyScalar(far).applyQuaternion(a.q).sub(moved).applyQuaternion(back); sum += ((b.pts[i].x - .5) * w / h - v.x / -v.z * f) ** 2 + (.5 - b.pts[i].y - v.y / -v.z * f) ** 2; });
    return Math.sqrt(sum / a.pts.length);
  };
  let lo = 35, hi = 115; while (hi - lo > .01) { const m = (hi - lo) / 3; miss(lo + m) < miss(hi - m) ? hi -= m : lo += m; }
  return { fov: lo, miss: miss(lo), far: TORSO * focal(lo, w, h) / torso };
}

/** How far the phone went between two rests. path = [t, x, y, z, ...] m/s2 in the room. It rests at both ends, so whatever speed is left at the end is the sensor's error. */
export function travelled(path, from, to) {
  const v = new Vector3(), d = new Vector3(), a = new Vector3(); let last = null, heard = 0;
  for (let i = 0; i < path.length; i += 4) {
    const t = path[i] / 1000; if (path[i] < from || path[i] > to) continue;
    if (last !== null) { const dt = t - last; a.set(path[i + 1], path[i + 2], path[i + 3]); d.addScaledVector(v, dt).addScaledVector(a, dt * dt / 2); v.addScaledVector(a, dt); heard++; }
    last = t;
  }
  return heard < 10 ? null : d.addScaledVector(v, -(to - from) / 2000);
}

/** The whole measurement, fed with one detection after another. text = what to tell the user; fov appears when it is done. */
export class LensRun {
  text = 'ให้คนหนึ่งยืนนิ่ง ห่าง 2-3 ม. เห็นหัวถึงสะโพก หันกล้องให้เขาอยู่ชิดขอบจอข้างหนึ่ง แล้วถือนิ่ง'; fov = null; tries = 0;
  #calm = []; #rest = null; #found = []; // looks while nothing moved ; the last rest ; focal lengths in long sides of the picture
  /** @param t ms when the light came in  @param q the camera's turn then  @param path world accelerations (Sensor.path), emptied here */
  see(lm, q, t, path, w, h) {
    const pts = POINTS.map(i => lm?.[i]), c = this.#calm, rest = this.#rest;
    if (rest && q.angleTo(rest.q) < .025) { rest.left = t; path.splice(0, path.length - 160); }
    if (!pts.every(p => p && p.visibility > .6 && p.x > .01 && p.x < .99 && p.y > .01 && p.y < .99)) { c.length = 0; return; }
    const x = p => (p[3].x + p[4].x + p[5].x + p[6].x) / 4 - .5, now = { t, q: q.clone(), pts };
    while (c.length && (c[0].q.angleTo(q) > .015 || Math.abs(x(c[0].pts) - x(pts)) > .015 || t - c[0].t > 2 * CALM)) c.shift();
    c.push(now); if (c.length < 5 || t - c[0].t < CALM || Math.abs(x(pts)) < .1) return;
    const here = { q: c[0].q.clone(), since: c[0].t, left: t, side: Math.sign(x(pts)), pts: pts.map((_, i) => ({ x: c.reduce((s, o) => s + o.pts[i].x, 0) / c.length, y: c.reduce((s, o) => s + o.pts[i].y, 0) / c.length })) };
    c.forEach((o, i) => here.q.slerp(o.q, 1 / (i + 1)));
    if (rest?.side === here.side) return;
    this.#rest = here; c.length = 0; const problem = rest && this.#leg(rest, here, path, w, h); if (this.fov) return;
    this.text = (problem ? problem + ' ' : '') + `หมุนมือถืออยู่กับที่ จนคนไปอยู่อีกข้างของจอ แล้วถือนิ่ง (${this.#found.length + 1}/${LEGS})`;
  }
  /** @returns what went wrong, or undefined */
  #leg(a, b, path, w, h) {
    if (++this.tries > 8) { this.fov = NaN; return; }
    const moved = travelled(path, a.left - 300, b.since + 300); path.length = 0;
    if (!moved) return 'เซนเซอร์มือถือไม่ตอบ';
    if (b.since - a.left > 4000) return 'ช้าไป หมุนให้จบใน 2 วินาที';
    const { fov, miss, far } = lensFrom(a, b, moved, w, h);
    if (a.q.angleTo(b.q) < .3) return 'หมุนน้อยไป ให้คนไปชิดขอบจอกว่านี้';
    if (miss > .02 || fov < 36 || fov > 114) return 'คนขยับ ให้ยืนนิ่งกว่านี้';
    if (far < 1.5) return 'ใกล้ไป ให้ยืนห่างอีก';
    if (moved.length() > .3) return 'มือถือเลื่อนไปจากที่เดิม ให้หมุนอย่างเดียว';
    const f = this.#found; f.push(1 / Math.tan(MathUtils.degToRad(fov) / 2)); if (f.length < LEGS) return;
    const mean = f.reduce((x, y) => x + y) / LEGS;
    if (Math.max(...f) - Math.min(...f) > .1 * mean) { f.shift(); return 'ผลยังไม่ตรงกัน วัดเพิ่มอีกรอบ'; }
    this.fov = MathUtils.radToDeg(2 * Math.atan(1 / mean));
  }
}
