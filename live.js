// Lecture en direct de l'écran TFT : capture (getDisplayMedia), reconnaissance de texte
// (Tesseract.js, fichiers dans vendor/) et HUD de couleur sur l'aperçu.
// On ne lit que l'image de l'écran : rien n'est injecté dans le jeu.
(function () {
  const $ = (s) => document.querySelector(s);
  const cv = $("#hud"), ctx = cv.getContext("2d");
  const frame = document.createElement("canvas"), fctx = frame.getContext("2d", { willReadFrequently: true });
  const video = document.createElement("video");
  video.muted = true; video.playsInline = true;

  // Une seule zone : le bas de l'écran (barre de boutique + niveau + or).
  // Les noms, l'or et le niveau y sont cherchés automatiquement, où qu'ils soient.
  const DEFAULT = {
    hud: { x: 0, y: 0.72, w: 1, h: 0.28, label: "Barre du bas (boutique, or, niveau)" },
    items: { x: 0.004, y: 0.2, w: 0.04, h: 0.5, label: "Objets (les 10 cases)" },
  };
  const ZKEY = "tft-coach-zones-v2";
  let Z;
  try { Z = Object.assign(JSON.parse(JSON.stringify(DEFAULT)), JSON.parse(localStorage.getItem(ZKEY) || "{}")); } catch (e) { Z = JSON.parse(JSON.stringify(DEFAULT)); }
  const saveZ = () => { try { localStorage.setItem(ZKEY, JSON.stringify(Z)); } catch (e) {} };

  let live = false, still = null, calib = false, busy = false, workers = null, last = null, prevKey = "", stable = 0, prevApplied = null;
  const status = (t) => ($("#livestatus").textContent = t);

  // ---------- Reconnaissance de texte ----------
  async function getWorkers() {
    if (workers) return workers;
    status("Chargement du lecteur de texte (≈ 7 Mo, une seule fois)…");
    const base = new URL("vendor/", location.href).href;
    const opts = { workerPath: base + "worker.min.js", corePath: base, langPath: base + "lang", gzip: true };
    const txt = await Tesseract.createWorker("eng", 1, opts);
    await txt.setParameters({ tessedit_pageseg_mode: "11" }); // texte épars : chaque mot avec sa position
    const num = await Tesseract.createWorker("eng", 1, opts);
    await num.setParameters({ tessedit_pageseg_mode: "7", tessedit_char_whitelist: "0123456789" });
    return (workers = { txt, num });
  }

  // Copie une zone (en pixels) agrandie ; mode "white" ne garde que le texte blanc (enlève les icônes colorées).
  function cropPx(x, y, w, h, k, mode) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext("2d", { willReadFrequently: true });
    g.imageSmoothingQuality = "high";
    g.drawImage(frame, x, y, w, h, 0, 0, c.width, c.height);
    let ink = 0;
    if (mode === "white") {
      const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
        const on = mn > 150 && mx - mn < 45;
        if (on) ink++;
        d[i] = d[i + 1] = d[i + 2] = on ? 0 : 255;
      }
      g.putImageData(img, 0, 0);
      // marge blanche : Tesseract lit mal un chiffre collé au bord
      const p = document.createElement("canvas"), m = Math.round(c.height * 0.5);
      p.width = c.width + 2 * m; p.height = c.height + 2 * m;
      const pg = p.getContext("2d"); pg.fillStyle = "#fff"; pg.fillRect(0, 0, p.width, p.height); pg.drawImage(c, m, m);
      return { c: p, ink };
    }
    return { c, ink };
  }

  const clean = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z]/g, "");
  function lev(a, b) {
    const m = a.length, n = b.length, r = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) { let p = r[0]; r[0] = i; for (let j = 1; j <= n; j++) { const t = r[j]; r[j] = Math.min(r[j] + 1, r[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } }
    return r[n];
  }
  let NAMES = null;
  function bestName(raw) {
    const q = clean(raw);
    if (q.length < 3) return { name: null, score: 0 };
    NAMES = NAMES || window.TFTApp.names.map((n) => [n, clean(n.replace(/ (K\/DA|TD)$/, ""))]);
    let best = { name: null, score: 0 };
    NAMES.forEach(([n, c]) => {
      let s = 1 - lev(q, c) / Math.max(q.length, c.length);
      if (c.length >= 5 && q.length >= c.length - 2 && q.startsWith(c.slice(0, c.length - 2))) s = Math.max(s, 0.8);
      if (s > best.score) best = { name: n, score: s };
    });
    return best;
  }

  // Regroupe les mots en lignes puis en expressions de 2 mots proches (« Twisted Fate », « Dr. Mundo »…).
  function phrases(words) {
    const out = [], rows = [];
    words.slice().sort((a, b) => a.cy - b.cy).forEach((w) => {
      const r = rows.find((r) => Math.abs(r.cy - w.cy) < w.h * 0.6);
      if (r) r.ws.push(w); else rows.push({ cy: w.cy, ws: [w] });
    });
    rows.forEach((r) => {
      r.ws.sort((a, b) => a.x0 - b.x0);
      r.ws.forEach((w, i) => {
        out.push(w);
        const n = r.ws[i + 1];
        if (n && n.x0 - w.x1 < w.h * 1.3) out.push({ text: w.text + " " + n.text, x0: w.x0, x1: n.x1, y0: Math.min(w.y0, n.y0), y1: Math.max(w.y1, n.y1), cy: w.cy, h: w.h });
      });
    });
    return out;
  }

  async function analyse() {
    const w = await getWorkers();
    const W = frame.width, H = frame.height, z = Z.hud;
    const zx = Math.round(z.x * W), zy = Math.round(z.y * H), zw = Math.round(z.w * W), zh = Math.round(z.h * H);
    const k = Math.min(3, Math.max(1, 500 / zh));
    const ocr = async (mode) => {
      const { c } = cropPx(zx, zy, zw, zh, k, mode);
      const r = await w.txt.recognize(c, {}, { blocks: true, text: true });
      const pad = mode === "white" ? (c.height - zh * k) / 2 : 0;
      const out = [];
      (r.data.blocks || []).forEach((b) => b.paragraphs.forEach((p) => p.lines.forEach((l) => l.words.forEach((wd) => {
        const x0 = zx + (wd.bbox.x0 - pad) / k, x1 = zx + (wd.bbox.x1 - pad) / k, y0 = zy + (wd.bbox.y0 - pad) / k, y1 = zy + (wd.bbox.y1 - pad) / k;
        out.push({ text: wd.text, conf: wd.confidence, x0, x1, y0, y1, cy: (y0 + y1) / 2, h: Math.max(4, y1 - y0) });
      }))));
      return out;
    };
    const words = await ocr();
    // 1) Boutique : la ligne qui contient le plus de noms de champions.
    const findShop = (ws) => {
      const cands = phrases(ws).map((p) => ({ ...p, ...bestName(p.text) })).filter((p) => p.name && p.score >= 0.65);
      const rows = [];
      cands.forEach((p) => { const row = rows.find((r) => Math.abs(r.cy - p.cy) < p.h); if (row) row.ps.push(p); else rows.push({ cy: p.cy, ps: [p] }); });
      rows.sort((a, b) => b.ps.length - a.ps.length || b.cy - a.cy);
      let shop = [];
      if (rows.length) {
        rows[0].ps.sort((a, b) => b.score - a.score || (b.x1 - b.x0) - (a.x1 - a.x0)).forEach((p) => {
          if (!shop.some((s) => p.x0 < s.x1 && s.x0 < p.x1)) shop.push(p);
        });
        shop.sort((a, b) => a.x0 - b.x0);
      }
      return { shop: shop.slice(0, 5), cy: rows.length ? rows[0].cy : null };
    };
    let found = findShop(words);
    // 2e passage sur le texte blanc seul si la boutique est mal lue
    if (found.shop.length < 3) { const f2 = findShop(await ocr("white")); if (f2.shop.length > found.shop.length) found = f2; }
    const shop = found.shop;
    const nameY = found.cy;

    // 2) Niveau : « Niv. 1 » / « Lvl. 7 » (souvent lu « liv. »).
    let level = null;
    const lw = words.find((x) => /^(niv|lvl|liv|lv|nv|iv)\.?\d{0,2}$/i.test(x.text.trim()));
    if (lw) {
      const nx = words.filter((x) => /^\d{1,2}$/.test(x.text) && Math.abs(x.cy - lw.cy) < lw.h && x.x0 > lw.x0 && x.x0 - lw.x1 < lw.h * 3).sort((a, b) => a.x0 - b.x0)[0];
      const inl = lw.text.match(/(\d{1,2})$/);
      let v = nx ? +nx.text : inl ? +inl[1] : null;
      if (v == null) {
        const { c: lc, ink } = cropPx(lw.x1, lw.y0 - lw.h * 0.4, lw.h * 2.2, lw.h * 1.8, Math.max(1, 70 / (lw.h * 1.8)), "white");
        const m = ink > 5 ? (await w.num.recognize(lc)).data.text.match(/\d{1,2}/) : null;
        if (m) v = +m[0];
      }
      if (v >= 1 && v <= 10) level = { v, box: [lw.x0, lw.y0, (nx ? nx.x1 : lw.x1) - lw.x0, lw.h] };
    }

    // 3) Or : chiffres blancs au centre de la barre, à une distance fixe du « Niv. » (proportionnelle à la hauteur d'écran).
    let gold = null;
    const readGold = async (gx, gy, gw, gh) => {
      gx = Math.max(0, gx); gw = Math.min(gw, W - gx);
      if (gw < 5) return null;
      const { c: gc, ink } = cropPx(gx, gy, gw, gh, Math.min(5, Math.max(1, 90 / gh)), "white");
      let v = null;
      if (ink > 8) { const m = (await w.num.recognize(gc)).data.text.match(/\d+/); if (m && +m[0] <= 999) v = +m[0]; }
      return { v, box: [gx, gy, gw, gh] };
    };
    if (lw) {
      gold = await readGold(lw.x0 + 0.53 * H, lw.cy - lw.h * 1.4, 0.2 * H, lw.h * 2.8);
    }
    if (!gold || gold.v == null) {
      // repli : juste à droite des pourcentages de chances
      const pct = [];
      words.filter((x) => /%/.test(x.text) && (!lw || Math.abs(x.cy - lw.cy) < lw.h * 1.5)).sort((a, b) => a.x0 - b.x0)
        .forEach((x) => { if (!pct.length || (pct.length < 5 && x.x0 - pct[pct.length - 1].x1 < 0.08 * W)) pct.push(x); });
      if (pct.length) {
        const rowY = pct.reduce((a, b) => a + b.cy, 0) / pct.length, hh = pct[0].h;
        const g2 = await readGold(Math.max(...pct.map((x) => x.x1)) + 0.01 * W, rowY - hh * 1.3, 0.2 * W, hh * 2.6);
        if (g2 && (g2.v != null || !gold)) gold = g2;
      }
    }

    // 4) Banc et plateau : barres de vie vertes + couleur du petit cadre (bronze/argent/or/turquoise = 1/2/3/4★).
    const { bench, board } = findUnits(nameY);
    const items = readItems();
    lastWords = words.map((w) => [w.text, Math.round(w.x0), Math.round(w.cy)]);
    return { shop, level, gold, bench, board, items };
  }

  // ---------- Objets : 10 cases en colonne, reconnues par comparaison avec des modèles appris ----------
  const TKEY = "tft-coach-itemtpl-v1";
  let TPL = {};
  try { TPL = Object.assign({}, window.TFT.itemTemplates || {}, JSON.parse(localStorage.getItem(TKEY) || "{}")); } catch (e) { TPL = Object.assign({}, window.TFT.itemTemplates || {}); }
  const saveT = () => { try { localStorage.setItem(TKEY, JSON.stringify(TPL)); } catch (e) {} };
  const SIG = 6;
  // Repère tout seul la colonne des 10 cases d'objets à gauche : on cherche deux longues lignes
  // verticales (bords des cases) puis une suite régulière de bords horizontaux.
  let autoSlots = null, autoAt = 0;
  function detectItemColumn() {
    const W = frame.width, H = frame.height;
    const rw = Math.max(20, Math.round(W * 0.09)), y0r = Math.round(H * 0.04), rh = Math.round(H * 0.9);
    const d = fctx.getImageData(0, y0r, rw, rh).data;
    const L = new Float32Array(rw * rh);
    for (let i = 0; i < L.length; i++) L[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
    const V = new Float32Array(rw);
    for (let y = 0; y < rh; y++) for (let x = 1; x < rw; x++) V[x] += Math.abs(L[y * rw + x] - L[y * rw + x - 1]);
    const sm = (A) => A.map((_, i) => (A[i - 1] || 0) + A[i] + (A[i + 1] || 0));
    const Vs = sm(V);
    const dMin = Math.max(8, Math.round(W * 0.009)), dMax = Math.round(W * 0.05);
    const cands = [];
    for (let xl = 1; xl < rw - dMin; xl++) for (let w = dMin; w <= dMax && xl + w < rw; w++) cands.push({ s: Math.min(Vs[xl], Vs[xl + w]), xl, w });
    cands.sort((p, q) => q.s - p.s);
    // on teste les meilleures paires de bords verticaux et on garde celle qui donne la suite de cases la plus nette
    let win = null;
    cands.slice(0, 40).forEach(({ xl, w }) => {
      const Hh = new Float32Array(rh);
      for (let y = 1; y < rh; y++) { let a = 0; for (let x = xl; x <= xl + w; x++) a += Math.abs(L[y * rw + x] - L[(y - 1) * rw + x]); Hh[y] = a; }
      const Hs = sm(Hh);
      const mean = Hs.reduce((p, q) => p + q, 0) / rh || 1;
      // bords verticaux gauche/droite ligne par ligne (cumulés) pour vérifier chaque case
      const cum = (x) => { const c = new Float32Array(rh + 1); for (let y = 0; y < rh; y++) { let e = 0; for (let dx = -1; dx <= 1; dx++) { const xx = Math.min(rw - 1, Math.max(1, x + dx)); e = Math.max(e, Math.abs(L[y * rw + xx] - L[y * rw + xx - 1])); } c[y + 1] = c[y] + e; } return c; };
      const cl = cum(xl), cr = cum(xl + w);
      const vmean = (cl[rh] + cr[rh]) / (2 * rh) || 1;
      for (let P = Math.round(w * 1.05); P <= Math.round(w * 1.45); P++) {
        for (let y = 0; y + 9 * P + w < rh; y++) {
          let sc = 0;
          for (let k = 0; k < 10; k++) {
            const t = y + k * P, vb = Math.min(cl[t + w] - cl[t], cr[t + w] - cr[t]) / (w * vmean);
            sc += Math.min(Hs[t], Hs[t + w]) / mean * Math.min(1.5, vb);
          }
          sc /= 10;
          if (!win || sc > win.sc) win = { sc, xl, w, y, P };
        }
      }
    });
    if (!win || win.sc < 2.5) return null;
    const { xl, w } = win, bp = win;
    return Array.from({ length: 10 }, (_, k) => [xl, y0r + bp.y + k * bp.P, w, w]);
  }
  function itemSlots() {
    const W = frame.width, H = frame.height;
    if ($("#itemauto").checked) {
      if (!autoSlots || Date.now() - autoAt > 5000 || autoSlots.W !== W) {
        const r = detectItemColumn();
        if (r) { autoSlots = r; autoSlots.W = W; }
        autoAt = Date.now();
      }
      return autoSlots || []; // colonne d'objets introuvable : on ne lit rien plutôt que n'importe quoi
    }
    const z = Z.items;
    const cw = z.w * W, ch = (z.h * H) / 10, side = Math.min(cw, ch) * 0.82;
    return Array.from({ length: 10 }, (_, i) => {
      const cx = z.x * W + cw / 2, cy = z.y * H + ch * (i + 0.5);
      return [cx - side / 2, cy - side / 2, side, side];
    });
  }
  // empreinte : 10×10 couleurs moyennes de l'intérieur de la case
  const sc = document.createElement("canvas"); sc.width = sc.height = SIG;
  const sctx = sc.getContext("2d", { willReadFrequently: true });
  function signature(b, dx = 0, dy = 0) {
    sctx.imageSmoothingQuality = "high";
    sctx.drawImage(frame, b[0] + b[2] * (0.12 + dx), b[1] + b[3] * (0.12 + dy), b[2] * 0.76, b[3] * 0.76, 0, 0, SIG, SIG);
    const d = sctx.getImageData(0, 0, SIG, SIG).data, out = [];
    for (let i = 0; i < d.length; i += 4) out.push(d[i], d[i + 1], d[i + 2]);
    return out;
  }
  function readItems() {
    return itemSlots().map((box) => {
      const sig = signature(box);
      let lum = 0; for (let i = 0; i < sig.length; i += 3) lum += sig[i] * 0.3 + sig[i + 1] * 0.59 + sig[i + 2] * 0.11;
      lum /= sig.length / 3;
      if (lum < 35) return { box, sig, empty: true };
      // on essaie de petits décalages pour tolérer une case un peu mal cadrée
      const tries = [];
      const SH = [-0.2, -0.1, 0, 0.1, 0.2];
      for (const dx of SH) for (const dy of SH) tries.push(dx || dy ? signature(box, dx, dy) : sig);
      let best = { name: null, d: 1e9 };
      Object.entries(TPL).forEach(([name, list]) => list.forEach((t) => {
        if (t.length !== sig.length) return;
        tries.forEach((q) => {
          let d = 0; for (let i = 0; i < t.length; i++) d += Math.abs(t[i] - q[i]);
          d /= t.length; if (d < best.d) best = { name, d };
        });
      }));
      return { box, sig, name: best.d < 45 ? best.name : null, sure: best.d < 28, d: best.d };
    });
  }
  function teach(i, name) {
    const it = last && last.items && last.items[i];
    if (!it || !name) return;
    (TPL[name] = TPL[name] || []).push(it.sig);
    if (TPL[name].length > 4) TPL[name].shift();
    saveT();
    tick();
  }

  function starOf([r, g, b]) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (g > r + 25 && b > r + 15) return 4;              // vert-bleu
    if (mx - mn < 40 && mx > 120) return 2;              // argent
    if (r > 150 && g / r > 0.78 && b < g - 30) return 3; // or
    if (r > g && g > b) return 1;                        // bronze
    return 0;
  }
  function findUnits(nameY) {
    const W = frame.width, H = frame.height;
    const yA = Math.round(H * 0.15), yB = Math.round(Z.hud.y * H);
    if (yB <= yA) return { bench: [], board: [] };
    const img = fctx.getImageData(0, yA, W, yB - yA).data;
    const minRun = Math.max(10, W * 0.012), maxGap = Math.max(3, Math.round(W * 0.003));
    const bars = [];
    for (let y = 0; y < yB - yA; y++) {
      // une barre de vie peut être coupée par de petits traits (paliers de PV des unités costauds) : on tolère des trous
      let start = -1, lastG = -1;
      for (let x = 0; x <= W; x++) {
        const i = (y * W + x) * 4;
        const g = img[i + 1], green = x < W && g > 110 && img[i] < g * 0.55 && img[i + 2] < g * 0.55; // vert vif ou plus foncé selon l'unité
        if (green) { if (start < 0) start = x; lastG = x; continue; }
        if (start >= 0 && (x - lastG > maxGap || x === W)) {
          const x0 = start, x1 = lastG + 1, Y = y + yA;
          if (x1 - x0 >= minRun) {
            const b = bars.find((b) => Y - b.y1 <= 2 && x0 < b.x1 + 4 && b.x0 < x1 + 4);
            if (b) { b.y1 = Y; b.x0 = Math.min(b.x0, x0); b.x1 = Math.max(b.x1, x1); } else bars.push({ x0, x1, y0: Y, y1: Y });
          }
          start = -1;
        }
      }
    }
    const benchMin = nameY != null ? nameY - 0.42 * H : 0.57 * H;
    const boardMin = benchMin - 0.3 * H;
    // une barre épaisse = ta petite légende (avatar), on l'ignore
    const units = bars.filter((b) => b.y0 > boardMin && b.y1 - b.y0 + 1 <= Math.max(3, H * 0.0075)).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0).map((b) => {
      // couleur moyenne du cadre à gauche de la barre (on ignore le fond sombre, le vert et le violet du plateau)
      const sx = Math.max(0, Math.round(b.x0 - 0.012 * W)), sw = Math.max(1, Math.round(b.x0 - sx)), sy = Math.max(0, b.y0 - 3), sh = b.y1 - b.y0 + 8;
      const d = fctx.getImageData(sx, sy, sw, sh).data;
      let R = 0, G = 0, B = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] + d[i + 1] + d[i + 2] < 200 || (d[i + 1] > 110 && d[i] < d[i + 1] * 0.55) || d[i + 2] > d[i] + 20) continue;
        R += d[i]; G += d[i + 1]; B += d[i + 2]; n++;
      }
      return { y: b.y0, box: [sx, b.y0 - 4, b.x1 - sx, b.y1 - b.y0 + 8], star: n ? starOf([R / n, G / n, B / n]) : 0 };
    });
    return { bench: units.filter((u) => u.y > benchMin).sort((a, b) => a.box[0] - b.box[0]), board: units.filter((u) => u.y <= benchMin) };
  }

  // ---------- HUD ----------
  const COL = { ok: "#ffd60a", unsure: "#ff9f1c", bad: "#ff4d4d", zone: "#ff9f1c" };
  function draw() {
    if (!frame.width) return;
    const W = cv.clientWidth || 600, H = Math.round(W * frame.height / frame.width);
    if (cv.width !== W) cv.width = W;
    if (cv.height !== H) cv.height = H;
    ctx.drawImage(frame, 0, 0, W, H);
    const sx = W / frame.width, sy = H / frame.height;
    const label = (x, y, text, color) => {
      ctx.font = "600 12px system-ui,sans-serif";
      const tw = ctx.measureText(text).width + 8;
      ctx.fillStyle = color; ctx.fillRect(x, Math.max(0, y - 17), tw, 16);
      ctx.fillStyle = "#111"; ctx.fillText(text, x + 4, Math.max(12, y - 5));
    };
    const box = (b, col, text) => {
      const x = b[0] * sx - 2, y = b[1] * sy - 2, w = b[2] * sx + 4, h = b[3] * sy + 4;
      ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.strokeRect(x, y, w, h);
      if (text) label(x, y, text, col);
    };
    const zs = calib ? Object.values(Z) : [Z.hud];
    zs.forEach((z) => { ctx.setLineDash([6, 4]); ctx.strokeStyle = COL.zone; ctx.lineWidth = 2; ctx.strokeRect(z.x * W, z.y * H, z.w * W, z.h * H); ctx.setLineDash([]); });
    if (calib) { zs.forEach((z) => { ctx.fillStyle = COL.zone; ctx.fillRect((z.x + z.w) * W - 10, (z.y + z.h) * H - 10, 10, 10); label(z.x * W + 4, z.y * H + 18, z.label, COL.zone); }); return; }
    if (!last) return;
    last.shop.forEach((s) => box([s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0], s.score >= 0.85 ? COL.ok : COL.unsure, s.score >= 0.85 ? s.name : s.name + " ?"));
    if (last.level) box(last.level.box, COL.ok, "Niv. " + last.level.v);
    if (last.gold) box(last.gold.box, last.gold.v == null ? COL.bad : COL.ok, last.gold.v == null ? "Or ?" : "Or " + last.gold.v);
    const ut = (b) => (b.name ? b.name + " " : "? ") + (b.star ? "★".repeat(b.star) : "★?");
    last.bench.forEach((b) => box(b.box, b.name ? COL.ok : COL.unsure, ut(b)));
    last.board.forEach((b) => box(b.box, b.name ? "#7cf3ff" : COL.unsure, ut(b)));
    (last.items || []).forEach((it) => {
      if (it.empty) return;
      const nm = it.name ? window.TFTApp.itemShort(it.name) : "?";
      const col = !it.name ? COL.bad : it.sure ? COL.ok : COL.unsure;
      box(it.box, col);
      ctx.font = "600 10px system-ui,sans-serif";
      const t = it.name && !it.sure ? nm + "?" : nm, tw = ctx.measureText(t).width + 6, lx = (it.box[0] + it.box[2]) * sx + 4, ly = (it.box[1] + it.box[3] * 0.5) * sy - 6;
      ctx.fillStyle = col; ctx.fillRect(lx, ly, tw, 12); ctx.fillStyle = "#111"; ctx.fillText(t, lx + 3, ly + 10);
    });
  }

  // ---------- Boucle ----------
  function grab() {
    const src = still || video;
    const w = src.videoWidth || src.naturalWidth || src.width, h = src.videoHeight || src.naturalHeight || src.height;
    if (!w || !h) return false;
    if (frame.width !== w) frame.width = w;
    if (frame.height !== h) frame.height = h;
    fctx.drawImage(src, 0, 0, w, h);
    return true;
  }
  async function tick() {
    if (window.__coachPaused) return; // mode capture d'écran (version bureau)
    if (busy || calib) { if (!busy) grab(); draw(); return; }
    if (!grab()) return;
    draw();
    busy = true;
    try {
      const t0 = performance.now();
      last = await analyse();
      draw();
      const st = (a) => a.map((b) => (b.star ? b.star + "★" : "?")).join(" ");
      const bs = (last.board.length ? ` · plateau : ${st(last.board)}` : "") + (last.bench.length ? ` · banc : ${st(last.bench)}` : "");
      status(`Boutique : ${last.shop.map((s) => s.name).join(", ") || "rien de lu"} · or ${last.gold?.v ?? "?"} · niveau ${last.level?.v ?? "?"}${bs} · ${Math.round(performance.now() - t0)} ms`);
      lastBought = [];
      checkNewGame();
      sync();
      nameUnits(lastBought);
      draw();
      sendHud();
    } catch (e) { status("Erreur de lecture : " + e.message); }
    busy = false;
  }
  // Applique quand la lecture est identique deux fois de suite (évite le clignotement).
  // Achat détecté : un nom disparaît de la boutique et l'or baisse de son coût → il part sur le banc.
  function sync() {
    if (!$("#autosync").checked || !last) return;
    const shop = last.shop.map((s) => s.name);
    const gold = last.gold?.v ?? null, level = last.level?.v ?? null;
    const key = shop.join(",") + "|" + gold + "|" + level + "|" + (last.items || []).map((it) => it.name || (it.empty ? "" : "?")).join(",");
    stable = key === prevKey ? stable + 1 : 0;
    prevKey = key;
    if (!(stable === 1 || still)) return;
    let bought = [];
    if (prevApplied && gold != null && prevApplied.gold != null && gold < prevApplied.gold) {
      const left = shop.slice();
      const gone = prevApplied.shop.filter((n) => { const i = left.indexOf(n); if (i >= 0) { left.splice(i, 1); return false; } return true; });
      const cost = gone.reduce((a, n) => a + window.TFTApp.cost(n), 0);
      if (gone.length && gone.length < prevApplied.shop.length && cost === prevApplied.gold - gold) bought = gone;
    }
    const items = (last.items || []).filter((it) => it.name).map((it) => it.name);
    const readItemsOk = items.length > 0 && (last.items || []).every((it) => it.empty || it.name);
    lastBought = bought;
    window.TFTApp.apply({ shop, gold, level, bought, items: readItemsOk ? items : null });
    prevApplied = { shop, gold };
  }

  // ---------- Qui est où : on suit chaque barre de vie du banc / plateau ----------
  // Un achat va sur la première case libre du banc ; une unité déplacée garde son nom ;
  // un clic sur une unité dans l'aperçu permet de corriger son nom.
  let unitMap = [], pending = [], lastBought = [], unitsKey = "", lastWords = [], lastLevel = null;
  const LOOK = {}; // apparence apprise de chaque champion (histogramme de couleurs)
  // Version bureau, Alt+S : enregistre l'image vue par l'appli + ce qu'elle a lu (pour corriger les réglages).
  window.__coachSnapshot = () => ({
    png: frame.width ? frame.toDataURL("image/png") : null,
    info: JSON.stringify({ w: frame.width, h: frame.height, status: $("#livestatus").textContent, words: lastWords,
      shop: last && last.shop.map((s) => s.name), gold: last && last.gold, level: last && last.level, slots: last && (last.items || []).map((i) => i.box.map(Math.round)) }),
  });
  const ucenter = (b) => [b.box[0] + b.box[2] / 2, b.box[1]];
  // Apparence d'une unité : couleurs sous sa barre de vie, sans le fond violet du plateau.
  function unitSig(b) {
    const w = b.box[2], x0 = Math.max(0, Math.round(b.box[0] + w * 0.25)), x1 = Math.min(frame.width, Math.round(b.box[0] + w * 0.95));
    const y0 = Math.round(b.box[1] + w * 0.2), y1 = Math.min(frame.height, Math.round(b.box[1] + w * 1.0));
    if (x1 <= x0 || y1 <= y0) return null;
    const d = fctx.getImageData(x0, y0, x1 - x0, y1 - y0).data, h = new Float32Array(64);
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], bl = d[i + 2], mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
      if (bl > g && r > g && mx - mn < 150 && (bl - g) > 25) continue; // fond violet / lavande
      h[(r >> 6) * 16 + (g >> 6) * 4 + (bl >> 6)]++; n++;
    }
    if (n < 20) return null;
    for (let i = 0; i < 64; i++) h[i] /= n;
    return Array.from(h);
  }
  const simil = (p, q) => { if (!p || !q) return 0; let s = 0; for (let i = 0; i < p.length; i++) s += Math.min(p[i], q[i]); return s; };
  const learn = (name, sig) => { if (!name || !sig) return; (LOOK[name] = LOOK[name] || []).push(sig); if (LOOK[name].length > 6) LOOK[name].shift(); };
  const lookScore = (name, sig) => Math.max(0, ...(LOOK[name] || []).map((t) => simil(t, sig)));

  function nameUnits(bought) {
    if (!last) return;
    const W = frame.width, H = frame.height, tx = 0.035 * W, ty = 0.045 * H;
    const bars = [...last.bench.map((b) => Object.assign(b, { zone: "bench" })), ...last.board.map((b) => Object.assign(b, { zone: "board" }))];
    bars.forEach((b) => (b.sig = unitSig(b)));
    const used = new Set(), near = new Set();
    bars.forEach((b, k) => {
      const [cx, cy] = ucenter(b);
      let bi = -1, bd = 1e9;
      unitMap.forEach((e, j) => {
        const d = Math.abs(e.x - cx) / tx + Math.abs(e.y - cy) / ty;
        if (d < 2) near.add(k);
        if (used.has(j) || d >= 2) return;
        // même place mais apparence très différente : ce n'est sans doute plus la même unité
        if (e.name && b.sig && e.sig && simil(e.sig, b.sig) < 0.3) return;
        if (d < bd) { bd = d; bi = j; }
      });
      if (bi >= 0) { used.add(bi); b.name = unitMap[bi].name; }
    });
    unitMap.forEach((e, j) => { if (!used.has(j) && e.name) pending.push({ ...e, ttl: 6 }); });
    // un achat arrive sur une case du banc qui était vide juste avant
    bars.filter((b, k) => b.zone === "bench" && !near.has(k) && !b.name).sort((a, b) => a.box[0] - b.box[0])
      .forEach((b) => { if (bought.length) { b.name = bought.shift(); learn(b.name, b.sig); } });
    // unités déplacées / pas encore nommées : on cherche l'apparence la plus proche parmi ce qu'on connaît
    bars.filter((b) => !b.name).forEach((b) => {
      let best = null, bs = 0;
      pending.forEach((p, i) => { const s = Math.max(simil(p.sig, b.sig), lookScore(p.name, b.sig)) + 0.05; if (s > bs) { bs = s; best = { i, name: p.name }; } });
      Object.keys(LOOK).forEach((n) => { const s = lookScore(n, b.sig); if (s > bs) { bs = s; best = { name: n }; } });
      if (best && bs >= 0.62) { b.name = best.name; if (best.i != null) pending.splice(best.i, 1); }
    });
    pending = pending.filter((p) => --p.ttl > 0 && !bars.some((b) => b.name === p.name && Math.abs(ucenter(b)[0] - p.x) < tx));
    bars.forEach((b) => { if (b.name && b.sig && b.manual) learn(b.name, b.sig); });
    unitMap = bars.map((b) => { const [x, y] = ucenter(b); return { x, y, zone: b.zone, name: b.name || null, sig: b.sig }; });
    // tout est nommé : on met à jour le banc et le plateau du coach
    if (bars.length && bars.every((b) => b.name) && $("#autosync").checked) {
      const units = bars.map((b) => ({ name: b.name, star: b.star || 1, zone: b.zone }));
      const key = units.map((u) => u.zone + u.name + u.star).sort().join(",");
      if (key !== unitsKey) { unitsKey = key; window.TFTApp.apply({ units }); }
    }
  }
  // Nouvelle partie : le niveau redescend → on oublie tout ce qui concernait la partie précédente.
  function checkNewGame() {
    const lv = last && last.level ? last.level.v : null;
    if (lv != null && lastLevel != null && lv < lastLevel && lv <= 2) {
      unitMap = []; pending = []; unitsKey = ""; prevApplied = null;
      window.TFTApp.newGame();
    }
    if (lv != null) lastLevel = lv;
  }

  // Version bureau : envoie ce qui a été lu au HUD transparent par-dessus le jeu.
  function sendHud() {
    if (!window.desktop || !last) return;
    const adv = window.TFTApp.advice();
    const r = (b) => b.map((v) => Math.round(v));
    window.desktop.sendHud({
      fw: frame.width, fh: frame.height,
      shop: last.shop.map((s) => {
        // cadre sur toute la carte de la boutique (le nom est en bas à gauche de la carte)
        const xs = last.shop.map((q) => q.x0), gaps = xs.slice(1).map((x, i) => x - xs[i]).filter((g) => g > 0);
        const pitch = gaps.length ? Math.min(...gaps) : frame.width * 0.165, h = s.y1 - s.y0;
        return { box: r([s.x0 - 0.5 * h, s.y0 - 8.3 * h, pitch * 0.95, 9.6 * h]), nameBox: r([s.x0, s.y0, s.x1 - s.x0, h]), name: s.name, sure: s.score >= 0.85, buy: adv.buy.includes(s.name) };
      }),
      level: last.level ? { v: last.level.v, box: r(last.level.box) } : null,
      gold: last.gold ? { v: last.gold.v, box: r(last.gold.box) } : null,
      bench: last.bench.map((b) => ({ box: r([b.box[0], b.box[1], b.box[2], b.box[2] * 1.3]), star: b.star, name: b.name || null })),
      board: last.board.map((b) => ({ box: r([b.box[0], b.box[1], b.box[2], b.box[2] * 1.3]), star: b.star, name: b.name || null })),
      items: (last.items || []).filter((it) => !it.empty).map((it) => ({ box: r(it.box), name: it.name, sure: it.sure, label: it.name ? window.TFTApp.itemShort(it.name) + (it.sure ? "" : "?") : "?" })),
      advice: { comp: adv.comp, buy: adv.buy, craft: adv.craft, place: adv.place, sell: adv.sell, put: adv.put, out: adv.out,
        crafts: adv.crafts.map((c) => ({ parts: c.parts, to: c.to, label: window.TFTApp.itemShort(c.item) })) },
    });
  }

  let timer = null;
  function startLoop() { clearInterval(timer); timer = setInterval(tick, 1500); tick(); }

  $("#livebtn").onclick = async () => {
    if (live) { stop(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) { status("Ton navigateur ne permet pas la capture d'écran (utilise Chrome, Edge ou Firefox sur ordinateur)."); return; }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 2 }, audio: false });
      video.srcObject = stream; await video.play();
      stream.getVideoTracks()[0].onended = stop;
      live = true; still = null; last = null; prevApplied = null;
      $("#livebtn").textContent = "⏹ Arrêter la lecture";
      $("#livewrap").hidden = false;
      startLoop();
    } catch (e) { status("Capture refusée ou annulée."); }
  };
  function stop() {
    live = false; clearInterval(timer);
    if (video.srcObject) video.srcObject.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
    $("#livebtn").textContent = "📡 Lire mon écran en direct";
    status("Lecture arrêtée.");
  }
  $("#shotfile").onchange = (e) => {
    const f = e.target.files[0]; if (!f) return;
    const img = new Image();
    img.onload = () => { if (live) stop(); autoSlots = null; still = img; last = null; prevKey = ""; stable = 0; $("#livewrap").hidden = false; grab(); draw(); clearInterval(timer); tick(); };
    img.src = URL.createObjectURL(f);
    e.target.value = "";
  };
  $("#calibbtn").onclick = () => {
    calib = !calib;
    $("#calibbtn").classList.toggle("on", calib);
    $("#calibhelp").hidden = !calib;
    if (!calib && still) tick();
    draw();
  };
  $("#calibreset").onclick = () => { Z = JSON.parse(JSON.stringify(DEFAULT)); saveZ(); draw(); };

  // Clic sur une case d'objet : choisir son nom pour que l'appli le reconnaisse ensuite.
  const pick = $("#itempick");
  function askItem(e) {
    if (!last || !last.items) return;
    const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * frame.width, y = (e.clientY - r.top) / r.height * frame.height;
    const i = last.items.findIndex((it) => !it.empty && x >= it.box[0] && x <= it.box[0] + it.box[2] && y >= it.box[1] && y <= it.box[1] + it.box[3]);
    if (i < 0) {
      const units = [...last.bench, ...last.board];
      const u = units.find((b) => x >= b.box[0] - 6 && x <= b.box[0] + b.box[2] + 6 && y >= b.box[1] - 20 && y <= b.box[1] + b.box[3] + 6);
      if (!u) return;
      const up = $("#unitpick");
      up._unit = u;
      up.style.left = Math.min(r.width - 220, (e.clientX - r.left) + 10) + "px";
      up.style.top = (cv.offsetTop + (e.clientY - r.top)) + "px";
      up.hidden = false; up.value = ""; up.focus();
      return;
    }
    pick.dataset.i = i;
    pick.style.left = Math.min(r.width - 220, (e.clientX - r.left) + 10) + "px";
    pick.style.top = (cv.offsetTop + (e.clientY - r.top)) + "px";
    pick.hidden = false; pick.value = ""; pick.focus();
  }
  cv.addEventListener("click", (e) => { if (!calib) askItem(e); });
  pick.onchange = () => { teach(+pick.dataset.i, pick.value); pick.hidden = true; };
  pick.onblur = () => setTimeout(() => (pick.hidden = true), 150);
  const upick = $("#unitpick");
  upick.innerHTML = '<option value="">Quel champion est-ce ?</option>' + window.TFTApp.names.slice().sort().map((n) => `<option>${n.replace(/[&<>"']/g, "")}</option>`).join("");
  upick.onchange = () => {
    const u = upick._unit; upick.hidden = true;
    if (!u || !upick.value) return;
    u.name = upick.value;
    const [x, y] = ucenter(u);
    learn(u.name, u.sig || unitSig(u));
    const e = unitMap.find((m) => Math.abs(m.x - x) < 2 && Math.abs(m.y - y) < 2);
    if (e) e.name = u.name; else unitMap.push({ x, y, zone: u.zone, name: u.name, sig: u.sig });
    nameUnits([]); draw(); sendHud();
  };
  upick.onblur = () => setTimeout(() => (upick.hidden = true), 150);
  $("#itemreset").onclick = () => { TPL = Object.assign({}, window.TFT.itemTemplates || {}); try { localStorage.removeItem(TKEY); } catch (e) {} tick(); };

  // Déplacer / redimensionner la zone en mode réglage.
  let drag = null;
  const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  cv.addEventListener("pointerdown", (e) => {
    if (!calib) return;
    const p = pos(e), hx = 14 / cv.clientWidth, hy = 14 / cv.clientHeight;
    for (const [k, z] of Object.entries(Z)) {
      if (Math.abs(p.x - (z.x + z.w)) < hx && Math.abs(p.y - (z.y + z.h)) < hy) { drag = { k, mode: "size", p, z0: { ...z } }; break; }
      if (p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h) { drag = { k, mode: "move", p, z0: { ...z } }; break; }
    }
    if (drag) { cv.setPointerCapture(e.pointerId); e.preventDefault(); }
  });
  cv.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const p = pos(e), z = Z[drag.k], dx = p.x - drag.p.x, dy = p.y - drag.p.y;
    if (drag.mode === "move") { z.x = Math.min(1 - z.w, Math.max(0, drag.z0.x + dx)); z.y = Math.min(1 - z.h, Math.max(0, drag.z0.y + dy)); }
    else { z.w = Math.max(0.01, Math.min(1 - z.x, drag.z0.w + dx)); z.h = Math.max(0.03, Math.min(1 - z.y, drag.z0.h + dy)); }
    draw();
  });
  cv.addEventListener("pointerup", () => { if (drag) { drag = null; saveZ(); } });
  new ResizeObserver(draw).observe(cv);
  if (window.desktop) {
    $("#livestatus").textContent = "Version bureau : la lecture démarre toute seule sur ton écran principal. Alt+H : cacher/montrer le HUD sur le jeu · Alt+C : revenir au coach.";
    $("#livewrap").hidden = false;
  }
})();
