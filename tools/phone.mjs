// Tries the debug APK on a running emulator or phone: opens the camera, loads MediaPipe, takes a photo, records, and looks whether both are in the gallery.
// It does not wait for a pose: an emulator without a graphics card needs longer for one than the app is willing to wait.
//   node tools/phone.mjs app-debug.apk [out=dist-phone]   needs adb
import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict'; import { execFileSync, spawn } from 'node:child_process';
const [apk, out = 'dist-phone'] = process.argv.slice(2), id = 'com.nawatpim.standin', wait = s => new Promise(r => setTimeout(r, s * 1000));
const adb = (...a) => execFileSync('adb', a, { maxBuffer: 1e8 }), sh = (...a) => adb('shell', ...a).toString().trim();
fs.mkdirSync(out, { recursive: true }); const shot = n => fs.writeFileSync(path.join(out, n + '.png'), adb('exec-out', 'screencap', '-p'));
let failed = null;
try {
  adb('install', '-r', apk); for (const p of ['CAMERA', 'RECORD_AUDIO']) sh('pm', 'grant', id, 'android.permission.' + p);
  adb('logcat', '-c'); const log = fs.openSync(path.join(out, 'logcat.txt'), 'w'); spawn('adb', ['logcat'], { stdio: ['ignore', log, log] }); sh('am', 'start', '-W', '-n', `${id}/.MainActivity`); await wait(5); shot('start');
  adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${sh('pidof', id)}`);
  const ws = new WebSocket((await (await fetch('http://127.0.0.1:9333/json')).json())[0].webSocketDebuggerUrl); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let n = 0; const open = new Map(); ws.onclose = () => { for (const ok of open.values()) ok({ error: 'the app or the device is gone' }); }; ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) open.get(d.id)(d); };
  const run = async code => { const r = await new Promise(ok => { open.set(++n, ok); ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression: code, awaitPromise: true, returnByValue: true, userGesture: true } })); }); if (r.error || r.result.exceptionDetails) throw new Error(code + ' -> ' + JSON.stringify(r.error ?? r.result.exceptionDetails.exception?.description)); return r.result.result.value; };
  const until = async (code, s) => { for (let i = 0; i < s; i++) { if (await run(code)) return; await wait(1); } throw new Error('never came: ' + code + ' | ' + await run("document.getElementById('status').textContent")); }, text = i => run(`document.getElementById('${i}').textContent`), click = i => run(`document.getElementById('${i}').click()`);
  console.log(await run('navigator.userAgent')); await until('window.ready', 120); console.log(await text('version')); shot('ready');
  await click('start'); await until("document.getElementById('video').videoWidth", 60); for (let i = 0; !/Graph successfully started/.test(fs.readFileSync(path.join(out, 'logcat.txt'), 'utf8')); i++) { assert.ok(i < 90, 'MediaPipe did not start'); await wait(1); } console.log('camera:', await run("document.getElementById('video').videoWidth"), '|', await text('stats'), '|', await text('status')); shot('camera');
  const files = () => sh('ls -l /sdcard/Pictures/StandIn /sdcard/Movies/StandIn 2>/dev/null || true');
  await click('photo'); await until("document.getElementById('take').open", 60); shot('photo'); await click('save'); await until("!document.getElementById('take').open", 60);
  await click('record'); await wait(8); await click('record'); await until("document.getElementById('take').open", 60); console.log('video:', await text('note')); shot('video'); await click('save'); await until("!document.getElementById('take').open", 60);
  console.log(files()); assert.match(files(), /\.jpg/); assert.match(files(), /\.(mp4|webm)/);
  assert.equal(await run("fetch('https://example.com').then(() => 'open', () => 'shut')"), 'shut', 'the app has no way out to the network');
  await run("document.getElementById('more').click()"); await wait(1); shot('settings'); ws.close();
} catch (e) { failed = e; try { shot('failed'); } catch { /* no device */ } }
const log = fs.readFileSync(path.join(out, 'logcat.txt'), 'utf8'); console.log(log.split('\n').filter(l => /Capacitor\/Console|AndroidRuntime|FATAL/.test(l)).slice(-30).join('\n'));
console.log(failed ?? 'OK'); process.exit(failed ? 1 : 0);
