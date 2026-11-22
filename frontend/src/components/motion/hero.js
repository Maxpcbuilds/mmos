// The landing page's opening scene: up to 38,000 points of light swirl as a galaxy, then form the MAXIMUMOS mark, the
// rupee sign and a growth chart, one after another, on their own. The visitor's pointer pushes them aside.
// Loaded once the landing page has finished loading and the browser is idle (HeroParticles.tsx), never with the page.
import * as THREE from "three";
import { APP_FONTS, FONT_HEAD, coarsePointer, disposeTree, drawMark, fontsReady, glowTexture, makeStage, motes, rng, roundRect, visibleSize, yieldToMain } from "./stage.js";

const HOLD = 4.4;    // seconds each shape stays formed
const MORPH = 2.6;   // seconds to fly from one shape to the next
const FADE_IN = 1.6;

export async function createHero({ host, pointerArea, reduce = false, signal }) {
  const check = () => { if (signal?.aborted) throw new DOMException("Closed before the scene was ready", "AbortError"); };
  await fontsReady([APP_FONTS[0]]);
  check();
  const coarse = coarsePointer();
  const N = coarse ? 16000 : 38000;
  const R = rng(11);

  // Each shape is drawn on a small canvas and sampled into N points. One shape per task, so setup never freezes the page.
  function sample(draw, depth = 0.35, size = 400, span = 5.6) {
    const c = document.createElement("canvas"); c.width = c.height = size;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.fillStyle = g.strokeStyle = "#fff"; draw(g, size);
    const d = g.getImageData(0, 0, size, size).data, filled = [];
    for (let i = 3, k = 0; i < d.length; i += 4, k++) if (d[i] > 140) filled.push(k);
    const out = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const k = filled.length ? filled[(R() * filled.length) | 0] : 0, x = k % size, y = (k / size) | 0;
      out[i * 3] = ((x + R()) / size - 0.5) * span; out[i * 3 + 1] = -((y + R()) / size - 0.5) * span; out[i * 3 + 2] = (R() - 0.5) * depth;
    }
    return out;
  }
  const galaxy = new Float32Array(N * 3), tilt = -1.12, ct = Math.cos(tilt), sn = Math.sin(tilt);
  for (let i = 0; i < N; i++) {
    const arm = i % 3, r = Math.pow(R(), 0.75) * 3.3 + 0.12, spread = (R() - 0.5) * (1.25 - r / 3.6);
    const a = arm * 2.0944 + r * 1.3 + spread * 1.6, hgt = (R() - 0.5) * 0.3 * (1 - r / 3.8);
    const x = Math.cos(a) * r + (R() - 0.5) * 0.12, z = Math.sin(a) * r + (R() - 0.5) * 0.12;
    galaxy[i * 3] = x; galaxy[i * 3 + 1] = hgt * ct - z * sn; galaxy[i * 3 + 2] = hgt * sn + z * ct;
  }
  await yieldToMain(); check();
  const mark = sample((g, s) => drawMark(g, s * 0.07, s * 0.07, s * 0.86));
  await yieldToMain(); check();
  const rupee = sample((g, s) => { g.font = `600 ${s * 0.82}px ${FONT_HEAD}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("₹", s / 2, s * 0.54); });
  await yieldToMain(); check();
  const chart = sample((g, s) => {
    const heights = [0.2, 0.32, 0.28, 0.46, 0.6, 0.78], bw = s * 0.1, gap = s * 0.046, x0 = s * 0.09, base = s * 0.92;
    heights.forEach((h, i) => { roundRect(g, x0 + i * (bw + gap), base - h * s, bw, h * s, bw * 0.28); g.fill(); });
    g.beginPath(); g.arc(x0 + 5 * (bw + gap) + bw * 1.25, base - 0.78 * s - s * 0.07, s * 0.035, 0, Math.PI * 2); g.fill();
  }, 0.9);
  await yieldToMain(); check();

  const stage = makeStage({ host, alpha: true, antialias: false });
  const { renderer } = stage;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100); camera.position.set(0, 0, 10);
  const rig = new THREE.Group(); scene.add(rig);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(galaxy.slice(), 3));
  [galaxy, mark, rupee, chart].forEach((s, i) => geo.setAttribute(`aP${i}`, new THREE.BufferAttribute(s, 3)));
  const randoms = new Float32Array(N * 4); for (let i = 0; i < randoms.length; i++) randoms[i] = R();
  geo.setAttribute("aR", new THREE.BufferAttribute(randoms, 4));

  const U = {
    uTime: { value: 0 }, uT: { value: 0 }, uFade: { value: 0 },
    uFrom: { value: new THREE.Vector4(1, 0, 0, 0) }, uTo: { value: new THREE.Vector4(1, 0, 0, 0) },
    uSize: { value: coarse ? 2.3 : 2.6 }, uDpr: { value: 1 }, uMouse: { value: new THREE.Vector3(99, 99, 0) }, uMouseOn: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, blending: THREE.NormalBlending,
    vertexShader: /* glsl */ `
      uniform float uTime, uT, uSize, uDpr, uMouseOn, uFade; uniform vec4 uFrom, uTo; uniform vec3 uMouse;
      attribute vec3 aP0, aP1, aP2, aP3; attribute vec4 aR;
      varying float vMix; varying float vGlow; varying float vTw;
      vec3 pick(vec4 w) { return aP0 * w.x + aP1 * w.y + aP2 * w.z + aP3 * w.w; }
      void main() {
        vec3 a = pick(uFrom), b = pick(uTo);
        float d = aR.x * .45;
        float e = smoothstep(d, d + .55, uT);
        vec3 p = mix(a, b, e);
        float fly = sin(e * 3.14159) + (1. - uFade) * 1.4;
        float ang = aR.w * 6.2831 + uTime * .7;
        p += vec3(cos(ang), sin(ang * 1.3), sin(ang)) * fly * (.5 + aR.y * 1.1);
        p += vec3(sin(uTime * 1.2 + aR.w * 40.), cos(uTime * 1.1 + aR.z * 30.), sin(uTime * .9 + aR.x * 20.)) * .02;
        vec4 wp = modelMatrix * vec4(p, 1.);
        vec2 dm = wp.xy - uMouse.xy; float dist = length(dm);
        float push = uMouseOn * smoothstep(1.4, 0., dist);
        wp.xy += normalize(dm + 1e-4) * push * .6; wp.z += push * .8;
        vec4 mv = viewMatrix * wp;
        gl_Position = projectionMatrix * mv;
        float spark = step(.965, aR.z);
        float sz = uSize * (.5 + aR.y * .9 + spark * 1.4) * (1. + min(fly, 1.) * .7 + push * 1.3);
        gl_PointSize = sz * uDpr * (10. / -mv.z);
        vMix = aR.z; vGlow = min(fly, 1.) * .6 + push; vTw = .55 + .45 * sin(uTime * 3. + aR.w * 50.);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uFade;
      varying float vMix; varying float vGlow; varying float vTw;
      void main() {
        vec2 c = gl_PointCoord - .5; float r = length(c);
        float a = smoothstep(.5, 0., r); a *= a * uFade;
        // Drawn on the light page (normal blending): deep teal to brand teal, with a few copper sparks that twinkle.
        vec3 deep = vec3(.024, .239, .251), brand = vec3(.039, .439, .459), mid = vec3(.047, .588, .612), spark = vec3(.788, .506, .227);
        vec3 col = mix(deep, brand, smoothstep(0., .55, vMix));
        col = mix(col, mid, smoothstep(.6, .92, vMix));
        col = mix(col, spark, step(.965, vMix) * vTw);
        col = mix(col, mid, min(vGlow, 1.) * .35);
        gl_FragColor = vec4(col, a * .85);
      }`,
  });
  const points = new THREE.Points(geo, material); points.frustumCulled = false; rig.add(points);

  const nebulaMat = new THREE.MeshBasicMaterial({ map: glowTexture("rgba(12,150,156,.16)", "rgba(12,150,156,0)"), transparent: true, opacity: 0, depthWrite: false, blending: THREE.NormalBlending });
  const nebula = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), nebulaMat); nebula.position.z = -3; rig.add(nebula);
  const dust = motes(coarse ? 160 : 360, 3.4, 3, 0x46B0B5, 0.03, THREE.NormalBlending); rig.add(dust);

  const oneHot = (v, i) => v.set(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0, i === 3 ? 1 : 0);
  let to = 0, mt = 0, morphing = false, hold = 0, fade = 0;
  const begin = (i) => { to = i; oneHot(U.uTo.value, i); mt = 0; morphing = true; };

  // The pointer anywhere over the hero section pushes the points (mapped onto the plane they sit on).
  let inside = false, px = 0, py = 0;
  const onMove = (event) => { const b = host.getBoundingClientRect(); px = ((event.clientX - b.left) / b.width) * 2 - 1; py = ((event.clientY - b.top) / b.height) * 2 - 1; inside = true; };
  const onLeave = () => { inside = false; };
  pointerArea.addEventListener("pointermove", onMove, { passive: true });
  pointerArea.addEventListener("pointerleave", onLeave);
  const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), hit = new THREE.Vector3(), ndc = new THREE.Vector2();

  // The canvas is larger than the space the shapes fill (HeroParticles.tsx gives it room to fly), hence / 1.36.
  stage.resize = (w, h) => {
    camera.aspect = w / h; camera.updateProjectionMatrix();
    const [vw, vh] = visibleSize(camera, 10);
    rig.scale.setScalar(Math.min(vw, vh) / 1.36 / 6.2);
    U.uDpr.value = renderer.getPixelRatio();
  };
  stage.onTier = (tier) => { geo.setDrawRange(0, Math.floor(N * tier.amount)); U.uDpr.value = renderer.getPixelRatio(); };
  stage.onTier(stage.tierInfo());

  let ry = 0, rx = 0;
  stage.frame = (dt, t) => {
    U.uTime.value = t;
    fade = Math.min(1, fade + dt / FADE_IN); U.uFade.value = reduce ? 1 : 1 - Math.pow(1 - fade, 3);
    nebulaMat.opacity = 0.3 * U.uFade.value;
    if (morphing) {
      mt += dt / MORPH;
      if (mt >= 1) { morphing = false; oneHot(U.uFrom.value, to); mt = 0; hold = 0; }
      U.uT.value = mt;
    } else {
      hold += dt;
      if (!reduce && fade >= 1 && hold > HOLD) begin((to + 1) % 4);
    }
    if (inside) {
      ndc.set(px, -py); ray.setFromCamera(ndc, camera);
      if (ray.ray.intersectPlane(plane, hit)) U.uMouse.value.copy(hit);
    }
    U.uMouseOn.value += ((inside ? 1 : 0) - U.uMouseOn.value) * Math.min(1, dt * 5);
    const k = Math.min(1, dt * 2.5), sway = reduce ? 0 : Math.sin(t * 0.3) * 0.28;
    ry += (sway + (inside ? px * 0.3 : 0) - ry) * k;
    rx += ((inside ? py * 0.14 : 0) - rx) * k;
    rig.rotation.set(rx, ry, 0);
    dust.rotation.y = t * 0.02;
    renderer.render(scene, camera);
  };

  // Compile the shaders before the first visible frame, off the main thread where the browser supports it.
  stage.resize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight));
  const destroy = () => {
    pointerArea.removeEventListener("pointermove", onMove);
    pointerArea.removeEventListener("pointerleave", onLeave);
    disposeTree(scene);
    stage.destroy();
  };
  try { await renderer.compileAsync(scene, camera); } catch { renderer.compile(scene, camera); }
  if (signal?.aborted) { destroy(); check(); }
  stage.begin();
  return { destroy };
}
