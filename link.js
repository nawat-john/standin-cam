// Keeps hold of a body that is only partly in the picture. MediaPipe finds people by their head; a chest or an arm alone is nobody to it.
// So the picture gets a border, and what was seen of this person before is put there, where it belongs now: the head above the chest, the shoulder beside the arm.
// MediaPipe then looks at a whole person again, and everything inside the real picture is measured for real.
// Where it belongs: the surface of the torso is followed from picture to picture (flow.js). Whether it is still the person: the torso must have the colours it had.
import { after, carry, follow, mix, move, pyramid, similarity, surface } from './flow.js';

export const RULES = {
  border: [.5, .3, .4], small: 160, // share of the picture on every side, the next one when nobody is found; px, long side of what flow and colours look at
  near: .5, colour: .45, seen: 8, // torso lengths MediaPipe may be off; share of the torso's spots that must have its colours; spots that must be in the picture
  alone: 500, // ms the surface is believed although MediaPipe sees nobody: after that it is wrong more often than right
  coast: 600, memory: 20000, // ms the last place is believed without any sight of it; ms the person is remembered
  renew: 4000, // ms after which a worse picture of the person is better than an old one
  fresh: 5, // pictures in a row somebody new must stay: punching bags and flags are people for one or two
};
const inside = (p, g = 0) => p.x > g && p.x < 1 - g && p.y > g && p.y < 1 - g;
const HEAD = [0, 2, 5], BODY = [11, 12, 23, 24], clear = (lm, i, g) => inside(lm[i], g) && (lm[i].visibility ?? 1) > .5;
const torso = (lm, w, h) => { const s = mix(lm[11], lm[12], .5), p = mix(lm[23], lm[24], .5), x = (p.x - s.x) * w, y = (p.y - s.y) * h; return { x: s.x * w, y: s.y * h, len: Math.hypot(x, y), turn: Math.atan2(y, x), wide: Math.hypot((lm[11].x - lm[12].x) * w, (lm[11].y - lm[12].y) * h) }; };
const size = (lm, w, h) => { const t = torso(lm, w, h); return Math.max(t.len, t.wide); }, alike = (a, b) => a < 1.7 * b && b < 1.7 * a;
/** Mean distance of the corners of two torsos, in torso lengths. */
export function apart(a, b, w, h) { const t = torso(a, w, h); return BODY.reduce((s, i) => s + Math.hypot((a[i].x - b[i].x) * w, (a[i].y - b[i].y) * h), 0) / 4 / Math.max(t.len, t.wide, 1); }

const paper = (w, h, read = false) => { const c = new OffscreenCanvas(w, h); return c.getContext('2d', { alpha: false, willReadFrequently: read }); };

/** How the body of the old picture lies in the new one, from the landmarks of both. */
const laid = (a, b, w, h) => similarity([0, ...BODY, 13, 14, 25, 26].filter(i => i < 13 || i === 23 || i === 24 || (a[i].visibility > .5 && b[i].visibility > .5)).map(i => ({ x: a[i].x * w, y: a[i].y * h, u: b[i].x * w, v: b[i].y * h, w: i > 10 && i < 25 ? 1 : .5 })), .1 * h);

