// Artwork for the tour film: every screen, sign and chip is painted here on a 2D canvas, then shown in 3D by
// engine.js. Plain canvas code with no three.js, so it stays easy to read and to change.
// All people, businesses and figures are fictional sample data, consistent across the film.
//
// Each painter draws in fixed "logical" pixels (most cards are 1000 wide) and takes a `scale`, so phones get
// smaller textures without any layout changes.

export const TAU = Math.PI * 2;
const INDIC = '"Noto Sans Tamil", "Noto Sans Malayalam", "Noto Sans Devanagari", "Nirmala UI"';
export const FD = `"Outfit Variable", Outfit, ${INDIC}, "Segoe UI", system-ui, sans-serif`;
export const FB = `"Plus Jakarta Sans Variable", "Plus Jakarta Sans", ${INDIC}, "Segoe UI", system-ui, sans-serif`;
export const FM = '"JetBrains Mono Variable", "JetBrains Mono", Consolas, ui-monospace, monospace';
export const FONT_FACES = ['600 40px "Outfit Variable"', '700 40px "Outfit Variable"', '500 28px "Plus Jakarta Sans Variable"', '600 28px "Plus Jakarta Sans Variable"', '700 28px "Plus Jakarta Sans Variable"', '500 24px "JetBrains Mono Variable"'];

// Secondary text is a little lighter than the app's own greys: on a moving, glowing street it needs more contrast.
export const INK = "#F4F7F6", INK2 = "#C4CDCA", INK3 = "#96A29F";
export const MINT = "#3DDBAA", MINT_SOFT = "#A2F5D7", MINT_300 = "#6BEBC1", CANVAS = "#0D0F0F";
const PAPER = "#F7F8F6", P_INK = "#0A1411", P_INK2 = "#3D4846", P_INK3 = "#6B7673", P_MINT = "#108064";
const AMBER = "#E8B04A", CORAL = "#E0704E";

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let r = s;
    r = Math.imul(r ^ (r >>> 15), r | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- drawing kit
export function mk(w, h, scale = 1) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  // A CPU-backed canvas: painting doesn't compete with the 3D for the GPU, and uploading it is a plain copy.
  const x = c.getContext("2d", { willReadFrequently: true });
  x.scale(c.width / w, c.height / h);
  return { c, x };
}
// Small print is set larger than its nominal size: a card is seen at about 40% of its painted width, where
// 20 px labels would end up around 8 px. Sizes from 26 up are unchanged.
export const fontSize = (s) => (s < 26 ? s + (26 - s) * 0.5 : s);
function setFont(x, w, s, f) { x.font = `${w} ${fontSize(s)}px ${f}`; }
export function txt(x, s, px, py, o = {}) {
  setFont(x, o.w ?? 500, o.s ?? 28, o.f ?? FB);
  if ("letterSpacing" in x) x.letterSpacing = `${o.t ?? 0}px`;
  x.fillStyle = o.c ?? INK;
  x.textAlign = o.a ?? "left";
  x.textBaseline = o.b ?? "alphabetic";
  x.fillText(s, px, py);
  const width = x.measureText(s).width;
  if ("letterSpacing" in x) x.letterSpacing = "0px";
  return width;
}
function wrap(x, s, maxW, o = {}) {
  setFont(x, o.w ?? 500, o.s ?? 28, o.f ?? FB);
  const out = [];
  let line = "";
  for (const word of s.split(" ")) {
    const test = line ? `${line} ${word}` : word;
    if (line && x.measureText(test).width > maxW) { out.push(line); line = word; } else line = test;
  }
  if (line) out.push(line);
  return out;
}
function para(x, s, px, py, maxW, lh, o = {}) {
  const lines = wrap(x, s, maxW, o);
  lines.forEach((l, i) => txt(x, l, px, py + i * lh, o));
  return py + lines.length * lh;
}
function pill(x, s, px, py, o) {
  setFont(x, o.w ?? 600, o.s ?? 24, o.f ?? FB);
  if ("letterSpacing" in x) x.letterSpacing = "0px";
  const pad = o.pad ?? 18, h = o.h ?? 44, w = x.measureText(s).width + pad * 2, left = o.a === "right" ? px - w : px;
  x.beginPath(); x.roundRect(left, py, w, h, h / 2);
  if (o.bg) { x.fillStyle = o.bg; x.fill(); }
  if (o.stroke) { x.strokeStyle = o.stroke; x.lineWidth = 2; x.stroke(); }
  x.fillStyle = o.fg; x.textAlign = "left"; x.textBaseline = "middle";
  x.fillText(s, left + pad, py + h / 2 + 1);
  return w;
}
const mintPill = (x, s, px, py, o = {}) => pill(x, s, px, py, { bg: "rgba(61,219,170,0.16)", fg: MINT_300, s: 21, h: 40, pad: 15, ...o });
const outlinePill = (x, s, px, py, o = {}) => pill(x, s, px, py, { bg: "rgba(255,255,255,0.04)", fg: INK, stroke: "rgba(255,255,255,0.16)", s: 22, h: 48, ...o });
const solidPill = (x, s, px, py, o = {}) => pill(x, s, px, py, { bg: MINT, fg: CANVAS, s: 22, h: 48, ...o });
function rule(x, x0, x1, y, color = "rgba(255,255,255,0.08)") { x.fillStyle = color; x.fillRect(x0, y, x1 - x0, 2); }
export function mark(x, px, py, size, stroke = MINT, dot = MINT_SOFT) {
  x.save(); x.translate(px, py); x.scale(size / 40, size / 40);
  x.beginPath(); x.moveTo(6.15, 35.64); x.lineTo(6.15, 21.64); x.lineTo(17.15, 31.64); x.lineTo(28.15, 15.64); x.lineTo(28.15, 35.64);
  x.strokeStyle = stroke; x.lineWidth = 5.6; x.lineJoin = "round"; x.lineCap = "butt"; x.stroke();
  x.beginPath(); x.arc(34.25, 6.77, 2.4, 0, TAU); x.fillStyle = dot; x.fill();
  x.restore();
}
function cardBody(x, w, h, r = 44, paper = false) {
  x.save(); x.beginPath(); x.roundRect(0, 0, w, h, r); x.clip();
  if (paper) { x.fillStyle = PAPER; x.fillRect(0, 0, w, h); }
  else {
    // Glass: a see-through tint. The film puts a blurred view of the street behind it (engine.js, PANEL_FS).
    const g = x.createLinearGradient(0, 0, w * 0.45, h); g.addColorStop(0, "rgba(30,38,37,0.62)"); g.addColorStop(1, "rgba(12,15,15,0.72)");
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    const s = x.createLinearGradient(0, 0, 0, h * 0.4); s.addColorStop(0, "rgba(255,255,255,0.07)"); s.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = s; x.fillRect(0, 0, w, h);
  }
  x.restore();
  x.beginPath(); x.roundRect(1.5, 1.5, w - 3, h - 3, r - 1);
  x.strokeStyle = paper ? "rgba(10,20,17,0.12)" : "rgba(255,255,255,0.12)"; x.lineWidth = 3; x.stroke();
}
function well(x, px, py, w, h, r = 24, fill = "rgba(255,255,255,0.05)") { x.beginPath(); x.roundRect(px, py, w, h, r); x.fillStyle = fill; x.fill(); }
function ticks(x, px, py, color) {
  x.strokeStyle = color; x.lineWidth = 3; x.lineCap = "round"; x.lineJoin = "round";
  for (const dx of [0, 9]) { x.beginPath(); x.moveTo(px + dx, py - 6); x.lineTo(px + dx + 6, py); x.lineTo(px + dx + 16, py - 12); x.stroke(); }
}
function check(x, cx, cy, size, color = MINT) {
  x.beginPath(); x.arc(cx, cy, size, 0, TAU); x.fillStyle = "rgba(61,219,170,0.16)"; x.fill();
  x.strokeStyle = color; x.lineWidth = size * 0.26; x.lineCap = "round"; x.lineJoin = "round";
  x.beginPath(); x.moveTo(cx - size * 0.42, cy + size * 0.02); x.lineTo(cx - size * 0.1, cy + size * 0.34); x.lineTo(cx + size * 0.46, cy - size * 0.3); x.stroke();
}
function badge(x, cx, cy, r, label, o = {}) {
  x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.fillStyle = o.bg ?? "rgba(61,219,170,0.16)"; x.fill();
  txt(x, label, cx, cy + r * 0.36, { f: o.f ?? FD, w: 700, s: o.s ?? r * 1.0, c: o.fg ?? MINT_300, a: "center" });
}
function head(x, W, { icon, title, sub, right, rightPill, iconFont }) {
  if (icon === "mark") { x.beginPath(); x.arc(92, 74, 36, 0, TAU); x.fillStyle = "rgba(61,219,170,0.14)"; x.fill(); mark(x, 72, 54, 40); }
  else badge(x, 92, 74, 36, icon, { f: iconFont, s: 34 });
  txt(x, title, 146, 70, { w: 600, s: 30 });
  if (sub) txt(x, sub, 146, 106, { s: 22, c: INK3 });
  if (rightPill) mintPill(x, rightPill, W - 56, 50, { a: "right" });
  else if (right) txt(x, right, W - 56, 72, { s: 22, c: INK3, a: "right" });
}
function qr(x, px, py, size, seed) {
  const n = 29, m = size / n, r = rng(seed);
  const finder = (i, j) => (i < 7 && j < 7) || (i >= n - 7 && j < 7) || (i < 7 && j >= n - 7);
  x.fillStyle = CANVAS;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (finder(i, j) || (i >= 11 && i <= 17 && j >= 11 && j <= 17)) continue;
    if ((i === 7 || j === 7 || i === n - 8 || j === n - 8) && (i < 8 || j < 8 || i > n - 9 || j > n - 9)) continue;
    if (r() < 0.5) x.fillRect(px + i * m, py + j * m, m + 0.4, m + 0.4);
  }
  for (const [i, j] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    x.fillStyle = CANVAS; x.fillRect(px + i * m, py + j * m, 7 * m, 7 * m);
    x.fillStyle = "#F4F7F6"; x.fillRect(px + (i + 1) * m, py + (j + 1) * m, 5 * m, 5 * m);
    x.fillStyle = CANVAS; x.fillRect(px + (i + 2) * m, py + (j + 2) * m, 3 * m, 3 * m);
  }
  x.beginPath(); x.roundRect(px + 11.4 * m, py + 11.4 * m, 6.2 * m, 6.2 * m, m * 1.4); x.fillStyle = CANVAS; x.fill();
  mark(x, px + 11.9 * m, py + 11.9 * m, 5.2 * m);
}

