// Keeps detection near 15/s and drawing near 30 fps by giving up quality one step at a time. Pure, no DOM. Fed once per ~2 s.
export const STEPS = [ // in the order they are given up (DESIGN.md, 8)
  { pixels: 1.5, side: 640, less: false },
  { pixels: 1, side: 640, less: false },
  { pixels: 1, side: 400, less: false }, // longer side of the picture sent to the worker
  { pixels: 1, side: 400, less: true }, // hands half as often
];
const SLOW = 3, GOOD = 10, TRIAL = 15, MAX_WAIT = 300; // in readings

export class Quality {
  level = 0; slow = 0; good = 0; wait = GOOD; since = Infinity; // since = readings since the last step up
  get step() { return STEPS[this.level]; }
  /** @returns true when the step changed */
  see(detect, draw) {
    const bad = detect < 13 || draw < 25, fine = detect >= 17 && draw >= 28; // in between: leave it
    this.since++; this.slow = bad ? this.slow + 1 : 0; this.good = fine ? this.good + 1 : 0;
    if (this.slow >= SLOW && this.level < STEPS.length - 1) {
      if (this.since < TRIAL) this.wait = Math.min(MAX_WAIT, this.wait * 3); // the step up was a mistake: ask much later next time
      this.level++;
    } else if (this.good >= this.wait && this.level > 0) { this.level--; this.since = 0; } else return false;
    this.slow = this.good = 0; return true;
  }
}
