// Which way the camera points and whether the phone is moving, from the phone's own sensors. Only listen() touches the page; the rest is plain maths.
import { Euler, MathUtils, Quaternion, Vector3 } from 'three';

const rad = MathUtils.degToRad, euler = new Euler(), spin = new Quaternion(), Z = new Vector3(0, 0, 1);
const LEVEL = new Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2), ABOUT = new Quaternion(0, 1, 0, 0); // earth's z is up, ours is y ; half a turn about y

/** deviceorientation angles (deg) -> how the phone (x right, y to its top, z out of the glass) is turned in a world with y up. W3C: Rz(alpha) Rx(beta) Ry(gamma). */
export const phoneTurn = (alpha, beta, gamma, out = new Quaternion()) => out.setFromEuler(euler.set(rad(beta), rad(alpha), -rad(gamma), 'YXZ')).multiply(LEVEL);
/** The phone's turn -> the camera's, in place. angle = screen.orientation.angle: 90 when the phone's top points left. The front camera looks out of the glass. */
export const cameraTurn = (q, angle, front) => { q.multiply(spin.setFromAxisAngle(Z, -rad(angle))); return front ? q.multiply(ABOUT) : q; };

const SIZE = 128, CALM = .3, SHAKY = 1; // two seconds of history; m/s2: a hand that stands still .. a phone that is carried

export class Sensor {
  /** ms from light on the lens to look() in main.js. Only matters while the phone turns; 60-120 is usual. */
  latency = 80; front = false; angle = 0; count = 0;
  #t = new Float64Array(SIZE); #q = Array.from({ length: SIZE }, () => new Quaternion()); #shake = 0; #last = 0; #off = null;
  /** False while nothing was heard, as on a PC: at() then leaves the turn as it is, moving says 0. */
  get live() { return this.count > 0; }
  turned(t, alpha, beta, gamma) { if (alpha == null || beta == null || gamma == null) return; // a PC says null once
    const i = this.count++ % SIZE; this.#t[i] = t; phoneTurn(alpha, beta, gamma, this.#q[i]); }
  /** acc = m/s2 without gravity, rate = deg/s. Turning counts a little, because a hand turns a phone on an arc. Quick to rise, slow to forget. */
  shaken(t, acc, rate) {
    const a = Math.hypot(acc?.x ?? 0, acc?.y ?? 0, acc?.z ?? 0) + .5 * rad(Math.hypot(rate?.alpha ?? 0, rate?.beta ?? 0, rate?.gamma ?? 0));
    this.#shake = Math.max(a, this.#shake * Math.exp((this.#last - t) / 300)); this.#last = t;
    if (this.path && this.live && (acc?.x || acc?.y || acc?.z) && this.path.length < 4000) { const v = new Vector3(acc.x, acc.y, acc.z).applyQuaternion(this.#q[(this.count - 1) % SIZE]); this.path.push(t, v.x, v.y, v.z); }
  }
  /** 0 = the phone stands still, 1 = it is carried around. */
  get moving() { return MathUtils.smoothstep(this.#shake, CALM, SHAKY); }
  path = null; // set to [] to record world accelerations [t, x, y, z, ...], for lens.js
  /** The camera's turn when the frame that look() took at `ms` met the lens. */
  at(ms, out) {
    if (!this.live) return out;
    const t = ms - this.latency, oldest = Math.max(0, this.count - SIZE); let i = this.count - 1;
    while (i > oldest && this.#t[i % SIZE] > t) i--;
    const a = i % SIZE, b = (i + 1) % SIZE; out.copy(this.#q[a]);
    if (i + 1 < this.count && t > this.#t[a]) out.slerp(this.#q[b], (t - this.#t[a]) / (this.#t[b] - this.#t[a]));
    return cameraTurn(out, this.angle, this.front);
  }
  /** Call from a tap: iPhones ask for permission there. No sensor or no permission: nothing is heard and all stays as without one. */
  async listen(front) {
    this.stop(); this.front = front; this.count = this.#shake = 0;
    const turn = e => { this.angle = screen.orientation?.angle ?? window.orientation ?? 0; this.turned(e.timeStamp, e.alpha, e.beta, e.gamma); }, shake = e => this.shaken(e.timeStamp, e.acceleration, e.rotationRate);
    const off = this.#off = () => { removeEventListener('deviceorientation', turn); removeEventListener('devicemotion', shake); };
    try { await Promise.all([window.DeviceOrientationEvent, window.DeviceMotionEvent].map(E => E?.requestPermission?.())); } catch { /* refused: go on without */ }
    if (this.#off === off) { addEventListener('deviceorientation', turn); addEventListener('devicemotion', shake); }
  }
  stop() { this.#off?.(); this.#off = null; }
}