// ---------------------------------------------------------------- chapter cards
function lead(s) {
  const W = 1000, H = 600, { c, x } = mk(W, H, s); cardBody(x, W, H);
  const pw = mintPill(x, "New lead", 56, 46, { h: 44, s: 22 });
  txt(x, "via Instagram", 56 + pw + 16, 76, { s: 22, c: INK3 });
  txt(x, "Customers", W - 56, 76, { s: 22, c: INK3, a: "right" });
  x.beginPath(); x.arc(110, 196, 52, 0, TAU); x.fillStyle = "#1F2B28"; x.fill();
  txt(x, "RS", 110, 210, { f: FD, w: 600, s: 38, c: MINT_SOFT, a: "center" });
  txt(x, "Riya Sen", 186, 188, { f: FD, w: 600, s: 48 });
  txt(x, "Koramangala, Bengaluru", 186, 232, { s: 26, c: INK2 });
  rule(x, 56, W - 56, 292);
  txt(x, "FOLLOW-UP", 56, 344, { f: FM, s: 19, c: INK3, t: 3 }); txt(x, "Tomorrow, 11:00 AM", 56, 384, { w: 600, s: 28 });
  txt(x, "INTERESTED IN", 520, 344, { f: FM, s: 19, c: INK3, t: 3 }); txt(x, "3-month plan for two", 520, 384, { w: 600, s: 28 });
  txt(x, "Type: Lead · Source: Instagram · Added today", 56, 452, { s: 23, c: INK2 });
  const w1 = solidPill(x, "Call Riya", 56, 500, { h: 52 });
  outlinePill(x, "Add note", 56 + w1 + 14, 500, { h: 52 });
  return c;
}
function history(s) {
  const W = 1000, H = 640, { c, x } = mk(W, H, s); cardBody(x, W, H);
  x.beginPath(); x.arc(92, 74, 36, 0, TAU); x.fillStyle = "#1F2B28"; x.fill();
  txt(x, "RS", 92, 86, { f: FD, w: 600, s: 28, c: MINT_SOFT, a: "center" });
  txt(x, "Riya Sen", 146, 70, { w: 600, s: 30 }); txt(x, "History", 146, 106, { s: 22, c: INK3 });
  mintPill(x, "Lead", W - 56, 50, { a: "right" });
  const items = [["C", "Call · 12/11/2026", "Asked about the 3-month plan for two."], ["E", "Email · 12/11/2026", "Sent the price list and class timings."], ["M", "Meeting · 13/11/2026", "Came in for a trial. Liked the evening batch."]];
  x.fillStyle = "rgba(255,255,255,0.1)"; x.fillRect(91, 200, 2, 236);
  items.forEach(([k, when, what], i) => {
    const y = 160 + i * 118;
    badge(x, 92, y + 40, 26, k, { s: 24, bg: "#1C2A27" });
    txt(x, when, 140, y + 30, { f: FM, s: 20, c: INK3 });
    txt(x, what, 140, y + 70, { s: 27 });
  });
  well(x, 56, 520, W - 112, 76, 22, "rgba(61,219,170,0.12)");
  txt(x, "Next follow-up · Tomorrow, 11:00 AM", 86, 568, { w: 600, s: 25 });
  txt(x, "In your bell", W - 86, 568, { s: 22, c: MINT_300, a: "right" });
  return c;
}
function invoice(s) {
  const W = 1000, H = 724, { c, x } = mk(W, H, s); cardBody(x, W, H);
  mark(x, 52, 40, 54); txt(x, "Nimbus Pixel Studio", 120, 80, { w: 600, s: 30 });
  pill(x, "Sent", W - 56, 46, { a: "right", bg: "rgba(61,219,170,0.16)", fg: MINT_300, s: 22, h: 42 });
  txt(x, "Tax invoice", 56, 172, { f: FD, w: 600, s: 54 });
  txt(x, "INV/2026-27/0042", W - 56, 168, { f: FM, s: 26, c: INK2, a: "right" });
  txt(x, "BILLED TO", 56, 230, { f: FM, s: 19, c: INK3, t: 3 });
  txt(x, "Kaveri Organics Pvt Ltd", 56, 268, { w: 600, s: 30 });
  txt(x, "GSTIN 29AAFCK2345L1Z8 · Karnataka", 56, 304, { f: FM, s: 20, c: INK3 });
  txt(x, "ISSUED", W - 56, 230, { f: FM, s: 19, c: INK3, t: 3, a: "right" });
  txt(x, "14/11/2026", W - 56, 268, { f: FM, s: 26, a: "right" });
  rule(x, 56, W - 56, 338);
  txt(x, "Website redesign", 56, 392, { s: 28 }); txt(x, "SAC 998314 · 1 × ₹40,000", 56, 426, { f: FM, s: 20, c: INK3 }); txt(x, "₹40,000.00", W - 56, 392, { f: FM, s: 28, a: "right" });
  txt(x, "Monthly SEO retainer", 56, 478, { s: 28 }); txt(x, "SAC 998366 · 1 × ₹12,000", 56, 512, { f: FM, s: 20, c: INK3 }); txt(x, "₹12,000.00", W - 56, 478, { f: FM, s: 28, a: "right" });
  rule(x, 56, W - 56, 546);
  txt(x, "Due 21/11/2026", 56, 592, { s: 24, c: INK2 }); txt(x, "Payment link included", 56, 628, { s: 22, c: INK3 });
  txt(x, "CGST 9%", 520, 592, { s: 24, c: INK2 }); txt(x, "₹4,680.00", W - 56, 592, { f: FM, s: 24, c: INK2, a: "right" });
  txt(x, "SGST 9%", 520, 628, { s: 24, c: INK2 }); txt(x, "₹4,680.00", W - 56, 628, { f: FM, s: 24, c: INK2, a: "right" });
  well(x, 500, 650, W - 556, 54, 14, "rgba(61,219,170,0.13)");
  txt(x, "Total", 524, 686, { w: 600, s: 26 }); txt(x, "₹61,360.00", W - 76, 688, { f: FD, w: 700, s: 34, c: MINT_300, a: "right" });
  return c;
}
function gst(s) {
  const W = 1000, H = 600, { c, x } = mk(W, H, s); cardBody(x, W, H);
  txt(x, "GST, worked out for you", 56, 96, { f: FD, w: 600, s: 42 });
  txt(x, "From the place of supply on each invoice", 56, 136, { s: 22, c: INK3 });
  well(x, 56, 170, W - 112, 170);
  txt(x, "Kaveri Organics", 86, 216, { w: 600, s: 28 }); txt(x, "Karnataka", 86, 250, { s: 22, c: INK3 });
  mintPill(x, "Same state", W - 86, 188, { a: "right" });
  txt(x, "CGST 9%", 86, 292, { s: 24, c: INK2 }); txt(x, "₹4,680.00", W - 86, 292, { f: FM, s: 24, a: "right" });
  txt(x, "SGST 9%", 86, 326, { s: 24, c: INK2 }); txt(x, "₹4,680.00", W - 86, 326, { f: FM, s: 24, a: "right" });
  well(x, 56, 358, W - 112, 134);
  txt(x, "Malabar Spices Co.", 86, 404, { w: 600, s: 28 }); txt(x, "Kerala", 86, 438, { s: 22, c: INK3 });
  pill(x, "Other state", W - 86, 376, { a: "right", bg: "rgba(232,176,74,0.16)", fg: "#F2CB7E", s: 21, h: 40, pad: 15 });
  txt(x, "IGST 18%", 86, 478, { s: 24, c: INK2 }); txt(x, "₹9,360.00", W - 86, 478, { f: FM, s: 24, a: "right" });
  txt(x, "Your business: Karnataka · GSTIN 29AAGFN4821K1Z3", 56, 540, { f: FM, s: 19, c: INK3 });
  txt(x, "HSN or SAC code on every line", 56, 576, { s: 22, c: INK2 });
  return c;
}
function pay(s) {
  const W = 760, H = 1044, { c, x } = mk(W, H, s); cardBody(x, W, H, 48);
  mark(x, W / 2 - 27, 40, 54);
  txt(x, "Kaveri Organics", W / 2, 144, { w: 600, s: 32, a: "center" });
  txt(x, "Invoice KO/2026-27/0311", W / 2, 184, { f: FM, s: 22, c: INK3, a: "center" });
  txt(x, "₹2,450.00", W / 2, 280, { f: FD, w: 700, s: 82, a: "center" });
  txt(x, "Due today", W / 2, 326, { s: 24, c: INK2, a: "center" });
  const qs = 372, qx = (W - qs) / 2, qy = 372;
  x.beginPath(); x.roundRect(qx - 22, qy - 22, qs + 44, qs + 44, 28); x.fillStyle = "#F4F7F6"; x.fill();
  qr(x, qx, qy, qs, 7);
  txt(x, "Scan with any UPI app · or pay by bank transfer", W / 2, 840, { s: 23, c: INK2, a: "center" });
  x.beginPath(); x.roundRect(56, 880, W - 112, 100, 50); x.fillStyle = MINT; x.fill();
  txt(x, "I've paid", W / 2, 942, { w: 700, s: 34, c: CANVAS, a: "center" });
  c.meta = { button: [W / 2, 930], size: [W, H] };
  return c;
}
function claim(s) {
  const W = 1000, H = 610, { c, x } = mk(W, H, s); cardBody(x, W, H);
  head(x, W, { icon: "₹", title: "Payment to check", sub: "Kaveri Organics", right: "Just now" });
  txt(x, "Lakshmi Iyer says she has paid", 56, 196, { s: 28, c: INK2 });
  txt(x, "₹2,450.00", 56, 276, { f: FD, w: 700, s: 72 });
  txt(x, "for invoice KO/2026-27/0311", 56, 318, { f: FM, s: 22, c: INK3 });
  well(x, 56, 350, W - 112, 96, 22);
  [["PAID BY", "UPI"], ["REFERENCE", "4321 9876 5012"], ["WHEN", "14/11, 10:42 AM"]].forEach(([k, v], i) => {
    const px = 86 + i * 296;
    txt(x, k, px, 386, { f: FM, s: 17, c: INK3, t: 3 }); txt(x, v, px, 424, { w: 600, s: 25 });
  });
  const w1 = solidPill(x, "Confirm payment", 56, 476, { h: 58, s: 24 });
  outlinePill(x, "Not received", 56 + w1 + 14, 476, { h: 58, s: 24 });
  txt(x, "Nothing is marked paid until you confirm.", 56, 580, { s: 22, c: INK3 });
  c.meta = { button: [56 + w1 / 2, 505], size: [W, H] };
  return c;
}
function stamp(s) {
  const W = 700, H = 150, { c, x } = mk(W, H, s);
  x.beginPath(); x.roundRect(4, 4, W - 8, H - 8, (H - 8) / 2); x.fillStyle = MINT; x.fill();
  x.strokeStyle = CANVAS; x.lineWidth = 12; x.lineCap = "round"; x.lineJoin = "round";
  x.beginPath(); x.moveTo(78, 76); x.lineTo(104, 102); x.lineTo(152, 50); x.stroke();
  txt(x, "Payment confirmed", 186, 94, { f: FD, w: 700, s: 50, c: CANVAS });
  return c;
}
function schedule(s, o) {
  const W = 1000, H = 650, { c, x } = mk(W, H, s); cardBody(x, W, H);
  head(x, W, { icon: "9", title: "Payment reminders", sub: "Every day at 9:00 AM", rightPill: "On" });
  const stops = [["3 days before", "Friendly"], ["1 day late", "Friendly"], ["7 days late", "Friendly"], ["15 days late", "Firm"], ["30 days late", "Firm"]];
  const y = 222, x0 = 120, step = 190;
  x.fillStyle = "rgba(255,255,255,0.12)"; x.fillRect(x0, y - 1, step * 4, 3);
  stops.forEach(([when, tone], i) => {
    const cx = x0 + i * step;
    x.beginPath(); x.arc(cx, y, i === 0 ? 17 : 13, 0, TAU);
    if (i === 0) { x.fillStyle = MINT; x.fill(); x.beginPath(); x.arc(cx, y, 27, 0, TAU); x.strokeStyle = "rgba(61,219,170,0.4)"; x.lineWidth = 3; x.stroke(); }
    else { x.fillStyle = "#151918"; x.fill(); x.strokeStyle = tone === "Firm" ? AMBER : "rgba(255,255,255,0.4)"; x.lineWidth = 3; x.stroke(); }
    txt(x, when, cx, y + 60, { s: 21, a: "center", w: i === 0 ? 600 : 500 });
    txt(x, tone, cx, y + 90, { s: 19, c: tone === "Firm" ? "#F2CB7E" : INK3, a: "center" });
  });
  well(x, 56, 352, W - 112, 196);
  txt(x, "Meera Krishnan", 86, 398, { w: 600, s: 28 });
  txt(x, "SCC/2026-27/0118 · ₹6,500.00 · due 21/11/2026", 86, 434, { f: FM, s: 19, c: INK3 });
  txt(x, "Next reminder", 86, 484, { s: 22, c: INK3 });
  txt(x, "18/11/2026, 9:00 AM", 86, 522, { w: 600, s: 28 });
  let right = W - 86;
  if (o.whatsapp) right -= mintPill(x, "WhatsApp", right, 482, { a: "right" }) + 10;
  mintPill(x, "Email", right, 482, { a: "right" });
  check(x, 74, 597, 17);
  txt(x, "Stops as soon as the invoice is paid", 104, 606, { s: 23, c: INK2 });
  return c;
}
function wa(s) {
  const W = 820, business = "Sharma Coaching Classes";
  const msg = `Hello Meera, this is a payment reminder from ${business} for invoice SCC/2026-27/0118. Amount due: ₹6,500.00. It is due on 21/11/2026.`;
  const tap = "Tap the button below to see the invoice and pay by UPI or bank transfer.";
  const probe = mk(4, 4).x;
  const L1 = wrap(probe, msg, 668, { s: 27 }), L2 = wrap(probe, tap, 668, { s: 27 }), lh = 40, top = 150;
  const bubbleH = 30 + (L1.length + L2.length) * lh + 22 + 60 + 50 + 88, H = top + bubbleH + 46;
  const { c, x } = mk(W, H, s);
  x.save(); x.beginPath(); x.roundRect(0, 0, W, H, 48); x.clip(); x.fillStyle = "#0B141A"; x.fillRect(0, 0, W, H); x.restore();
  x.beginPath(); x.roundRect(1.5, 1.5, W - 3, H - 3, 47); x.strokeStyle = "rgba(255,255,255,0.11)"; x.lineWidth = 3; x.stroke();
  x.beginPath(); x.arc(84, 76, 36, 0, TAU); x.fillStyle = "#0F3B30"; x.fill(); mark(x, 60, 52, 48);
  txt(x, business, 138, 70, { w: 600, s: 30, c: "#E9EDEF" }); txt(x, "Business account", 138, 106, { s: 22, c: "#8696A0" });
  x.fillStyle = "rgba(255,255,255,0.06)"; x.fillRect(0, 128, W, 2);
  const bx = 44, bw = W - 88;
  x.fillStyle = "#202C33"; x.beginPath(); x.roundRect(bx, top, bw, bubbleH, 22); x.fill();
  x.beginPath(); x.moveTo(bx + 8, top); x.lineTo(bx - 14, top); x.lineTo(bx + 8, top + 24); x.fill();
  let y = top + 58;
  for (const l of L1) { txt(x, l, bx + 28, y, { s: 27, c: "#E9EDEF" }); y += lh; }
  y += 22;
  for (const l of L2) { txt(x, l, bx + 28, y, { s: 27, c: "#E9EDEF" }); y += lh; }
  txt(x, "Reply STOP to stop these reminders", bx + 28, y + 8, { s: 22, c: "#8696A0" });
  txt(x, "9:00 AM", bx + bw - 64, y + 50, { s: 21, c: "#8696A0", a: "right" }); ticks(x, bx + bw - 54, y + 46, "#53BDEB");
  const by = top + bubbleH - 88; x.fillStyle = "rgba(255,255,255,0.07)"; x.fillRect(bx, by, bw, 2);
  txt(x, "View and pay", bx + bw / 2, by + 54, { w: 600, s: 28, c: "#53BDEB", a: "center" });
  return c;
}
function email(s) {
  const W = 1000, H = 700, { c, x } = mk(W, H, s); cardBody(x, W, H, 44, true);
  x.beginPath(); x.arc(92, 82, 36, 0, TAU); x.fillStyle = "#1D3E7A"; x.fill();
  txt(x, "SC", 92, 94, { f: FD, w: 600, s: 28, c: "#FFFFFF", a: "center" });
  txt(x, "Sharma Coaching Classes", 146, 76, { w: 600, s: 28, c: P_INK }); txt(x, "to Meera Krishnan · 9:00 AM", 146, 110, { s: 21, c: P_INK3 });
  pill(x, "Email", W - 56, 54, { a: "right", bg: "rgba(16,128,100,0.12)", fg: P_MINT, s: 21, h: 40, pad: 15 });
  rule(x, 56, W - 56, 148, "rgba(10,20,17,0.1)");
  let y = para(x, "Reminder: invoice SCC/2026-27/0118 is due on 21/11/2026", 56, 200, W - 112, 40, { w: 600, s: 31, c: P_INK });
  y += 22;
  txt(x, "Hello Meera,", 56, y, { s: 25, c: P_INK2 }); y += 48;
  y = para(x, "A friendly reminder that ₹6,500.00 for invoice SCC/2026-27/0118 is due on 21/11/2026. You can pay by UPI or bank transfer from the invoice page.", 56, y, W - 112, 38, { s: 25, c: P_INK2 });
  y += 20;
  x.beginPath(); x.roundRect(56, y, 300, 64, 32); x.fillStyle = MINT; x.fill();
  txt(x, "View and pay", 206, y + 41, { w: 700, s: 25, c: P_INK, a: "center" });
  txt(x, "Questions about this invoice? Reply to Sharma Coaching Classes.", 56, H - 46, { s: 20, c: P_INK3 });
  return c;
}
function dues(s) {
  const W = 1000, H = 640, { c, x } = mk(W, H, s); cardBody(x, W, H);
  txt(x, "To collect", 56, 82, { s: 24, c: INK3 });
  txt(x, "₹1,84,500", 56, 152, { f: FD, w: 700, s: 64 });
  txt(x, "from 23 invoices · Lakshmi Hardware", 56, 190, { s: 22, c: INK3 });
  pill(x, "₹88,500 overdue", W - 56, 56, { a: "right", bg: "rgba(224,112,78,0.16)", fg: "#F4A78C", s: 21, h: 40, pad: 15 });
  const rows = [["Not due yet", 96000, "₹96,000", MINT], ["1–30 days overdue", 52500, "₹52,500", "#E8C15A"], ["31–60 days overdue", 24000, "₹24,000", AMBER], ["61–90 days overdue", 8000, "₹8,000", CORAL], ["Over 90 days overdue", 4000, "₹4,000", "#C9414A"]];
  const total = 184500, bx = 56, bw = W - 112, by = 228, gap = 4;
  let px = bx;
  rows.forEach(([, v, , col], i) => {
    const w = (v / total) * (bw - gap * 4);
    x.beginPath(); x.roundRect(px, by, w, 38, i === 0 ? [10, 0, 0, 10] : i === rows.length - 1 ? [0, 10, 10, 0] : 0); x.fillStyle = col; x.fill();
    px += w + gap;
  });
  rows.forEach(([label, , value, col], i) => {
    const y = 330 + i * 60;
    x.beginPath(); x.arc(70, y - 8, 9, 0, TAU); x.fillStyle = col; x.fill();
    txt(x, label, 96, y, { s: 25 });
    txt(x, value, W - 56, y, { f: FM, s: 25, a: "right" });
    if (i < rows.length - 1) rule(x, 56, W - 56, y + 24);
  });
  return c;
}
function pnl(s) {
  const W = 1000, H = 660, { c, x } = mk(W, H, s); cardBody(x, W, H);
  txt(x, "Profit & loss", 56, 96, { f: FD, w: 600, s: 44 });
  txt(x, "April to November 2026 · Lakshmi Hardware", 56, 134, { s: 22, c: INK3 });
  [["Sales", "₹38,40,000", INK], ["Expenses", "₹27,15,600", INK], ["Profit", "₹11,24,400", MINT_300]].forEach(([k, v, col], i) => {
    const px = 56 + i * 304;
    txt(x, k, px, 202, { s: 22, c: INK3 }); txt(x, v, px, 248, { f: FD, w: 600, s: 40, c: col });
  });
  rule(x, 56, W - 56, 288);
  txt(x, "Expenses by category", 56, 340, { s: 23, c: INK2 });
  const rows = [["Stock purchases", 1980000, "₹19,80,000"], ["Salaries", 360000, "₹3,60,000"], ["Rent", 240000, "₹2,40,000"], ["Other", 87000, "₹87,000"], ["Electricity", 48600, "₹48,600"]];
  rows.forEach(([k, v, label], i) => {
    const y = 388 + i * 48;
    txt(x, k, 56, y + 8, { s: 22 });
    x.beginPath(); x.roundRect(300, y - 12, Math.max(10, (v / 1980000) * 470), 22, [0, 6, 6, 0]); x.fillStyle = i === 0 ? "rgba(61,219,170,0.85)" : "rgba(61,219,170,0.5)"; x.fill();
    txt(x, label, W - 56, y + 8, { f: FM, s: 21, a: "right", c: INK2 });
  });
  txt(x, "GST you paid on expenses: ₹3,02,400", 56, 640, { s: 21, c: INK3 });
  return c;
}
function sales(s) {
  const W = 1000, H = 700, { c, x } = mk(W, H, s); cardBody(x, W, H);
  txt(x, "Sales", 56, 96, { f: FD, w: 600, s: 46 }); txt(x, "6 months and the next 3 · Urban Thread Boutique", 56, 136, { s: 21, c: INK3 });
  txt(x, "₹3.1 L", W - 56, 96, { f: FD, w: 700, s: 50, a: "right" }); txt(x, "in November", W - 56, 132, { s: 22, c: INK3, a: "right" });
  mintPill(x, "+29% on October", W - 56, 150, { a: "right", h: 38, s: 20, pad: 14 });
  const L = 124, R = W - 56, T = 236, B = 576, max = 3.5;
  for (const v of [1, 2, 3]) {
    const y = B - (v / max) * (B - T);
    x.fillStyle = "rgba(255,255,255,0.06)"; x.fillRect(L, y, R - L, 2);
    txt(x, `₹${v} L`, L - 16, y + 8, { f: FM, s: 19, c: INK3, a: "right" });
  }
  x.fillStyle = "rgba(255,255,255,0.16)"; x.fillRect(L, B, R - L, 2);
  const vals = [1.8, 2.1, 1.9, 2.6, 2.4, 3.1, 3.3, 2.9, 2.8], months = ["Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb"], slot = (R - L) / 9, bw = slot * 0.56;
  vals.forEach((v, i) => {
    const h = (v / max) * (B - T), bx = L + slot * i + (slot - bw) / 2, last = i === 5, fc = i > 5;
    x.beginPath(); x.roundRect(bx, B - h, bw, h, [10, 10, 0, 0]);
    if (fc) { x.setLineDash([9, 7]); x.strokeStyle = "rgba(162,245,215,0.75)"; x.lineWidth = 3; x.stroke(); x.setLineDash([]); x.fillStyle = "rgba(61,219,170,0.08)"; x.fill(); }
    else {
      const g = x.createLinearGradient(0, B - h, 0, B); g.addColorStop(0, last ? MINT_300 : "rgba(61,219,170,0.85)"); g.addColorStop(1, last ? "rgba(61,219,170,0.55)" : "rgba(18,160,122,0.35)");
      x.fillStyle = g; x.fill();
    }
    txt(x, months[i], bx + bw / 2, B + 36, { s: 21, c: last ? INK : INK3, a: "center" });
    if (last) txt(x, "₹3.1 L", bx + bw / 2, B - h - 16, { f: FM, s: 20, a: "center" });
  });
  txt(x, "Forecast", L + slot * 7.5, T - 6, { f: FM, s: 19, c: MINT_SOFT, a: "center", t: 2 });
  txt(x, "Top service this month: bridal blouse stitching", 56, 664, { s: 22, c: INK2 });
  return c;
}
function risk(s) {
  const W = 1000, H = 600, { c, x } = mk(W, H, s); cardBody(x, W, H);
  head(x, W, { icon: "!", title: "Customers going quiet", sub: "AI Sales Analyst" });
  const rows = [["Kavitha Stores", "One-time Client", "₹18,000 overdue, oldest by 41 days", "High"], ["Anitha Raman", "Active Account", "No invoice in 64 days", "Medium"], ["Deepa Menon", "Lead", "Follow-up 12 days late", "Medium"]];
  rows.forEach(([name, type, why, level], i) => {
    const y = 168 + i * 108;
    well(x, 56, y, W - 112, 92, 20);
    const nw = txt(x, name, 86, y + 40, { w: 600, s: 27 });
    pill(x, type, 86 + nw + 14, y + 14, { bg: "rgba(255,255,255,0.06)", fg: INK2, s: 18, h: 32, pad: 12 });
    txt(x, why, 86, y + 76, { s: 22, c: INK2 });
    const high = level === "High";
    pill(x, level, W - 86, y + 26, { a: "right", bg: high ? "rgba(224,112,78,0.18)" : "rgba(232,176,74,0.16)", fg: high ? "#F4A78C" : "#F2CB7E", s: 20, h: 40, pad: 15 });
  });
  txt(x, "Anitha ordered every month until September.", 56, 530, { s: 23, c: INK2 });
  txt(x, "A call this week could bring her back.", 56, 566, { s: 23, c: INK2 });
  return c;
}
function assistant(s) {
  const W = 1000, H = 742, { c, x } = mk(W, H, s); cardBody(x, W, H);
  head(x, W, { icon: "mark", title: "AI Business Manager", sub: "Answers from your own records" });
  const q = "Who owes me money this week?"; setFont(x, 500, 28, FB); const qw = x.measureText(q).width + 56;
  x.beginPath(); x.roundRect(W - 56 - qw, 148, qw, 70, 24); x.fillStyle = "rgba(61,219,170,0.14)"; x.fill(); x.strokeStyle = "rgba(61,219,170,0.35)"; x.lineWidth = 2; x.stroke();
  txt(x, q, W - 56 - qw + 28, 193, { s: 28 });
  well(x, 56, 246, W - 112, 446);
  txt(x, "3 invoices are overdue, ₹1,18,000 in total.", 86, 300, { w: 600, s: 29 });
  const rows = [["Trendy Kicks Retail", "₹72,000", "29 days late"], ["Om Sai Traders", "₹28,000", "12 days late"], ["Mehta Gifts", "₹18,000", "6 days late"]];
  rows.forEach(([n, a, d], i) => {
    const y = 362 + i * 72;
    txt(x, n, 86, y, { s: 26 }); txt(x, d, 86, y + 30, { s: 20, c: INK3 }); txt(x, a, W - 86, y, { f: FM, s: 26, a: "right" });
    if (i < 2) rule(x, 86, W - 86, y + 46);
  });
  txt(x, "Want me to draft reminders for all three?", 86, 600, { s: 26, c: INK2 });
  const w1 = solidPill(x, "Draft reminders", 86, 626, { h: 46 });
  outlinePill(x, "Show all dues", 86 + w1 + 14, 626, { h: 46 });
  return c;
}
function draft(s) {
  const W = 1000, H = 700, { c, x } = mk(W, H, s); cardBody(x, W, H);
  head(x, W, { icon: "mark", title: "Draft reminder", sub: "For Trendy Kicks Retail", rightPill: "Checked" });
  well(x, 56, 146, W - 112, 286);
  para(x, "Hello Arjun, this is a reminder from Pixel Kart D2C that invoice PK/2026-27/0207 for ₹72,000.00 was due on 16/10/2026 and is now 29 days overdue. You can pay by UPI or bank transfer from the invoice page. Thank you!", 86, 200, W - 172, 40, { s: 26 });
  [["Amount matches the invoice", "₹72,000.00"], ["Due date matches", "16/10/2026"], ["Invoice number matches", "PK/2026-27/0207"]].forEach(([k, v], i) => {
    const y = 486 + i * 48;
    check(x, 74, y - 8, 15); txt(x, k, 102, y, { s: 24 }); txt(x, v, W - 56, y, { f: FM, s: 22, c: INK2, a: "right" });
  });
  const w1 = solidPill(x, "Send email", 56, 622, { h: 50 });
  outlinePill(x, "Edit", 56 + w1 + 14, 622, { h: 50 });
  return c;
}
function weekly(s) {
  const W = 1000, H = 700, { c, x } = mk(W, H, s); cardBody(x, W, H, 44, true);
  mark(x, 52, 44, 50, P_MINT, MINT);
  txt(x, "Your weekly summary", 120, 80, { w: 600, s: 31, c: P_INK }); txt(x, "City Medicals · 2–8 Nov 2026", 120, 114, { s: 22, c: P_INK3 });
  const tiles = [["Billed", "₹1,26,400", "+12% on the week before", true], ["Collected", "₹98,200", "78% of what you billed", false], ["Overdue", "₹21,600", "4 invoices", false], ["New customers", "9", "3 from walk-ins", false]];
  tiles.forEach(([k, v, note, good], i) => {
    const px = 56 + (i % 2) * 452, py = 160 + Math.floor(i / 2) * 170;
    well(x, px, py, 436, 150, 22, "#ECEFEC");
    txt(x, k, px + 28, py + 42, { s: 22, c: P_INK3 });
    txt(x, v, px + 28, py + 96, { f: FD, w: 600, s: 42, c: P_INK });
    txt(x, note, px + 28, py + 132, { s: 20, c: good ? P_MINT : P_INK3, w: good ? 600 : 500 });
  });
  txt(x, "Biggest due: Sri Sai Clinic, ₹8,400, 18 days late", 56, 552, { s: 24, c: P_INK2 });
  rule(x, 56, W - 56, 590, "rgba(10,20,17,0.1)");
  txt(x, "Sent every Monday at 9:00 AM", 56, 640, { s: 21, c: P_INK3 });
  return c;
}
function reports(s) {
  const W = 1000, H = 680, { c, x } = mk(W, H, s); cardBody(x, W, H);
  txt(x, "Reports", 56, 92, { f: FD, w: 600, s: 44 });
  let px = 56;
  for (const [k, on] of [["This month", false], ["This quarter", false], ["This FY", true], ["Custom", false]]) {
    px += pill(x, k, px, 122, on ? { bg: MINT, fg: CANVAS, s: 20, h: 40, pad: 16 } : { bg: "rgba(255,255,255,0.04)", fg: INK2, stroke: "rgba(255,255,255,0.14)", s: 20, h: 40, pad: 16 }) + 10;
  }
  const rows = [["Profit & loss", "Sales, expenses and profit"], ["GST summary", "Output and input GST by rate"], ["Outstanding payments", "Who owes you, by age"], ["Sales report", "By month, customer and service"], ["Customer report", "Billing and payments per customer"]];
  rows.forEach(([name, what], i) => {
    const y = 196 + i * 94;
    x.beginPath(); x.roundRect(56, y + 8, 56, 56, 14); x.fillStyle = "rgba(61,219,170,0.13)"; x.fill();
    x.fillStyle = MINT_300; for (let k = 0; k < 3; k++) x.fillRect(70, y + 22 + k * 11, 28 - k * 6, 5);
    txt(x, name, 134, y + 32, { w: 600, s: 26 }); txt(x, what, 134, y + 64, { s: 20, c: INK3 });
    const w2 = pill(x, "Print / PDF", W - 56, y + 16, { a: "right", bg: "rgba(255,255,255,0.04)", fg: INK, stroke: "rgba(255,255,255,0.16)", s: 19, h: 40, pad: 14 });
    pill(x, "CSV", W - 56 - w2 - 10, y + 16, { a: "right", bg: "rgba(255,255,255,0.04)", fg: INK, stroke: "rgba(255,255,255,0.16)", s: 19, h: 40, pad: 14 });
    if (i < rows.length - 1) rule(x, 56, W - 56, y + 86);
  });
  return c;
}
function team(s) {
  const W = 1000, H = 650, { c, x } = mk(W, H, s); cardBody(x, W, H);
  txt(x, "Team", 56, 92, { f: FD, w: 600, s: 44 }); txt(x, "Speed Mobile Service · 4 people", 56, 130, { s: 22, c: INK3 });
  outlinePill(x, "Invite", W - 56, 56, { a: "right", h: 44, s: 21 });
  const rows = [["RK", "Ravi Kumar", "Owner", "Full access, including plan and billing"], ["DS", "Divya S", "Admin", "Team, settings and daily work"], ["SM", "Suresh M", "Staff", "Customers, leads and follow-ups"], ["PR", "Priya Rao", "Accountant", "Invoices, expenses and reports"]];
  rows.forEach(([ini, name, role, what], i) => {
    const y = 168 + i * 116;
    x.beginPath(); x.arc(96, y + 44, 36, 0, TAU); x.fillStyle = i === 0 ? "rgba(61,219,170,0.2)" : "#1F2524"; x.fill();
    txt(x, ini, 96, y + 55, { f: FD, w: 600, s: 26, c: i === 0 ? MINT_SOFT : INK2, a: "center" });
    txt(x, name, 152, y + 36, { w: 600, s: 27 }); txt(x, what, 152, y + 70, { s: 21, c: INK3 });
    pill(x, role, W - 56, y + 22, { a: "right", bg: i === 0 ? "rgba(61,219,170,0.16)" : "rgba(255,255,255,0.06)", fg: i === 0 ? MINT_300 : INK2, s: 20, h: 40, pad: 15 });
    if (i < rows.length - 1) rule(x, 56, W - 56, y + 100);
  });
  return c;
}
function security(s) {
  const W = 1000, H = 640, { c, x } = mk(W, H, s); cardBody(x, W, H);
  x.save(); x.translate(56, 40); x.beginPath(); x.moveTo(36, 0); x.quadraticCurveTo(52, 10, 72, 10); x.quadraticCurveTo(74, 58, 36, 82); x.quadraticCurveTo(-2, 58, 0, 10); x.quadraticCurveTo(20, 10, 36, 0);
  x.fillStyle = "rgba(61,219,170,0.18)"; x.fill(); x.strokeStyle = MINT; x.lineWidth = 3; x.stroke();
  x.beginPath(); x.moveTo(22, 40); x.lineTo(32, 50); x.lineTo(52, 30); x.lineWidth = 5; x.lineCap = "round"; x.lineJoin = "round"; x.stroke(); x.restore();
  txt(x, "Security", 150, 84, { f: FD, w: 600, s: 44 }); txt(x, "Speed Mobile Service", 150, 120, { s: 22, c: INK3 });
  const rows = [["Two-step sign-in", "A code from your authenticator app", "On"], ["Signed-in devices", "This phone and the shop laptop", "Sign out others"], ["Recent activity", "Divya edited invoice SMS/2026-27/0093, 10:14 AM", "View"], ["Your data", "Kept apart from every other business", ""], ["Download a copy", "All your data, whenever you like", "Download"]];
  rows.forEach(([k, v, action], i) => {
    const y = 176 + i * 90;
    txt(x, k, 56, y + 30, { w: 600, s: 26 }); txt(x, v, 56, y + 62, { s: 21, c: INK3 });
    if (action === "On") mintPill(x, "On", W - 56, y + 14, { a: "right" });
    else if (action) pill(x, action, W - 56, y + 14, { a: "right", bg: "rgba(255,255,255,0.04)", fg: INK, stroke: "rgba(255,255,255,0.16)", s: 19, h: 40, pad: 14 });
    else check(x, W - 76, y + 34, 18);
    if (i < rows.length - 1) rule(x, 56, W - 56, y + 82);
  });
  return c;
}
function phone(s) {
  const W = 540, H = 1100, { c, x } = mk(W, H, s);
  x.save(); x.beginPath(); x.roundRect(0, 0, W, H, 56); x.clip(); x.fillStyle = CANVAS; x.fillRect(0, 0, W, H);
  const g = x.createRadialGradient(W * 0.2, 0, 10, W * 0.2, 0, 520); g.addColorStop(0, "rgba(61,219,170,0.16)"); g.addColorStop(1, "rgba(61,219,170,0)"); x.fillStyle = g; x.fillRect(0, 0, W, H);
  txt(x, "9:00", 44, 58, { f: FM, s: 22, c: INK2 });
  for (let k = 0; k < 3; k++) { x.fillStyle = INK2; x.fillRect(W - 92 + k * 14, 50 - k * 6, 9, 10 + k * 6); }
  mark(x, 38, 96, 40); txt(x, "Murugan Tea Stall", 92, 128, { w: 600, s: 25 });
  x.beginPath(); x.arc(W - 62, 118, 24, 0, TAU); x.fillStyle = "#1F2B28"; x.fill(); txt(x, "M", W - 62, 127, { f: FD, w: 600, s: 22, c: MINT_SOFT, a: "center" });
  txt(x, "Good morning, Murugan", 38, 214, { f: FD, w: 600, s: 38 });
  well(x, 38, 246, W - 76, 186, 28, "#161B1A");
  txt(x, "To collect", 66, 296, { s: 22, c: INK3 }); txt(x, "₹38,400", 66, 366, { f: FD, w: 700, s: 58 }); txt(x, "6 invoices · 2 overdue", 66, 404, { s: 20, c: INK3 });
  [["Paid this week", "₹12,900", MINT_300], ["Overdue", "₹6,200", "#F4A78C"]].forEach(([k, v, col], i) => {
    const px = 38 + i * 238;
    well(x, px, 452, 226, 130, 24, "#161B1A");
    txt(x, k, px + 24, 494, { s: 19, c: INK3 }); txt(x, v, px + 24, 548, { f: FD, w: 600, s: 36, c: col });
  });
  [["New invoice", "+"], ["Add customer", "+"], ["Ask AI", "?"], ["Reminders", "9"]].forEach(([k, g2], i) => {
    const px = 38 + (i % 2) * 238, py = 604 + Math.floor(i / 2) * 124;
    well(x, px, py, 226, 108, 24, "#161B1A");
    badge(x, px + 46, py + 54, 24, g2, { s: 26 }); txt(x, k, px + 84, py + 62, { w: 600, s: 21 });
  });
  txt(x, "Due soon", 38, 886, { s: 21, c: INK3 });
  well(x, 38, 906, W - 76, 84, 22, "#161B1A");
  txt(x, "Sri Ram Catering", 64, 958, { w: 600, s: 23 }); txt(x, "₹14,000 · Mon", W - 64, 958, { f: FM, s: 20, c: INK2, a: "right" });
  x.fillStyle = "rgba(255,255,255,0.07)"; x.fillRect(0, 1012, W, 2);
  ["Overview", "Customers", "Finance", "Assistant"].forEach((k, i) => {
    const cx = 68 + i * 135;
    x.beginPath(); x.arc(cx, 1046, 9, 0, TAU); x.fillStyle = i === 0 ? MINT : "rgba(255,255,255,0.3)"; x.fill();
    txt(x, k, cx, 1080, { s: 17, c: i === 0 ? MINT_300 : INK3, a: "center" });
  });
  x.restore();
  return c;
}
const LANGS = [["English", false], ["தமிழ்", true], ["മലയാളം", true], ["हिन्दी", true]];
function lang(s, i) {
  const [name, beta] = LANGS[i], W = 420, H = 124, { c, x } = mk(W, H, s);
  x.beginPath(); x.roundRect(3, 3, W - 6, H - 6, (H - 6) / 2); x.fillStyle = "rgba(14,20,19,0.92)"; x.fill(); x.strokeStyle = "rgba(61,219,170,0.55)"; x.lineWidth = 3; x.stroke();
  const w = txt(x, name, beta ? 40 : W / 2, 80, { f: FB, w: 600, s: 46, a: beta ? "left" : "center" });
  if (beta) pill(x, "Beta", 40 + w + 18, 44, { bg: "rgba(61,219,170,0.16)", fg: MINT_300, s: 19, h: 36, pad: 12 });
  return c;
}
function plan(s, p) {
  const W = 460, H = 330, { c, x } = mk(W, H, s); cardBody(x, W, H, 36);
  if (p.popular) { x.beginPath(); x.roundRect(1.5, 1.5, W - 3, H - 3, 35); x.strokeStyle = "rgba(61,219,170,0.75)"; x.lineWidth = 4; x.stroke(); }
  txt(x, p.name, 36, 66, { w: 600, s: 30 });
  if (p.popular) mintPill(x, "Most popular", W - 30, 34, { a: "right", h: 38, s: 18, pad: 13 });
  const pw = txt(x, `₹${p.price.toLocaleString("en-IN")}`, 36, 164, { f: FD, w: 700, s: 66 });
  txt(x, p.price === 0 ? "forever" : "/month", 36 + pw + 10, 164, { s: 22, c: INK3 });
  para(x, p.tagline, 36, 218, W - 72, 32, { s: 22, c: INK2 });
  if (p.trialDays) txt(x, `${p.trialDays} days free, no card`, 36, 296, { w: 600, s: 22, c: MINT_300 });
  else txt(x, p.price === 0 ? "No card needed" : "Cancel any time", 36, 296, { s: 21, c: INK3 });
  return c;
}
const TASKS = ["Send the bill", "Who has paid?", "Fees due Friday", "Call back Riya", "GST this month?", "Chase ₹72,000", "Follow up today", "Remind Meera"];
export const TASK_COUNT = TASKS.length;
function task(s, i) {
  const label = TASKS[i], probe = mk(4, 4).x; setFont(probe, 600, 34, FB);
  const W = Math.ceil(probe.measureText(label).width) + 136, H = 96, { c, x } = mk(W, H, s);
  x.beginPath(); x.roundRect(3, 3, W - 6, H - 6, (H - 6) / 2); x.fillStyle = "rgba(16,21,21,0.92)"; x.fill(); x.strokeStyle = "rgba(242,203,126,0.55)"; x.lineWidth = 3; x.stroke();
  x.beginPath(); x.arc(52, H / 2, 24, 0, TAU); x.fillStyle = "rgba(242,203,126,0.2)"; x.fill();
  txt(x, "!", 52, H / 2 + 12, { f: FD, w: 700, s: 32, c: "#F2CB7E", a: "center" });
  txt(x, label, 92, H / 2 + 12, { w: 600, s: 34 });
  return c;
}

