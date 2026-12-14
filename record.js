// What is on screen -> a video or a photo. Costs nothing while idle. A recording goes to disk every second (disk.worker.js), never into RAM;
// it stays there until the person saves, shares or deletes it, so one that a crash cut short is offered again at the next start.
const $ = id => document.getElementById(id), view = $('view'), cam = $('cam');
const TYPES = ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,opus', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus'];
const BITS = 4e6, MAX_SHARE = 50e6, KEEP = 10 * 60e3; // Chrome refuses to share more than 50 MB; no event tells when a download has finished reading, so wait 10 min
const shelf = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('standin-cam', { create: true }); // the storage belongs to the whole domain
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const stamp = () => { const d = new Date(); return 'StandIn-' + new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-'); };
/** A canvas like the stage, in whole 16 px blocks: phone video encoders are only reliable with those. */
function paper() {
  const k = Math.min(devicePixelRatio, 1.5), c = document.createElement('canvas'); // not view.width: quality.js may have lowered it
  c.width = Math.round(view.clientWidth * k / 16) * 16; c.height = Math.round(view.clientHeight * k / 16) * 16;
  return c.getContext('2d', { alpha: false });
}
function paint(c) { // same layers as the page: colour or camera picture (object-fit: cover), avatar, mirror
  const { width: W, height: H } = c.canvas, w = view.clientWidth, h = view.clientHeight, turned = W > H !== w > h, k = Math[turned ? 'min' : 'max'](W / w, H / h), m = $('stage').classList.contains('mirror') ? -k : k;
  c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#000'; c.fillRect(0, 0, W, H); // black bars when the phone was turned during the recording
  c.setTransform(m, 0, 0, k, (W - m * w) / 2, (H - k * h) / 2); c.fillStyle = $('color').value; c.fillRect(0, 0, w, h);
  if ($('real').checked && !cam.hidden) { const s = Math.max(w / cam.width, h / cam.height); c.drawImage(cam, (cam.width - w / s) / 2, (cam.height - h / s) / 2, w / s, h / s, 0, 0, w, h); }
  c.drawImage(view, 0, 0, w, h);
}

let rec = null, snap = false;
/** Call right after every render: a WebGL picture is gone once the browser has shown it. */
export function drawn() {
  if (snap) { snap = false; const c = paper(); paint(c); c.canvas.toBlob(b => show(new File([b], stamp() + '.jpg', { type: 'image/jpeg' })), 'image/jpeg', .92); }
  if (!rec?.media) return;
  paint(rec.ctx); const t = clock((performance.now() - rec.since) / 1000); if ($('time').textContent !== t) $('time').textContent = t;
}

const label = (text, on) => { $('record').textContent = text; $('record').classList.toggle('on', on); $('photo').disabled = on; $('rec').hidden = !on; };
async function start() {
  const r = rec = {}, type = TYPES.find(t => window.MediaRecorder?.isTypeSupported(t)); label('หยุดอัด', true); $('time').textContent = '0:00'; $('mute').textContent = '';
  try {
    if (!type) throw new Error('เบราว์เซอร์นี้อัดวิดีโอไม่ได้');
    r.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false } }).catch(e => { $('mute').textContent = e.name === 'NotAllowedError' ? 'ไม่มีเสียง เพราะไมโครโฟนไม่ได้รับอนุญาต' : 'ไม่มีเสียง เพราะเปิดไมโครโฟนไม่ได้'; return null; });
    r.disk = new Worker(new URL('./disk.worker.js', import.meta.url), { type: 'module' });
    await new Promise((ok, no) => { r.disk.onmessage = ({ data }) => data.error ? no(new Error(data.error)) : ok(); r.disk.onerror = () => no(new Error('เปิดที่เก็บวิดีโอไม่ได้')); r.disk.postMessage({ name: `${stamp()}.${type.slice(6).split(';')[0]}` }); });
    if (rec !== r) return free(r); // stopped while the question about the microphone was open; the empty file goes at the next offer()
    r.ctx = paper(); r.stream = r.ctx.canvas.captureStream(); // one video frame per drawn frame
    for (const t of r.mic?.getTracks() ?? []) r.stream.addTrack(t);
    const media = new MediaRecorder(r.stream, { mimeType: type, videoBitsPerSecond: BITS, audioBitsPerSecond: 128e3, videoKeyFrameIntervalDuration: 2000 });
    media.ondataavailable = e => { if (e.data.size) r.disk.postMessage({ chunk: e.data }); };
    media.onerror = () => { r.note = 'อัดวิดีโอไม่สำเร็จ ลองอัดอีกครั้ง'; if (TYPES.length > 1) TYPES.splice(TYPES.indexOf(type), 1); }; // an encoder that promised too much: the next try uses another format
    media.onstop = () => { stop(r); r.disk.postMessage({ end: (performance.now() - r.since) / 1000 }); };
    r.disk.onmessage = ({ data }) => { if (data.error) { r.note = 'หยุดอัดก่อน เพราะเขียนลงเครื่องไม่ได้ พื้นที่อาจเต็ม'; stop(r); } if (data.done) { free(r); offer(r.note); } };
    media.start(1000); r.since = performance.now(); r.media = media;
  } catch (e) { stop(r); free(r); offer('อัดวิดีโอไม่ได้: ' + e.message); }
}
/** Ends the recording, if there is one. Also when the page is hidden or the camera changes. */
export function stop(r = rec) { if (r && r === rec) { rec = null; label('อัดวิดีโอ', false); } if (r?.media?.state === 'recording') r.media.stop(); }
function free(r) { for (const s of [r.stream, r.mic]) for (const t of s?.getTracks() ?? []) t.stop(); r.disk?.terminate(); if (r.ctx) r.ctx.canvas.width = 0; }

