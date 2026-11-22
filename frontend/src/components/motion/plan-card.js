// Plan & billing: each plan as a metal-and-foil membership card. The foil shifts colour with the angle, the letters
// are raised, a glare follows the pointer, and the card turns over when another plan is chosen.
// Loaded only when the Plan & billing tab opens (PlanCard3D.tsx).
//
// The card's face is painted on a canvas as two masks the shader reads: red = raised lettering (dimmer red = quieter
// text), green = holographic foil. The shader turns those into colour, relief and light.
import * as THREE from "three";
import {
  APP_FONTS, FONT_BODY, FONT_HEAD, FONT_MONO, clamp01, disposeTree, drawMark, easeIn, easeOutBack, fitFont, fontsReady,
  glowTexture, makeStage, motes, roundRect, visibleSize, yieldToMain,
} from "./stage.js";

// Colours per plan: card base (two stops), lettering, the two foil hues, how much rainbow, and the glow behind.
const THEMES = {
  free: { b1: [0.13, 0.14, 0.14], b2: [0.2, 0.22, 0.21], text: [0.84, 0.88, 0.86], hA: [0.5, 0.56, 0.54], hB: [0.74, 0.8, 0.78], rain: 0.08, glow: [95, 109, 109, 0.16] },
  starter: { b1: [0.024, 0.239, 0.251], b2: [0.039, 0.439, 0.459], text: [0.94, 0.98, 0.98], hA: [0.05, 0.59, 0.61], hB: [0.52, 0.8, 0.81], rain: 0.22, glow: [12, 150, 156, 0.22] },
  professional: { b1: [0.74, 0.79, 0.77], b2: [0.95, 0.97, 0.96], text: [0.05, 0.1, 0.09], hA: [0.05, 0.59, 0.61], hB: [0.55, 0.62, 0.92], rain: 0.5, glow: [12, 150, 156, 0.18] },
  business: { b1: [0.012, 0.016, 0.016], b2: [0.045, 0.055, 0.055], text: [0.78, 0.85, 0.82], hA: [0.05, 0.59, 0.61], hB: [0.5, 0.55, 0.98], rain: 0.7, glow: [70, 120, 200, 0.2] },
};
const TW = 1600, TH = 1010, M = 96;
const RAISED = "#ff0000", QUIET = "rgb(190,0,0)", FAINT = "rgb(150,0,0)", FOIL = "#00ff00";