const PAINTERS = { lead, history, invoice, gst, pay, claim, stamp, schedule, wa, email, dues, pnl, sales, risk, assistant, draft, weekly, reports, team, security, phone };

/** Paint one card. Keys like "lang:1", "plan:2" and "task:5" take an index. */
export function paintCard(key, scale, options) {
  const [name, arg] = key.split(":");
  if (name === "lang") return lang(scale, Number(arg));
  if (name === "task") return task(scale, Number(arg));
  if (name === "plan") return plan(scale, options.plans[Number(arg)]);
  const painter = PAINTERS[name];
  if (!painter) throw new Error(`Unknown film card: ${key}`);
  return painter(scale, options);
}

// ---------------------------------------------------------------- street textures and glows
export function signCanvas(name, sub, bg, fg) {
  const { c, x } = mk(1024, 300, 0.5);
  x.fillStyle = bg; x.fillRect(0, 0, 1024, 300);
  x.globalAlpha = 0.4; x.strokeStyle = fg; x.lineWidth = 6; x.strokeRect(16, 16, 992, 268); x.globalAlpha = 1;
  let size = 110; setFont(x, 700, size, FD);
  while (x.measureText(name).width > 920 && size > 48) { size -= 4; setFont(x, 700, size, FD); }
  txt(x, name, 512, 170, { f: FD, w: 700, s: size, c: fg, a: "center" });
  txt(x, sub.toUpperCase(), 512, 238, { f: FM, w: 500, s: 28, c: fg, a: "center", t: 5 });
  return c;
}
export function windowsCanvas(r) {
  const { c, x } = mk(512, 256, 0.5);
  for (let i = 0; i < 3; i++) {
    const wx = 40 + i * 160, wy = 46, ww = 112, wh = 150, lit = r();
    x.fillStyle = "#1a1d1d"; x.fillRect(wx - 8, wy - 8, ww + 16, wh + 16);
    x.fillStyle = lit < 0.42 ? "#FFD49A" : lit < 0.62 ? "#D9ECFF" : "#121718"; x.fillRect(wx, wy, ww, wh);
    x.fillStyle = "rgba(0,0,0,0.55)"; x.fillRect(wx + ww / 2 - 3, wy, 6, wh); x.fillRect(wx, wy + wh * 0.45, ww, 6);
    if (lit < 0.62) { const g = x.createLinearGradient(wx, wy, wx, wy + wh); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.35)"); x.fillStyle = g; x.fillRect(wx, wy, ww, wh); }
  }
  return c;
}
export function interiorCanvas(r, warm) {
  const { c, x } = mk(512, 256, 0.5), g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#3a2a18"); g.addColorStop(0.45, warm); g.addColorStop(1, "#5a3e22"); x.fillStyle = g; x.fillRect(0, 0, 512, 256);
  const cols = ["#7a4b2a", "#2f6a4a", "#a8452f", "#c9a24b", "#3e5c8a", "#f1e3c2", "#6b3b5a"];
  for (const y of [70, 140, 208]) {
    x.fillStyle = "rgba(40,24,12,0.9)"; x.fillRect(0, y, 512, 8);
    for (let px = 8; px < 500;) { const w = 14 + r() * 30, h = 18 + r() * 38; x.fillStyle = cols[Math.floor(r() * cols.length)]; x.fillRect(px, y - h, w, h); px += w + 4 + r() * 10; }
  }
  const v = x.createRadialGradient(256, 128, 20, 256, 128, 300); v.addColorStop(0, "rgba(255,240,210,0.25)"); v.addColorStop(1, "rgba(0,0,0,0.35)"); x.fillStyle = v; x.fillRect(0, 0, 512, 256);
  return c;
}
export function roadCanvas() {
  const { c, x } = mk(512, 2048, 0.5), r = rng(5);
  x.fillStyle = "#151818"; x.fillRect(0, 0, 512, 2048);
  for (let i = 0; i < 6000; i++) { x.fillStyle = r() < 0.5 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.25)"; x.fillRect(r() * 512, r() * 2048, 3, 3); }
  x.fillStyle = "rgba(225,215,180,0.55)"; for (let y = 0; y < 2048; y += 256) x.fillRect(248, y, 16, 128);
  x.fillStyle = "rgba(225,215,180,0.32)"; x.fillRect(22, 0, 10, 2048); x.fillRect(480, 0, 10, 2048);
  return c;
}
/** One row of awning stripes per shop, so every awning shares one texture. */
/**
 * The far-off city that rings the street: dark silhouettes in the fog colour (so the fogged ground meets them
 * without a line), with water tanks, a few antennas and scattered lit windows. Wraps round horizontally.
 */
