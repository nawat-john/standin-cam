// Makes a .vrm smaller: no picture over `max` pixels, the thumbnail 256. Only for models whose licence allows changes. Needs ffmpeg.
//   node tools/slim.mjs in.vrm out.vrm [max=1024]
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const [from, to, max = 1024] = process.argv.slice(2), b = fs.readFileSync(from), size = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + size)), bin = b.subarray(28 + size);
const meta = j.extensions.VRMC_vrm?.meta ?? {}; if (meta.modification !== 'allowModificationRedistribution' || !meta.allowRedistribution) throw new Error('the licence in the file does not allow this');
const views = j.bufferViews.map(v => bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
j.images.forEach((image, i) => {
  const old = views[image.bufferView], most = i === meta.thumbnailImage ? 256 : Number(max); if (image.mimeType !== 'image/png' || Math.max(old.readUInt32BE(16), old.readUInt32BE(20)) <= most) return;
  views[image.bufferView] = execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-vf', `scale=${most}:${most}:force_original_aspect_ratio=decrease:flags=lanczos`, '-c:v', 'png', '-compression_level', '9', '-pred', 'mixed', '-f', 'image2pipe', '-'], { input: old, maxBuffer: 1e9 });
  console.log(image.name, old.length, '->', views[image.bufferView].length);
});
let at = 0; const parts = views.map((v, i) => { Object.assign(j.bufferViews[i], { byteOffset: at, byteLength: v.length }); const pad = Buffer.alloc(-v.length & 3); at += v.length + pad.length; return Buffer.concat([v, pad]); }); j.buffers[0].byteLength = at;
let text = Buffer.from(JSON.stringify(j)); text = Buffer.concat([text, Buffer.alloc(-text.length & 3, ' ')]);
const head = Buffer.alloc(20), mid = Buffer.alloc(8); head.write('glTF'); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + at, 8); head.writeUInt32LE(text.length, 12); head.write('JSON', 16); mid.writeUInt32LE(at); mid.write('BIN\0', 4);
fs.writeFileSync(to, Buffer.concat([head, text, mid, ...parts])); console.log(b.length, '->', fs.statSync(to).size);