function paint(g, face) {
  g.clearRect(0, 0, TW, TH);
  g.globalCompositeOperation = "lighter";
  g.textBaseline = "alphabetic";
  const spaced = (px) => { if ("letterSpacing" in g) g.letterSpacing = `${px}px`; };

  // Top row: the mark in foil and MAXIMUMOS, a status badge on the right.
  g.fillStyle = g.strokeStyle = FOIL; drawMark(g, M, 74, 132);
  g.fillStyle = RAISED; spaced(12); g.font = `600 52px ${FONT_HEAD}`; g.fillText("MAXIMUMOS", M + 168, 176); spaced(0);
  if (face.badge) {
    const size = fitFont(g, face.badge, 700, 34, FONT_BODY, 520), w = g.measureText(face.badge).width + 64, x = TW - M - w;
    g.strokeStyle = FOIL; g.lineWidth = 4; roundRect(g, x, 104, w, 76, 38); g.stroke();
    g.fillStyle = RAISED; g.textAlign = "center"; g.fillText(face.badge, x + w / 2, 142 + size * 0.36); g.textAlign = "left";
  }

  // The plan, its price and who it's for.
  g.fillStyle = RAISED;
  fitFont(g, face.price, 600, 124, FONT_HEAD, 560); g.textAlign = "right"; g.fillText(face.price, TW - M, 366);
  const priceWidth = g.measureText(face.price).width;
  g.fillStyle = QUIET; fitFont(g, face.per, 500, 40, FONT_BODY, 400); g.fillText(face.per, TW - M, 424); g.textAlign = "left";
  g.fillStyle = RAISED; fitFont(g, face.name, 600, 150, FONT_HEAD, TW - 2 * M - priceWidth - 80, 80); g.fillText(face.name, M - 6, 366);
  g.fillStyle = FOIL; roundRect(g, M, 404, 320, 12, 6); g.fill();
  g.fillStyle = QUIET; fitFont(g, face.tagline, 500, 42, FONT_BODY, TW - 2 * M); g.fillText(face.tagline, M, 486);

  // What the plan allows, one column each, with foil hairlines between.
  const cols = face.limits.length, colW = (TW - 2 * M) / cols;
  g.fillStyle = FOIL; g.fillRect(M, 532, TW - 2 * M, 3);
  face.limits.forEach((limit, i) => {
    const x = M + i * colW + (i ? 28 : 0), max = colW - (i ? 40 : 16);
    if (i) { g.fillStyle = FOIL; g.fillRect(M + i * colW, 562, 3, 116); }
    g.fillStyle = FAINT; fitFont(g, limit.label, 600, 30, FONT_BODY, max, 18); g.fillText(limit.label, x, 600);
    g.fillStyle = RAISED; fitFont(g, limit.value, 600, 54, FONT_HEAD, max, 26); g.fillText(limit.value, x, 664);
  });

  // A foil chip, the business it belongs to, and dates.
  g.strokeStyle = g.fillStyle = FOIL; g.lineWidth = 4;
  roundRect(g, M, 734, 156, 118, 22); g.globalAlpha = 0.28; g.fill(); g.globalAlpha = 1; g.stroke();
  g.beginPath();
  for (const y of [773, 813]) { g.moveTo(M, y); g.lineTo(M + 52, y); g.moveTo(M + 104, y); g.lineTo(M + 156, y); }
  g.moveTo(M + 52, 734); g.lineTo(M + 52, 852); g.moveTo(M + 104, 734); g.lineTo(M + 104, 852);
  g.stroke();
  const textX = M + 200, textMax = TW - textX - 330;
  g.fillStyle = RAISED; fitFont(g, face.holder, 600, 50, FONT_BODY, textMax, 28); g.fillText(face.holder, textX, 790);
  g.fillStyle = QUIET; fitFont(g, face.dates, 500, 34, FONT_BODY, textMax, 20); g.fillText(face.dates, textX, 846);
  if (face.code) { g.fillStyle = FAINT; g.font = `500 30px ${FONT_MONO}`; spaced(6); g.fillText(face.code, M, 940); spaced(0); }

  // The hologram seal.
  g.strokeStyle = FOIL;
  for (let r = 22; r <= 118; r += 12) { g.lineWidth = 4.5; g.beginPath(); g.arc(TW - M - 118, 836, r, 0, Math.PI * 2); g.stroke(); }
}