export function skylineCanvas(r) {
  const W = 2048, H = 128, { c, x } = mk(W, H), ink = "#071214";
  let px = 0;
  while (px < W) {
    const w = Math.min(W - px, 18 + r() * 70), h = 16 + Math.pow(r(), 1.7) * 92;
    x.fillStyle = ink; x.fillRect(px, H - h, w + 0.5, h);
    if (r() < 0.3) x.fillRect(px + w * (0.2 + r() * 0.5), H - h - 7, 9, 7); // water tank
    if (r() < 0.15) x.fillRect(px + w * 0.7, H - h - 14, 2, 14); // antenna
    for (let wy = H - h + 6; wy < H - 5; wy += 7) {
      for (let wx = px + 4; wx < px + w - 5; wx += 6) {
        if (r() < 0.075) { x.fillStyle = r() < 0.72 ? "rgba(255,198,130,0.6)" : "rgba(196,228,255,0.45)"; x.fillRect(wx, wy, 3, 2); }
      }
    }
    px += w + (r() < 0.25 ? 3 + r() * 12 : 0);
  }
  return c;
}
export function awningAtlas(rows) {
  const { c, x } = mk(256, rows.length * 16);
  rows.forEach(([a, b], k) => { for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? b : a; x.fillRect(i * 32, k * 16, 32, 16); } });
  return c;
}
export function glowCanvas() {
  const { c, x } = mk(256, 256), g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.16, "rgba(255,255,255,0.6)"); g.addColorStop(0.42, "rgba(255,255,255,0.14)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, 256, 256); return c;
}
export function glowRectCanvas() {
  // A soft rounded rectangle: only the shadow of a shape drawn off-canvas is visible (works in every browser).
  const { c, x } = mk(512, 512);
  x.shadowColor = "#fff"; x.shadowBlur = 60; x.shadowOffsetX = 1000;
  x.fillStyle = "#fff"; x.beginPath(); x.roundRect(110 - 1000, 110, 292, 292, 40); x.fill();
  return c;
}
export function washCanvas() {
  const { c, x } = mk(128, 128);
  const g = x.createLinearGradient(0, 128, 0, 0); g.addColorStop(0, "rgba(255,255,255,0.9)"); g.addColorStop(0.55, "rgba(255,255,255,0.25)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  x.globalCompositeOperation = "destination-in";
  const h = x.createLinearGradient(0, 0, 128, 0); h.addColorStop(0, "rgba(0,0,0,0)"); h.addColorStop(0.2, "#000"); h.addColorStop(0.8, "#000"); h.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = h; x.fillRect(0, 0, 128, 128);
  return c;
}
export function ringCanvas() {
  const { c, x } = mk(256, 256);
  x.strokeStyle = "#fff"; x.lineWidth = 14; x.shadowColor = "#fff"; x.shadowBlur = 18;
  x.beginPath(); x.arc(128, 128, 96, 0, TAU); x.stroke();
  return c;
}
export function iconCanvas(kind) {
  const { c, x } = mk(128, 128);
  x.strokeStyle = "#fff"; x.fillStyle = "#fff"; x.lineWidth = 10; x.lineCap = "round"; x.lineJoin = "round";
  if (kind === 0) { x.beginPath(); for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4 - Math.PI / 2, r = k % 2 ? 15 : 46; x.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); } x.closePath(); x.fill(); }
  if (kind === 1) txt(x, "₹", 64, 96, { f: FD, w: 700, s: 88, c: "#fff", a: "center" });
  if (kind === 2) { x.beginPath(); x.arc(50, 46, 16, 0, TAU); x.fill(); x.beginPath(); x.arc(50, 102, 30, Math.PI, 0); x.fill(); x.beginPath(); x.arc(88, 54, 12, 0, TAU); x.fill(); x.beginPath(); x.arc(90, 100, 22, Math.PI, 0); x.fill(); }
  if (kind === 3) { x.beginPath(); x.moveTo(18, 98); x.lineTo(48, 66); x.lineTo(70, 82); x.lineTo(104, 36); x.stroke(); x.beginPath(); x.arc(104, 36, 9, 0, TAU); x.fill(); }
  if (kind === 4) { x.beginPath(); x.arc(64, 66, 36, -0.2 * Math.PI, 1.45 * Math.PI); x.stroke(); x.beginPath(); x.moveTo(104, 30); x.lineTo(104, 62); x.lineTo(74, 52); x.closePath(); x.fill(); }
  return c;
}