const bin = (d, k) => (d[k] >> 4) << 8 | (d[k + 1] >> 4) << 4 | d[k + 2] >> 4;
/** Nobody tilts or grows that much against the remembered picture: a torso seen from the side is too narrow to tell. */
function upright(l, lm, w, h) {
  const k = Math.hypot(l.a, l.b), K = Math.max(.4, Math.min(3, k)), t = Math.atan2(l.b, l.a), T = Math.max(-.5, Math.min(.5, t)); if (k === K && t === T) return l;
  const m = mix(mix(lm[11], lm[12], .5), mix(lm[23], lm[24], .5), .5), x = m.x * w, y = m.y * h, [u, v] = move(l, x, y), a = K * Math.cos(T), b = K * Math.sin(T); return { a, b, x: u - a * x + b * y, y: v - b * x - a * y };
}
/** What colours tell the torso from everything else in the picture. @returns per colour: > 0 torso, < 0 not */
export function palette(rgba, w, h, lm) {
  const T = new Float32Array(4096), B = new Float32Array(4096), q = [11, 12, 24, 23].map(i => [lm[i].x * w, lm[i].y * h]), s = Math.sign(q.reduce((a, [x, y], i) => { const [u, v] = q[(i + 1) % 4]; return a + x * v - u * y; }, 0)) || 1; let nt = 0, nb = 0;
  for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) { const t = q.every(([a, b], i) => { const [c, d] = q[(i + 1) % 4]; return s * ((c - a) * (y - b) - (d - b) * (x - a)) >= 0; }); if (t) { T[bin(rgba, k)]++; nt++; } else { B[bin(rgba, k)]++; nb++; } }
  const soft = (a, n) => { const o = new Float32Array(4096); for (let i = 0; i < 4096; i++) if (a[i]) for (const r of [-256, 0, 256]) for (const g of [-16, 0, 16]) for (const b of [-1, 0, 1]) { const c = i + r + g + b; if (c >= 0 && c < 4096) o[c] += a[i] / n * (r ? .5 : 1) * (g ? .5 : 1) * (b ? .5 : 1); } return o; };
  const t = soft(T, nt || 1), b = soft(B, nb || 1); return t.map((v, i) => Math.max(-2, Math.min(2, Math.log((v + 1e-3) / (b[i] + 1e-3)))));
}
/** Where do the torso's colours lie now? Slides the body over the whole picture. @returns lay moved there, or null */
export function search(table, rgba, w, h, lay, lm) {
  const spots = surface(lm).map(p => move(lay, p.x * w, p.y * h)), size = Math.max(8, Math.hypot(...[0, 1].map(i => spots[16][i] - spots[23][i]))); let best = .5, at = null;
  const [cx, cy] = [0, 1].map(i => spots.reduce((s, p) => s + p[i], 0) / spots.length);
  for (let dy = -Math.round(cy / 4) * 4; dy < h - cy; dy += 4) for (let dx = -Math.round(cx / 4) * 4; dx < w - cx; dx += 4) {
    let n = 0, s = 0; for (const [x, y] of spots) { const u = Math.round(x + dx), v = Math.round(y + dy); if (u < 0 || v < 0 || u >= w || v >= h) continue; n++; s += table[bin(rgba, 4 * (v * w + u))]; }
    const score = s / Math.max(n, 16) - .15 * Math.hypot(dx, dy) / size; if (score > best) { best = score; at = [dx, dy]; }
  }
  return at && { ...lay, x: lay.x + at[0], y: lay.y + at[1] };
}

