// The moment a payment is recorded: the invoice turns over to its "payment received" side and one mint-metal rupee
// sign rises and spins into place. Plays once, by itself, in about two seconds.
// Loaded only when someone opens "Record payment" or confirms a customer's payment (PaidCelebration.tsx).
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  APP_FONTS, FONT_BODY, FONT_HEAD, FONT_MONO, clamp01, disposeTree, easeOut, easeOutBack, fitFont, fontsReady,
  glowTexture, makeStage, motes, roundRect, visibleSize, yieldToMain,
} from "./stage.js";

const TW = 768, TH = 1000, PAD = 56;

/** The rupee sign as one closed outline, so it extrudes into a single clean solid. */
function rupeeShape() {
  const s = new THREE.Shape(), cx = 0.04, cy = 0.46, RO = 0.54, RI = 0.36;
  const ang = (r, y) => Math.asin((y - cy) / r);
  const arc = (r, a0, a1, n) => { for (let i = 1; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; s.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } };
  s.moveTo(-0.6, 1); s.lineTo(0.6, 1); s.lineTo(0.6, 0.82);                          // top bar
  s.lineTo(cx + Math.cos(ang(RO, 0.82)) * RO, 0.82);
  arc(RO, ang(RO, 0.82), ang(RO, 0.64), 10);                                          // bowl, outside, between the bars
  s.lineTo(0.6, 0.64); s.lineTo(0.6, 0.46);                                           // middle bar, right end
  s.lineTo(cx + RO, 0.46);
  arc(RO, 0, -Math.PI / 2, 28);                                                       // bowl, outside, lower half
  s.lineTo(-0.34, -0.08); s.lineTo(0.56, -1); s.lineTo(0.3, -1); s.lineTo(-0.6, -0.08); // the leg
  s.lineTo(-0.6, 0.1); s.lineTo(cx, 0.1);                                             // tail
  arc(RI, -Math.PI / 2, 0, 22);                                                       // bowl, inside, lower half
  s.lineTo(-0.6, 0.46); s.lineTo(-0.6, 0.64);                                         // middle bar, left end
  s.lineTo(cx + Math.cos(ang(RI, 0.64)) * RI, 0.64);
  arc(RI, ang(RI, 0.64), Math.PI / 2, 14);                                            // bowl, inside, between the bars
  s.lineTo(-0.6, 0.82); s.closePath();
  return s;
}

function paintInvoice(g, f) {
  g.fillStyle = "#F7F8F6"; roundRect(g, 0, 0, TW, TH, 40); g.fill();
  g.textAlign = "right"; g.fillStyle = "#3D4845"; g.font = `500 24px ${FONT_MONO}`; g.fillText(f.number, TW - PAD, 100);
  const numberWidth = g.measureText(f.number).width;
  g.textAlign = "left"; g.fillStyle = "#0A1411"; fitFont(g, f.business, 600, 40, FONT_HEAD, TW - 2 * PAD - numberWidth - 32, 24); g.fillText(f.business, PAD, 104);
  if (f.gstin) { g.fillStyle = "#55625E"; g.font = `500 22px ${FONT_BODY}`; g.fillText(`GSTIN ${f.gstin}`, PAD, 142); }
  if (f.due) {
    g.font = `600 22px ${FONT_BODY}`; const w = g.measureText(f.due).width + 34;
    g.fillStyle = "#FCEFD3"; roundRect(g, TW - PAD - w, 120, w, 42, 21); g.fill();
    g.fillStyle = "#8A5A00"; g.textAlign = "center"; g.fillText(f.due, TW - PAD - w / 2, 149); g.textAlign = "left";
  }
  g.fillStyle = "#55625E"; g.font = `500 22px ${FONT_BODY}`; g.fillText("Bill to", PAD, 226);
  g.fillStyle = "#0A1411"; fitFont(g, f.customer, 600, 30, FONT_BODY, TW - 2 * PAD, 20); g.fillText(f.customer, PAD, 266);
  let y = 352;
  const amountCol = (text, size) => { g.textAlign = "right"; g.font = `500 ${size}px ${FONT_MONO}`; g.fillText(text, TW - PAD, y); g.textAlign = "left"; return g.measureText(text).width; };
  f.lines.forEach(({ text, amount }) => {
    g.fillStyle = "#0A1411"; const w = amountCol(amount, 25);
    fitFont(g, text, 500, 25, FONT_BODY, TW - 2 * PAD - w - 24, 16); g.fillText(text, PAD, y);
    g.fillStyle = "#E3E7E4"; g.fillRect(PAD, y + 24, TW - 2 * PAD, 2); y += 68;
  });
  f.taxes.forEach(({ text, amount }) => {
    g.fillStyle = "#55625E"; amountCol(amount, 23); g.font = `500 23px ${FONT_BODY}`; g.fillText(text, PAD, y); y += 44;
  });
  g.fillStyle = "#0A1411"; g.fillRect(PAD, y - 8, TW - 2 * PAD, 3); y += 50;
  g.font = `600 34px ${FONT_HEAD}`; g.fillText("Total", PAD, y);
  g.textAlign = "right"; g.font = `600 38px ${FONT_HEAD}`; g.fillText(f.total, TW - PAD, y); g.textAlign = "left";
  g.fillStyle = "#66736F"; g.font = `500 22px ${FONT_BODY}`; g.fillText("Pay by UPI or bank transfer", PAD, TH - 64);
}

