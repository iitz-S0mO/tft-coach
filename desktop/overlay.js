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
  (h.shop || []).forEach((s) => box(s.box, s.buy ? "#3ecf8e" : s.sure ? "#ffd60a" : "#ff9f1c", (s.buy ? "✔ " : "") + s.name));
  if (h.level) box(h.level.box, "#ffd60a", "Niv. " + h.level.v);
  if (h.gold) box(h.gold.box, h.gold.v == null ? "#ff4d4d" : "#ffd60a", h.gold.v == null ? "Or ?" : "Or " + h.gold.v);
  (h.bench || []).forEach((b) => box(b.box, b.star ? "#ffd60a" : "#ff9f1c", b.star ? "★".repeat(b.star) : "★?"));
  (h.board || []).forEach((b) => box(b.box, b.star ? "#7cf3ff" : "#ff9f1c", b.star ? "★".repeat(b.star) : "★?"));
  (h.items || []).forEach((it) => box(it.box, it.name ? (it.sure ? "#ffd60a" : "#ff9f1c") : "#ff4d4d", it.label, true));
  const a = h.advice || {};
  panel.innerHTML = a.comp ? `<div class="t">${esc(a.comp)}</div>` +
    (a.buy && a.buy.length ? `<div>Achète : <b>${a.buy.map(esc).join(", ")}</b></div>` : "") +
    (a.craft && a.craft.length ? `<div>Objets : ${a.craft.map(esc).join(" · ")}</div>` : "") +
    (a.place ? `<div class="m">${esc(a.place)}</div>` : "") +
    `<div class="m">Alt+H : cacher le HUD · Alt+C : ouvrir le coach</div>` : "";
}

window.desktop.onHud((h) => { lastAt = Date.now(); draw(h); });
// plus de lecture depuis 6 s (jeu fermé, lecture arrêtée) : on efface
setInterval(() => { if (Date.now() - lastAt > 6000) { draw(null); panel.innerHTML = ""; } }, 2000);
window.addEventListener("resize", () => draw(null));