export class Link {
  lm = null; key = null; streak = 0; wide = false; miss = 0; // lm: landmarks of the last picture; key: the last picture with head and shoulders in it {lm}; lay: where it lies in the picture of now, in small pixels
  /** @param find (canvas, ms) => {lm, world} | null, in 0..1 of the canvas */
  constructor(find) { this.find = find; }
  forget() { this.lm = this.key = this.lay = this.pic = null; }
  #size(w, h) {
    if (this.w === w && this.h === h) return; const k = RULES.small / Math.max(w, h), W = Math.round(w * k), H = Math.round(h * k); this.forget(); this.w = w; this.h = h;
    this.big = null; this.small = paper(W, H, true); this.old = paper(w, h);
  }
  #look(draw) { const s = this.small, { width: W, height: H } = s.canvas; s.setTransform(1, 0, 0, 1, 0, 0); draw(s, W, H); s.setTransform(1, 0, 0, 1, 0, 0); return s.getImageData(0, 0, W, H).data; }
  #laid(l) { return this.#look((s, W, H) => { s.fillStyle = '#808080'; s.fillRect(0, 0, W, H); s.setTransform(l.a, l.b, -l.b, l.a, l.x, l.y); s.drawImage(this.old.canvas, 0, 0, W, H); }); }
  #table(W, H) { return this.key.table ??= palette(this.#laid({ a: 1, b: 0, x: 0, y: 0 }), W, H, this.key.lm); }
  /** Is the torso of lm in the picture, and in colours that were its own and not the room's? */
  #proof(lm, rgba, W, H) {
    const table = this.#table(W, H); let n = 0, own = 0; for (const p of surface(lm)) { const x = Math.round(p.x * W), y = Math.round(p.y * H); if (x < 0 || y < 0 || x >= W || y >= H) continue; n++; if (table[bin(rgba, 4 * (y * W + x))] > 0) own++; }
    return n >= RULES.seen && own / n >= RULES.colour;
  }
  /** Where the remembered picture lies in this one. @returns {lay, flow, sure} */
  #place(pic, rgba, W, H) {
    const { key, lm } = this, flow = lm && follow(this.pic, pic, lm), register = l => { const s = follow(pyramid(this.#laid(l), W, H), pic, carry(l, key.lm, W, H)); return s && after(s, l); }; // from picture to picture errors add up, against the remembered one they do not
    let lay = lm ? this.lay ?? laid(key.lm, lm, W, H) : this.lay; if (!lay) return {}; if (flow) lay = after(flow, lay);
    lay = upright(lay, key.lm, W, H); let sure = register(lay);
    if (!sure && !flow) { const l = search(this.#table(W, H), rgba, W, H, lay, key.lm); if (l) sure = register(lay = l); }
    return { lay: sure || lay, flow, sure: !!sure };
  }
  /** @param frame ImageBitmap or canvas   @returns {lm, world, linked} in 0..1 of the frame, or null */
  see(frame, ms) {
    const { width: w, height: h } = frame; this.#size(w, h); const { width: W, height: H } = this.small.canvas;
    const rgba = this.#look(s => s.drawImage(frame, 0, 0, W, H)), pic = pyramid(rgba, W, H), { lm: last, key } = this;
    const whole = last && this.good === this.then && HEAD.every(i => clear(last, i, this.wide ? .1 : .05)) && BODY.every(i => inside(last[i], 0));
    let { lay = null, flow, sure } = key && !whole ? this.#place(pic, rgba, W, H) : {};
    // With a border everybody is half as big to MediaPipe, and not found when far away. So only for somebody who is partly outside, then near enough.
    const wide = !!lay && !!(last || sure), b = wide ? RULES.border[this.miss % RULES.border.length] : 0; let picture = frame;
    if (wide !== this.wide) { this.wide = wide; this.find(this.blank ??= paper(64, 64).canvas, ms); ms += .1; } // MediaPipe looks where somebody was in the picture before, which is elsewhere now: an empty one makes it look everywhere
    if (wide) {
      const all = 1 + 2 * RULES.border[0], g = this.big ??= paper(Math.round(w * all), Math.round(h * all)), z = all / (1 + 2 * b), q = z * w / W; picture = g.canvas; g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#808080'; g.fillRect(0, 0, picture.width, picture.height);
      g.setTransform(lay.a * z, lay.b * z, -lay.b * z, lay.a * z, lay.x * q + w * b * z, lay.y * q + h * b * z); g.drawImage(this.old.canvas, 0, 0); g.setTransform(z, 0, 0, z, w * b * z, h * b * z); g.drawImage(frame, 0, 0);
    }
    const r = this.find(picture, ms); if (!r) this.miss++; let lm = r && r.lm.map(p => ({ ...p, x: p.x * (1 + 2 * b) - b, y: p.y * (1 + 2 * b) - b })), world = r?.world, linked = false;
    const head = lm && HEAD.every(i => clear(lm, i, 0)), own = flow && carry(flow, last, W, H), due = sure && carry(lay, key.lm, W, H);
    if (head || !key) { // a head that is really there, or somebody new
      const known = lm && (last && apart(last, lm, w, h) < 1 && alike(size(last, w, h), size(lm, w, h)) || key && this.#proof(lm, rgba, W, H)), stays = lm && this.guess && apart(this.guess, lm, w, h) < .5;
      this.streak = stays ? this.streak + 1 : 0; this.guess = lm; if (lm && !known && (this.streak < RULES.fresh || !(head || BODY.every(i => clear(lm, i, 0))))) lm = null; lay = null;
    } else {
      linked = true; this.streak = 0; if (lm) this.seen = ms; const was = size(lay ? carry(lay, key.lm, W, H) : last, w, h); if (lm && (!alike(size(lm, w, h), was) || own && apart(own, lm, w, h) > RULES.near || due && apart(due, lm, w, h) > RULES.near)) { lm = null; this.wide = null; this.miss++; } // it holds on to something else: look everywhere again
      if (!lm && own && alike(size(own, w, h), was) && ms - this.seen < RULES.alone) { lm = own; world = this.world; }
      if (lm && !this.#proof(lm, rgba, W, H)) lm = null;
    }
    this.then = ms;
    if (lm) {
      if (!linked) this.seen = ms; this.lm = lm; this.lay = flow || sure ? lay : null; this.world = world; this.pic = pic; this.good = ms; // no flow: only MediaPipe can tell where the body is now
      if (!linked && HEAD.every(i => clear(lm, i, .02)) && clear(lm, 11, .02) && clear(lm, 12, .02)) {
        const t = torso(lm, w, h), worth = lm.filter((_, i) => clear(lm, i, .02)).length * (.5 + .5 * Math.min(1, t.wide / t.len / .5)); // a whole body from the front is worth remembering longer than half of one that turns away
        if (!key || worth >= .9 * key.worth || ms - key.ms > RULES.renew) { this.old.drawImage(frame, 0, 0); this.key = { lm, worth, ms }; }
      }
    } else if (key) {
      if (last && ms - this.good > RULES.coast) { this.lay ??= laid(key.lm, last, W, H); this.lm = null; }
      if (ms - this.good > RULES.memory) this.forget();
    } else this.lm = null;
    return lm && { lm, world, linked };
  }
}