export async function createPlanCard({ host, face, reduce = false, signal }) {
  const check = () => { if (signal?.aborted) throw new DOMException("Closed before the card was ready", "AbortError"); };
  await fontsReady(APP_FONTS);
  check();
  const stage = makeStage({ host, alpha: true });
  const { renderer } = stage;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100); camera.position.set(0, 0, 9);
  const group = new THREE.Group(); scene.add(group);

  const W = 3.37 * 1.15, H = 2.125 * 1.15, RAD = 0.17, x0 = -W / 2, y0 = -H / 2;
  const shape = new THREE.Shape();
  shape.moveTo(x0 + RAD, y0); shape.lineTo(x0 + W - RAD, y0); shape.quadraticCurveTo(x0 + W, y0, x0 + W, y0 + RAD);
  shape.lineTo(x0 + W, y0 + H - RAD); shape.quadraticCurveTo(x0 + W, y0 + H, x0 + W - RAD, y0 + H);
  shape.lineTo(x0 + RAD, y0 + H); shape.quadraticCurveTo(x0, y0 + H, x0, y0 + H - RAD);
  shape.lineTo(x0, y0 + RAD); shape.quadraticCurveTo(x0, y0, x0 + RAD, y0);
  const geo = new THREE.ShapeGeometry(shape, 10);
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - x0) / W, (pos.getY(i) - y0) / H);

  const faceCanvas = document.createElement("canvas"); faceCanvas.width = TW; faceCanvas.height = TH;
  const g = faceCanvas.getContext("2d");
  const tex = new THREE.CanvasTexture(faceCanvas); tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const U = {
    uTex: { value: tex }, uTexel: { value: new THREE.Vector2(2.5 / TW, 2.5 / TH) }, uTilt: { value: new THREE.Vector2() },
    uB1: { value: new THREE.Vector3() }, uB2: { value: new THREE.Vector3() }, uText: { value: new THREE.Vector3() },
    uHA: { value: new THREE.Vector3() }, uHB: { value: new THREE.Vector3() }, uRain: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms: U,
    vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex; uniform vec2 uTexel, uTilt; uniform float uRain; uniform vec3 uB1, uB2, uText, uHA, uHB;
      varying vec2 vUv;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y); }
      void main() {
        vec4 tx = texture2D(uTex, vUv);
        float e = tx.r, foil = tx.g;
        vec4 l = texture2D(uTex, vUv - vec2(uTexel.x, 0.)), r = texture2D(uTex, vUv + vec2(uTexel.x, 0.));
        vec4 d = texture2D(uTex, vUv - vec2(0., uTexel.y)), u = texture2D(uTex, vUv + vec2(0., uTexel.y));
        vec3 n = normalize(vec3((l.r - r.r) + (l.g - r.g), (d.r - u.r) + (d.g - u.g), .45));
        float band = vUv.x * 1.3 - vUv.y * .9 + uTilt.x * 1.9 - uTilt.y * 1.3 + noise(vUv * vec2(5., 3.)) * .5;
        vec3 holo = mix(uHA, uHB, .5 + .5 * sin(band * 6.2831));
        holo += uRain * .32 * (.5 + .5 * cos(6.2831 * (band * 1.7 + vec3(0., .33, .67))));
        holo *= .86 + .14 * (.5 + .5 * sin((vUv.x + vUv.y * .6) * 1400.));
        float brushed = (noise(vec2(vUv.x * 3., vUv.y * 460.)) - .5) * .05;
        vec3 col = mix(uB1, uB2, smoothstep(0., 1., vUv.y * .8 + .1 + uTilt.y * .3)) + brushed;
        col = mix(col, uText, e * .92);
        col = mix(col, holo, foil);
        vec3 L = normalize(vec3(-uTilt.x * 2.4 + .25, uTilt.y * 2.4 + .55, 1.));
        col *= .72 + .38 * clamp(dot(n, L), 0., 1.);
        col += pow(max(dot(n, normalize(L + vec3(0., 0., 1.))), 0.), 70.) * (.22 + .9 * foil);
        float glare = exp(-pow((vUv.x - vUv.y * .35 - .3 - uTilt.x * 1.1 + uTilt.y * .5) * 3.4, 2.));
        col += glare * (.09 + .3 * foil) + holo * .06 * glare;
        vec2 q = abs(vUv - .5) * 2.;
        col += smoothstep(.955, 1., max(q.x, q.y)) * .14;
        gl_FragColor = vec4(col, 1.);
      }`,
  });
  const card = new THREE.Group(); group.add(card);
  card.add(new THREE.Mesh(geo, material));
  const edge = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x030404, side: THREE.DoubleSide })); edge.scale.set(1.006, 1.01, 1); edge.position.z = -0.035; card.add(edge);
  // On the light stage: a soft tint behind the card and a shadow under it (glows that add light vanish on white).
  const glowMat = new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.NormalBlending });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(9, 6.5), glowMat); glow.position.z = -2.5; group.add(glow);
  const poolMat = new THREE.MeshBasicMaterial({ map: glowTexture("rgba(16,32,31,.5)", "rgba(16,32,31,0)"), transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.NormalBlending });
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 1.6), poolMat); pool.rotation.x = -Math.PI / 2; pool.position.y = -1.75; group.add(pool);
  const dust = motes(stage.tier ? 80 : 160, 3, 5, 0x46B0B5, 0.03, THREE.NormalBlending); group.add(dust);

  const v3 = (target, a) => target.set(a[0], a[1], a[2]);
  let shown = face;
  function apply(next) {
    shown = next;
    const theme = THEMES[next.theme] ?? THEMES.starter;
    paint(g, next); tex.needsUpdate = true;
    v3(U.uB1.value, theme.b1); v3(U.uB2.value, theme.b2); v3(U.uText.value, theme.text); v3(U.uHA.value, theme.hA); v3(U.uHB.value, theme.hB);
    U.uRain.value = theme.rain;
    const [r, gg, b, a] = theme.glow;
    glowMat.map?.dispose(); glowMat.map = glowTexture(`rgba(${r},${gg},${b},${a})`, `rgba(${r},${gg},${b},0)`); glowMat.needsUpdate = true;
  }
  apply(face);
  await yieldToMain();
  check();

  // Tilt follows the pointer over the card's stage; tapping the card gives it a full turn.
  let inside = false, px = 0, py = 0, spin = null, queued = null;
  const onMove = (event) => { const b = host.getBoundingClientRect(); px = ((event.clientX - b.left) / b.width) * 2 - 1; py = ((event.clientY - b.top) / b.height) * 2 - 1; inside = event.pointerType === "mouse"; };
  const onLeave = () => { inside = false; };
  const onTap = () => { if (!spin && !reduce) spin = { t: 0, next: null, full: true }; };
  host.addEventListener("pointermove", onMove, { passive: true });
  host.addEventListener("pointerleave", onLeave);
  host.addEventListener("click", onTap);

  stage.resize = (w, h) => {
    camera.aspect = w / h; camera.updateProjectionMatrix();
    const [vw, vh] = visibleSize(camera, 9);
    group.scale.setScalar(Math.min((vw * 0.9) / W, (vh * 0.8) / H));
    group.position.y = 0.04;
  };
  let tx = 0, ty = 0;
  stage.frame = (dt, t) => {
    const k = Math.min(1, dt * 4);
    const wantX = inside ? px : reduce ? 0.25 : Math.sin(t * 0.5) * 0.38;
    const wantY = inside ? py : reduce ? -0.1 : Math.sin(t * 0.7) * 0.2;
    tx += (wantX - tx) * k; ty += (wantY - ty) * k;
    let turn = 0;
    if (spin) {
      if (spin.full) {
        spin.t += dt / 1.1; turn = easeOutBack(clamp01(spin.t)) * Math.PI * 2;
      } else {
        spin.t += dt / 0.9; const s = spin.t, cut = 0.4;
        if (!spin.swapped && s >= cut) { apply(spin.next); spin.swapped = true; }
        turn = s < cut ? easeIn(s / cut) * Math.PI / 2 : -(1 - easeOutBack(clamp01((s - cut) / (1 - cut)))) * Math.PI / 2;
      }
      if (spin.t >= 1) {
        spin = null; turn = 0;
        if (queued) { const next = queued; queued = null; if (next.theme !== shown.theme || next.name !== shown.name) spin = { t: 0, next, swapped: false, full: false }; else apply(next); }
      }
    }
    card.rotation.y = tx * 0.55 + turn; card.rotation.x = ty * 0.42;
    card.position.y = reduce ? 0 : Math.sin(t * 1.1) * 0.06;
    U.uTilt.value.set(card.rotation.y % (Math.PI * 2), -card.rotation.x);
    poolMat.opacity = 0.14 + 0.07 * Math.cos(t * 1.1);
    dust.rotation.y = t * 0.03;
    renderer.render(scene, camera);
  };

  const destroy = () => {
    host.removeEventListener("pointermove", onMove);
    host.removeEventListener("pointerleave", onLeave);
    host.removeEventListener("click", onTap);
    disposeTree(scene);
    stage.destroy();
  };
  stage.resize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight));
  try { await renderer.compileAsync(scene, camera); } catch { renderer.compile(scene, camera); }
  if (signal?.aborted) { destroy(); check(); }
  stage.begin();

  return {
    /** Shows another face: a new plan turns the card over; the same plan with new words (language, dates) just repaints. */
    setFace(next) {
      if (reduce) { apply(next); stage.drawNow(); return; }
      if (spin && !spin.full && !spin.swapped) { spin.next = next; return; }
      if (spin) { queued = next; return; }
      if (next.theme === shown.theme && next.name === shown.name) { apply(next); stage.drawNow(); return; }
      spin = { t: 0, next, swapped: false, full: false };
    },
    destroy,
  };
}
