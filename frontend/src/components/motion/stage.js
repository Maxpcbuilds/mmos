// Shared pieces for the app's 3D moments: the landing hero (hero.js), the plan card (plan-card.js) and the
// "payment received" scene (paid.js). This file and three.js load only together with one of those scenes, never with
// a page itself: each React wrapper next to this file imports its scene on demand.
//
// How the scenes stay smooth on budget phones:
// - Each scene draws only while it is on screen and the tab is visible.
// - A quality ladder (Ultra → High → Balanced → Saver) lowers resolution, then detail, when frames run slow.
// - Every scene owns its canvas and frees its GPU memory when it closes, so moving between pages leaks nothing.
import * as THREE from "three";

export const coarsePointer = () => window.matchMedia?.("(pointer: coarse)").matches ?? false;

/** Resolution and amount of detail per quality rung. Phones start one rung down. */
export function qualityTiers() {
  const dpr = window.devicePixelRatio || 1;
  return [
    { name: "Ultra", dpr: Math.min(dpr, 2), amount: 1 },
    { name: "High", dpr: Math.min(dpr, 1.5), amount: 1 },
    { name: "Balanced", dpr: Math.min(dpr, 1), amount: 0.75 },
    { name: "Saver", dpr: Math.min(dpr, 0.8), amount: 0.5 },
  ];
}

export const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const easeOut = (x) => 1 - Math.pow(1 - x, 3);
export const easeIn = (x) => x * x * x;
export const easeOutBack = (x) => { const c = 1.6; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };

/** A small seeded random generator, so every visit draws the same shapes. */
export function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lets the browser paint and handle input between setup steps, so building a scene never freezes the page. */
export const yieldToMain = () => new Promise((resolve) => {
  const scheduler = /** @type {{ yield?: () => Promise<void> }} */ (globalThis).scheduler;
  if (scheduler?.yield) scheduler.yield().then(resolve, resolve);
  else setTimeout(resolve, 0);
});

/** Waits for the app's fonts (for text drawn onto textures), but never longer than `ms`. */
export function fontsReady(fonts, ms = 2500) {
  if (!document.fonts?.load) return Promise.resolve();
  return Promise.race([
    Promise.all(fonts.map((f) => document.fonts.load(f))).catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);
}

// The app's own font stacks (index.css), so Tamil, Malayalam and Hindi text on a texture finds a system font too.
const SCRIPTS = '"Noto Sans Tamil Variable", "Noto Sans Malayalam Variable", "Noto Sans Devanagari Variable", "Nirmala UI"';
export const FONT_HEAD = `"Noto Sans Variable", ${SCRIPTS}, "Segoe UI", sans-serif`;
export const FONT_BODY = FONT_HEAD;
// Numbers and references: Noto Sans digits are already the same width, so no separate monospace face is needed.
export const FONT_MONO = FONT_HEAD;
export const APP_FONTS = ['600 40px "Noto Sans Variable"', '500 30px "Noto Sans Variable"', '700 30px "Noto Sans Variable"'];

/** Sets `font` at `size`, shrinking it until `text` fits `maxWidth`. Long names and translations never spill. */
export function fitFont(g, text, weight, size, family, maxWidth, min = size * 0.55) {
  let s = size;
  g.font = `${weight} ${s}px ${family}`;
  while (s > min && g.measureText(text).width > maxWidth) { s -= 2; g.font = `${weight} ${s}px ${family}`; }
  return s;
}

export function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

/** The MAXIMUMOS mark (BrandMark's 40×40 drawing), scaled into a size × size box at x, y. */
export function drawMark(g, x, y, size) {
  const k = size / 34, X = (v) => x + (v - 3) * k, Y = (v) => y + (v - 3) * k;
  g.lineWidth = 5.6 * k; g.lineJoin = "round"; g.lineCap = "butt";
  g.beginPath(); g.moveTo(X(6.15), Y(35.64)); g.lineTo(X(6.15), Y(21.64)); g.lineTo(X(17.15), Y(31.64)); g.lineTo(X(28.15), Y(15.64)); g.lineTo(X(28.15), Y(35.64)); g.stroke();
  g.beginPath(); g.arc(X(34.25), Y(6.77), 2.4 * k, 0, Math.PI * 2); g.fill();
}

export function glowTexture(inner = "rgba(12,150,156,1)", outer = "rgba(12,150,156,0)") {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d");
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, inner); r.addColorStop(1, outer);
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Soft points of light drifting in a ball of radius `radius` around the subject. Additive (glowing) on dark stages;
 *  pass THREE.NormalBlending for a light page, where added light would vanish into the white. */
export function motes(count, radius, seed, color = 0x6BEBC1, size = 0.035, blending = THREE.AdditiveBlending) {
  const R = rng(seed), p = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const u = R() * 2 - 1, a = R() * Math.PI * 2, r = radius * Math.cbrt(R()), s = Math.sqrt(1 - u * u);
    p[i * 3] = Math.cos(a) * s * r * 1.5; p[i * 3 + 1] = u * r * 0.8; p[i * 3 + 2] = Math.sin(a) * s * r - 1;
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(p, 3));
  return new THREE.Points(geo, new THREE.PointsMaterial({
    color, size, map: glowTexture("rgba(255,255,255,1)", "rgba(255,255,255,0)"), transparent: true, opacity: 0.5,
    depthWrite: false, blending,
  }));
}