// ---- what to do with it ----
const app = window.Capacitor; // only inside the APK, see Gallery.java
/** Into the phone's gallery, in pieces of 1 MB. */
async function keep(file, share) {
  const call = (name, o) => app.nativePromise('Gallery', name, o), base64 = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(b); });
  await call('open', { name: file.name, type: file.type }); for (let i = 0; i < file.size; i += 1e6) await call('write', { data: await base64(file.slice(i, i + 1e6)) }); await call('done', { share });
}
const put = async share => { const it = shown;
  for (const id of ['save', 'share', 'drop']) $(id).disabled = true; $('note').textContent = 'กำลังบันทึก…';
  try { await keep(it.file, share); if (shown === it) decided(); } catch (e) { $('note').textContent = 'บันทึกไม่ได้: ' + e.message; } finally { for (const id of ['save', 'share', 'drop']) $(id).disabled = false; }
};
const forget = async name => { localStorage.removeItem('saved ' + name); await (await shelf()).removeEntry(name).catch(() => {}); };
const expire = name => setTimeout(forget, Math.max(0, Number(localStorage.getItem('saved ' + name)) + KEEP - Date.now()), name);
let shown = null; // {file, url, disk, next: is there another one?}
function show(file, disk = false, note = '') {
  const url = file && URL.createObjectURL(file), video = file?.type.startsWith('video'); shown = { file, url, disk };
  $('shot').hidden = !file || video; $('clip').hidden = !video; if (file) $(video ? 'clip' : 'shot').src = url;
  $('takeName').textContent = !file ? 'อัดวิดีโอ' : video ? 'วิดีโอของคุณ' : 'รูปของคุณ'; $('note').textContent = note || (video ? `${(file.size / 1e6).toFixed(1)} MB` : '');
  $('save').hidden = !file; $('share').hidden = !file || !app && (file.size > MAX_SHARE || !navigator.canShare?.({ files: [file] })); $('drop').textContent = file ? 'ลบทิ้ง' : 'ปิด';
  $('take').showModal();
}
/** Shows the oldest recording nobody has decided about yet, or just the note. */
export async function offer(note = '') {
  if ($('take').open || rec) return; const files = [];
  try { for await (const h of (await shelf()).values()) files.push(await h.getFile()); } catch { /* no disk storage here: nothing to offer */ }
  const open = []; for (const f of files) localStorage.getItem('saved ' + f.name) ? expire(f.name) : f.size ? open.push(f) : forget(f.name);
  const f = open.sort((a, b) => a.name < b.name ? -1 : 1)[0]; if (f || note) show(f && new File([f], f.name, { type: 'video/' + f.name.split('.').pop() }), true, note);
}
const decided = () => { if (shown.disk && shown.file) { localStorage.setItem('saved ' + shown.file.name, Date.now()); expire(shown.file.name); } shown.next = shown.disk; $('take').close(); };
$('save').onclick = () => { if (app) return put(false); const url = URL.createObjectURL(shown.file); Object.assign(document.createElement('a'), { href: url, download: shown.file.name }).click(); setTimeout(() => URL.revokeObjectURL(url), KEEP); decided(); };
$('share').onclick = () => app ? put(true) : navigator.share({ files: [shown.file] }).then(decided, e => { if (e.name !== 'AbortError') $('note').textContent = 'แชร์ไม่ได้ ใช้ปุ่มบันทึกแทน'; });
$('drop').onclick = async () => { if (shown.disk && shown.file) { if (!confirm('ลบวิดีโอนี้ทิ้ง?')) return; await forget(shown.file.name); shown.next = true; } $('take').close(); };
$('take').onclose = () => { // also by the back gesture: then the recording stays and is offered at the next start
  $('clip').removeAttribute('src'); $('clip').load(); $('shot').removeAttribute('src'); const { url, next } = shown; if (url) URL.revokeObjectURL(url); shown = null; if (next) offer();
};
$('record').onclick = () => rec ? stop() : start(); $('photo').onclick = () => { snap = true; };
