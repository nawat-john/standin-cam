// The avatar: loading, shrinking to fit a phone, and the shelf of uploaded files (kept on this device only).
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { addParts } from './face.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

const MAX_TEXTURE = 2048, MAX_FILE = 150e6;
const loader = new GLTFLoader(); loader.register(p => new VRMLoaderPlugin(p));

const shelf = () => caches.open('vrm'), key = name => `/vrm/${encodeURIComponent(name)}`;
export const list = async () => (await (await shelf()).keys()).map(r => decodeURIComponent(new URL(r.url).pathname.split('/').pop()));
export const remove = async name => (await shelf()).delete(key(name));
export const read = async name => (await (await shelf()).match(key(name)))?.blob();
export async function save(file) { await (await shelf()).put(key(file.name), new Response(file)); navigator.storage?.persist?.(); }

/** Smaller pictures on the GPU, and no second copy of them in RAM. */
async function shrink(vrm, renderer) {
  const textures = new Set(), pictures = new Map();
  vrm.scene.traverse(o => { for (const m of [o.material ?? []].flat()) for (const v of [...Object.values(m), ...Object.values(m.uniforms ?? {}).map(u => u.value)]) if (v?.isTexture && v.image?.width) textures.add(v); });
  for (const t of textures) {
    const src = t.source, { width: w, height: h } = src.data, k = MAX_TEXTURE / Math.max(w, h);
    if (!pictures.has(src)) {
      if (k < 1) {
        const small = await createImageBitmap(src.data, { resizeWidth: Math.round(w * k), resizeHeight: Math.round(h * k), resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        src.data.close?.(); src.data = small; src.needsUpdate = true;
      }
      pictures.set(src, src.data);
    }
    t.needsUpdate = true;
  }
  for (const t of textures) renderer.initTexture(t);
  for (const p of pictures.values()) p.close?.();
}

/** @param blob a .vrm file, VRM 0.x or 1.0 */
export async function load(blob, renderer) {
  if (blob.size > MAX_FILE) throw new Error(`ไฟล์ใหญ่เกิน ${MAX_FILE / 1e6} MB`);
  const url = URL.createObjectURL(blob);
  try {
    const { scene, parser, userData: { vrm } } = await loader.loadAsync(url);
    if (!vrm) { VRMUtils.deepDispose(scene); throw new Error('ไฟล์นี้ไม่ใช่โมเดล VRM'); }
    vrm.scene.traverse(o => { // VRM 0.x writes the names of the face's parts where three.js does not look
      const at = parser.associations.get(o), p = parser.json.meshes[at?.meshes]?.primitives[at.primitives ?? 0]; if (o.morphTargetInfluences && p?.extras?.targetNames) o.morphTargetDictionary = Object.fromEntries(p.extras.targetNames.map((n, i) => [n, i]));
    });
    addParts(vrm);
    VRMUtils.removeUnnecessaryVertices(vrm.scene); VRMUtils.combineSkeletons(vrm.scene);
    VRMUtils.rotateVRM0(vrm); // VRM 0.x looks the other way
    vrm.scene.traverse(o => { o.frustumCulled = false; });
    await shrink(vrm, renderer);
    return vrm;
  } finally { URL.revokeObjectURL(url); }
}
export const dispose = vrm => { vrm.scene.removeFromParent(); VRMUtils.deepDispose(vrm.scene); };
