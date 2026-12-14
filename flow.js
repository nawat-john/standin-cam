// Follows the body by the look of its surface where MediaPipe no longer sees a person: without a head in the picture it finds nobody, or guesses wrong.
// "This patch was the shoulder a moment ago" -> where is the patch now? Pure, no DOM, small grey pictures only.

/** Grey picture in three sizes. @param rgba of a w x h picture */
export function pyramid(rgba, w, h) {
  let d = new Float32Array(w * h); for (let i = 0, j = 0; i < d.length; i++, j += 4) d[i] = rgba[j] * .3 + rgba[j + 1] * .59 + rgba[j + 2] * .11;
  const out = [{ d, w, h }];
  for (let l = 0; l < 2; l++) {
    const p = out[l], W = p.w >> 1, H = p.h >> 1, e = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = 2 * y * p.w + 2 * x; e[y * W + x] = (p.d[i] + p.d[i + 1] + p.d[i + p.w] + p.d[i + p.w + 1]) / 4; }
    out.push({ d: e, w: W, h: H });
  }
  return out;
}

const R = 4, N = (2 * R + 1) ** 2, pa = new Float32Array(N), gx = new Float32Array(N), gy = new Float32Array(N);
const at = (p, x, y) => { x = x < 0 ? 0 : x > p.w - 1.001 ? p.w - 1.001 : x; y = y < 0 ? 0 : y > p.h - 1.001 ? p.h - 1.001 : y; const i = x | 0, j = y | 0, u = x - i, v = y - j, k = j * p.w + i; return (p.d[k] * (1 - u) + p.d[k + 1] * u) * (1 - v) + (p.d[k + p.w] * (1 - u) + p.d[k + p.w + 1] * u) * v; };
/** Lucas-Kanade: the patch around (x, y) of A, where is it in B? (dx, dy) = first guess. @returns {dx, dy, off: mean grey difference left} or null when the patch is blank */
export function patch(A, B, x, y, dx = 0, dy = 0) {
  let off = 0, u = dx, v = dy;
  for (let l = A.length - 1; l >= 0; l--) {
    const a = A[l], b = B[l], s = 1 / (1 << l), X = (x + .5) * s - .5, Y = (y + .5) * s - .5; let xx = 0, xy = 0, yy = 0, n = 0;
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++, n++) {
      pa[n] = at(a, X + i, Y + j); const p = gx[n] = (at(a, X + i + 1, Y + j) - at(a, X + i - 1, Y + j)) / 2, q = gy[n] = (at(a, X + i, Y + j + 1) - at(a, X + i, Y + j - 1)) / 2;
      xx += p * p; xy += p * q; yy += q * q;
    }
    const least = (xx + yy - Math.hypot(xx - yy, 2 * xy)) / 2 / N, det = xx * yy - xy * xy; if (least < .6) { if (l) continue; return null; } // nothing to hold on to (plain cloth, a straight edge)
    for (let k = 0; k < 8; k++) {
      let ex = 0, ey = 0; off = 0; n = 0;
      for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++, n++) { const e = pa[n] - at(b, X + u * s + i, Y + v * s + j); ex += e * gx[n]; ey += e * gy[n]; off += Math.abs(e); }
      const su = (yy * ex - xy * ey) / det / s, sv = (xx * ey - xy * ex) / det / s; u += su; v += sv; if (Math.abs(su) + Math.abs(sv) < .02) break;
    }
  }
  return { dx: u, dy: v, off: off / N };
}

/** Shift, turn and size that take the points a to b, deaf to the odd ones. @param m [{x, y, u, v, w}] (x, y) -> (u, v)  @returns {a, b, x, y, agree: share of the weight that does}: (p, q) -> (a p - b q + x, b p + a q + y), or null */
export function similarity(m, tol = 1.5) {
  if (m.length < 5) return null; const med = k => m.map(k).sort((a, b) => a - b)[m.length >> 1];
  let a = 1, b = 0, cx = med(p => p.x), cy = med(p => p.y), tx = cx + med(p => p.u - p.x), ty = cy + med(p => p.v - p.y), agree = 0;
  for (let k = 0, t = 4 * tol; k < 8; k++, t = Math.max(tol, t * .7)) {
    let n = 0, X = 0, Y = 0, U = 0, V = 0, all = 0; agree = 0;
    for (const p of m) { const x = p.x - cx, y = p.y - cy, r2 = ((tx + a * x - b * y - p.u) ** 2 + (ty + b * x + a * y - p.v) ** 2) / (t * t); p.k = p.w / (1 + r2) ** 2; all += p.w; if (r2 < 1) agree += p.w; n += p.k; X += p.k * p.x; Y += p.k * p.y; U += p.k * p.u; V += p.k * p.v; }
    X /= n; Y /= n; U /= n; V /= n; agree /= all; let c = 0, s = 0, q = 0;
    for (const p of m) { const x = p.x - X, y = p.y - Y, u = p.u - U, v = p.v - V; c += p.k * (x * u + y * v); s += p.k * (x * v - y * u); q += p.k * (x * x + y * y); }
    const soft = n * 2; a = (c + soft) / (q + soft); b = s / (q + soft); cx = X; cy = Y; tx = U; ty = V; // a narrow bunch of points says little about size and turn
  }
  return { a, b, x: tx - a * cx + b * cy, y: ty - b * cx - a * cy, agree };
}

// Where to look for surface: the torso is what stays, arms and head help when little of it is left.
export const mix = (p, q, k) => ({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k });
export function surface(lm) {
  const out = []; for (const i of [.1, .3, .5, .7, .9]) for (const j of [-.05, .1, .25, .4, .55, .7, .85, 1]) out.push({ ...mix(mix(lm[11], lm[12], i), mix(lm[23], lm[24], i), j), w: 1 });
  for (const [a, b] of [[11, 13], [12, 14]]) for (const k of [.15, .4, .65]) out.push({ ...mix(lm[a], lm[b], k), w: .4 });
  return out;
}

export const move = (s, x, y) => [s.a * x - s.b * y + s.x, s.b * x + s.a * y + s.y];
/** First f, then g. */
export const after = (g, f) => { const [x, y] = move(g, f.x, f.y); return { a: g.a * f.a - g.b * f.b, b: g.a * f.b + g.b * f.a, x, y }; };
export const carry = (s, lm, w, h) => lm.map(p => { const [x, y] = move(s, p.x * w, p.y * h); return { ...p, x: x / w, y: y / h }; });

/**
 * What the surface of the body did from picture A to picture B.
 * @param lm 33 landmarks in 0..1 of A   @returns similarity in pixels of the pictures, with {agree, points}, or null when too little of the body can be followed
 */
export function follow(A, B, lm) {
  const { w, h } = A[0], edge = 2, m = [];
  for (const s of surface(lm)) {
    const x = s.x * w, y = s.y * h; if (x < edge || y < edge || x > w - edge || y > h - edge) continue;
    const to = patch(A, B, x, y); if (!to || to.off > 14) continue; const u = x + to.dx, v = y + to.dy; if (u < 0 || v < 0 || u > w - 1 || v > h - 1) continue;
    const back = patch(B, A, u, v, -to.dx, -to.dy); if (!back || Math.hypot(back.dx + to.dx, back.dy + to.dy) > 1) continue; // there and back again
    m.push({ x, y, u, v, w: s.w });
  }
  const s = similarity(m), k = s && Math.hypot(s.a, s.b); return s && s.agree >= .5 && k > .8 && k < 1.25 ? { ...s, points: m.length } : null;
}
