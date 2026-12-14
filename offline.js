// The page's side of sw.js: first download with progress, later versions, the install button. Not on the dev server.
const $ = id => document.getElementById(id), sw = navigator.serviceWorker;

/** Resolves when the models are on the phone, or at once when they cannot be kept. @param idle may the page be reloaded now? */
export async function offline(idle) {
  if (!import.meta.env.PROD || !sw || window.Capacitor) return; // the APK has everything inside, and an old copy must not outlive an update of the app
  const first = !sw.controller; let failed = '', reg;
  sw.addEventListener('message', ({ data: d }) => {
    if (d.error) failed = d.error; if (!first || !d.total) return;
    $('load').hidden = d.done === d.total; $('loaded').value = d.done / d.total; $('loadText').textContent = `กำลังดาวน์โหลดครั้งแรก ${(d.done / 1e6).toFixed(0)} จาก ${(d.total / 1e6).toFixed(0)} MB`;
  });
  let stale = false, mine = first; const renew = () => { if (stale && idle()) location.reload(); }; // a new version never interrupts: it waits for an idle page or the next start
  sw.addEventListener('controllerchange', () => { stale = !mine; mine = false; renew(); });
  try { reg = await sw.register('./sw.js'); } catch { return; } // storage switched off: works, but loads from the network every time
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { reg.update().catch(() => {}); renew(); } }); // an installed app is resumed for days without a new load
  const w = reg.installing; if (reg.active || !w) return;
  await new Promise(ok => w.addEventListener('statechange', () => {
    if (w.state === 'activated' || (w.state === 'redundant' && failed === 'QuotaExceededError')) { $('load').hidden = true; ok(); }
    else if (w.state === 'redundant') { $('load').hidden = false; $('loaded').hidden = true; $('loadText').textContent = 'ดาวน์โหลดไม่ครบ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง'; $('retry').hidden = false; }
  }));
}
$('retry').onclick = () => location.reload();
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); $('install').hidden = false; $('install').onclick = () => { $('install').hidden = true; e.prompt(); }; });