function paintPaid(g, f) {
  const bg = g.createRadialGradient(TW / 2, 300, 20, TW / 2, 420, 700); bg.addColorStop(0, "#0A7075"); bg.addColorStop(1, "#063D40");
  g.fillStyle = bg; roundRect(g, 0, 0, TW, TH, 40); g.fill();
  g.strokeStyle = "rgba(133,203,206,.5)"; g.lineWidth = 3; roundRect(g, 2, 2, TW - 4, TH - 4, 38); g.stroke();
  const glow = g.createRadialGradient(TW / 2, 300, 0, TW / 2, 300, 230); glow.addColorStop(0, "rgba(181,224,225,.28)"); glow.addColorStop(1, "rgba(181,224,225,0)");
  g.fillStyle = glow; g.fillRect(0, 60, TW, 480);
  g.textAlign = "center";
  g.fillStyle = "#DAF0F0"; g.font = `600 24px ${FONT_BODY}`;
  if ("letterSpacing" in g) g.letterSpacing = "4px";
  g.fillText(f.headline, TW / 2, 560);
  if ("letterSpacing" in g) g.letterSpacing = "0px";
  g.fillStyle = "#F2F6F4"; fitFont(g, f.amount, 600, 76, FONT_HEAD, TW - 2 * PAD, 40); g.fillText(f.amount, TW / 2, 648);
  g.fillStyle = "#DAF0F0"; fitFont(g, f.meta, 500, 30, FONT_BODY, TW - 2 * PAD, 18); g.fillText(f.meta, TW / 2, 706);
  g.fillStyle = "#B5E0E1"; fitFont(g, f.ref, 500, 26, FONT_MONO, TW - 2 * PAD, 16); g.fillText(f.ref, TW / 2, 760);
  if (f.balance) {
    g.font = `600 24px ${FONT_BODY}`; const w = g.measureText(f.balance).width + 40;
    g.fillStyle = "rgba(242,184,75,.16)"; roundRect(g, (TW - w) / 2, 800, w, 46, 23); g.fill();
    g.fillStyle = "#F2C46B"; g.fillText(f.balance, TW / 2, 831);
  }
  g.textAlign = "left";
}

