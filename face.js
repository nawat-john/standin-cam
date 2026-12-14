// MediaPipe's 52 face values (ARKit names) -> the expressions this avatar has. Finest first: "perfect sync" models take the values as they are,
// VRoid models are moved piece by piece, any other model gets the standard VRM expressions.
import { VRMExpression, VRMExpressionMorphTargetBind } from '@pixiv/three-vrm';

const pair = (b, n) => ((b[n + 'Left'] ?? 0) + (b[n + 'Right'] ?? 0)) / 2, span = (v, from, to) => Math.min(1, Math.max(0, (v - from) / (to - from)));
// ponytail: a shut eye reads .5 to .8 depending on the person, an open one up to .15. One range for all; measure it per person if somebody's eyes stay half open.
const shut = v => span(v, .15, .55);
const VRM = {
  blinkLeft: b => shut(b.eyeBlinkLeft), blinkRight: b => shut(b.eyeBlinkRight), aa: b => Math.min(1, 1.5 * b.jawOpen),
  ou: b => b.mouthPucker, oh: b => b.mouthFunnel, ee: b => pair(b, 'mouthStretch'), happy: b => pair(b, 'mouthSmile'), sad: b => pair(b, 'mouthFrown'),
  brow_up: b => Math.max(b.browInnerUp, b.browOuterUpLeft, b.browOuterUpRight), brow_down: b => pair(b, 'browDown'),
  smile: b => pair(b, 'mouthSmile'), frown: b => pair(b, 'mouthFrown'), eye_wide: b => span(pair(b, 'eyeWide'), .1, .6),
};
// VRoid's `happy` also shuts the eyes and opens the mouth, so a smile would hide both. Its faces are made of parts (Fcl_...), also in VRM 0.x.
const VROID = { smile: 'MTH_Fun', frown: 'MTH_Angry', brow_up: 'BRW_Surprised', brow_down: 'BRW_Angry', eye_wide: 'EYE_Spread' };
const ARKIT = `browDownLeft browDownRight browInnerUp browOuterUpLeft browOuterUpRight cheekPuff cheekSquintLeft cheekSquintRight eyeBlinkLeft eyeBlinkRight
  eyeSquintLeft eyeSquintRight eyeWideLeft eyeWideRight jawForward jawLeft jawOpen jawRight mouthClose mouthDimpleLeft mouthDimpleRight mouthFrownLeft mouthFrownRight
  mouthFunnel mouthLeft mouthLowerDownLeft mouthLowerDownRight mouthPressLeft mouthPressRight mouthPucker mouthRight mouthRollLower mouthRollUpper mouthShrugLower mouthShrugUpper
  mouthSmileLeft mouthSmileRight mouthStretchLeft mouthStretchRight mouthUpperUpLeft mouthUpperUpRight noseSneerLeft noseSneerRight`.split(/\s+/); // without eyeLook...: the eyes turn by `lookAt`

/** @param names of the avatar's expressions   @returns {expression: face values => 0..1} */
export function faceOf(names) {
  const sync = names.map(n => [n, n[0].toLowerCase() + n.slice(1)]).filter(([, a]) => ARKIT.includes(a));
  if (sync.length > 30) return Object.fromEntries(sync.map(([n, a]) => [n, /^eyeBlink/.test(a) ? b => shut(b[a]) : b => b[a] ?? 0]));
  const less = { happy: 'smile', sad: 'frown' }; // the part instead of the whole
  return Object.fromEntries(Object.entries(VRM).filter(([n]) => names.includes(n) && !names.includes(less[n])));
}

/** Gives a VRoid avatar expressions for single parts of its face. */
export function addParts(vrm) {
  const em = vrm.expressionManager; if (!em) return;
  for (const [name, part] of Object.entries(VROID)) {
    const e = new VRMExpression(name); if (em.getExpression(name)) continue;
    vrm.scene.traverse(o => { for (const n in o.morphTargetDictionary ?? {}) if (n.endsWith('Fcl_' + part)) e.addBind(new VRMExpressionMorphTargetBind({ primitives: [o], index: o.morphTargetDictionary[n], weight: 1 })); });
    if (e.binds.length) { vrm.scene.add(e); em.registerExpression(e); }
  }
}
