// Lost tracking holds the last pose; found tracking glides back. Pure, no DOM.
const FOLLOW = .04, GLIDE = .6, SETTLE = .15; // seconds

/** A value that chases its target. No new target = it stays where it is. */
export class Held {
  constructor(value, lerp) { this.value = value; this.lerp = lerp; this.target = null; this.tau = FOLLOW; }
  /** glide = the target may be far away: start slowly, then catch up (about half a second). */
  set(target, glide = false) { if (glide || this.target === null) this.tau = GLIDE; this.target = target; }
  update(dt) {
    if (this.target === null) return this.value;
    this.tau = FOLLOW + (this.tau - FOLLOW) * Math.exp(-dt / SETTLE);
    this.value = this.lerp(this.value, this.target, 1 - Math.exp(-dt / this.tau));
    return this.value;
  }
}

/** Is a detection to be believed? After a loss, only once it was there `confirm` times in a row. */
export class Gate {
  constructor(confirm = 3) { this.confirm = confirm; this.streak = 0; this.open = false; this.ever = false; }
  /** @returns 'lost' | 'wait' | 'back' (first trusted frame: glide) | 'ok' */
  see(found) {
    if (!found) { this.streak = 0; this.open = false; return 'lost'; }
    if (this.open) return 'ok';
    if (++this.streak < this.confirm) return 'wait';
    this.open = this.ever = true; return 'back';
  }
}

/** Nobody moves this fast: the tracker jumped to someone else. a, b = positions in metres. */
export const jumped = (a, b, dt) => a.distanceTo(b) > .3 + 5 * dt;
