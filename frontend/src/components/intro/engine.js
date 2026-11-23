// "Market Street", the tour film on the landing page, drawn live in 3D with three.js.
//
// How it stays smooth on budget phones:
// - The whole film is a pure function of time (update(t)), so play, pause, seek and chapter jumps are exact.
// - Static scenery is merged into a few meshes; shop light is faked with glow textures instead of real lights.
// - Chapter screens are painted and uploaded a few seconds before they are needed, then freed again.
// - A quality ladder lowers resolution, then anti-aliasing, then bloom if frames take too long. Every rung
//   smooths edges: MSAA on the street pass alone (the post passes stay single-sampled), FXAA below that.
// - The player pauses when it scrolls out of view (IntersectionObserver in IntroFilm.tsx).
// How the screens stay sharp:
// - Screens are drawn in their own pass after bloom, grain and the lens effects, at the display's full
//   resolution even when the street itself runs at a lower one, so nothing smears or speckles their text.
// - Each screen is frosted glass: a blurred copy of the street behind it shows through the tint.
// This module loads when the tour comes near the screen (see IntroFilm.tsx), never with the landing page itself.

import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { FullScreenQuad, Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { FXAAShader } from "three/examples/jsm/shaders/FXAAShader.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { DEFAULT_PLANS, FILM_END_CARD, FILM_LENGTH, FILM_SPEED, filmChapters } from "./chapters.ts";
import * as art from "./cards.js";

const { TAU, MINT, MINT_SOFT } = art;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, x) => a + (b - a) * x;
const seg = (t, a, b) => clamp((t - a) / (b - a));
const E = {
  inOut: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  out: (x) => 1 - Math.pow(1 - x, 3),
  back: (x) => { const c = 1.45, c3 = c + 1; return x <= 0 ? 0 : 1 + c3 * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); },
};
const span = (t, a, b, fi = 0.4, fo = 0.4) => Math.min(E.out(seg(t, a, a + fi)), 1 - E.inOut(seg(t, b - fo, b)));
const pulse = (t, at, width) => Math.exp(-Math.pow((t - at) / width, 2));
const hdr = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

const HUB = V(0, 16, -14);
const MAX_SHOPS = 32;
/** Screens live on their own layer so the main pass skips them and the screen pass draws only them. */
const CARD_LAYER = 1;
/** Light rim and scan line of a screen, in display colours (a softened MINT_SOFT). */
const RIM = new THREE.Vector3(0.55, 0.86, 0.74);
/** Extra quad around each screen (world units) so its anti-aliased edge isn't cut off. */
const CARD_MARGIN = 0.03;
const FOG = 0.017;
const AGENTS = [["business", "AI Business Manager"], ["finance", "AI Finance Manager"], ["customer", "AI Customer Manager"], ["sales", "AI Sales Analyst"], ["automation", "AI Automation Agent"]];

// Quality ladder, best first. Phones start lower; slow frames step down one rung at a time. No rung shows
// jagged edges: MSAA where the GPU can afford it, then FXAA (one cheap pass on the finished street).
// Intel HD 520 at 1366x768: rung 3 (FXAA) holds 60 fps; 2x MSAA at the same size fell to 55 fps in the shop
// scenes (the glow layers blend into every sample), so integrated laptop GPUs stay on FXAA.
// `ratio` is for a frame of REF_AREA (the player on that 1366x768 screen); smaller frames get more, see resize().
const REF_AREA = 874 * 492;
const TIERS = [
  { ratio: 2, samples: 4, bloom: true },
  { ratio: 1.5, samples: 4, bloom: true },
  { ratio: 1.25, samples: 2, bloom: true },
  { ratio: 1, samples: 0, fxaa: true, bloom: true },
  { ratio: 0.8, samples: 0, fxaa: true, bloom: true },
  { ratio: 0.68, samples: 0, fxaa: true, bloom: false },
];

// ---------------------------------------------------------------- shaders
const NOISE3 = `
float h3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1.,0.,0.)), f.x), mix(h3(i + vec3(0.,1.,0.)), h3(i + vec3(1.,1.,0.)), f.x), f.y),
             mix(mix(h3(i + vec3(0.,0.,1.)), h3(i + vec3(1.,0.,1.)), f.x), mix(h3(i + vec3(0.,1.,1.)), h3(i + vec3(1.,1.,1.)), f.x), f.y), f.z); }`;
const FOG_VS = "varying float vFog; void fogOf(vec4 mv){ float z = -mv.z; vFog = exp(-uFog * uFog * z * z); }";
const ORB_VS = `varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main(){ vP = position; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`;
const ORB_FS = `uniform float uTime; uniform float uGlow; uniform vec3 uA; uniform vec3 uB; varying vec3 vN; varying vec3 vV; varying vec3 vP;
${NOISE3}
void main(){
  float fr = pow(1.0 - max(dot(normalize(vN), normalize(vV)), 0.0), 2.0);
  float n = n3(vP * 2.4 + vec3(0.0, uTime * 0.45, 0.0)) * 0.65 + n3(vP * 6.0 - vec3(uTime * 0.3)) * 0.35;
  float bands = smoothstep(0.56, 0.92, n);
  vec3 col = uA * (0.2 + bands * 1.1) + mix(uA, uB, fr) * fr * 2.2;
  gl_FragColor = vec4(col * uGlow, 1.0);
}`;
// Glowing lines (hub rings, beams) fade towards their silhouette, so they read as soft light rather than
// hard thin tubes, and thin far-away stretches don't break up into dashes.
const FACE_VS = "varying float vFace; void faceOf(vec4 mv){ vFace = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz))); }";
const RING_VS = `varying float vAng; ${FACE_VS}
void main(){ vAng = atan(position.y, position.x); vec4 mv = modelViewMatrix * vec4(position, 1.0); faceOf(mv); gl_Position = projectionMatrix * mv; }`;
const RING_FS = `uniform float uDraw; uniform float uOpacity; uniform vec3 uColor; varying float vAng; varying float vFace;
void main(){ float a = (vAng + 3.14159265) / 6.28318531; if (a > uDraw) discard; float head = smoothstep(uDraw - 0.06, uDraw, a) * step(uDraw, 0.999);
  gl_FragColor = vec4(uColor * (1.0 + head * 3.0) * uOpacity * smoothstep(0.0, 0.8, vFace) * 1.25, 1.0); }`;
const HALO_VS = `attribute float aR; attribute float aA; attribute float aY; attribute float aS; attribute float aC;
uniform float uTime; uniform float uIn; uniform float uSize; uniform float uScale; varying float vS; varying float vC;
void main(){
  float r = aR * mix(4.0, 1.0, uIn);
  float a = aA + uTime * (0.55 / aR) + (1.0 - uIn) * 2.5;
  vec3 p = vec3(cos(a) * r, aY * mix(3.0, 1.0, uIn), sin(a) * r);
  vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.0, uSize * aS * uScale / -mv.z); vS = aS; vC = aC; }`;
const HALO_FS = `uniform vec3 uA; uniform vec3 uB; uniform float uOpacity; varying float vS; varying float vC;
void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard; float s = 1.0 - smoothstep(0.0, 0.5, r); s *= s;
  vec3 col = mix(uA, uB, step(0.86, vC)) * (1.1 + vS); gl_FragColor = vec4(col * s * uOpacity * 0.8, 1.0); }`;
const DUST_VS = `attribute float aS; attribute float aP; uniform float uTime; uniform float uSize; uniform float uScale; uniform float uOpacity; uniform float uDrift; uniform float uFog; varying float vA;
${FOG_VS}
void main(){ vec3 p = position + uDrift * vec3(sin(uTime * 0.23 + aP * 2.0) * 0.45, sin(uTime * 0.5 + aP) * 0.3, cos(uTime * 0.17 + aP) * 0.45);
  vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv; fogOf(mv);
  gl_PointSize = max(1.0, uSize * aS * uScale / -mv.z); vA = (0.55 + 0.45 * sin(uTime * 1.7 + aP)) * uOpacity * mix(1.0, vFog, uDrift); }`;
const DUST_FS = "uniform vec3 uColor; varying float vA; void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard; float s = 1.0 - smoothstep(0.0, 0.5, r); gl_FragColor = vec4(uColor * s * s * vA, 1.0); }";
// A screen: frosted glass (the blurred street behind, tinted) under the painted card, with an anti-aliased
// rounded edge, a thin light rim, and a scan line that wipes the card in. Runs after the post-processing, so
// it writes display colours directly; the card texture is premultiplied, so its soft edges stay clean.
const PANEL_VS = "varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }";
const PANEL_FS = `uniform sampler2D map; uniform sampler2D uFrost; uniform vec2 uView; uniform float uReveal; uniform float uOpacity; uniform float uSheen; uniform float uRadius; uniform vec2 uSize; uniform vec3 uRim; varying vec2 vP;
float sdRB(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
void main(){
  vec2 uv = vP / uSize + 0.5;
  float d = sdRB(vP, uSize * 0.5, uRadius), aa = max(fwidth(d), 1e-5);
  float inside = 1.0 - smoothstep(-aa, aa, d);
  float line = 1.0 - uReveal * 1.04;
  float shown = smoothstep(line - 0.012, line + 0.012, uv.y);
  float scan = exp(-pow((uv.y - line) * 60.0, 2.0)) * step(0.0005, uReveal) * step(uReveal, 0.999);
  vec4 tex = texture2D(map, clamp(uv, 0.0, 1.0), -0.3);
  vec3 behind = texture2D(uFrost, gl_FragCoord.xy / uView).rgb;
  vec3 glass = mix(vec3(0.030, 0.040, 0.039), min(behind, vec3(0.85)), 0.5);
  vec3 col = (tex.rgb + glass * (1.0 - tex.a)) * shown * inside;
  float a = shown * inside;
  float ghost = (1.0 - shown) * inside * 0.18; col += (glass + uRim * 0.04) * ghost; a += ghost;
  float rim = exp(-pow((d + aa * 1.2) / (aa * 1.3), 2.0)) * mix(0.35, 1.0, uv.y);
  col += uRim * rim * (0.35 + 1.4 * scan); a += rim * 0.25;
  col += uRim * scan * 0.9 * inside; a = max(a, scan * inside * 0.9);
  col += vec3(exp(-pow((uv.x * 0.8 + uv.y * 0.6 - uSheen) * 5.0, 2.0)) * 0.07 * inside * shown);
  gl_FragColor = vec4(col, min(a, 1.0)) * uOpacity; }`;
// Frosted glass source: a dual-filter blur of the finished street at a quarter of its resolution.
const FROST_VS = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
const FROST_DOWN = `uniform sampler2D tSrc; uniform vec2 uHalf; varying vec2 vUv;
void main(){ vec4 s = texture2D(tSrc, vUv) * 4.0;
  s += texture2D(tSrc, vUv - uHalf); s += texture2D(tSrc, vUv + uHalf);
  s += texture2D(tSrc, vUv + vec2(uHalf.x, -uHalf.y)); s += texture2D(tSrc, vUv - vec2(uHalf.x, -uHalf.y));
  gl_FragColor = s / 8.0; }`;
const FROST_UP = `uniform sampler2D tSrc; uniform vec2 uHalf; varying vec2 vUv;
void main(){ vec2 h = uHalf; vec4 s = texture2D(tSrc, vUv + vec2(-h.x * 2.0, 0.0)) + texture2D(tSrc, vUv + vec2(h.x * 2.0, 0.0));
  s += texture2D(tSrc, vUv + vec2(0.0, h.y * 2.0)) + texture2D(tSrc, vUv + vec2(0.0, -h.y * 2.0));
  s += (texture2D(tSrc, vUv + vec2(-h.x, h.y)) + texture2D(tSrc, vUv + h) + texture2D(tSrc, vUv + vec2(h.x, -h.y)) + texture2D(tSrc, vUv - h)) * 2.0;
  gl_FragColor = s / 12.0; }`;
