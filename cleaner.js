// Keeps RAM in check by replacing the whole detection worker. WASM memory never shrinks, a closed MediaPipe task waits for a
// garbage collection that may never come, and Chrome shows a page neither its worker's heap nor its GPU memory: only terminate() gives all back for sure.
// The old worker goes first, then the new one loads: never two at once, because the peak is what kills a page on a phone. The avatar holds its pose meanwhile.
export const RULES = {
  grown: 64, most: 128,      // MB of WASM above the level after warm-up: replace at a quiet moment / now
  old: 15 * 60, oldest: 60 * 60, // s; the same two steps for whatever cannot be measured. A switch costs seconds of held pose, so it is rare
  warm: 30, mute: 30,        // s until the level counts as normal; s without an answer = stuck
  tries: 5, healthy: 60,     // failures in a row before giving up; s of work after which they are forgotten
};

/** When to replace the worker. Pure: times in s, memory in MB. */
export class Plan {
  fails = 0;
  begin(t) { this.born = t; this.level = null; }
  /** @param quiet nobody is being tracked, so nobody sees the switch   @returns why to replace it, or '' */
  due(t, mb, quiet) {
    const age = t - this.born; if (age > RULES.healthy) this.fails = 0;
    if (age < RULES.warm) return ''; this.level ??= mb;
    const grown = mb - this.level;
    return grown > (quiet ? RULES.grown : RULES.most) ? 'grown' : age > (quiet ? RULES.old : RULES.oldest) ? 'old' : '';
  }
  /** @returns s to wait before the next try: 1, 2, 4, ... ; null = give up */
  failed() { return ++this.fails > RULES.tries ? null : 2 ** (this.fails - 1); }
}

const now = () => performance.now() / 1000;
/** The detection worker and its life. free = it can take a picture. */
export class Detector {
  free = false; ready = false; mb = 0; count = 0; loading = 0; plan = new Plan();
  /** @param make () => Worker   @param on {ready(), result(data), gone(): the pose has to be held, failed(message, again): again = it will be retried} */
  constructor(make, on) { Object.assign(this, { make, on, wanted: {} }); }
  start() {
    clearTimeout(this.timer); if (this.worker) return;
    const w = this.worker = this.make(); this.count++;
    w.onerror = e => w === this.worker && this.fail(e.message || 'worker');
    w.onmessage = ({ data: d }) => {
      if (w !== this.worker) return d.frame?.close(); if (d.error) return this.fail(d.error);
      this.mb = d.mb; this.sent = null; if (d.ready) this.loading--; this.free = this.ready = !this.loading;
      if (d.frame) try { this.on.result(d); } finally { d.frame.close(); }
      else if (this.ready) { this.plan.begin(now()); this.on.ready(); }
    };
    this.load();
  }
  load() { this.loading++; this.ready = this.free = false; this.worker.postMessage({ on: this.wanted }); }
  stop() { clearTimeout(this.timer); this.worker?.terminate(); this.worker = this.sent = null; this.ready = this.free = false; this.mb = this.loading = 0; }
  /** Frees the memory for something else; start() goes on. */
  rest() { this.stop(); this.on.gone(); }
  replace() { this.rest(); this.start(); }
  fail(message) {
    const s = this.plan.failed(); this.rest(); this.on.failed(message, s !== null);
    if (s === null) this.plan.fails = 0; else this.timer = setTimeout(() => this.start(), s * 1000);
  }
  /** Which extras to look for. Switching one off replaces the worker: the only way to have its memory back at once. */
  want(on) {
    const less = Object.keys(on).some(n => this.wanted[n] && !on[n]); this.wanted = on; if (!this.worker) return;
    if (less) this.replace(); else this.load();
  }
  /** Looks at one picture. Every path closes the bitmap or hands it over. */
  async see(video, ms, size = {}, less = false) {
    const w = this.worker; this.free = false; let frame;
    try { frame = await createImageBitmap(video, size); } catch { this.free = this.ready; return; } // the camera has just stopped
    if (w !== this.worker) return frame.close();
    this.sent = now(); w.postMessage({ frame, ms, less }, [frame]);
  }
  /** Call now and then while the camera runs. */
  tend(quiet) {
    if (!this.worker || !this.ready) return; const t = now();
    if (this.sent && t - this.sent > RULES.mute) return this.fail('ไม่ตอบ');
    if (this.plan.due(t, this.mb, quiet)) this.replace();
  }
}