/** Width and height (world units) the camera sees at `distance`. */
export function visibleSize(camera, distance) {
  const h = 2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  return [h * camera.aspect, h];
}

/** Frees every geometry, material and texture under `root`. */
export function disposeTree(root) {
  root.traverse((o) => {
    o.geometry?.dispose?.();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v && v.isTexture) v.dispose();
      if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u.value && u.value.isTexture) u.value.dispose();
      m.dispose();
    }
  });
}

/**
 * One renderer on its own canvas inside `host`. Throws when the browser can't start WebGL, so callers can show
 * their plain fallback. Set `stage.frame(dt, t)` to draw, `stage.resize(w, h)` to lay out and `stage.onTier(tier)` to
 * shed detail. The current frame rate and rung are written to host.dataset (fps, tier) for tests.
 */
export function makeStage({ host, alpha = false, clear = 0x0B0D0D, antialias = true, onLost }) {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
  const renderer = new THREE.WebGLRenderer({ canvas, antialias, alpha, powerPreference: "high-performance" });
  renderer.setClearColor(clear, alpha ? 0 : 1);
  host.prepend(canvas);

  const tiers = qualityTiers();
  const stage = { renderer, canvas, w: 1, h: 1, tier: coarsePointer() ? 1 : 0, frame: null, resize: null, onTier: null };
  stage.tierInfo = () => tiers[stage.tier];

  let raf = 0, last = 0, time = 0, windowStart = 0, frames = 0, slow = 0, warm = 0, running = false, inView = false, alive = true;
  function size() {
    if (!alive) return;
    stage.w = Math.max(1, host.clientWidth); stage.h = Math.max(1, host.clientHeight);
    renderer.setPixelRatio(tiers[stage.tier].dpr); renderer.setSize(stage.w, stage.h, false);
    stage.resize?.(stage.w, stage.h);
    if (!running) stage.drawNow();
  }
  stage.size = size;

  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60; last = now; time += dt;
    stage.frame?.(dt, time);
    frames++;
    if (now - windowStart >= 1000) {
      const fps = (frames * 1000) / (now - windowStart); frames = 0; windowStart = now;
      if (warm++ > 0) {
        slow = fps < 48 ? slow + 1 : 0;
        if (slow >= 2 && stage.tier < tiers.length - 1) { stage.tier++; slow = 0; size(); stage.onTier?.(tiers[stage.tier]); }
      }
      host.dataset.fps = String(Math.round(fps)); host.dataset.tier = tiers[stage.tier].name;
    }
  }
  const start = () => { if (running || !alive) return; running = true; last = 0; frames = 0; warm = 0; windowStart = performance.now(); raf = requestAnimationFrame(loop); };
  const stop = () => { running = false; cancelAnimationFrame(raf); };
  const check = () => (inView && !document.hidden ? start() : stop());
  stage.drawNow = () => { if (alive) stage.frame?.(0, time); };

  const resizeObserver = new ResizeObserver(size);
  const viewObserver = new IntersectionObserver((entries) => { inView = entries[0].isIntersecting; check(); }, { threshold: 0.01 });
  const lost = (event) => { event.preventDefault(); stop(); alive = false; onLost?.(); };
  canvas.addEventListener("webglcontextlost", lost);
  document.addEventListener("visibilitychange", check);

  /** Call once the scene is built: lays out, draws the first frame and starts drawing while on screen. */
  stage.begin = () => { resizeObserver.observe(host); viewObserver.observe(host); size(); };
  stage.destroy = () => {
    stop(); alive = false;
    resizeObserver.disconnect(); viewObserver.disconnect();
    document.removeEventListener("visibilitychange", check);
    canvas.removeEventListener("webglcontextlost", lost);
    renderer.dispose(); renderer.forceContextLoss();
    canvas.remove();
    delete host.dataset.fps; delete host.dataset.tier;
  };
  return stage;
}
