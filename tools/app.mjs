// Checks the built app in Chrome, served from /standin-cam/ like on GitHub Pages. Run `npm run build` first. Needs ffprobe and ffmpeg.
//   node tools/app.mjs shots            every state of the interface, portrait and landscape
//   node tools/app.mjs record [s=10]    records, saves, checks the file with ffprobe, takes frames out of it; also photo, stop by camera switch, rescue after a crash, refused microphone
//   node tools/app.mjs offline          first visit, second visit without a server, then a new deploy
//   node tools/app.mjs ram [minutes=5]  memory of all Chrome processes without and with a recording, once a minute (Windows)
// Options: --cam=file.mjpeg  --out=dist-check
import fs from 'node:fs'; import path from 'node:path'; import http from 'node:http'; import assert from 'node:assert/strict'; import { execFileSync, spawnSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const flags = Object.fromEntries(process.argv.slice(2).filter(a => a.startsWith('--')).map(a => a.slice(2).split(/=(.*)/s))), [mode, arg] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const wait = s => new Promise(r => setTimeout(r, s * 1000)), cam = path.resolve(flags.cam ?? 'D:/Code/VRChat/work/p05/video/fakecam.mjpeg'), out = path.resolve(flags.out ?? 'dist-check');
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json' };
let root = 'dist', hits = {}, server, port = 0, slow = 0;
const serve = async () => { server = http.createServer(async (q, r) => {
  const p = new URL(q.url, 'http://x').pathname, name = p.slice('/standin-cam/'.length) || 'index.html', file = path.join(root, name);
  if (!p.startsWith('/standin-cam/') || !fs.existsSync(file)) { if (p !== '/favicon.ico') console.error('404', p); r.writeHead(404).end(); return; }
  hits[name] = (hits[name] ?? 0) + 1; const body = fs.readFileSync(file); r.writeHead(200, { 'content-type': TYPES[name.split('.').pop()] ?? 'application/octet-stream', 'content-length': body.length, 'cache-control': 'max-age=600' });
  if (slow) for (let i = 0; i < body.length; i += 1e6) { r.write(body.subarray(i, i + 1e6)); await wait(slow); } else r.write(body); r.end();
}); await new Promise(ok => server.listen(port, ok)); port = server.address().port; };
await serve(); const url = `http://localhost:${port}/standin-cam/`;
const launch = (extra = [], more = {}) => puppeteer.launch({ executablePath: process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 3600000, defaultViewport: { width: 384, height: 832, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=d3d11', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${cam}`, ...extra], ...more });
const open = async (browser, refused = []) => {
  const b = await browser.target().createCDPSession(); for (const name of ['camera', 'microphone']) await b.send('Browser.setPermission', { origin: new URL(url).origin, permission: { name }, setting: refused.includes(name) ? 'denied' : 'granted' });
  const page = await browser.newPage(); page.on('pageerror', e => console.error('PAGE', e.message)); page.on('dialog', d => d.accept());
  await b.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: out }); await page.goto(url); await page.waitForFunction('window.ready', { timeout: 120000 }); return page;
};
const text = (page, id) => page.$eval('#' + id, e => e.hidden ? '' : e.textContent), shot = (page, name) => page.screenshot({ path: path.join(out, name + '.png') });
const track = async page => { await page.click('#start'); await page.waitForFunction("document.getElementById('stats').textContent", { timeout: 120000 }); await wait(3); };
const taken = page => page.waitForSelector('#take[open]', { timeout: 20000 }), disk = page => page.evaluate(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('standin-cam', { create: true }), o = []; for await (const h of d.values()) o.push(h.name); return o; });
const downloaded = async kind => { for (let i = 0; i < 50; i++) { const f = fs.readdirSync(out).filter(f => f.startsWith('StandIn-') && kind.test(f)).sort().pop(); if (f) { await wait(1); return path.join(out, f); } await wait(.2); } throw new Error('nothing was saved'); };
let browser;
try {
  if (mode === 'record') {
    browser = await launch(); let page = await open(browser); await track(page);
    await page.click('#photo'); await taken(page); await wait(1); await shot(page, 'photo-sheet'); await page.click('#save'); console.log('photo', path.basename(await downloaded(/jpg$/)));
    await page.$eval('#real', e => { e.checked = true; e.dispatchEvent(new Event('input')); }); const s = Number(arg ?? 10); await page.click('#record'); await wait(s / 2); await shot(page, 'recording'); await wait(s / 2); await page.click('#record'); await taken(page); await wait(1); await shot(page, 'video-sheet'); console.log('sheet:', await text(page, 'note'));
    await page.click('#save'); const file = await downloaded(/(mp4|webm)$/), info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'format=duration,size,format_name:stream=codec_type,codec_name,width,height,nb_read_packets,duration', '-of', 'json', file]));
    console.log(path.basename(file), JSON.stringify(info)); assert.deepEqual(info.streams.map(x => x.codec_type).sort(), ['audio', 'video']); assert.ok(Math.abs(info.format.duration - s) < 1.5, 'duration'); assert.ok(info.format.size > 1e5 * s / 2, 'size');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', `select='eq(n,0)+gte(t,${s / 2})*lt(prev_selected_t,1)',scale=384:-2,tile=2x1`, '-frames:v', '1', path.join(out, 'frames.png')]);
    console.log('sound', spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'volumedetect', '-vn', '-f', 'null', '-']).stderr.toString().match(/mean_volume.*/)?.[0]);
    await page.click('#record'); await wait(3); await page.click('#flip'); await taken(page); console.log('camera switched:', await text(page, 'note'), await disk(page)); await page.click('#drop'); await wait(1); console.log('deleted, left (waiting for the download to finish):', await disk(page));
    await wait(2); await page.click('#record'); await wait(2); await page.setViewport({ width: 832, height: 384, deviceScaleFactor: 2, isMobile: true, hasTouch: true, isLandscape: true }); await wait(2); const other = await browser.newPage(); await other.bringToFront(); await wait(2); console.log('another app in front: recording', await page.$eval('#record', e => e.classList.contains('on')), '| hidden', await page.evaluate('document.hidden')); await other.close(); await page.bringToFront();
    await taken(page); await page.$eval('#clip', e => { e.currentTime = 3; }); await wait(1); await shot(page, 'turned-and-hidden'); await page.click('#drop'); await page.setViewport({ width: 384, height: 832, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await wait(3); await page.click('#record'); await wait(6); const c = await page.createCDPSession(); c.send('Page.crash').catch(() => {}); await wait(2); page = await browser.newPage(); page.on('dialog', d => d.accept()); await page.goto(url); await taken(page); await wait(1); await shot(page, 'rescued'); console.log('after a crash:', await text(page, 'note'), 'playable s:', await page.$eval('#clip', async e => { e.currentTime = 1e6; await new Promise(r => setTimeout(r, 1000)); return e.currentTime; }));
    await page.click('#drop'); await wait(1); await browser.close();
    browser = await launch(); page = await open(browser, ['microphone']); await track(page); await page.click('#record'); await wait(3); await shot(page, 'no-mic'); console.log('refused microphone:', await text(page, 'mute')); await page.click('#record'); await taken(page); console.log(await text(page, 'note'));
  }
  if (mode === 'offline') {
    slow = .15; browser = await launch(); const page = await open(browser); await page.evaluate(() => caches.open('vrm').then(c => c.put('/vrm/mine.vrm', new Response('x')))); await wait(1.5); await shot(page, 'first-load'); console.log('first:', await text(page, 'loadText'));
    await page.waitForFunction('navigator.serviceWorker.controller', { timeout: 120000 }); slow = 0; await track(page); const first = hits; console.log('tracks:', await text(page, 'stats'), '| loaded more than once:', Object.entries(first).filter(x => x[1] > 1));
    server.closeAllConnections(); server.close(); hits = {}; await page.reload(); await page.waitForFunction('window.ready'); await track(page); console.log('no server, reloaded, tracks:', await text(page, 'stats')); await shot(page, 'offline');
    fs.rmSync('dist-next', { recursive: true, force: true }); fs.cpSync('dist', 'dist-next/dist', { recursive: true }); fs.copyFileSync('sw.js', 'dist-next/sw.js'); // a new deploy: another title, other script names
    const names = fs.readdirSync('dist/assets'), next = n => n.replace(/.{8}\.js$/, 'nextnext.js'), change = f => fs.writeFileSync(f, names.reduce((t, n) => t.replaceAll(n, next(n)), fs.readFileSync(f, 'utf8').replace('<title>StandIn<', '<title>StandIn 2<')));
    change('dist-next/dist/index.html'); for (const n of names) { change('dist-next/dist/assets/' + n); fs.renameSync('dist-next/dist/assets/' + n, 'dist-next/dist/assets/' + next(n)); }
    const { default: config } = await import('../vite.config.js'); process.chdir('dist-next'); config.plugins[0].closeBundle(); process.chdir('..');
    root = 'dist-next/dist'; await serve(); await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update())); await page.waitForFunction(() => new Promise(ok => { navigator.serviceWorker.addEventListener('controllerchange', () => ok(true)); setTimeout(() => ok(true), 45e3); }), { timeout: 60000 }); await wait(2);
    const old = Object.keys(first).find(f => f.includes('detect.worker')); console.log('deployed while the camera is on, title stays:', await page.title(), '| still tracks:', await text(page, 'stats'), '| its own worker script, gone from the server:', await page.evaluate(u => fetch(u).then(r => r.status), old)); const t0 = Date.now(); await page.reload(); for (let i = 0; i < 60 && await page.title().catch(() => '') !== 'StandIn 2'; i++) await wait(.5); const took = (Date.now() - t0) / 1000; await wait(2); console.log('next start:', await page.title(), 'after', took, 's | loaded:', hits);
    console.log('caches:', await page.evaluate(async () => { const o = {}; for (const n of await caches.keys()) o[n] = (await (await caches.open(n)).keys()).length; return o; })); assert.equal(await page.title(), 'StandIn 2'); fs.rmSync('dist-next', { recursive: true });
  }
  if (mode === 'ram') {
    browser = await launch(); const page = await open(browser); await track(page); const main = await browser.target().createCDPSession(), c = await page.createCDPSession(); await c.send('HeapProfiler.enable');
    const memory = async () => { const { processInfo } = await main.send('SystemInfo.getProcessInfo'), o = {}; for (const x of processInfo) o[x.type] = (o[x.type] ?? 0) + Number(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${x.id}).PrivateMemorySize64`])) / 1e6; return Object.entries(o).map(([k, v]) => `${k} ${v.toFixed(0)}`).join('  ') + `  sum ${Object.values(o).reduce((a, b) => a + b).toFixed(0)}`; };
    for (const on of [false, true]) { if (on) await page.click('#record'); await wait(10); for (let i = 0; i <= Number(arg ?? 5); i++) { if (i) await wait(60); console.log(on ? 'recording' : 'idle', i, 'min ', await memory()); } }
    await page.click('#record'); await taken(page); console.log('file', await text(page, 'note')); await page.click('#drop'); await wait(20); console.log('after', await memory(), await disk(page));
  }
  if (mode === 'shots') {
    const wide = { width: 832, height: 384, deviceScaleFactor: 2, isMobile: true, hasTouch: true, isLandscape: true }, tall = { width: 384, height: 832, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
    const both = async (page, name) => { for (const [v, n] of [[tall, ''], [wide, '-wide']]) { await page.setViewport(v); await wait(.7); await shot(page, name + n); } await page.setViewport(tall); await wait(.3); };
    slow = .4; browser = await launch(); let page = await open(browser); await wait(1); await both(page, '1-first'); await page.waitForFunction('navigator.serviceWorker.controller', { timeout: 120000 }); slow = 0; await wait(1); await both(page, '2-idle'); await page.click('#start'); await wait(.5); await shot(page, '3-starting'); await page.waitForFunction("document.getElementById('stats').textContent", { timeout: 120000 }); await wait(2); await both(page, '4-tracking');
    const small = await page.$$eval('button, select, input, .file, .row', all => all.filter(e => e.offsetParent && !e.closest('.file, label.row') && Math.min(e.offsetHeight, e.offsetWidth) < 48).map(e => e.id || e.className)); console.log('smaller than 48 px:', small);
    await page.click('#record'); await wait(2.5); await both(page, '5-recording'); await page.click('#record'); await taken(page); await wait(1); await both(page, '6-take'); await page.click('#drop'); await wait(.5); await page.click('#more'); await wait(.5); await both(page, '7-settings'); await page.$eval('#sheet', e => { e.scrollTop = 1e4; }); await wait(.3); await shot(page, '7-settings-end');
    await browser.close(); browser = await launch(); page = await open(browser, ['camera']); await page.click('#start'); await wait(1); await shot(page, '8-refused'); console.log('refused:', await text(page, 'status'));
    await browser.close(); browser = await launch(); page = await open(browser); await page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('', 'NotFoundError'); }; }); await page.click('#start'); await wait(.5); console.log('no camera:', await text(page, 'status'));
  }
} finally { await browser?.close(); server.closeAllConnections(); server.close(); }
