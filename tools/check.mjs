// Drives the real page in Chrome with a video file as the camera. Starts its own server on a free port.
//   node tools/check.mjs shots [out=dist/shots]   screenshots: idle, tracking, tracking over the camera picture
//   node tools/check.mjs fit                      distance between the avatar's joints and the person's, % of picture height
//   node tools/check.mjs hold                     how still the avatar is while tracking is lost, how smoothly it returns (needs a clip with gaps)
//   node tools/check.mjs ram [minutes=5]          memory of page + GPU process, once a minute, the page's garbage collected first (--nogc: as it is for a user)
//   node tools/check.mjs clean [times=10]        does memory come back? start/stop, face and hands on/off, model changes, page hidden, worker replaced, worker broken
// Options: --cam=file.mjpeg  --vrm=file.vrm  --off=face,hand  --url=https://... (a deployed page; fit and hold need the dev server)
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core'; import { createServer } from 'vite';

const flags = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => a.slice(2).split(/=(.*)/s))), [mode, arg] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const wait = s => new Promise(r => setTimeout(r, s * 1000));
const cam = path.resolve(flags.cam ?? 'D:/Code/VRChat/work/p05/video/fakecam.mjpeg');
const server = flags.url ? null : await (await createServer({ server: { port: 0 }, logLevel: 'error' })).listen(), url = flags.url ?? server.resolvedUrls.local[0];
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 300000, networkEnabled: mode !== 'ram' && mode !== 'clean', /* DevTools keeps a copy of every download inside the page */ defaultViewport: { width: 384, height: 832, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${cam}`] });

/** Private memory in MB: {renderer, GPU}. Windows only. */
async function memory() {
  const c = await browser.target().createCDPSession(), { processInfo } = await c.send('SystemInfo.getProcessInfo'), o = { renderer: 0, GPU: 0 }; await c.detach();
  for (const x of processInfo) if (x.type in o) o[x.type] += Number(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${x.id}).PrivateMemorySize64`])) / 1e6;
  return o;
}
try {
  const page = await browser.newPage(), text = id => page.$eval('#' + id, e => e.textContent);
  page.on('pageerror', e => console.error('PAGE', e.message)); page.on('response', r => r.status() >= 400 && !r.url().endsWith('favicon.ico') && console.error(r.status(), r.url()));
  await page.evaluateOnNewDocument(off => { for (const id of off) localStorage.setItem(id, 'false'); }, flags.off?.split(',') ?? []);
  await page.goto(url); await page.waitForFunction('window.ready', { timeout: 120000 });
  if (flags.vrm) { await (await page.$('#file')).uploadFile(path.resolve(flags.vrm)); await wait(6); console.log('model:', await page.$eval('#model', e => e.selectedOptions[0].text), await text('status')); }
  const out = path.resolve(arg ?? 'dist/shots'); if (mode === 'shots') { fs.mkdirSync(out, { recursive: true }); await wait(1); await page.screenshot({ path: path.join(out, 'idle.png') }); }
  await page.click('#start'); await page.waitForFunction("document.getElementById('stats').textContent", { timeout: 120000 }); await wait(4);

  if (mode === 'shots') {
    await page.screenshot({ path: path.join(out, 'track.png') });
    await page.$eval('#real', e => { e.checked = true; e.dispatchEvent(new Event('input')); });
    for (let i = 1; i < 4; i++) { await wait(2); await page.screenshot({ path: path.join(out, `over${i}.png`) }); }
    console.log('saved in', out);
  } else if (mode === 'fit') console.log(JSON.stringify(await page.evaluate(async () => {
    const N = { 2: 'leftEye', 11: 'leftUpperArm', 13: 'leftLowerArm', 15: 'leftHand', 23: 'leftUpperLeg', 25: 'leftLowerLeg', 27: 'leftFoot', 5: 'rightEye', 12: 'rightUpperArm', 14: 'rightLowerArm', 16: 'rightHand', 24: 'rightUpperLeg', 26: 'rightLowerLeg', 28: 'rightFoot' }, o = {}, a = window.app;
    for (let k = 0; k < 100; k++) {
      await new Promise(r => setTimeout(r, 100)); const lm = a.before?.lm, { w, h } = a.frame; if (!lm || !a.gates.body.open) continue; a.camera.updateMatrixWorld();
      for (const [i, n] of Object.entries(N)) {
        if (lm[i].visibility < .6 || lm[i].y > 1 || !a.node(n)) continue;
        const q = a.node(n).getWorldPosition(a.node(n).position.clone()).applyMatrix4(a.camera.matrixWorldInverse), x = .5 + q.x / -q.z * a.f * h / w, y = .5 - q.y / -q.z * a.f;
        (o[n.replace(/left|right/, '')] ??= []).push(Math.hypot((x - lm[i].x) * w / h, y - lm[i].y));
      }
    }
    return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +(100 * v.sort((x, y) => x - y)[v.length >> 1]).toFixed(1)]));
  })));
  else if (mode === 'hold') {
    const r = await page.evaluate(async () => {
      const a = window.app, names = ['hips', 'chest', 'leftUpperArm', 'rightUpperArm', 'leftUpperLeg'], now = () => ({ q: names.map(b => a.node(b).quaternion.clone()), p: a.vrm.scene.position.clone() }), out = [], end = performance.now() + 25000; let old = now();
      while (performance.now() < end) { await new Promise(r => requestAnimationFrame(r)); const n = now(), turn = Math.max(...n.q.map((x, i) => x.angleTo(old.q[i]))) * 57.3, move = n.p.distanceTo(old.p) * 100; if (!turn && !move && a.gates.body.open) continue; out.push([performance.now(), a.gates.body.open, turn, move]); old = n; }
      return out;
    });
    const on = r.filter(x => x[1]).map(x => x[2]).sort((a, b) => a - b); console.log('tracking: largest turn per drawn frame', on.at(-1).toFixed(1), 'deg');
    for (let i = 1, at = 0, sum = 0; i < r.length; i++) {
      const [t, open, turn] = r[i]; if (r[i - 1][1] && !open) { at = t; sum = 0; } if (!open && t - at > 400) sum += turn;
      if (!r[i - 1][1] && open) { const back = r.slice(i, i + 20); console.log(`lost ${((t - at) / 1000).toFixed(2)} s: moved ${sum.toFixed(2)} deg while held, then at most ${Math.max(...back.map(x => x[2])).toFixed(1)} deg and ${Math.max(...back.map(x => x[3])).toFixed(1)} cm per frame`); }
    }
  } else if (mode === 'ram') {
    const c = await page.createCDPSession(); await c.send('HeapProfiler.enable'); await wait(15); const first = await memory();
    for (let i = 0; i <= Number(arg ?? 5); i++) { if (i) await wait(58); if (!('nogc' in flags)) await c.send('HeapProfiler.collectGarbage'); await wait(1); const m = await memory(); console.log(`${i} min  renderer ${m.renderer.toFixed(0)}  GPU ${m.GPU.toFixed(0)}  sum ${(m.renderer + m.GPU).toFixed(0)} MB  (${(m.renderer + m.GPU - first.renderer - first.GPU).toFixed(0)} since start)`); }
  } else if (mode === 'clean') { // needs the dev server
    const c = await page.createCDPSession(), times = Number(arg ?? 10), works = () => page.waitForFunction('crew.ready && crew.plan.n !== (crew.plan.n = stats())', { timeout: 60000, polling: 200 });
    await page.evaluate(() => { const on = crew.on.result; let n = 0; window.stats = () => n; crew.on.result = d => { n++; on(d); }; });
    const level = async what => {
      await works(); await wait(5); for (const x of [c, page.workers()[0].client]) { await x.send('HeapProfiler.enable'); await x.send('HeapProfiler.collectGarbage'); } await wait(2);
      const m = await memory(); console.log(`${what.padEnd(34)} renderer ${m.renderer.toFixed(0)}  GPU ${m.GPU.toFixed(0)}  sum ${(m.renderer + m.GPU).toFixed(0)} MB  wasm ${(await page.evaluate(() => crew.mb)).toFixed(0)}  workers ${page.workers().length}  three ${await page.evaluate(() => JSON.stringify(app.renderer.info.memory))}`);
    };
    const tap = (id, n = 1) => page.evaluate(async (id, n) => { for (let i = 0; i < n; i++) { document.getElementById(id).click(); await new Promise(r => setTimeout(r, 300)); } }, id, n);
    await wait(10); await level('start');
    for (let i = 0; i < times; i++) { await tap('start'); await wait(.5); await tap('start'); await works(); } await level(`camera off and on x${times}`);
    for (let i = 0; i < times; i++) { await tap('face'); await tap('hand'); await wait(1); await tap('face'); await tap('hand'); await works(); } await level(`face and hands off and on x${times}`);
    const names = await page.$$eval('#model option', o => o.map(x => x.value));
    for (let i = 0; i < times; i++) { await page.select('#model', names[i % names.length]); await wait(5); } for (const n of [names[0], names.at(-1), names[0], names.at(-1)]) { await page.select('#model', n); await wait(.1); } await wait(15);
    console.log('avatars in the scene after quick changes:', await page.evaluate(() => app.vrm.scene.parent.children.filter(o => o.isGroup).length)); await level(`model changed x${times}`);
    const hide = h => page.evaluate(h => { Object.defineProperty(document, 'hidden', { value: h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, h);
    await hide(true); await wait(5); { const m = await memory(); console.log(`page hidden${''.padEnd(23)} renderer ${m.renderer.toFixed(0)}  GPU ${m.GPU.toFixed(0)}  sum ${(m.renderer + m.GPU).toFixed(0)} MB  workers ${page.workers().length}`); } await hide(false); await level('page shown again');
    const gaps = []; for (let i = 0; i < times; i++) { gaps.push(await page.evaluate(async () => { const t = performance.now(), n = stats(); crew.replace(); while (stats() === n) await new Promise(r => setTimeout(r, 10)); return Math.round(performance.now() - t); })); await wait(1); }
    console.log('no detection while replaced, ms:', gaps.join(' ')); await level(`worker replaced x${times}`);
    const count = await page.evaluate(() => crew.count); await page.evaluate(() => crew.worker.postMessage({ frame: null, ms: 0 })); await wait(.5); console.log('broken once:', await text('status')); await wait(1); await level('and back'); console.log('new workers for that:', await page.evaluate(() => crew.count) - count);
    const tries = await page.evaluate(async () => { const make = crew.make, n = crew.count, t = performance.now(); crew.make = () => new Worker('data:text/javascript,throw 1'); crew.replace(); while (document.getElementById('cam').hidden === false) await new Promise(r => setTimeout(r, 100)); crew.make = make; return `${crew.count - n} tries in ${Math.round((performance.now() - t) / 1000)} s`; });
    console.log('broken for good:', tries, '|', await text('status')); await wait(3); console.log('workers', page.workers().length); await tap('start'); await level('started by hand');
  }
  console.log(await text('stats'), '|', await text('status'));
} finally { await browser.close(); await server?.close(); }