export async function createPaid({ host, face, reduce = false, signal }) {
  const check = () => { if (signal?.aborted) throw new DOMException("Closed before the scene was ready", "AbortError"); };
  await fontsReady(APP_FONTS);
  check();
  const stage = makeStage({ host, clear: 0xF1F6F6 });
  const { renderer } = stage;
  const scene = new THREE.Scene();
  const CZ = 8.5, camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100); camera.position.set(0, 0.1, CZ);
  const group = new THREE.Group(); scene.add(group);
  const CW = 2.4, CH = 3.125;

  const texture = (paint) => {
    const c = document.createElement("canvas"); c.width = TW; c.height = TH; paint(c.getContext("2d"), face);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return t;
  };
  const front = texture(paintInvoice);
  await yieldToMain(); check();
  const back = texture(paintPaid);
  const card = new THREE.Group(); group.add(card);
  const plane = new THREE.PlaneGeometry(CW, CH);
  card.add(new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ map: front, transparent: true })));
  const backMesh = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ map: back, transparent: true })); backMesh.rotation.y = Math.PI; card.add(backMesh);
  // Light stage: tints and rings are drawn normally (added light would vanish on the pale background).
  const haloMat = new THREE.MeshBasicMaterial({ map: glowTexture("rgba(12,150,156,.35)", "rgba(12,150,156,0)"), transparent: true, opacity: 0.18, depthWrite: false, blending: THREE.NormalBlending });
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), haloMat); halo.position.z = -1.2; group.add(halo);

  // The one rupee: mint metal with a clear coat, lit by a soft studio reflection.
  const RY = 0.62, RZ = 0.6, RS = 0.5;
  const flashMat = new THREE.MeshBasicMaterial({ map: glowTexture("rgba(181,224,225,1)", "rgba(12,150,156,0)"), transparent: true, opacity: 0, depthWrite: false, blending: THREE.NormalBlending });
  const flash = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), flashMat); flash.position.set(0, RY, 0.2); group.add(flash);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x0C969C, transparent: true, opacity: 0, depthWrite: false, blending: THREE.NormalBlending, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.96, 1, 96), ringMat); ring.position.set(0, RY, 0.35); group.add(ring);
  const dust = motes(stage.tier ? 80 : 160, 3.2, 9, 0x46B0B5, 0.03, THREE.NormalBlending); group.add(dust);
  await yieldToMain(); check();
  const rupeeGeo = new THREE.ExtrudeGeometry(rupeeShape(), { depth: 0.22, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.03, bevelSegments: 5 });
  rupeeGeo.center();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment(renderer);
  const env = pmrem.fromScene(room, 0.04).texture; pmrem.dispose(); disposeTree(room);
  const rupee = new THREE.Mesh(rupeeGeo, new THREE.MeshPhysicalMaterial({ color: 0x0C969C, metalness: 0.6, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.08, envMap: env, envMapIntensity: 1.15 }));
  rupee.position.set(0, RY, RZ); rupee.scale.setScalar(0.001); group.add(rupee);
  const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(2, 3, 5); scene.add(key);
  const rim = new THREE.PointLight(0x85CBCE, 12, 8); rim.position.set(-2.2, 1.6, 2); scene.add(rim);

  stage.resize = (w, h) => {
    camera.aspect = w / h; camera.updateProjectionMatrix();
    const [vw, vh] = visibleSize(camera, CZ);
    group.scale.setScalar(Math.min(1, (vw * 0.72) / CW, (vh * 0.8) / CH));
  };

  // Timeline: the invoice shows for a moment, turns over (1.05 s), and the rupee rises in front of it and settles.
  let clock = reduce ? 10 : -0.6;
  stage.frame = (dt, t) => {
    clock += dt;
    const flip = clamp01(clock / 1.05);
    card.rotation.y = Math.PI * easeOutBack(flip);
    card.position.z = Math.sin(flip * Math.PI) * 0.5;
    const r = clock - 0.3, k = clamp01(r / 1.35);
    rupee.visible = r > 0;
    if (r <= 1.35) {
      rupee.scale.setScalar(Math.max(0.001, RS * easeOutBack(k)));
      rupee.rotation.y = -(1 - easeOut(k)) * Math.PI * 3;
      rupee.position.y = RY - (1 - easeOut(k)) * 0.5;
    } else {
      const idle = r - 1.35;
      rupee.scale.setScalar(RS);
      rupee.rotation.y = reduce ? 0.35 : Math.sin(idle * 0.9) * 0.45;
      rupee.position.y = RY + (reduce ? 0 : Math.sin(idle * 1.6) * 0.04);
    }
    flashMat.opacity = r > 0 ? Math.max(0, 1 - r * 1.5) * 0.75 : 0;
    const ringK = r / 1.1, ringOn = r > 0 && ringK < 1;
    ringMat.opacity = ringOn ? (1 - ringK) * 0.6 : 0; ring.scale.setScalar(ringOn ? 0.6 + easeOut(ringK) * 2.4 : 0.01);
    if (!reduce) { group.rotation.x = Math.sin(t * 0.8) * 0.035; group.rotation.y = Math.sin(t * 0.5) * 0.08; }
    haloMat.opacity = 0.14 + (flip > 0.5 ? 0.14 : 0) + 0.04 * Math.sin(t * 1.4);
    rim.intensity = 12 + (r > 1.35 ? Math.sin(t * 2) * 3 : 0);
    dust.rotation.y = t * 0.03;
    renderer.render(scene, camera);
  };

  const destroy = () => { disposeTree(scene); env.dispose(); stage.destroy(); };
  stage.resize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight));
  // Warm the rupee's shader with the rupee in view, so the first rise never stutters.
  rupee.visible = true;
  try { await renderer.compileAsync(scene, camera); } catch { renderer.compile(scene, camera); }
  rupee.visible = false;
  if (signal?.aborted) { destroy(); check(); }
  stage.begin();

  return {
    replay() { clock = reduce ? 10 : -0.6; card.rotation.y = 0; stage.drawNow(); },
    destroy,
  };
}

