import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto'; import { version } from './package.json' with { type: 'json' };
/** Writes dist/sw.js with the hash and size of every built file. */
const worker = { name: 'sw', apply: 'build', closeBundle() {
  const files = fs.readdirSync('dist', { recursive: true, withFileTypes: true }).filter(f => f.isFile() && f.name !== 'sw.js').map(f => path.join(f.parentPath, f.name)).sort();
  const list = Object.fromEntries(files.map(f => { const b = fs.readFileSync(f); return [path.relative('dist', f).replaceAll('\\', '/'), [createHash('sha256').update(b).digest('base64'), b.length]]; }));
  fs.writeFileSync('dist/sw.js', fs.readFileSync('sw.js', 'utf8').replace('{}/*FILES*/', () => JSON.stringify(list)));
} };
// Relative base: the same build is served from GitHub Pages (/standin-cam/) and from inside the APK (/).
export default { base: './', plugins: [worker], define: { VERSION: JSON.stringify(version) }, worker: { format: 'es' }, build: { target: 'es2022', chunkSizeWarningLimit: 1200 } };
