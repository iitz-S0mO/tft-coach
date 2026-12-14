// Dessine le HUD reçu du coach par-dessus le jeu (fenêtre transparente, clics traversants).
const cv = document.getElementById("c"), ctx = cv.getContext("2d"), panel = document.getElementById("panel");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let lastAt = 0;

function draw(h) {
  const W = window.innerWidth, H = window.innerHeight, dpr = window.devicePixelRatio || 1;
  cv.width = W * dpr; cv.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (!h || !h.fw) return;
  const sx = W / h.fw, sy = H / h.fh;
  const label = (x, y, t, col, right) => {
    ctx.font = "600 12px Segoe UI, system-ui, sans-serif";
    const tw = ctx.measureText(t).width + 8, lx = right ? x : x, ly = right ? y - 7 : Math.max(0, y - 17);
    ctx.fillStyle = col; ctx.fillRect(lx, ly, tw, 15);
    ctx.fillStyle = "#111"; ctx.fillText(t, lx + 4, ly + 11.5);
  };
  const box = (b, col, t, right) => {
    const x = b[0] * sx - 2, y = b[1] * sy - 2, w = b[2] * sx + 4, hh = b[3] * sy + 4;
    ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.strokeRect(x, y, w, hh);
    if (t) right ? label(x + w + 4, y + hh / 2, t, col, true) : label(x, y, t, col);
  };
  const a = h.advice || {};
  const sell = new Set(a.sell || []), put = new Set(a.put || []), out = new Set(a.out || []), buy = new Set(a.buy || []);
  // Boutique : vert = à acheter
  (h.shop || []).forEach((s) => {
    if (buy.has(s.name)) box(s.box, "#2ee66b", "ACHETER " + s.name);
    else if (s.nameBox) { // simplement lu : petit cadre jaune sur le nom
      const b = s.nameBox; ctx.strokeStyle = "rgba(255,214,10,.85)"; ctx.lineWidth = 1.5; ctx.strokeRect(b[0] * sx - 2, b[1] * sy - 2, b[2] * sx + 4, b[3] * sy + 4);
    }
  });
  // Unités : rouge = à vendre, bleu = à poser sur le plateau, orange = à remettre sur le banc
  const units = [...(h.bench || []).map((u) => ({ ...u, zone: "bench" })), ...(h.board || []).map((u) => ({ ...u, zone: "board" }))];
  units.forEach((u) => {
    if (!u.name) return; // unité pas encore nommée : on n'encombre pas l'écran
    if (u.zone === "bench" && sell.has(u.name)) box(u.box, "#ff3b3b", "VENDRE " + u.name);
    else if (u.zone === "bench" && put.has(u.name)) box(u.box, "#3d8bff", "POSER " + u.name);
    else if (u.zone === "board" && out.has(u.name)) box(u.box, "#ff9f1c", "AU BANC " + u.name);
  });
  // Objets : chaque fusion a sa couleur ; les 2 objets et le champion qui doit le porter sont encadrés pareil
  const PAL = ["#ff4fd8", "#00e5ff", "#b98cff", "#ffe14d"];
  const usedSlot = new Set(), usedUnit = new Set();
  (a.crafts || []).forEach((c, i) => {
    const col = PAL[i % PAL.length];
    const slots = [];
    c.parts.forEach((p) => { const k = (h.items || []).findIndex((it, j) => !usedSlot.has(j) && it.name === p); if (k >= 0) { usedSlot.add(k); slots.push(k); } });
    if (slots.length !== c.parts.length) return;
    slots.forEach((k) => box(h.items[k].box, col, (c.parts.length > 1 ? "Fusionne → " : "Donne → ") + c.label, true));
    const ui = units.findIndex((u, j) => !usedUnit.has(j) && u.name === c.to);
    if (ui >= 0) { usedUnit.add(ui); box(units[ui].box, col, c.label + " ici"); }
  });
  (h.items || []).forEach((it, j) => { if (!it.name) box(it.box, "#ff4d4d", "?", true); });
  if (h.level) label(h.level.box[0] * sx, h.level.box[1] * sy, "Niv. " + h.level.v, "#ffd60a");
  if (h.gold && h.gold.v != null) label(h.gold.box[0] * sx, h.gold.box[1] * sy, "Or " + h.gold.v, "#ffd60a");
  panel.innerHTML = a.comp ? `<div class="t">${esc(a.comp)}</div>` +
    (a.buy && a.buy.length ? `<div>Achète : <b>${a.buy.map(esc).join(", ")}</b></div>` : "") +
    (a.craft && a.craft.length ? `<div>Objets : ${a.craft.map(esc).join(" · ")}</div>` : "") +
    (a.place ? `<div class="m">${esc(a.place)}</div>` : "") +
    `<div class="m"><span style="color:#2ee66b">■</span> acheter · <span style="color:#ff3b3b">■</span> vendre · <span style="color:#3d8bff">■</span> poser · même couleur = fusionner / donner</div>` +
    (units.some((u) => !u.name) ? `<div class="m">${units.filter((u) => !u.name).length} unité(s) pas encore reconnue(s) : nomme-les dans le coach (Alt+C)</div>` : "") +
    `<div class="m">Alt+H : cacher le HUD · Alt+P : mode capture d'écran</div>` : "";
}

window.desktop.onHud((h) => { lastAt = Date.now(); draw(h); });
// plus de lecture depuis 6 s (jeu fermé, lecture arrêtée) : on efface
setInterval(() => { if (Date.now() - lastAt > 6000) { draw(null); panel.innerHTML = ""; } }, 2000);
window.addEventListener("resize", () => draw(null));
