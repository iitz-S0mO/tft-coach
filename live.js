// Lecture en direct de l'écran TFT : capture (getDisplayMedia), reconnaissance de texte
// (Tesseract.js, fichiers dans vendor/) et HUD de couleur sur l'aperçu.
// On ne lit que l'image de l'écran : rien n'est injecté dans le jeu.
(function () {
  const $ = (s) => document.querySelector(s);
  const cv = $("#hud"), ctx = cv.getContext("2d");
  const frame = document.createElement("canvas"), fctx = frame.getContext("2d", { willReadFrequently: true });
  const video = document.createElement("video");
  video.muted = true; video.playsInline = true;

  // Zones en fractions de l'écran (réglées pour l'interface TFT en 16:9).
  const DEFAULT = {
    shop: { x: 0.252, y: 0.955, w: 0.522, h: 0.035, label: "Boutique (noms)" },
    gold: { x: 0.442, y: 0.808, w: 0.04, h: 0.034, label: "Or" },
    level: { x: 0.155, y: 0.808, w: 0.06, h: 0.034, label: "Niveau" },
  };
  const ZKEY = "tft-coach-zones-v1";
  let Z;
  try { Z = Object.assign(JSON.parse(JSON.stringify(DEFAULT)), JSON.parse(localStorage.getItem(ZKEY) || "{}")); } catch (e) { Z = JSON.parse(JSON.stringify(DEFAULT)); }
  const saveZ = () => { try { localStorage.setItem(ZKEY, JSON.stringify(Z)); } catch (e) {} };

  let live = false, still = null, calib = false, busy = false, workers = null, last = null, prevKey = "", stable = 0;
  const status = (t) => ($("#livestatus").textContent = t);

  // ---------- Reconnaissance de texte ----------
  async function getWorkers() {
    if (workers) return workers;
    status("Chargement du lecteur de texte (≈ 7 Mo, une seule fois)…");
    const base = new URL("vendor/", location.href).href;
    const opts = { workerPath: base + "worker.min.js", corePath: base, langPath: base + "lang", gzip: true };
    const mk = async (wl) => {
      const w = await Tesseract.createWorker("eng", 1, opts);
      await w.setParameters({ tessedit_pageseg_mode: "7", tessedit_char_whitelist: wl });
      return w;
    };
    workers = {
      txt: await mk("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'&. "),
      num: await mk("0123456789"),
      lvl: await mk("0123456789LlVv. "),
    };
    return workers;
  }

  // Découpe une zone, agrandit x3 et passe en noir sur blanc (seuil d'Otsu).
  function crop(z) {
    const W = frame.width, H = frame.height;
    const sx = Math.round(z.x * W), sy = Math.round(z.y * H), sw = Math.max(4, Math.round(z.w * W)), sh = Math.max(4, Math.round(z.h * H));
    const k = Math.max(1, Math.min(4, 90 / sh));
    const c = document.createElement("canvas");
    c.width = Math.round(sw * k); c.height = Math.round(sh * k);
    const g = c.getContext("2d", { willReadFrequently: true });
    g.imageSmoothingQuality = "high";
    g.drawImage(frame, sx, sy, sw, sh, 0, 0, c.width, c.height);
    const img = g.getImageData(0, 0, c.width, c.height), d = img.data, hist = new Array(256).fill(0), lum = new Uint8Array(d.length / 4);
    for (let i = 0; i < lum.length; i++) { const l = (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11) | 0; lum[i] = l; hist[l]++; }
    let sum = 0, sumB = 0, wB = 0, best = 0, thr = 128;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    for (let i = 0; i < 256; i++) {
      wB += hist[i]; if (!wB) continue; const wF = lum.length - wB; if (!wF) break;
      sumB += i * hist[i]; const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) ** 2;
      if (v > best) { best = v; thr = i; }
    }
    let bright = 0;
    for (let i = 0; i < lum.length; i++) if (lum[i] > thr) bright++;
    const textIsLight = bright < lum.length / 2; // le texte TFT est clair sur fond sombre
    for (let i = 0; i < lum.length; i++) { const on = textIsLight ? lum[i] > thr : lum[i] <= thr; const v = on ? 0 : 255; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; }
    g.putImageData(img, 0, 0);
    return { c, empty: best < 50 || bright === 0 };
  }

  const clean = (s) => s.toUpperCase().replace(/[^A-Z]/g, "");
  function lev(a, b) {
    const m = a.length, n = b.length, r = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) { let p = r[0]; r[0] = i; for (let j = 1; j <= n; j++) { const t = r[j]; r[j] = Math.min(r[j] + 1, r[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } }
    return r[n];
  }
  function bestName(raw) {
    const q = clean(raw);
    if (q.length < 2) return { name: null, score: 0 };
    let best = { name: null, score: 0 };
    window.TFTApp.names.forEach((n) => {
      const c = clean(n.replace(/ (K\/DA|TD)$/, ""));
      let s = 1 - lev(q, c) / Math.max(q.length, c.length);
      if (q.includes(c) && c.length >= 3) s = Math.max(s, 0.9);
      if (s > best.score) best = { name: n, score: s };
    });
    return best;
  }

  async function analyse() {
    const w = await getWorkers();
    const res = { shop: [], gold: null, level: null };
    const sz = Z.shop;
    for (let i = 0; i < 5; i++) {
      const slot = { x: sz.x + (sz.w / 5) * i, y: sz.y, w: (sz.w / 5) * 0.82, h: sz.h };
      const { c, empty } = crop(slot);
      let raw = "", m = { name: null, score: 0 };
      if (!empty) { raw = (await w.txt.recognize(c)).data.text.trim(); m = bestName(raw); }
      res.shop.push({ slot, raw, ...m });
    }
    const g = crop(Z.gold);
    const graw = g.empty ? "" : (await w.num.recognize(g.c)).data.text.replace(/\D/g, "");
    res.gold = graw && +graw <= 999 ? +graw : null;
    const l = crop(Z.level);
    const lraw = l.empty ? "" : (await w.lvl.recognize(l.c)).data.text;
    const lm = lraw.match(/(\d{1,2})\s*$/) || lraw.match(/(\d{1,2})/);
    res.level = lm && +lm[1] >= 1 && +lm[1] <= 10 ? +lm[1] : null;
    return res;
  }

  // ---------- HUD ----------
  const COL = { ok: "#ffd60a", unsure: "#ff9f1c", bad: "#ff4d4d", zone: "#ff9f1c" };
  function draw() {
    const src = still || (live ? video : null);
    if (!src || !frame.width) return;
    const W = cv.clientWidth || 600, H = Math.round(W * frame.height / frame.width);
    if (cv.width !== W) cv.width = W;
    if (cv.height !== H) cv.height = H;
    ctx.drawImage(frame, 0, 0, W, H);
    const R = (z) => [z.x * W, z.y * H, z.w * W, z.h * H];
    const label = (x, y, text, color, maxW) => {
      ctx.font = "600 12px system-ui,sans-serif";
      if (maxW) while (text.length > 3 && ctx.measureText(text).width + 8 > maxW) text = text.slice(0, -2) + "…";
      const tw = ctx.measureText(text).width + 8;
      ctx.fillStyle = color; ctx.fillRect(x, Math.max(0, y - 17), tw, 16);
      ctx.fillStyle = "#111"; ctx.fillText(text, x + 4, Math.max(12, y - 5));
    };
    ctx.lineWidth = 2;
    Object.entries(Z).forEach(([k, z]) => {
      ctx.setLineDash([6, 4]); ctx.strokeStyle = COL.zone; ctx.strokeRect(...R(z)); ctx.setLineDash([]);
      if (calib) { const [x, y, w, h] = R(z); ctx.fillStyle = COL.zone; ctx.fillRect(x + w - 8, y + h - 8, 10, 10); label(x, y, z.label, COL.zone); }
    });
    if (calib || !last) return;
    last.shop.forEach((s) => {
      const [x, y, w, h] = R(s.slot);
      const col = !s.name ? (s.raw ? COL.bad : "#8a95a6") : s.score >= 0.6 ? COL.ok : COL.unsure;
      ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.strokeRect(x, y, w, h);
      label(x, y, s.name && s.score >= 0.4 ? (s.score >= 0.6 ? s.name : s.name + " ?") : s.raw ? `? « ${s.raw.slice(0, 12)} »` : "vide", col, w + 4);
    });
    [["gold", last.gold, "Or"], ["level", last.level, "Niv."]].forEach(([k, v, t]) => {
      const [x, y, w, h] = R(Z[k]);
      const col = v == null ? COL.bad : COL.ok;
      ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.strokeRect(x, y, w, h);
      label(x, y, v == null ? `${t} ?` : `${t} ${v}`, col);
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
    if (busy || calib) { if (!busy) grab(); draw(); return; }
    if (!grab()) return;
    draw();
    busy = true;
    try {
      const t0 = performance.now();
      last = await analyse();
      draw();
      const ok = last.shop.filter((s) => s.name && s.score >= 0.6);
      status(`${ok.length}/5 champions compris · or ${last.gold ?? "?"} · niveau ${last.level ?? "?"} · ${Math.round(performance.now() - t0)} ms`);
      sync();
    } catch (e) { status("Erreur de lecture : " + e.message); }
    busy = false;
  }
  // N'applique que si la lecture est identique deux fois de suite (évite le clignotement).
  function sync() {
    if (!$("#autosync").checked || !last) return;
    const shop = last.shop.filter((s) => s.name && s.score >= 0.6).map((s) => s.name);
    const key = shop.join(",") + "|" + last.gold + "|" + last.level;
    stable = key === prevKey ? stable + 1 : 0;
    prevKey = key;
    if (stable === 1 || (still && stable === 0)) window.TFTApp.apply({ shop, gold: last.gold, level: last.level });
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
      live = true; still = null; last = null;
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
    img.onload = () => { if (live) stop(); still = img; last = null; prevKey = ""; stable = 0; $("#livewrap").hidden = false; grab(); draw(); clearInterval(timer); tick(); };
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

  // Déplacer / redimensionner les zones en mode réglage.
  let drag = null;
  const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  cv.addEventListener("pointerdown", (e) => {
    if (!calib) return;
    const p = pos(e), hx = 12 / cv.clientWidth, hy = 12 / cv.clientHeight;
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
    else { z.w = Math.max(0.01, Math.min(1 - z.x, drag.z0.w + dx)); z.h = Math.max(0.008, Math.min(1 - z.y, drag.z0.h + dy)); }
    draw();
  });
  cv.addEventListener("pointerup", () => { if (drag) { drag = null; saveZ(); } });
  new ResizeObserver(draw).observe(cv);
})();