const COPY_FS = "uniform sampler2D tSrc; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tSrc, vUv); }";
// Buildings, pavements and poles: a soft contact shadow where walls meet the ground, a little plaster and
// concrete texture so walls aren't flat paint, and dark roofs (set per vertex, see Batch) instead of pale slabs.
// The texture is a mipmapped noise image (two fetches), cheaper than noise maths and free of far-away sparkle.
const SOLID_VERTEX = ["#include <project_vertex>", "#include <project_vertex>\nvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz; vUp = objectNormal.y;"];
const SOLID_FRAGMENT = ["#include <color_fragment>", `#include <color_fragment>
  vec2 nUv = abs(vUp) > 0.5 ? vWorld.xz : vec2(vWorld.x + vWorld.z, vWorld.y);
  float tex = texture2D(uNoise, nUv * 0.018).r * 0.6 + texture2D(uNoise, nUv * 0.09).r * 0.4;
  float contact = mix(1.0, mix(0.6, 1.0, smoothstep(0.0, 1.0, vWorld.y)), 1.0 - abs(vUp));
  diffuseColor.rgb *= contact * (0.86 + 0.28 * tex) * mix(1.0, 0.88, smoothstep(4.5, 10.0, vWorld.y));`];
// Every shop's beam in one mesh: aShop picks the shop's "focus" boost, aAt is when the beam reaches it.
const BEAM_VS = `attribute float aShop; attribute float aAt; uniform float uT; uniform float uBoost[${MAX_SHOPS}]; uniform float uFog;
varying vec2 vUv; varying float vDraw; varying float vBoost; varying float vK;
${FOG_VS}
${FACE_VS}
void main(){ vUv = uv; float d = clamp((uT - aAt) / 0.8, 0.0, 1.0); vDraw = d * d * (3.0 - 2.0 * d);
  vBoost = uBoost[int(aShop)]; vK = mod(aShop, 2.0);
  vec4 mv = modelViewMatrix * vec4(position, 1.0); fogOf(mv); faceOf(mv); gl_Position = projectionMatrix * mv; }`;
const BEAM_FS = `uniform float uT; uniform float uOpacity; uniform vec3 uA; uniform vec3 uB; varying vec2 vUv; varying float vDraw; varying float vBoost; varying float vK; varying float vFog; varying float vFace;
void main(){ if (vUv.x > vDraw || vDraw <= 0.0) discard; float head = exp(-pow((vUv.x - vDraw) * 22.0, 2.0)) * step(vDraw, 0.999);
  float flow = pow(0.5 + 0.5 * sin(vUv.x * 26.0 - uT * 7.0), 8.0);
  vec3 col = mix(uA, uB, vK) * (0.45 + 3.0 * head + 1.3 * flow) * uOpacity * (1.0 + 1.8 * vBoost);
  gl_FragColor = vec4(col * mix(0.35, 1.0, vFog) * smoothstep(0.0, 0.85, vFace) * 0.9, 1.0); }`;
// Shop glow (light pools on the pavement, warm wash on the facade, LED strips): brightness per shop from uLit.
const GLOW_VS = `attribute float aShop; attribute vec3 aTint; uniform float uLit[${MAX_SHOPS}]; uniform float uFog; varying vec2 vUv; varying vec3 vTint; varying float vLit;
${FOG_VS}
void main(){ vUv = uv; vTint = aTint; vLit = uLit[int(aShop)]; vec4 mv = modelViewMatrix * vec4(position, 1.0); fogOf(mv); gl_Position = projectionMatrix * mv; }`;
const GLOW_FS = `uniform sampler2D map; uniform float uGain; uniform float uBase; varying vec2 vUv; varying vec3 vTint; varying float vLit; varying float vFog;
void main(){ float a = texture2D(map, vUv).a; gl_FragColor = vec4(vTint * a * (uBase + vLit * uGain) * vFog, 1.0); }`;
const SKY_VS = "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }";
const SKY_FS = `varying vec3 vP; void main(){ vec3 d = normalize(vP); float h = d.y;
  vec3 top = vec3(0.004, 0.010, 0.014), mid = vec3(0.010, 0.040, 0.048), hor = vec3(0.10, 0.052, 0.034);
  vec3 col = mix(hor, mid, smoothstep(-0.02, 0.16, h)); col = mix(col, top, smoothstep(0.16, 0.75, h));
  col += vec3(0.07, 0.03, 0.015) * pow(max(0.0, -d.z), 6.0) * (1.0 - smoothstep(0.0, 0.3, h));
  gl_FragColor = vec4(col, 1.0); }`;
const FinishShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uVig: { value: 0.62 }, uGrain: { value: 0.018 }, uCA: { value: 0.008 } },
  vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime; uniform float uVig; uniform float uGrain; uniform float uCA; varying vec2 vUv;
  float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main(){ vec2 c = vUv - 0.5; float r2 = dot(c, c); vec2 off = c * r2 * uCA;
    vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
    col *= mix(1.0, smoothstep(0.9, 0.18, length(c * vec2(1.0, 0.82))), uVig);
    col += (hash(vUv * 917.0 + fract(uTime * 7.31) * 113.0) - 0.5) * uGrain;
    gl_FragColor = vec4(col, 1.0); }`,
};
const additive = (extra = {}) => ({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...extra });

// ---------------------------------------------------------------- street layout
const SHOP_STYLES = {
  "Nova Fitness": { wall: 0x8a7a5e, sign: ["#E0632B", "#141414"], awn: ["#262626", "#E0632B"], warm: "#ffd9a8" },
  "Nimbus Pixel Studio": { wall: 0x5b6564, sign: ["#0D0F0F", "#3DDBAA"], awn: ["#12A07A", "#D9F7EC"], warm: "#d8f0e6" },
  "Kaveri Organics": { wall: 0x6f7b5a, sign: ["#1F5E3B", "#F5F0DC"], awn: ["#2E7D4F", "#EFE7CF"], warm: "#f3c27a" },
  "Sharma Coaching Classes": { wall: 0x7a8796, sign: ["#1D3E7A", "#FFFFFF"], awn: ["#2B5BA8", "#F2F2F2"], warm: "#f6e2b8" },
  "Lakshmi Hardware": { wall: 0x5f6b72, sign: ["#24418F", "#FFD84A"], awn: ["#24418F", "#E6ECF8"], warm: "#f1e6d0" },
  "Urban Thread Boutique": { wall: 0x96706a, sign: ["#5B1F2E", "#F6E7D8"], awn: ["#8E2F45", "#F3E2D0"], warm: "#f5b880" },
  "Pixel Kart D2C": { wall: 0x6b6478, sign: ["#3B2A6B", "#EDE7FF"], awn: ["#5B45A0", "#EDE7FF"], warm: "#efe2ff" },
  "City Medicals": { wall: 0x6a7a78, sign: ["#0E6B5C", "#FFFFFF"], awn: ["#0E6B5C", "#E8F3F0"], warm: "#e9f6ff" },
  "Speed Mobile Service": { wall: 0x7b6f86, sign: ["#B8212F", "#FFFFFF"], awn: ["#B8212F", "#F2F2F2"], warm: "#ffe9c9" },
  "Murugan Tea Stall": { wall: 0x8c6f52, sign: ["#F2B705", "#1A1A1A"], awn: ["#7A4A1E", "#F2D9A8"], warm: "#ffc98a" },
};
const FILLERS = [
  { name: "Sri Balaji Stores", sub: "Groceries · Daily needs", wall: 0x7d7358, sign: ["#7A1F1F", "#FFE7B0"], awn: ["#A3302A", "#F4E3C3"], warm: "#ffd49a" },
  { name: "Anand Sweets", sub: "Sweets · Savouries", wall: 0x8f6f5c, sign: ["#E8A317", "#3A1C08"], awn: ["#C2410C", "#FCE7C8"], warm: "#ffcf8a" },
  { name: "Royal Tailors", sub: "Stitching · Alterations", wall: 0x667080, sign: ["#2D2A4A", "#E9D8A6"], awn: ["#3F3A6B", "#E8E1F5"], warm: "#f4e2c0" },
  { name: "Star Opticals", sub: "Eye tests · Frames", wall: 0x5d6d74, sign: ["#F4F4F0", "#0F3D5C"], awn: ["#0F3D5C", "#DDE9F2"], warm: "#e6f2ff" },
  { name: "Fresh Fruits", sub: "Fruits · Juices", wall: 0x7a8659, sign: ["#3F7D20", "#FFF6D6"], awn: ["#4C9A2A", "#FFF3C4"], warm: "#ffe3a3" },
  { name: "Sai Electricals", sub: "Fans · Lights · Wiring", wall: 0x6c6a62, sign: ["#111111", "#F5C518"], awn: ["#2B2B2B", "#F5C518"], warm: "#fff0c2" },
  { name: "Book World", sub: "Books · Stationery", wall: 0x7a5e52, sign: ["#5C2E1A", "#F8E9D2"], awn: ["#7B3F22", "#F3E2CC"], warm: "#ffd9a6" },
  { name: "Classic Footwear", sub: "Shoes · Sandals", wall: 0x5e5a66, sign: ["#1E1E24", "#F2F2F2"], awn: ["#34343E", "#D8D8E0"], warm: "#f2e4d2" },
  { name: "Kumar Xerox", sub: "Prints · Lamination", wall: 0x6f7c84, sign: ["#0B5FA5", "#FFFFFF"], awn: ["#0B5FA5", "#E3EEF8"], warm: "#e8f3ff" },
  { name: "Ganesh Flower Mart", sub: "Flowers · Garlands", wall: 0x8a6a6a, sign: ["#C2185B", "#FFF0F5"], awn: ["#D81B60", "#FFE4EE"], warm: "#ffd6c2" },
  { name: "Green Leaf Bakery", sub: "Cakes · Puffs · Bread", wall: 0x76705a, sign: ["#2F5D3A", "#F7E7C6"], awn: ["#3E7A4C", "#F6EBD0"], warm: "#ffd79a" },
  { name: "Lucky Bangles", sub: "Bangles · Gifts", wall: 0x8a6f7c, sign: ["#6A1B9A", "#FCE4FF"], awn: ["#8E24AA", "#F6E3FA"], warm: "#ffd8e6" },
  { name: "Metro Furniture", sub: "Sofas · Beds · Chairs", wall: 0x6a6258, sign: ["#3E2723", "#FFCC80"], awn: ["#5D4037", "#F1E0CB"], warm: "#ffd9a8" },
  { name: "Bright Smile Dental", sub: "Dental clinic", wall: 0x6f8088, sign: ["#FFFFFF", "#00796B"], awn: ["#00897B", "#E0F2F1"], warm: "#eaf8ff" },
];
const CARD_SETS = {
  leads: ["lead", "history"], invoices: ["invoice", "gst"], paid: ["pay", "claim", "stamp"], cash: ["dues", "pnl"],
  sales: ["sales", "risk"], ask: ["assistant", "draft"], reports: ["weekly", "reports"], team: ["team", "security"],
};
const CARD_WIDTH = {
  lead: 3.25, history: 3.25, invoice: 3.35, gst: 3.25, pay: 1.95, claim: 3.25, stamp: 1.3, schedule: 3.25, wa: 2.5, email: 3.25, dues: 3.25, pnl: 3.25,
  sales: 3.35, risk: 3.25, assistant: 3.35, draft: 3.25, weekly: 3.25, reports: 3.25, team: 3.25, security: 3.25, phone: 0.98, lang: 1.1, plan: 1.15,
};
/** Corner radius of each painted card as a share of its width ("pill" = fully round ends). Matches cards.js. */
const CARD_RADIUS = { task: "pill", lang: "pill", stamp: "pill", phone: 56 / 540, wa: 48 / 820, pay: 48 / 760, plan: 36 / 460 };
const UP = new THREE.Vector3(0, 1, 0);
const TALL_HUB_DROP = new THREE.Vector3(0, -3.4, 0);
const mintBase = new THREE.Color(MINT);

/**
 * Collects many small meshes into one geometry, each part carrying constant extra attributes.
 * `roof` darkens the colour of every upward face above head height (roofs, ledges), so buildings read as
 * dusk silhouettes instead of pale slabs lit from above.
 */
class Batch {
  constructor(attrs = {}, { roof = 0 } = {}) { this.attrs = attrs; this.roof = roof; this.parts = []; }
  add(geometry, matrix, values = {}) {
    if (matrix) geometry.applyMatrix4(matrix);
    const n = geometry.attributes.position.count;
    for (const [name, size] of Object.entries(this.attrs)) {
      const raw = values[name], vals = Array.isArray(raw) ? raw : [raw ?? 0], arr = new Float32Array(n * size);
      for (let i = 0; i < n; i++) for (let k = 0; k < size; k++) arr[i * size + k] = vals[k] ?? 0;
      geometry.setAttribute(name, new THREE.BufferAttribute(arr, size));
    }
    const color = geometry.attributes.color, normal = geometry.attributes.normal, pos = geometry.attributes.position;
    if (this.roof && color && normal) {
      for (let i = 0; i < n; i++) {
        if (normal.getY(i) < 0.7 || pos.getY(i) < 1.6) continue;
        color.setXYZ(i, color.getX(i) * this.roof + 0.012, color.getY(i) * this.roof + 0.016, color.getZ(i) * this.roof + 0.02);
      }
    }
    this.parts.push(geometry);
  }
  mesh(material) {
    if (!this.parts.length) return null;
    const merged = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts = [];
    const m = new THREE.Mesh(merged, material);
    m.matrixAutoUpdate = false;
    return m;
  }
}
const rgb = (hex, k = 1) => { const c = new THREE.Color(hex); return [c.r * k, c.g * k, c.b * k]; };
const mat4 = (x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0) => new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), V(1, 1, 1));

// ---------------------------------------------------------------- the film
/**
 * @param {{ frame: HTMLElement, canvas: HTMLCanvasElement, overlay: HTMLElement, options?: object,
 *   onFrame?: (t: number) => void, onState?: (state: string) => void, capture?: boolean }} opts
 */
export async function createFilm(opts) {
  const { frame, canvas, overlay, onFrame = () => {}, onState = () => {}, capture = false } = opts;
  // Frame-cost breakdown, kept only when asked for (tests): the slowest frames and what they spent time on.
  const stats = opts.debug ? { slow: [], cur: {} } : null;
  const timed = (name, fn) => { if (!stats) return fn(); const a = performance.now(); const r = fn(); stats.cur[name] = (stats.cur[name] || 0) + performance.now() - a; return r; };
  const options = { whatsapp: false, trialDays: 14, plans: DEFAULT_PLANS, ...(opts.options ?? {}) };
  const chapters = filmChapters(options);
  const shopChapters = chapters.filter((c) => c.shop);
  const pause0 = () => new Promise((r) => setTimeout(r, 0));
  // debug only: how long each setup step held the main thread
  let stepAt = performance.now();
  const step = (name) => { if (!stats) return; const now = performance.now(); (stats.setup ||= []).push(`${name} ${Math.round(now - stepAt)}`); stepAt = now; };

  await loadFonts();
  stepAt = performance.now();
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance", preserveDrawingBuffer: capture });
  } catch {
    throw Object.assign(new Error("This browser couldn't start 3D graphics."), { code: "webgl" });
  }
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x050606, 1);
  const fixedTier = Number.isInteger(opts.tier) ? clamp(opts.tier, 0, TIERS.length - 1) : null;
  const startTier = capture ? 1 : fixedTier ?? pickTier(renderer);
  // Blurred caption text is costly to composite: only the top two quality rungs (strong GPUs) use it.
  let tierIndex = startTier, lowFx = startTier >= 2;
  const coarse = Boolean(window.matchMedia?.("(pointer: coarse)").matches);
  // The screens and the final image always use the display's own resolution; only the street pass drops
  // below it on the quality ladder.
  const displayRatio = () => Math.min(coarse ? 2 : 2.5, Math.max(1, window.devicePixelRatio || 1));
  renderer.setPixelRatio(displayRatio());
  // Cards are painted about as large as they appear on screen (most are 1000 logical px wide and fill about
  // half of a wide frame or most of a tall one), so their text is drawn at its real size, not shrunk.
  const cardScaleFor = () => {
    const w = Math.max(1, frame.clientWidth), h = Math.max(1, frame.clientHeight);
    const onScreen = (w <= h ? 0.92 : 0.56) * w * displayRatio();
    return Math.round(clamp((onScreen * 1.15) / 1000, 0.5, coarse ? 1.1 : 1.5) * 20) / 20;
  };
  let cardScale = cardScaleFor();
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const viewSize = { value: new THREE.Vector2(1, 1) };
  const frost = makeFrost();

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x071214, FOG);
  const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 500);
  scene.add(camera);
  const hud = new THREE.Group();
  camera.add(hud);
  const uScale = { value: 600 }, uFog = { value: FOG };
  const tex = {
    glow: texture(art.glowCanvas()), glowRect: texture(art.glowRectCanvas()), wash: texture(art.washCanvas()), ring: texture(art.ringCanvas()),
    icons: [0, 1, 2, 3, 4].map((k) => texture(art.iconCanvas(k))),
  };
  // grey noise for the plaster and concrete on buildings and pavements (see SOLID_FRAGMENT)
  const noiseTex = (() => {
    const n = 128, data = new Uint8Array(n * n * 4), rr = rng(5);
    for (let i = 0; i < n * n; i++) { const v = Math.round(rr() * 255); data.set([v, v, v, 255], i * 4); }
    const t = new THREE.DataTexture(data, n, n);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = anisotropy; t.needsUpdate = true;
    return t;
  })();
  function texture(c, repeat) {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = anisotropy;
    if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
    return t;
  }
  /** A screen's texture: kept in display colours (the screen pass runs after colour conversion) and premultiplied. */
  function cardTexture(c) {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.NoColorSpace; t.premultiplyAlpha = true; t.anisotropy = anisotropy;
    return t;
  }

  // ---------------- sky, ground, road
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(220, 32, 16), new THREE.ShaderMaterial({ vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, fog: false })));
  const stars = makeDust(900, 5, 190, true, "#E8F6FF", 0.5, false); scene.add(stars.points);
  const motes = makeMotes(520); scene.add(motes.points);
  const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.glow, color: hdr("#BFD9F5", 0.9), ...additive(), fog: false }));
  moon.position.set(-70, 62, -150); moon.scale.setScalar(30); scene.add(moon);
  const moonDisc = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.glow, color: hdr("#F2F8FF", 1.4), ...additive(), fog: false }));
  moonDisc.position.copy(moon.position); moonDisc.scale.setScalar(6); scene.add(moonDisc);
  scene.add(new THREE.HemisphereLight(0x3a6e70, 0x0a0c0c, 1.5));
  const moonLight = new THREE.DirectionalLight(0xa7cdf5, 1.0); moonLight.position.set(-30, 40, -20); scene.add(moonLight);
  const lambert = (o) => new THREE.MeshLambertMaterial(o);
  // out to the far plane, so high shots meet a fogged horizon instead of the ground's straight edge
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), lambert({ color: 0x0b0e0e })); ground.rotation.x = -Math.PI / 2; scene.add(ground);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(8, 140), lambert({ map: texture(art.roadCanvas(), [1, 5.5]) }));
  road.rotation.x = -Math.PI / 2; road.position.set(0, 0.01, -14); scene.add(road);
  step("part 1");
  await pause0();
  stepAt = performance.now();
  // a far-off city all round, so wide and high shots have a skyline instead of an empty plain
  const skylineTex = texture(art.skylineCanvas(rng(13)));
  skylineTex.wrapS = THREE.RepeatWrapping; skylineTex.repeat.set(3, 1);
  const skyline = new THREE.Mesh(new THREE.CylinderGeometry(190, 190, 16, 96, 1, true), new THREE.MeshBasicMaterial({ map: skylineTex, alphaTest: 0.5, side: THREE.BackSide, fog: false }));
  skyline.position.y = 7.6; scene.add(skyline);
  step("skyline");
  await pause0();
  stepAt = performance.now();

  // ---------------- shops
  const r = rng(77);
  const shopDefs = [];
  for (const c of shopChapters) shopDefs.push({ ...c.shop, ...SHOP_STYLES[c.shop.name], chapter: c.id });
  const fillerSpots = [...shopChapters.map((c) => [-c.shop.side, c.shop.z]), [-1, 20], [1, 20], [-1, -46], [1, -46]];
  fillerSpots.forEach(([side, z], i) => shopDefs.push({ ...FILLERS[i % FILLERS.length], side, z }));
  const solid = new Batch({ color: 3 }, { roof: 0.2 }), bright = new Batch({ color: 3 }), awnings = new Batch();
  const pools = new Batch({ aTint: 3, aShop: 1 }), washes = new Batch({ aTint: 3, aShop: 1 }), leds = new Batch({ aTint: 3, aShop: 1 });
  const windowBatches = [0, 1, 2, 3].map(() => new Batch());
  const windowTex = [0, 1, 2, 3].map(() => texture(art.windowsCanvas(r)));
  const awningTex = new THREE.CanvasTexture(art.awningAtlas(shopDefs.map((d) => d.awn)));
  // mipmapped, so the stripes don't shimmer into moiré down the street (each shop's row has a margin)
  awningTex.colorSpace = THREE.SRGBColorSpace; awningTex.wrapS = THREE.RepeatWrapping; awningTex.anisotropy = anisotropy;
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const uLit = { value: new Float32Array(MAX_SHOPS) }, uBoost = { value: new Float32Array(MAX_SHOPS) };
  const buildShop = (d, k) => {
    d.w = 3.9 + r() * 0.7; d.h = 3.9 + r() * 1.4;
    const g = mat4(d.side * 8.6, 0, d.z, d.side < 0 ? Math.PI / 2 : -Math.PI / 2);
    const at = (lx, ly, lz) => g.clone().multiply(mat4(lx, ly, lz));
    const wall = new THREE.Color(d.wall);
    solid.add(box(d.w, d.h, 3.2), at(0, d.h / 2, 0), { color: wall.toArray() });
    solid.add(box(d.w + 0.12, 0.22, 3.34), at(0, d.h + 0.11, 0), { color: rgb(0xd8d2c4) });
    const hb = d.h + 1.8 + r() * 2.6, bx = (r() - 0.5) * 0.4;
    solid.add(box(d.w * 0.92, hb, 3.0), at(bx, hb / 2, -3.3), { color: wall.clone().multiplyScalar(0.55).toArray() });
    solid.add(box(d.w * 0.84, 0.2, 0.22), at(0, 2.02, 1.66), { color: rgb(0x8b9190) });
    solid.add(new THREE.CylinderGeometry(0.42, 0.42, 0.78, 14), at(d.w / 2 - 0.75, d.h + 0.62, -0.7), { color: rgb(0x141617) });
    solid.add(box(0.56, 0.38, 0.28), at(-d.w / 2 + 0.62, Math.min(d.h - 0.6, 3.3), 1.75), { color: rgb(0xd9dcdc) });
    const backWin = new THREE.PlaneGeometry(d.w * 0.78, Math.min(1.8, (hb - d.h) * 0.8));
    windowBatches[k % 4].add(backWin, g.clone().multiply(mat4(bx, d.h + (hb - d.h) * 0.55, -1.79)));
    if (d.h > 3.9) {
      const wy = Math.min(d.h - 0.95, 3.9);
      windowBatches[(k + 1) % 4].add(new THREE.PlaneGeometry(d.w * 0.82, d.w * 0.41), at(0, wy, 1.605));
      solid.add(box(d.w * 0.6, 0.08, 0.55), at(0, wy - 0.98, 1.88), { color: rgb(0xcfc8b8) });
    }
    // awning: one shared striped texture, one row per shop
    const awn = box(d.w * 0.96, 0.05, 1.15), uv = awn.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3, (k + 0.2 + uv.getY(i) * 0.6) / shopDefs.length);
    awnings.add(awn, g.clone().multiply(mat4(0, 2.2, 2.12, 0, 0.33)));
    const signTex = texture(art.signCanvas(d.name, d.sub, d.sign[0], d.sign[1]));
    const signMat = lambert({ map: signTex, emissive: 0xffffff, emissiveMap: signTex, emissiveIntensity: 0.1 });
    const signH = d.w * 0.92 * (300 / 1024);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(d.w * 0.92, signH), signMat); sign.applyMatrix4(at(0, 2.62, 1.63)); scene.add(sign);
    const interiorMat = lambert({ color: 0x1a1410, emissive: 0xffffff, emissiveMap: texture(art.interiorCanvas(r, d.warm)), emissiveIntensity: 0.05 });
    const interior = new THREE.Mesh(new THREE.PlaneGeometry(d.w * 0.8, 1.72), interiorMat); interior.applyMatrix4(at(0, 1.08, 1.605)); scene.add(interior);
    leds.add(box(d.w * 0.92, 0.035, 0.03), at(0, 2.62 - signH / 2 - 0.04, 1.66), { aTint: rgb(d.sign[1]), aShop: k });
    const warm = rgb(d.warm);
    const pool = new THREE.PlaneGeometry(4.6, 3.4); pool.rotateX(-Math.PI / 2);
    pools.add(pool, mat4(d.side * 5.6, 0.04, d.z), { aTint: warm, aShop: k });
    washes.add(new THREE.PlaneGeometry(d.w * 1.05, 2.6), at(0, 1.3, 1.7), { aTint: warm, aShop: k });
    const signWorld = V(0, 2.62, 1.75).applyMatrix4(g);
    return { d, k, signMat, interiorMat, signWorld, order: 0, litAt: 0 };
  };
  // a few shops per task: each paints two textures, and the page should stay responsive meanwhile
  const shops = [];
  for (const [k, d] of shopDefs.entries()) { shops.push(buildShop(d, k)); if (k % 5 === 4) await pause0(); }
  // generic blocks at both ends of the street, so the opening and closing shots have a skyline
  for (const [side, z] of [[-1, 31], [1, 31], [-1, 37], [1, 37], [-1, 43], [1, 43], [-1, -53], [1, -53], [-1, -59], [1, -59]]) {
    const h = 6 + r() * 4, w = 4.8, g = mat4(side * 9.2, 0, z, side < 0 ? Math.PI / 2 : -Math.PI / 2);
    solid.add(box(w, h, 4), g.clone().multiply(mat4(0, h / 2, 0)), { color: new THREE.Color(0x4a5052).multiplyScalar(0.6 + r() * 0.4).toArray() });
    for (let f = 0; f < 3; f++) windowBatches[(f + Math.round(z)) & 3].add(new THREE.PlaneGeometry(w * 0.8, w * 0.4), g.clone().multiply(mat4(0, 1.6 + f * 2.0, 2.01)));
  }
  // order shops by distance from the hub: light spreads outwards when the hub wakes up
  [...shops].sort((a, b) => a.signWorld.distanceTo(HUB) - b.signWorld.distanceTo(HUB)).forEach((s, i) => { s.order = i; s.litAt = 10.05 + i * 0.075; });
  step("part 2");
  await pause0();
  stepAt = performance.now();

  // ---------------- pavements, lamps, wires, parked autos
  for (const s of [-1, 1]) {
    solid.add(box(3, 0.2, 140), mat4(s * 5.5, 0.1, -14), { color: rgb(0x2b302f) });
    for (let z = 56; z > -84; z -= 0.5) solid.add(box(0.14, 0.24, 0.5), mat4(s * 4.03, 0.12, z - 0.25), { color: rgb(Math.round(z * 2) % 2 ? 0x151515 : 0xd9b23a) });
  }
  const lampPools = new Batch({ color: 3 });
  const poles = { "-1": [], 1: [] };
  for (let i = 0; i < 16; i++) {
    const z = 23 - i * 6, s = i % 2 ? 1 : -1;
    poles[s].push(z);
    solid.add(box(0.1, 5.3, 0.1), mat4(s * 4.35, 2.65, z), { color: rgb(0x202424) });
    solid.add(box(1.2, 0.07, 0.07), mat4(s * 3.8, 5.25, z), { color: rgb(0x202424) });
    bright.add(box(0.5, 0.09, 0.22), mat4(s * 3.25, 5.18, z), { color: rgb("#FFD6A0", 1.45) });
    const lp = new THREE.PlaneGeometry(6, 6); lp.rotateX(-Math.PI / 2);
    lampPools.add(lp, mat4(s * 2.9, 0.03, z), { color: rgb("#FFB978", 0.32) });
  }
  const wire = (a, b, sag) => {
    const pts = [];
    for (let i = 0; i <= 12; i++) { const f = i / 12; pts.push(V(lerp(a.x, b.x, f), lerp(a.y, b.y, f) - sag * (1 - Math.pow(2 * f - 1, 2)), lerp(a.z, b.z, f))); }
    solid.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.016, 4), null, { color: rgb(0x050707) });
  };
  for (const s of [-1, 1]) {
    const zs = poles[s];
    for (let i = 0; i < zs.length - 1; i++) { wire(V(s * 4.35, 5.3, zs[i]), V(s * 4.35, 5.3, zs[i + 1]), 0.45); wire(V(s * 4.35, 5.05, zs[i]), V(s * 4.35, 5.05, zs[i + 1]), 0.55); }
  }
  for (let i = 0; i < 14; i += 2) wire(V(-4.35, 5.3, 23 - i * 6), V(4.35, 5.3, 17 - i * 6), 0.6);
  const autoParts = buildAutoGeometry();
  const autos = [[-3.0, 26.5, 0.06], [-3.0, -52.5, Math.PI - 0.05], [1.85, -34, 0]].map(([x, z, ry]) => {
    const group = new THREE.Group();
    group.add(new THREE.Mesh(autoParts.body, autoParts.bodyMat), new THREE.Mesh(autoParts.lights, autoParts.lightMat));
    group.position.set(x, 0, z); group.rotation.y = ry; scene.add(group); return group;
  });
  const driving = autos[2];

  const solidMat = lambert({ vertexColors: true });
  solidMat.onBeforeCompile = (shader) => {
    shader.uniforms.uNoise = { value: noiseTex };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vWorld; varying float vUp;").replace(...SOLID_VERTEX);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vWorld; varying float vUp; uniform sampler2D uNoise;").replace(...SOLID_FRAGMENT);
  };
  scene.add(solid.mesh(solidMat));
  scene.add(bright.mesh(new THREE.MeshBasicMaterial({ vertexColors: true })));
  scene.add(awnings.mesh(lambert({ map: awningTex })));
  const windowMats = windowTex.map((t) => lambert({ map: t, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.03, alphaTest: 0.5 }));
  windowBatches.forEach((b, i) => { const m = b.mesh(windowMats[i]); if (m) scene.add(m); });
  scene.add(lampPools.mesh(new THREE.MeshBasicMaterial({ map: tex.glow, vertexColors: true, ...additive() })));
  const glowMat = (map, base, gain) => new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, uLit, uFog, uBase: { value: base }, uGain: { value: gain } },
    vertexShader: GLOW_VS, fragmentShader: GLOW_FS, ...additive(),
  });
  scene.add(pools.mesh(glowMat(tex.glow, 0.0, 0.55)));
  scene.add(washes.mesh(glowMat(tex.wash, 0.0, 0.32)));
  scene.add(leds.mesh(glowMat(tex.glow, 0.05, 1.6)));
  step("part 3");
  await pause0();
  stepAt = performance.now();

  // ---------------- the MAXIMUMOS hub, its beams and the five agents
  const core = makeCore(); core.group.position.copy(HUB); scene.add(core.group);
  const halo = makeHalo(2600, 9, 1.8, 5.2); halo.points.position.copy(HUB); scene.add(halo.points);
  const beams = new Batch({ aShop: 1, aAt: 1 });
  for (const s of shops) {
    const end = s.signWorld, mid = HUB.clone().lerp(end, 0.5); mid.y = HUB.y + 1.0;
    beams.add(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(HUB.clone(), mid, end), 90, 0.032, 6), null, { aShop: s.k, aAt: s.litAt - 0.55 });
  }
  const beamU = { uT: { value: 0 }, uBoost, uFog, uOpacity: { value: 1 }, uA: { value: hdr(MINT, 1.1) }, uB: { value: hdr(MINT_SOFT, 1.1) } };
  const beamMesh = beams.mesh(new THREE.ShaderMaterial({ uniforms: beamU, vertexShader: BEAM_VS, fragmentShader: BEAM_FS, ...additive() }));
  beamMesh.frustumCulled = false; scene.add(beamMesh);
  const agents = AGENTS.map(([key], i) => { const a = agentOrb(i); a.key = key; scene.add(a.group); return a; });

  // ---------------- phone (chapter "phone") and press rings
  const phoneGroup = new THREE.Group(); phoneGroup.visible = false; scene.add(phoneGroup);
  const phoneShape = new THREE.Shape(); roundRect(phoneShape, -0.56, -1.12, 1.12, 2.24, 0.16);
  const phoneBody = new THREE.Mesh(new THREE.ExtrudeGeometry(phoneShape, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 2, curveSegments: 6 }), lambert({ color: 0x1b2120, emissive: 0x0b1714 }));
  phoneBody.position.z = -0.075; phoneGroup.add(phoneBody);
  const phoneBack = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 3.0), new THREE.MeshBasicMaterial({ map: tex.glowRect, color: hdr(MINT, 0.7), ...additive() }));
  phoneBack.position.z = -0.1; phoneGroup.add(phoneBack);
  const rings = [0, 1].map(() => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshBasicMaterial({ map: tex.ring, color: hdr(MINT_SOFT, 1.6), ...additive({ opacity: 0 }), depthTest: false, fog: false }));
    m.layers.set(CARD_LAYER); m.visible = false; return m;
  });

  await pause0();
  // ---------------- chapter screens: painted in idle time ~9 s ahead, uploaded ~3 s ahead, freed afterwards
  const live = new Map(), painted = new Map(), paintQueue = [];
  let paintScheduled = false;
  const idle = typeof window.requestIdleCallback === "function"
    ? (cb) => window.requestIdleCallback(cb, { timeout: 1200 })
    : (cb) => setTimeout(() => cb({ didTimeout: true, timeRemaining: () => 0 }), 40);
  function schedulePaint() {
    if (paintScheduled || destroyed || !paintQueue.length) return;
    paintScheduled = true;
    idle((deadline) => {
      paintScheduled = false;
      // one card per idle period: painting takes ~10-20 ms, which fits between frames
      if (destroyed || (!deadline.didTimeout && deadline.timeRemaining() < 8)) { schedulePaint(); return; }
      const key = paintQueue.shift();
      if (key && !painted.has(key) && !live.has(key)) {
        const a = performance.now();
        painted.set(key, art.paintCard(key, cardScale, options));
        if (stats) stats.prev = { ...(stats.prev || {}), [`paint:${key}`]: Math.round(performance.now() - a) };
      }
      schedulePaint();
    });
  }
  const anchors = Object.fromEntries(shopChapters.map((c) => [c.id, V(c.shop.side * 3.45, c.id === "phone" ? 3.75 : 3.95, c.shop.z)]));
  const keysFor = (c) => {
    if (c.id === "reminders") return ["schedule", options.whatsapp ? "wa" : "email"];
    if (c.id === "phone") return ["phone", "lang:0", "lang:1", "lang:2", "lang:3"];
    if (c.id === "plans") return options.plans.slice(0, 4).map((_, i) => `plan:${i}`);
    return CARD_SETS[c.id] ?? [];
  };
  function getCard(key) {
    const have = live.get(key);
    if (have) return have;
    const name = key.split(":")[0];
    const c = painted.get(key) ?? art.paintCard(key, cardScale, options);
    painted.delete(key);
    const t2 = cardTexture(c);
    const width = name === "task" ? (c.width / cardScale) * 0.0082 : CARD_WIDTH[name];
    const panel = makePanel(t2, width, name === "task" ? 0.25 : name === "stamp" ? 0.9 : 0.6, CARD_RADIUS[name] ?? 44 / 1000);
    panel.meta = c.meta;
    (name === "plan" ? hud : name === "stamp" ? getCard("claim").group : name === "phone" ? phoneGroup : scene).add(panel.group);
    renderer.initTexture(t2);
    live.set(key, panel);
    return panel;
  }
  function dropCard(key) {
    const p = live.get(key);
    if (!p) return;
    if (key === "claim") dropCard("stamp");
    for (const ring of rings) if (ring.parent === p.group) p.group.remove(ring);
    p.group.removeFromParent(); p.dispose(); live.delete(key);
  }
  let lastSync = -1;
  function syncCards(t, force) {
    // ten times a second is plenty: every deadline below has at least half a second of slack
    if (!force && Math.abs(t - lastSync) < 0.1) return;
    lastSync = t;
    const wanted = new Map(), soon = new Set();
    if (t < 16.5) for (let i = 0; i < art.TASK_COUNT; i++) wanted.set(`task:${i}`, 4.6);
    for (const c of chapters) {
      if (t > c.at + c.len + 1) continue;
      if (t >= c.at - 3) for (const k of keysFor(c)) wanted.set(k, c.at);
      else if (t >= c.at - 9) for (const k of keysFor(c)) soon.add(k);
    }
    for (const k of [...live.keys()]) if (!wanted.has(k)) dropCard(k);
    for (const k of [...painted.keys()]) if (!wanted.has(k) && !soon.has(k)) painted.delete(k);
    for (const k of [...wanted.keys(), ...soon]) if (!painted.has(k) && !live.has(k) && !paintQueue.includes(k)) paintQueue.push(k);
    schedulePaint();
    let budget = force ? Infinity : 1;
    for (const [k, start] of wanted) {
      if (live.has(k)) continue;
      // upload one ready screen per frame; paint on the spot only if it is needed right now
      if (!force && (budget <= 0 || !painted.has(k)) && t < start - 0.6) continue;
      timed(`card:${k}`, () => getCard(k)); budget--;
    }
  }
  for (let i = 0; i < art.TASK_COUNT; i++) getCard(`task:${i}`);

  // ---------------- overlay: captions, agent labels, end card
  const ui = makeOverlay(overlay, chapters);
  step("part 4");
  await pause0();
  stepAt = performance.now();

  // ---------------- camera path
  const keys = cameraKeys(chapters);
  const camPos = V(), camLook = V(), tmp = V(), tmp2 = V(), focus = V(), proj = V();

  // ---------------- post-processing and quality
  // The street is drawn into its own multisampled target (ScenePass); the passes after it work on plain
  // single-sampled targets, so MSAA costs one resolve per frame instead of one per pass.
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const composer = new EffectComposer(renderer, target);
  const street = new ScenePass(scene, camera);
  composer.addPass(street);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.75, 0.5, 0.95);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  // FXAA on the finished picture, before grain and the frosted-glass copy, for rungs without MSAA.
  // three's FXAA asks for a texture bias of -100 (always the sharpest level). Windows' graphics compiler allows only
  // -16 to 15.99, so it clamps to -16 (the same picture) and prints a warning on every load; ask for -16 to begin with.
  const fxaa = new ShaderPass({ ...FXAAShader, fragmentShader: FXAAShader.fragmentShader.replaceAll("-100.0", "-16.0") });
  composer.addPass(fxaa);
  composer.addPass(frost.pass);
  const finish = new ShaderPass(FinishShader);
  composer.addPass(finish);
  let frameW = 1, frameH = 1, tall = false;
  function applyTier(i) {
    tierIndex = i;
    const tier = TIERS[i];
    street.setSamples(tier.samples);
    fxaa.enabled = Boolean(tier.fxaa);
    bloom.enabled = tier.bloom;
    lowFx = i >= 2;
    resize();
  }
  function resize() {
    frameW = Math.max(1, frame.clientWidth); frameH = Math.max(1, frame.clientHeight);
    tall = frameW <= frameH; // same rule as the CSS container query (orientation: portrait)
    // A frame smaller than the laptop frame the ladder was measured on (a phone) gets the same number of
    // street pixels, up to the display's own resolution: as sharp as the screen, for the same GPU work.
    const boost = Math.max(1, Math.sqrt(REF_AREA / (frameW * frameH)));
    renderer.setPixelRatio(displayRatio()); composer.setPixelRatio(Math.min(displayRatio(), TIERS[tierIndex].ratio * boost));
    renderer.setSize(frameW, frameH, false); composer.setSize(frameW, frameH);
    fxaa.uniforms.resolution.value.set(1 / street.target.width, 1 / street.target.height);
    renderer.getDrawingBufferSize(viewSize.value);
    camera.aspect = frameW / frameH; camera.fov = tall ? 56 : 42; camera.updateProjectionMatrix();
    // Full screen (or a much larger window) needs larger screens to stay sharp: repaint the ones in use.
    const next = cardScaleFor();
    if (Math.abs(next - cardScale) / cardScale > 0.2) {
      cardScale = next; painted.clear(); paintQueue.length = 0;
      for (const k of [...live.keys()]) dropCard(k);
      if (built) syncCards(time, true);
    }
    if (built) render(time);
  }

  // ---------------- update: everything is a function of t
  function update(t) {
    // camera
    sampleKeys(keys, t, camPos, camLook);
    if (tall) tallFraming(t);
    camera.position.copy(camPos); camera.lookAt(camLook);
    camera.updateMatrixWorld();

    // hub, beams, light
    core.group.visible = t > 8.95;
    core.set(t, { scale: Math.max(1e-4, E.back(seg(t, 9.0, 9.9))) * 1.4, glow: 1 + 2.6 * pulse(t, 9.45, 0.22) + 1.2 * pulse(t, 15.8, 0.3), draw: E.inOut(seg(t, 9.3, 10.5)) });
    halo.points.visible = t > 8.9;
    halo.u.uTime.value = t; halo.u.uIn.value = E.out(seg(t, 8.9, 10.8)); halo.u.uOpacity.value = E.out(seg(t, 9.0, 9.9));
    beamU.uT.value = t; beamU.uOpacity.value = 1 - 0.45 * E.inOut(seg(t, 12.2, 13.5));
    const winLit = E.out(seg(t, 10.4, 12.2));
    for (const m of windowMats) m.emissiveIntensity = 0.03 + 0.85 * winLit;
    uBoost.value.fill(0);
    for (const c of shopChapters) {
      const b = span(t, c.at + 0.3, c.at + c.len, 1.2, 1.0), k = shopIndex[c.id];
      if (b > 0) uBoost.value[k] = Math.max(uBoost.value[k], b);
    }
    for (const s of shops) {
      const lit = E.out(seg(t, s.litAt, s.litAt + 0.6)) * (1 - 0.3 * pulse(t, s.litAt + 0.12, 0.05)), boost = uBoost.value[s.k];
      s.interiorMat.emissiveIntensity = 0.05 + 1.5 * lit + 0.35 * boost;
      s.signMat.emissiveIntensity = 0.1 + 0.6 * lit + 0.12 * boost;
      uLit.value[s.k] = lit * (1 + 0.6 * boost);
    }
    stars.u.uTime.value = t; motes.u.uTime.value = t;
    driving.visible = t < 16.5 || t > 151;
    if (t < 16.5) { driving.position.set(1.85, 0, -34 + t * 3.1); driving.rotation.y = 0; }
    else { driving.position.set(-1.85, 0, 36 - (t - 151) * 3.4); driving.rotation.y = Math.PI; }

    // opening: the hundred small jobs pop up, then fly into the hub
    for (let i = 0; i < art.TASK_COUNT; i++) {
      const p = live.get(`task:${i}`);
      if (!p) continue;
      const side = i % 2 ? 1 : -1, born = 4.9 + i * 0.26, fly0 = 9.25 + i * 0.07, fk = E.inOut(seg(t, fly0, fly0 + 1.05));
      tmp.set(side * 3.1, 5.4 + (i % 3) * 0.55 + Math.sin(t * 1.3 + i) * 0.08, 25 - i * 5).lerp(HUB, fk);
      tmp.y += Math.sin(fk * Math.PI) * 2.5;
      p.group.position.copy(tmp); p.group.lookAt(camera.position);
      p.group.scale.setScalar(Math.max(1e-4, E.back(seg(t, born, born + 0.5)) * (1 - 0.7 * fk)));
      p.set(t < born ? 0 : E.out(seg(t, born, born + 0.35)) * (1 - seg(fk, 0.65, 1)), E.inOut(seg(t, born + 0.05, born + 0.5)), lerp(-0.6, 2.2, seg(t, born + 0.4, born + 1.1)));
    }

    // agents: out of the core in chapter 2, then each one flies down to the shop it helps
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i], born = E.back(seg(t, 15.6 + i * 0.15, 16.5 + i * 0.15));
      const ang = (i / 5) * TAU + (t - 15) * 0.3, rad = 4.6 * born, big = lerp(1.8, 1, E.inOut(seg(t, 24.6, 26.6)));
      // a tilted orbit, so the five name tags spread out instead of stacking on a flat ellipse
      tmp.set(HUB.x + Math.cos(ang) * rad, HUB.y + Math.sin(ang) * rad * 0.5 + Math.sin(ang * 2 + i) * 0.2 * born, HUB.z + Math.sin(ang) * rad * 0.7);
      let w = 0; focus.set(0, 0, 0);
      for (const c of shopChapters) {
        if (c.agent !== a.key) continue;
        const wc = E.inOut(seg(t, c.at + 0.1, c.at + 1.8)) * (1 - E.inOut(seg(t, c.at + c.len - 1.0, c.at + c.len + 0.7)));
        if (wc <= 0) continue;
        const an = anchors[c.id], s = c.shop.side;
        if (tall) tmp2.set(an.x - s * 1.3, an.y + 1.2, an.z + 0.7); else tmp2.set(an.x - s * 1.9, an.y + 1.45, an.z + 0.6);
        focus.addScaledVector(tmp2, wc); w += wc;
      }
      if (w > 0) { focus.divideScalar(w); const k = Math.min(1, w); tmp.lerp(focus, k); tmp.y += Math.sin(k * Math.PI) * 1.2; }
      a.group.position.copy(tmp);
      a.group.scale.setScalar(Math.max(1e-4, born * lerp(big, 0.85, Math.min(1, w))));
      a.group.visible = t > 15.5;
      a.update(t, camera);
      const inChapter2 = span(t, 16.3 + i * 0.12, 24.8, 0.4, 0.45);
      ui.label(i, a.group.position, Math.max(inChapter2, w > 0.85 ? (w - 0.85) / 0.15 : 0), camera, frameW, frameH, proj);
    }

    // chapter screens
    syncCards(t, false);
    for (const c of shopChapters) {
      if (t < c.at - 0.5 || t > c.at + c.len + 1) continue;
      if (c.id === "phone") animatePhone(c, t);
      else animatePair(c, t);
    }
    phoneGroup.visible = live.has("phone") && t > chapterById.phone.at + 1.0 && t < chapterById.phone.at + chapterById.phone.len + 0.3;
    animatePlans(t);

    // overlay
    timed("overlay", () => ui.update(t, lowFx, tall));
  }
  const chapterById = Object.fromEntries(chapters.map((c) => [c.id, c]));
  const shopIndex = Object.fromEntries(shops.filter((s) => s.d.chapter).map((s) => [s.d.chapter, s.k]));

  function tallFraming(t) {
    // On a tall (phone) frame there's no room beside a screen: frame the screen above the captions instead.
    let w = 0; focus.set(0, 0, 0); tmp.set(0, 0, 0);
    for (const c of shopChapters) {
      const f = E.inOut(seg(t, c.at + 0.6, c.at + 2.0)) * (1 - E.inOut(seg(t, c.at + c.len - 0.8, c.at + c.len + 0.6)));
      if (f <= 0) continue;
      const an = anchors[c.id];
      tmp2.copy(camPos).sub(an).normalize().multiplyScalar(c.id === "phone" ? 7.6 : 6.0).add(an);
      tmp.addScaledVector(tmp2, f); focus.addScaledVector(an, f); focus.y -= (c.id === "phone" ? 1.9 : 1.5) * f; w += f;
    }
    if (w > 0) { const k = Math.min(1, w); camPos.lerp(tmp.divideScalar(w), k); camLook.lerp(focus.divideScalar(w), k); }
    const fa = span(t, 16.0, 24.8, 1.0, 1.0);
    if (fa > 0) { camPos.lerp(tmp.copy(camPos).sub(HUB).normalize().multiplyScalar(19).add(HUB), fa); camLook.lerp(tmp.copy(HUB).add(TALL_HUB_DROP), fa); }
  }

  function animatePair(c, t) {
    const [ka, kb] = keysFor(c), A = live.get(ka), B = live.get(kb), S = c.at, L = c.len, s = c.shop.side, an = anchors[c.id];
    const end = E.inOut(seg(t, S + L - 0.7, S + L + 0.1)), recede = E.inOut(seg(t, S + 5.4, S + 6.3));
    // On a wide frame the first screen sits further from the camera than the second, so it is drawn larger to
    // read the same size; both stay clear of the caption column (about a third of the frame, see .mxf-cap).
    if (A) {
      tmp.copy(an); if (!tall) tmp.x += s * 0.2;
      tmp.lerp(tmp2.set(an.x + s * 0.8, an.y + 0.45, an.z - 1.25), tall ? 0 : recede);
      placeCard(A, t, S + 1.2, tmp, lerp(1, tall ? 0 : 0.36, recede) * (1 - end), (tall ? 1 : 1.25) * lerp(1, 0.84, recede) * (1 - 0.15 * end), s);
    }
    if (B) {
      tmp.copy(an); if (!tall) tmp.add(tmp2.set(-s * 0.4, -0.15, 0.8)); else tmp.z += 0.05;
      placeCard(B, t, S + 5.6, tmp, 1 - end, (tall ? 1 : 1.08) * (1 - 0.15 * end), s);
    }
    if (c.id === "paid") {
      press(rings[0], A, t, S + 4.4);
      press(rings[1], B, t, S + 8.6);
      const st = live.get("stamp");
      if (st && B) {
        const k = seg(t, S + 9.0, S + 9.35);
        st.group.position.set(0.05, -0.18, 0.06); st.group.rotation.z = -0.12;
        st.group.scale.setScalar(Math.max(1e-4, lerp(1.7, 1, E.back(k))));
        st.set(t < S + 9.0 ? 0 : E.out(k) * B.u.uOpacity.value, 1);
      }
    }
  }
  function placeCard(p, t, at, pos, fade, scale, side) {
    const on = E.out(seg(t, at, at + 0.5));
    p.group.position.copy(pos); p.group.position.y += Math.sin(t * 0.9 + at) * 0.03;
    p.group.lookAt(camera.position); p.group.rotateY(-side * 0.1);
    p.group.scale.setScalar(Math.max(1e-4, lerp(0.6, 1, E.back(seg(t, at, at + 0.6))) * scale));
    p.set(t < at ? 0 : on * fade, E.inOut(seg(t, at + 0.2, at + 0.95)), lerp(-0.6, 2.2, seg(t, at + 0.9, at + 1.6)));
  }
  function press(ring, panel, t, at) {
    if (!panel || !panel.meta) { ring.visible = false; return; }
    if (ring.parent !== panel.group) panel.group.add(ring);
    const [bx, by] = panel.meta.button, [W, H] = panel.meta.size;
    ring.position.set((bx / W - 0.5) * panel.width, (0.5 - by / H) * panel.height, 0.03);
    const k = seg(t, at, at + 0.7);
    ring.visible = t >= at && k < 1;
    ring.scale.setScalar(lerp(0.3, 1.6, E.out(k)));
    ring.material.opacity = (1 - k) * 1.2 * panel.u.uOpacity.value;
  }
  function animatePhone(c, t) {
    const S = c.at, L = c.len, s = c.shop.side, an = anchors[c.id];
    const on = E.back(seg(t, S + 1.2, S + 2.0)), end = E.inOut(seg(t, S + L - 0.7, S + L + 0.1));
    phoneGroup.position.copy(an); phoneGroup.position.y += Math.sin(t * 0.8) * 0.04;
    phoneGroup.lookAt(camera.position); phoneGroup.rotateY(Math.sin(t * 0.6) * 0.2 - s * 0.12); phoneGroup.rotateX(-0.05);
    phoneGroup.scale.setScalar(Math.max(1e-4, on * (1 - end) * 1.3));
    phoneBack.material.opacity = on * (1 - end);
    const screen = live.get("phone");
    if (screen) { screen.group.position.set(0, 0, 0.012); screen.set(1, E.inOut(seg(t, S + 1.6, S + 2.4)), lerp(-0.6, 2.2, seg(t, S + 2.3, S + 3.0))); }
    for (let k = 0; k < 4; k++) {
      const p = live.get(`lang:${k}`);
      if (!p) continue;
      const at = S + 4.0 + k * 0.45, a = (k / 4) * TAU + (t - S) * 0.5;
      tmp.copy(camera.position).sub(an).normalize();
      tmp2.crossVectors(UP, tmp).normalize();
      p.group.position.copy(an).addScaledVector(tmp2, Math.cos(a) * 1.7).addScaledVector(tmp, Math.sin(a) * 0.7 + 0.25);
      p.group.position.y += 1.0 - k * 0.66;
      p.group.lookAt(camera.position);
      p.group.scale.setScalar(Math.max(1e-4, E.back(seg(t, at, at + 0.5)) * (1 - end)));
      p.set(t < at ? 0 : E.out(seg(t, at, at + 0.4)) * (1 - end), E.inOut(seg(t, at, at + 0.5)));
    }
  }
  function animatePlans(t) {
    const S = 153.4;
    const n = Math.min(4, options.plans.length);
    for (let i = 0; i < n; i++) {
      const p = live.get(`plan:${i}`);
      if (!p) continue;
      const at = S + i * 0.16, out = E.inOut(seg(t, 159.6 + i * 0.05, 160.4 + i * 0.05));
      // centred: two per row on a tall screen (an odd last card sits in the middle), one row otherwise
      if (tall) p.group.position.set(n % 2 && i === n - 1 ? 0 : (i % 2 - 0.5) * 1.26, 1.35 - Math.floor(i / 2) * 0.95, -5.4);
      else p.group.position.set((i - (n - 1) / 2) * 1.3, 0.3, -5.2);
      p.group.position.y += Math.sin(t * 0.9 + i) * 0.02;
      p.group.scale.setScalar(Math.max(1e-4, lerp(0.6, 1, E.back(seg(t, at, at + 0.6))) * (1 - 0.2 * out)));
      p.set(t < at ? 0 : E.out(seg(t, at, at + 0.4)) * (1 - out), E.inOut(seg(t, at + 0.1, at + 0.8)), lerp(-0.6, 2.2, seg(t, at + 0.8, at + 1.5)));
    }
  }

  // ---------------- render loop
  let time = 0, playing = false, raf = 0, last = 0, built = false, destroyed = false;
  const perf = { acc: 0, n: 0, since: 0, good: 0, raised: false };
  function render(t) {
    // point sizes are in pixels of the street pass, which may be smaller than the display
    uScale.value = street.target.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    update(t);
    finish.uniforms.uTime.value = t;
    let screens = false;
    for (const p of live.values()) if (p.group.visible && p.u.uOpacity.value > 0.002) { screens = true; break; }
    frost.pass.enabled = screens;
    timed("gpu", () => composer.render());
    if (screens) timed("screens", renderScreens);
    onFrame(t);
  }
  /** Draws only the screens (and their tap rings) over the finished frame, at display resolution. */
  function renderScreens() {
    const autoClear = renderer.autoClear, autoUpdate = scene.matrixWorldAutoUpdate;
    renderer.setRenderTarget(null);
    renderer.autoClear = false; scene.matrixWorldAutoUpdate = false;
    camera.layers.set(CARD_LAYER);
    renderer.render(scene, camera);
    camera.layers.set(0);
    renderer.autoClear = autoClear; scene.matrixWorldAutoUpdate = autoUpdate;
  }
  function loop(now) {
    raf = 0;
    if (!playing || destroyed) return;
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
    time = Math.min(FILM_LENGTH, time + dt * FILM_SPEED);
    if (stats) {
      // a long gap before this frame was caused by the previous frame's work
      if (dt > 0.04 && stats.slow.length < 50) stats.slow.push({ t: Math.round(time * 10) / 10, gap: Math.round(dt * 1000), before: stats.prev });
      stats.cur = {};
      const a = performance.now();
      render(time);
      stats.cur.js = performance.now() - a;
      stats.prev = Object.fromEntries(Object.entries(stats.cur).map(([k, v]) => [k, Math.round(v * 10) / 10]));
    } else render(time);
    adapt(dt);
    if (time >= FILM_LENGTH) { playing = false; onState("ended"); return; }
    raf = requestAnimationFrame(loop);
  }
  function adapt(dt) {
    if (capture || fixedTier !== null) return;
    perf.acc += dt; perf.n++;
    if (perf.acc < 1) return;
    const avg = perf.acc / perf.n, now = performance.now();
    perf.acc = 0; perf.n = 0;
    if (now - perf.since < 1500) return;
    if (avg > 0.0215 && tierIndex < TIERS.length - 1) { applyTier(tierIndex + 1); perf.since = now; perf.good = 0; }
    else if (avg < 0.0175 && !perf.raised && tierIndex > startTier) { if (++perf.good >= 10) { perf.raised = true; applyTier(tierIndex - 1); perf.since = now; } }
    else perf.good = 0;
  }

  const ro = new ResizeObserver(() => resize());
  ro.observe(frame);
  canvas.addEventListener("webglcontextlost", onLost);
  function onLost(e) { e.preventDefault(); playing = false; onState("lost"); }

  applyTier(tierIndex);
  // Compile every shader now, including those of things hidden at the start (hub, agents, screens, phone);
  // otherwise each one stalls a frame the first time it appears.
  // Some drivers (Chrome on Windows) only finish a shader at its first real draw, so draw everything once,
  // unculled, while the loading message is still showing.
  const hiddenNow = [], culledNow = [];
  scene.traverse((o) => {
    if (!o.visible) { hiddenNow.push(o); o.visible = true; }
    if (o.frustumCulled) { culledNow.push(o); o.frustumCulled = false; }
  });
  for (const ring of rings) scene.add(ring);
  try {
    // Warm-up in small steps, so the page stays responsive while the film gets ready: upload the textures a few
    // at a time, then draw each object once on its own (yielding after every new shader), then switch on the
    // post-processing passes one by one over an empty picture, then draw one full frame, which by then only
    // reuses what is ready.
    const WARM = 31, objects = [], textures = new Set(), lights = [];
    scene.traverse((o) => {
      if (o.isLight) lights.push(o);
      const m = o.material;
      if (!m) return;
      if (o.isMesh || o.isPoints || o.isSprite) objects.push(o);
      for (const v of Object.values(m)) if (v?.isTexture) textures.add(v);
      if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u.value?.isTexture && !u.value.isRenderTargetTexture) textures.add(u.value);
    });
    let n = 0;
    for (const t of textures) { renderer.initTexture(t); if (++n % 4 === 0) await pause0(); }
    step(`upload ${textures.size} textures`);
    // lights join the warm-up layer, or lit materials would compile an unlit variant that is never used
    for (const l of lights) l.layers.enable(WARM);
    camera.layers.set(WARM);
    n = 0;
    for (const o of objects) {
      const programs = renderer.info.programs.length;
      o.layers.enable(WARM);
      renderer.setRenderTarget(o.layers.isEnabled(CARD_LAYER) ? null : street.target);
      renderer.render(scene, camera);
      o.layers.disable(WARM);
      if (renderer.info.programs.length !== programs || ++n % 8 === 0) await pause0();
    }
    renderer.setRenderTarget(null);
    step(`warm ${objects.length} objects (${renderer.info.programs.length} programs)`);
    frost.pass.enabled = true;
    // FXAA too, even when this rung doesn't use it, so stepping down later doesn't stall on a new shader
    const passes = composer.passes, wasOn = passes.map((p) => p.enabled || p === fxaa);
    passes.forEach((p) => { p.enabled = false; });
    for (let i = 0; i < passes.length; i++) {
      if (!wasOn[i]) continue;
      passes[i].enabled = true;
      composer.render();
      await pause0();
    }
    camera.layers.set(0);
    for (const l of lights) l.layers.disable(WARM);
    step(`warm post (${renderer.info.programs.length} programs)`);
    composer.render();
    step(`warm frame (${renderer.info.programs.length} programs)`);
    await pause0();
    renderScreens();
    step("warm screens");
  } catch { camera.layers.set(0); /* older drivers: shaders compile on first draw instead */ }
  fxaa.enabled = Boolean(TIERS[tierIndex].fxaa);
  for (const o of hiddenNow) o.visible = false;
  for (const o of culledNow) o.frustumCulled = true;
  for (const ring of rings) scene.remove(ring);
  built = true;
  syncCards(time, true);
  render(time);
  step("first frame");

  return {
    duration: FILM_LENGTH,
    endCard: FILM_END_CARD,
    get time() { return time; },
    get playing() { return playing; },
    get tier() { return tierIndex; },
    get stats() { return stats; },
    play() {
      if (destroyed || playing) return;
      if (time >= FILM_LENGTH - 0.05) { time = 0; syncCards(0, true); }
      playing = true; last = performance.now(); onState("playing");
      raf = requestAnimationFrame(loop);
    },
    pause() {
      if (!playing) return;
      playing = false; if (raf) cancelAnimationFrame(raf); raf = 0; onState("paused");
    },
    seek(v) {
      if (destroyed) return;
      time = clamp(v, 0, FILM_LENGTH); syncCards(time, true); render(time);
      if (playing) last = performance.now();
    },
    render() { if (!destroyed) render(time); },
    destroy() {
      destroyed = true; playing = false; if (raf) cancelAnimationFrame(raf);
      ro.disconnect(); canvas.removeEventListener("webglcontextlost", onLost);
      for (const k of [...live.keys()]) dropCard(k);
      scene.traverse((o) => {
        o.geometry?.dispose();
        for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
          for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
          if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u.value?.isTexture) u.value.dispose();
          m.dispose();
        }
      });
      for (const t of [tex.glow, tex.glowRect, tex.wash, tex.ring, ...tex.icons, noiseTex]) t.dispose();
      for (const ring of rings) { ring.geometry.dispose(); ring.material.dispose(); }
      autoParts.body.dispose(); autoParts.lights.dispose();
      frost.pass.dispose(); street.dispose(); fxaa.material.dispose(); composer.dispose(); renderer.dispose(); renderer.forceContextLoss();
      overlay.replaceChildren();
    },
  };

  // ---------------- scene pieces (hoisted)
  function makeCore() {
    const group = new THREE.Group();
    const u = { uTime: { value: 0 }, uGlow: { value: 1 }, uA: { value: hdr(MINT, 1) }, uB: { value: hdr("#E9FFF7", 1) } };
    group.add(new THREE.Mesh(new THREE.SphereGeometry(1, 64, 40), new THREE.ShaderMaterial({ uniforms: u, vertexShader: ORB_VS, fragmentShader: ORB_FS })));
    const glowMatl = new THREE.SpriteMaterial({ map: tex.glow, color: hdr(MINT, 1.6), ...additive(), fog: false });
    const glow = new THREE.Sprite(glowMatl); glow.scale.setScalar(4.4); group.add(glow);
    const ringsList = [[1.55, 0.019, 1.12, 0.22, 0.35], [2.05, 0.015, -0.52, 0.86, -0.22], [2.62, 0.013, 0.34, -0.62, 0.16]].map(([rad, tube, tx, tz, speed], i) => {
      const ru = { uDraw: { value: 0 }, uOpacity: { value: 1 }, uColor: { value: hdr(i === 1 ? MINT_SOFT : MINT, 2.2) } };
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(rad, tube, 8, 240), new THREE.ShaderMaterial({ uniforms: ru, vertexShader: RING_VS, fragmentShader: RING_FS, ...additive() }));
      const holder = new THREE.Group(); holder.rotation.set(tx, 0, tz); holder.add(mesh); group.add(holder);
      return { mesh, ru, speed };
    });
    return {
      group,
      set(t, { scale = 1, glow: g = 1, draw = 1 } = {}) {
        group.scale.setScalar(Math.max(1e-4, scale)); u.uTime.value = t; u.uGlow.value = g;
        glowMatl.color.copy(mintBase).multiplyScalar(1.1 + 0.9 * g);
        for (const rr of ringsList) { rr.ru.uDraw.value = draw; rr.mesh.rotation.z = t * rr.speed; }
      },
    };
  }
  function makeHalo(n, seed, rMin, rMax) {
    const rr = rng(seed), aR = new Float32Array(n), aA = new Float32Array(n), aY = new Float32Array(n), aS = new Float32Array(n), aC = new Float32Array(n);
    for (let i = 0; i < n; i++) { aR[i] = rMin + (rMax - rMin) * Math.pow(rr(), 1.5); aA[i] = rr() * TAU; aY[i] = (rr() - 0.5) * (rr() < 0.82 ? 0.28 : 1.8); aS[i] = 0.35 + rr() * 1.1; aC[i] = rr(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    for (const [k, v] of Object.entries({ aR, aA, aY, aS, aC })) g.setAttribute(k, new THREE.BufferAttribute(v, 1));
    const u = { uTime: { value: 0 }, uIn: { value: 1 }, uOpacity: { value: 1 }, uSize: { value: 0.05 }, uScale, uA: { value: hdr(MINT, 1) }, uB: { value: hdr("#F2FFFA", 1) } };
    const points = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: u, vertexShader: HALO_VS, fragmentShader: HALO_FS, ...additive() }));
    points.frustumCulled = false;
    return { points, u };
  }
  function makeDust(n, seed, radius, upper, color, size, drift) {
    const rr = rng(seed), pos = new Float32Array(n * 3), aS = new Float32Array(n), aP = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const th = rr() * TAU, ph = upper ? Math.acos(0.12 + rr() * 0.86) : Math.acos(2 * rr() - 1), rad = radius * (0.7 + 0.3 * rr());
      pos[i * 3] = Math.sin(ph) * Math.cos(th) * rad; pos[i * 3 + 1] = Math.cos(ph) * rad; pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * rad;
      aS[i] = 0.3 + Math.pow(rr(), 3) * 1.6; aP[i] = rr() * TAU;
    }
    return pointsOf(pos, aS, aP, color, size, drift);
  }
  function makeMotes(n) {
    const rr = rng(31), pos = new Float32Array(n * 3), aS = new Float32Array(n), aP = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos[i * 3] = (rr() - 0.5) * 12; pos[i * 3 + 1] = 0.4 + rr() * 5.8; pos[i * 3 + 2] = 28 - rr() * 78; aS[i] = 0.4 + Math.pow(rr(), 2) * 1.4; aP[i] = rr() * TAU; }
    return pointsOf(pos, aS, aP, "#FFE2B8", 0.03, true);
  }
  function pointsOf(pos, aS, aP, color, size, drift) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("aS", new THREE.BufferAttribute(aS, 1)); g.setAttribute("aP", new THREE.BufferAttribute(aP, 1));
    const u = { uTime: { value: 0 }, uSize: { value: size }, uScale, uOpacity: { value: drift ? 0.55 : 1 }, uDrift: { value: drift ? 1 : 0 }, uFog, uColor: { value: hdr(color, 1.3) } };
    const points = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: u, vertexShader: DUST_VS, fragmentShader: DUST_FS, ...additive() }));
    points.frustumCulled = false;
    return { points, u };
  }
  function makePanel(t2, width, glowAmount, radius) {
    const img = t2.image, h = width / (img.width / img.height);
    const u = { map: { value: t2 }, uFrost: frost.uniform, uView: viewSize, uReveal: { value: 0 }, uOpacity: { value: 0 }, uSheen: { value: -1 }, uSize: { value: new THREE.Vector2(width, h) }, uRadius: { value: radius === "pill" ? Math.min(width, h) / 2 : radius * width }, uRim: { value: RIM } };
    const group = new THREE.Group();
    // the mint halo stays in the street pass, so it still blooms
    const back = new THREE.Mesh(new THREE.PlaneGeometry(width * 1.5, h * 1.5), new THREE.MeshBasicMaterial({ map: tex.glowRect, color: hdr(MINT, glowAmount), ...additive({ opacity: 0 }), fog: false }));
    back.position.z = -0.02; group.add(back);
    const front = new THREE.Mesh(
      new THREE.PlaneGeometry(width + CARD_MARGIN * 2, h + CARD_MARGIN * 2),
      new THREE.ShaderMaterial({ uniforms: u, vertexShader: PANEL_VS, fragmentShader: PANEL_FS, transparent: true, premultipliedAlpha: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, extensions: { derivatives: true } }),
    );
    front.layers.set(CARD_LAYER);
    group.add(front);
    group.visible = false;
    return {
      group, u, width, height: h,
      set(opacity, reveal, sheen = -1) { u.uOpacity.value = opacity; u.uReveal.value = reveal; u.uSheen.value = sheen; back.material.opacity = opacity * reveal; group.visible = opacity > 0.002; },
      dispose() { back.geometry.dispose(); back.material.dispose(); front.geometry.dispose(); front.material.dispose(); t2.dispose(); },
    };
  }
  function agentOrb(i) {
    const group = new THREE.Group();
    const u = { uTime: { value: 0 }, uGlow: { value: 1 }, uA: { value: hdr(MINT, 1) }, uB: { value: hdr("#FFFFFF", 1) } };
    group.add(new THREE.Mesh(new THREE.SphereGeometry(0.21, 32, 20), new THREE.ShaderMaterial({ uniforms: u, vertexShader: ORB_VS, fragmentShader: ORB_FS })));
    const icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.icons[i], color: hdr("#FFFFFF", 1.35), transparent: true, depthWrite: false, fog: false })); icon.scale.setScalar(0.24); group.add(icon);
    const glowS = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex.glow, color: hdr(MINT, 1.1), ...additive(), fog: false })); glowS.scale.setScalar(1.25); group.add(glowS);
    const dir = V();
    group.visible = false;
    return { group, update(t, cam) { u.uTime.value = t + i * 3.1; dir.copy(cam.position).sub(group.position).normalize().multiplyScalar(0.235); icon.position.copy(dir); } };
  }
  function buildAutoGeometry() {
    const body = new Batch({ color: 3 }), lights = new Batch({ color: 3 });
    body.add(box(1.25, 0.55, 2.0), mat4(0, 0.55, 0), { color: rgb(0x1f8a4c) });
    body.add(box(1.2, 0.9, 0.08), mat4(0, 1.25, 0.72), { color: rgb(0x1f8a4c) });
    const roof = new THREE.CylinderGeometry(0.66, 0.66, 1.75, 14, 1, true, -Math.PI / 2, Math.PI); roof.scale(0.95, 1, 0.75);
    body.add(roof, mat4(0, 1.25, -0.08, 0, -Math.PI / 2), { color: rgb(0xf2c230) });
    for (const [wx, wz] of [[0, 0.82], [-0.55, -0.72], [0.55, -0.72]]) body.add(new THREE.CylinderGeometry(0.24, 0.24, 0.16, 12), mat4(wx, 0.24, wz, 0, 0, Math.PI / 2), { color: rgb(0x0c0c0c) });
    lights.add(box(0.22, 0.14, 0.05), mat4(0, 0.82, 1.02), { color: rgb("#FFF2D0", 2.6) });
    lights.add(box(0.9, 0.08, 0.05), mat4(0, 0.72, -1.02), { color: rgb("#FF3B2F", 1.8) });
    const b = body.mesh(null), l = lights.mesh(null);
    return { body: b.geometry, lights: l.geometry, bodyMat: lambert({ vertexColors: true, side: THREE.DoubleSide }), lightMat: new THREE.MeshBasicMaterial({ vertexColors: true }) };
  }
}

// ---------------------------------------------------------------- camera keys (Hermite spline through time)
function cameraKeys(chapters) {
  const K = [];
  const key = (t, p, l, v) => K.push({ t, p: V(...p), l: V(...l), v });
  key(0, [0.4, 10.5, 46], [0, 7, -14]);
  key(9.0, [0.5, 5.2, 34], [0, 7.6, -14]);
  key(14.6, [2.0, 9.6, 11], [0, 14.2, -14]);
  key(16.6, [6.6, 13.4, 5.2], [-2.5, 15.1, -14], "holdStart");
  key(24.4, [5.2, 14.0, 2.8], [-2.3, 15.3, -14], "holdEnd");
  // Moving to the next shop swings the camera across the street; it takes 3 s of film time (2.5 s at play
  // speed), so the pan stays smooth instead of whipping round.
  for (const c of chapters) {
    if (!c.shop) continue;
    const s = c.shop.side, z = c.shop.z;
    key(c.at + 2.1, [-s * 0.9, 2.7, z + 5.4], [s * 2.2, 3.6, z + 0.2], "holdStart");
    key(c.at + c.len - 0.9, [-s * 0.55, 2.85, z + 4.4], [s * 2.35, 3.65, z - 0.3], "holdEnd");
  }
  key(156.2, [0.4, 7.4, -25], [0, 6.2, -52]);
  key(FILM_LENGTH, [0.4, 21, 44], [0, 2.5, -16], "stop");
  for (let i = 0; i < K.length; i++) {
    const k = K[i];
    if (k.v === "holdStart" || k.v === "holdEnd") {
      const a = k.v === "holdStart" ? k : K[i - 1], b = k.v === "holdStart" ? K[i + 1] : k, dt = b.t - a.t;
      k.vp = b.p.clone().sub(a.p).divideScalar(dt); k.vl = b.l.clone().sub(a.l).divideScalar(dt);
    } else if (k.v === "stop") { k.vp = V(); k.vl = V(); }
    else {
      const a = K[Math.max(0, i - 1)], b = K[Math.min(K.length - 1, i + 1)], dt = b.t - a.t;
      k.vp = b.p.clone().sub(a.p).divideScalar(dt); k.vl = b.l.clone().sub(a.l).divideScalar(dt);
    }
  }
  return K;
}
function sampleKeys(K, t, outP, outL) {
  if (t <= K[0].t) { outP.copy(K[0].p); outL.copy(K[0].l); return; }
  let i = 0;
  while (i < K.length - 2 && t >= K[i + 1].t) i++;
  const a = K[i], b = K[i + 1], h = b.t - a.t, s = clamp((t - a.t) / h);
  const s2 = s * s, s3 = s2 * s, h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
  outP.set(0, 0, 0).addScaledVector(a.p, h00).addScaledVector(a.vp, h10 * h).addScaledVector(b.p, h01).addScaledVector(b.vp, h11 * h);
  outL.set(0, 0, 0).addScaledVector(a.l, h00).addScaledVector(a.vl, h10 * h).addScaledVector(b.l, h01).addScaledVector(b.vl, h11 * h);
}

// ---------------------------------------------------------------- DOM overlay: captions, labels, end card
function makeOverlay(root, chapters) {
  root.replaceChildren();
  const caps = [];
  const shopCaption = (c) => ({ in: c.at + 0.9, out: c.at + c.len - 0.45, eyebrow: c.eyebrow, title: c.title, sub: c.sub, facts: c.facts, factsAt: [c.at + 3.0, c.at + 6.6, c.at + 8.3], place: c.shop.side < 0 ? "right" : "left" });
  const byId = Object.fromEntries(chapters.map((c) => [c.id, c]));
  const defs = [
    { in: 0.8, out: 4.4, title: byId.opening.title, place: "low" },
    { in: 4.7, out: 8.7, title: "Bills. Dues. Follow-ups. Reminders. GST.", place: "low", stagger: 0.32 },
    { in: 10.0, out: 14.5, eyebrow: "MAXIMUMOS", title: "Now one place runs them for you.", sub: "Your Business. Your AI Workforce.", place: "low" },
    { in: 16.0, out: 26.4, eyebrow: byId.agents.eyebrow, title: byId.agents.title, sub: byId.agents.sub, facts: byId.agents.facts, factsAt: [18.4, 20.0, 21.6], place: "left" },
    ...chapters.filter((c) => c.shop).map(shopCaption),
    { in: 153.0, out: 160.1, eyebrow: byId.plans.eyebrow, title: byId.plans.title, sub: byId.plans.sub, place: "low" },
  ];
  const el = (tag, cls, parent, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; parent?.append(e); return e; };
  for (const d of defs) {
    const box = el("div", "mxf-cap", root); box.dataset.place = d.place;
    const eyebrow = d.eyebrow ? el("p", "mxf-eyebrow", box, d.eyebrow) : null;
    const title = el("p", "mxf-title", box);
    const words = d.title.split(" ").map((w) => { const s = el("span", "mxf-w", title, w); title.append(" "); return s; });
    const sub = d.sub ? el("p", "mxf-sub", box, d.sub) : null;
    let facts = [];
    if (d.facts?.length) {
      const ul = el("ul", "mxf-facts", box);
      facts = d.facts.map((f) => { const li = el("li", null, ul); li.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'; el("span", null, li, f); return li; });
    }
    // Moments when something in this caption moves; between them it is still and needs no style writes.
    const st = d.stagger ?? 0.06;
    const busy = [[d.in - 0.15, Math.max(d.in + (words.length - 1) * st + 0.55, d.in + 0.95)], ...facts.map((_, i) => [d.factsAt[i] - 0.02, d.factsAt[i] + 0.52]), [d.out - 0.42, d.out + 0.1]];
    caps.push({ d, box, eyebrow, words, sub, facts, busy, shown: false, phase: -2, fx: null });
  }
  const labels = AGENTS.map(([, name]) => el("div", "mxf-label", root, name));
  const lock = el("div", "mxf-lockup", root);
  lock.innerHTML = '<div class="mxf-lk-scrim"></div><svg class="mxf-lk-mark" viewBox="0 0 40 40" aria-hidden="true"><path class="mxf-lk-m" d="M6.15 35.64V21.64L17.15 31.64L28.15 15.64V35.64"/><circle class="mxf-lk-dot" cx="34.25" cy="6.77" r="2.4"/></svg><p class="mxf-lk-word">MAXIMUM<span>OS</span></p><p class="mxf-lk-tag">Your Business. Your AI Workforce.</p><p class="mxf-lk-sub">Made for Indian small businesses</p>';
  const path = lock.querySelector(".mxf-lk-m"), dot = lock.querySelector(".mxf-lk-dot"), word = lock.querySelector(".mxf-lk-word"), tag = lock.querySelector(".mxf-lk-tag"), lsub = lock.querySelector(".mxf-lk-sub"), scrim = lock.querySelector(".mxf-lk-scrim");
  let pathLen = 0;
  try { pathLen = path.getTotalLength(); } catch { pathLen = 80; }
  path.style.strokeDasharray = `${pathLen}`;

  const css = (e, prop, value) => { const cache = e.__mx || (e.__mx = {}); if (cache[prop] !== value) { cache[prop] = value; e.style[prop] = value; } };
  const f3 = (v) => (Math.round(v * 1000) / 1000).toString();
  return {
    update(t, lowFx) {
      for (const c of caps) {
        const { d } = c, vis = t >= d.in - 0.05 && t <= d.out + 0.05;
        if (vis !== c.shown) { c.shown = vis; c.box.style.visibility = vis ? "visible" : "hidden"; }
        if (!vis) { c.phase = -2; continue; }
        let phase = 0;
        for (const [a, b] of c.busy) { if (t >= a && t <= b) { phase = -1; break; } if (t > b) phase++; }
        if (phase >= 0 && phase === c.phase && c.fx === lowFx) continue;
        c.phase = phase; c.fx = lowFx;
        const out = E.inOut(seg(t, d.out - 0.4, d.out)), st = d.stagger ?? 0.06;
        c.words.forEach((w, i) => {
          const k = E.out(seg(t, d.in + i * st, d.in + i * st + 0.5));
          css(w, "opacity", f3(k * (1 - out)));
          css(w, "transform", `translateY(${f3((1 - k) * 0.55 - out * 0.25)}em)`);
          css(w, "filter", lowFx ? "none" : `blur(${f3((1 - k) * 6 + out * 5)}px)`);
        });
        if (c.eyebrow) { const k = E.out(seg(t, d.in - 0.1, d.in + 0.45)); css(c.eyebrow, "opacity", f3(k * (1 - out))); css(c.eyebrow, "letterSpacing", `${f3(0.34 - 0.14 * k)}em`); }
        if (c.sub) { const k = E.out(seg(t, d.in + 0.35, d.in + 0.9)); css(c.sub, "opacity", f3(k * (1 - out))); css(c.sub, "transform", `translateY(${f3((1 - k) * 0.5)}em)`); }
        c.facts.forEach((li, i) => { const at = d.factsAt[i], k = E.out(seg(t, at, at + 0.5)); css(li, "opacity", f3(k * (1 - out))); css(li, "transform", `translateX(${f3((1 - k) * -0.8)}em)`); });
      }
      const start = FILM_END_CARD, vis = t >= start - 0.25;
      css(lock, "visibility", vis ? "visible" : "hidden");
      if (vis) {
        const k1 = E.inOut(seg(t, start, start + 0.9)), k2 = E.out(seg(t, start + 0.35, start + 1.2)), k3 = E.out(seg(t, start + 0.8, start + 1.4)), k4 = E.out(seg(t, start + 1.1, start + 1.7));
        css(path, "strokeDashoffset", f3(pathLen * (1 - k1)));
        css(dot, "opacity", f3(E.out(seg(t, start + 0.7, start + 1.0))));
        css(word, "opacity", f3(k2)); css(word, "letterSpacing", `${f3(0.42 - 0.28 * k2)}em`); css(word, "filter", lowFx ? "none" : `blur(${f3((1 - k2) * 8)}px)`);
        css(scrim, "opacity", f3(E.out(seg(t, start - 0.2, start + 0.7))));
        css(tag, "opacity", f3(k3)); css(tag, "transform", `translateY(${f3((1 - k3) * 0.6)}em)`);
        css(lsub, "opacity", f3(k4));
      }
    },
    label(i, world, opacity, camera, w, h, proj) {
      const e = labels[i];
      proj.copy(world).project(camera);
      if (proj.z > 1 || opacity < 0.004) { css(e, "opacity", "0"); return; }
      css(e, "opacity", f3(Math.min(1, opacity)));
      // sub-pixel steps, so a slowly moving label glides instead of jumping a whole pixel at a time
      css(e, "transform", `translate3d(${((proj.x * 0.5 + 0.5) * w).toFixed(1)}px, ${((-proj.y * 0.5 + 0.5) * h).toFixed(1)}px, 0) translate(-50%, 60%)`);
    },
  };
}

// ---------------------------------------------------------------- helpers
function rng(seed) { return art.rng(seed); }
function roundRect(shape, x, y, w, h, rad) {
  shape.moveTo(x + rad, y); shape.lineTo(x + w - rad, y); shape.quadraticCurveTo(x + w, y, x + w, y + rad);
  shape.lineTo(x + w, y + h - rad); shape.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  shape.lineTo(x + rad, y + h); shape.quadraticCurveTo(x, y + h, x, y + h - rad);
  shape.lineTo(x, y + rad); shape.quadraticCurveTo(x, y, x + rad, y);
}
/**
 * The frosted-glass source: after colour conversion, blur the frame down to 1/16 and back up to 1/4 of its size
 * (a dual-filter blur, about 0.4 of one full-screen pass). It only runs on frames that show a screen.
 */
function makeFrost() {
  const target = () => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  const levels = [target(), target(), target(), target()]; // 1/2, 1/4, 1/8, 1/16
  const out = target(); // 1/4, the result
  const material = (fragmentShader) => new THREE.ShaderMaterial({ uniforms: { tSrc: { value: null }, uHalf: { value: new THREE.Vector2() } }, vertexShader: FROST_VS, fragmentShader, depthTest: false, depthWrite: false });
  const down = new FullScreenQuad(material(FROST_DOWN)), up = new FullScreenQuad(material(FROST_UP));
  const uniform = { value: out.texture };
  class FrostPass extends Pass {
    constructor() { super(); this.needsSwap = false; this.enabled = false; }
    setSize(w, h) {
      levels.forEach((rt, i) => rt.setSize(Math.max(1, Math.round(w / 2 ** (i + 1))), Math.max(1, Math.round(h / 2 ** (i + 1)))));
      out.setSize(levels[1].width, levels[1].height);
    }
    render(renderer, writeBuffer, readBuffer) {
      const step = (quad, src, dst) => {
        quad.material.uniforms.tSrc.value = src.texture;
        quad.material.uniforms.uHalf.value.set(0.5 / dst.width, 0.5 / dst.height);
        renderer.setRenderTarget(dst); quad.render(renderer);
      };
      let src = readBuffer;
      for (const rt of levels) { step(down, src, rt); src = rt; }
      step(up, levels[3], levels[2]);
      step(up, levels[2], out);
    }
    dispose() { for (const rt of [...levels, out]) rt.dispose(); down.dispose(); up.dispose(); down.material.dispose(); up.material.dispose(); }
  }
  return { pass: new FrostPass(), uniform };
}

/**
 * The street: rendered into its own target, multisampled on the rungs that use MSAA, then copied into the
 * composer's chain. Only this one target pays for the samples; bloom, colour and grain run single-sampled.
 */
class ScenePass extends Pass {
  constructor(scene, camera) {
    super();
    this.scene = scene; this.camera = camera; this.needsSwap = true;
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 0 });
    this.copy = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { tSrc: { value: this.target.texture } }, vertexShader: FROST_VS, fragmentShader: COPY_FS, depthTest: false, depthWrite: false }));
  }
  setSamples(n) { if (this.target.samples !== n) { this.target.samples = n; this.target.dispose(); } }
  setSize(w, h) { this.target.setSize(w, h); }
  render(renderer, writeBuffer) {
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(writeBuffer);
    this.copy.render(renderer);
  }
  dispose() { this.target.dispose(); this.copy.material.dispose(); this.copy.dispose(); }
}

function pickTier(renderer) {
  let gpu = "";
  try { const gl = renderer.getContext(), ext = gl.getExtension("WEBGL_debug_renderer_info"); if (ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)); } catch { /* not exposed */ }
  const coarse = window.matchMedia?.("(pointer: coarse)").matches;
  const cores = navigator.hardwareConcurrency || 4, memory = navigator.deviceMemory || 4;
  // Weak GPUs (old phones, integrated laptop graphics, software rendering) start on rung 3: FXAA, see TIERS.
  const weak = memory <= 2 || cores <= 4 || /Mali-(4|T[6-8])|Adreno \(TM\) [3-5]\d\d|PowerVR|SwiftShader|llvmpipe|Intel\(R\) (U?HD|Iris)/i.test(gpu);
  if (weak) return 3;
  if (coarse) return 2;
  return (window.devicePixelRatio || 1) >= 2 && cores >= 8 ? 0 : 1;
}
async function loadFonts() {
  if (!document.fonts?.load) return;
  const sample = "₹ Aa 09";
  await Promise.race([
    Promise.all(art.FONT_FACES.map((f) => document.fonts.load(f, sample).catch(() => null))),
    new Promise((r) => setTimeout(r, 3500)),
  ]);
}
