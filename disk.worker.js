// Writes one recording straight to its file, chunk by chunk, so a crash loses a second and not the whole video.
// in: {name} | {chunk: Blob} | {end: seconds}   out: {open} | {done} | {error}
let file, mp4, at = 0, queue = Promise.resolve();
/** MediaRecorder leaves the length out of an mp4, so a gallery may show 0:00. Fills it into the headers, in place. */
function setLength(seconds) {
  const v = new DataView(new ArrayBuffer(Math.min(1 << 16, at))); file.read(v, { at: 0 }); let movie = 1000;
  (function walk(a, end) {
    for (let size; a + 8 <= end; a += size) {
      size = v.getUint32(a); if (size < 8 || a + size > end) return;
      const type = String.fromCharCode(...[4, 5, 6, 7].map(i => v.getUint8(a + i))), long = v.getUint8(a + 8) === 1, put = (i, scale) => long ? v.setBigUint64(a + i, BigInt(Math.round(seconds * scale))) : v.setUint32(a + i, Math.round(seconds * scale));
      if (type === 'moov' || type === 'trak' || type === 'mdia') walk(a + 8, a + size);
      else if (type === 'mvhd' || type === 'mdhd') { const scale = v.getUint32(a + (long ? 28 : 20)); if (type === 'mvhd') movie = scale; put(long ? 32 : 24, scale); }
      else if (type === 'tkhd') put(long ? 36 : 28, movie);
    }
  })(0, v.byteLength); file.write(v, { at: 0 });
}
async function handle({ name, chunk, end }) {
  if (name) { mp4 = name.endsWith('.mp4'); const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('standin-cam', { create: true }); file = await (await dir.getFileHandle(name, { create: true })).createSyncAccessHandle(); postMessage({ open: true }); }
  if (chunk) { const n = file.write(await chunk.arrayBuffer(), { at }); at += n; if (n < chunk.size) throw new Error('disk full'); }
  if (end) { if (mp4 && at) try { setLength(end); } catch { /* plays without it too */ } file.flush(); file.close(); postMessage({ done: true }); }
}
onmessage = e => { queue = queue.then(() => handle(e.data)).catch(err => postMessage({ error: String(err?.message ?? err) })); };
