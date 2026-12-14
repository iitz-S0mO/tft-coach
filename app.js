(function () {
  const T = window.TFT;
  const U = {};
  T.units.forEach(([n, c, t]) => (U[n] = { name: n, cost: c, traits: t }));
  const COMP_NAME = Object.fromEntries(T.components);
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const tfr = (t) => T.traitFr[t] || t;
  const initials = (n) => n.replace(/[^A-Za-zÀ-ÿ ]/g, "").split(" ").filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const STYLE = {
    fast8: "Monter niveau 8/9 (fast 8)",
    reroll1: "Reroll 1 coût (niveau 5)",
    reroll2: "Reroll 2 coûts (niveau 6)",
    reroll3: "Reroll 3 coûts (niveau 7)",
  };

  // ---------- Portraits officiels (Data Dragon de Riot) ----------
  // Chargés à l'exécution ; si le réseau ne répond pas, on garde les initiales.
  let IMG = {};
  const norm = (n) => n.toLowerCase().replace(/\b(k\/da|td)\b/g, "").replace(/[^a-z]/g, "");
  const face = (n, cls) => IMG[norm(n)] ? `<img class="${cls}" src="${esc(IMG[norm(n)])}" alt="" loading="lazy" onerror="this.remove()">` : "";
  async function loadPortraits() {
    try { const c = JSON.parse(localStorage.getItem("tft-coach-img") || "null"); if (c && Date.now() - c.t < 864e5) { IMG = c.m; return true; } } catch (e) {}
    const DD = "https://ddragon.leagueoflegends.com";
    const ver = (await (await fetch(DD + "/api/versions.json")).json())[0];
    const m = {};
    try { // icônes de champions League of Legends (repli)
      const lol = (await (await fetch(`${DD}/cdn/${ver}/data/en_US/champion.json`)).json()).data;
      Object.values(lol).forEach((c) => (m[norm(c.name)] = `${DD}/cdn/${ver}/img/champion/${c.image.full}`));
    } catch (e) {}
    try { // portraits TFT du set le plus récent (prioritaires)
      const tft = Object.values((await (await fetch(`${DD}/cdn/${ver}/data/en_US/tft-champion.json`)).json()).data);
      const setOf = (c) => +((c.id || "").match(/^TFT(\d+)_/i) || [0, 0])[1];
      const last = Math.max(...tft.map(setOf));
      tft.filter((c) => setOf(c) === last && c.image).forEach((c) => (m[norm(c.name)] = `${DD}/cdn/${ver}/img/tft-champion/${c.image.full}`));
    } catch (e) {}
    IMG = m;
    if (Object.keys(m).length) try { localStorage.setItem("tft-coach-img", JSON.stringify({ t: Date.now(), m })); } catch (e) {}
    return true;
  }

  // ---------- État ----------
  const KEY = "tft-coach-v1";
  const blank = () => ({ units: [], comps: {}, items: [], level: 4, gold: 10, hp: 100 });
  let S;
  try { S = Object.assign(blank(), JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) { S = blank(); }
  S.units = S.units.filter((u) => U[u.name]);
  let zone = "board", costFilter = 0, uid = Date.now();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };

  // ---------- Sélecteur ----------
  $("#setinfo").textContent = T.set + " · patch " + T.patch;
  $("#foot").textContent = T.set + ", patch " + T.patch;
  const cf = $("#costf");
  [0, 1, 2, 3, 4, 5, 7].forEach((c) => {
    const b = document.createElement("button");
    b.textContent = c ? c + "🪙" : "Tous";
    if (!c) b.classList.add("on");
    b.onclick = () => { costFilter = c; cf.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); renderPool(); };
    cf.appendChild(b);
  });
  document.querySelectorAll(".zones button").forEach((b) => {
    b.onclick = () => { zone = b.dataset.zone; document.querySelectorAll(".zones button").forEach((x) => x.classList.toggle("on", x === b)); };
  });
  $("#search").oninput = renderPool;

  function renderPool() {
    const q = $("#search").value.trim().toLowerCase();
    const owned = new Set(S.units.filter((u) => u.zone !== "shop").map((u) => u.name));
    $("#pool").innerHTML = T.units
      .filter(([n, c, t]) => (!costFilter || c === costFilter) && (!q || n.toLowerCase().includes(q) || t.some((x) => x.toLowerCase().includes(q) || tfr(x).toLowerCase().includes(q))))
      .map(([n, c, t]) => `<div class="champ k${c}${owned.has(n) ? " owned" : ""}" data-n="${esc(n)}" title="${esc(t.map(tfr).join(", "))}"><span class="cost">${c}</span>${face(n, "pic") || `<span class="ini">${initials(n)}</span>`}${esc(n)}</div>`)
      .join("");
  }
  $("#pool").onclick = (e) => {
    const el = e.target.closest(".champ");
    if (!el) return;
    if (zone === "shop" && S.units.filter((u) => u.zone === "shop").length >= 5) { flash("La boutique a 5 emplacements maximum."); return; }
    S.units.push({ id: ++uid, name: el.dataset.n, star: 1, zone });
    if (zone !== "shop") combine(el.dataset.n);
    update();
  };
  function flash(m) { const s = $("#setinfo"), o = s.textContent; s.textContent = m; s.style.color = "#ef5b5b"; setTimeout(() => { s.textContent = o; s.style.color = ""; }, 1800); }

  function renderZones() {
    ["board", "bench", "shop"].forEach((z) => {
      $("#z-" + z).innerHTML = S.units.filter((u) => u.zone === z).map((u) => {
        const c = U[u.name].cost;
        const stars = z === "shop" ? "" : `<span class="stars" data-a="star" title="Changer les étoiles">${"★".repeat(u.star)}</span>`;
        const mv = z === "shop" ? `<span class="mv" data-a="buy" title="Acheter : mettre sur le banc">acheter</span>`
          : `<span class="mv" data-a="move" title="Déplacer">${z === "board" ? "→banc" : "→plateau"}</span>`;
        return `<div class="chip k${c}" data-id="${u.id}">${face(u.name, "mini")}${esc(u.name)}${stars}${mv}<span class="x" data-a="del" title="Retirer">✕</span></div>`;
      }).join("");
    });
  }
  document.querySelectorAll(".zonebox").forEach((box) => (box.onclick = (e) => {
    const a = e.target.dataset.a, chip = e.target.closest(".chip");
    if (!a || !chip) return;
    const u = S.units.find((x) => x.id == chip.dataset.id);
    if (a === "del") S.units = S.units.filter((x) => x !== u);
    if (a === "star") u.star = (u.star % 3) + 1;
    if (a === "move") u.zone = u.zone === "board" ? "bench" : "board";
    if (a === "buy") { u.zone = "bench"; S.gold = Math.max(0, S.gold - U[u.name].cost); combine(u.name); }
    update();
  }));
  // Fusionne automatiquement 3 copies de même étoile.
  function combine(name) {
    for (let st = 1; st <= 2; st++) {
      const same = S.units.filter((u) => u.name === name && u.zone !== "shop" && u.star === st);
      if (same.length >= 3) {
        const keep = same.find((u) => u.zone === "board") || same[0];
        const rm = same.filter((u) => u !== keep).slice(0, 2);
        S.units = S.units.filter((u) => !rm.includes(u));
        keep.star = st + 1;
      }
    }
  }

  // ---------- Objets ----------
  function renderComps() {
    $("#comps").innerHTML = T.components.map(([k, n]) =>
      `<div class="comp-item"><span>${esc(n)}</span><span class="cnt"><button data-k="${k}" data-d="-1">−</button><b>${S.comps[k] || 0}</b><button data-k="${k}" data-d="1">+</button></span></div>`).join("");
    $("#fullitems").innerHTML = S.items.map((it, i) => `<span class="ichip">${esc(it)}<span data-i="${i}">✕</span></span>`).join("");
  }
  $("#comps").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    S.comps[b.dataset.k] = Math.max(0, (S.comps[b.dataset.k] || 0) + +b.dataset.d); update();
  };
  $("#fullitems").onclick = (e) => { if (e.target.dataset.i != null) { S.items.splice(+e.target.dataset.i, 1); update(); } };
  const fsel = $("#fullitem");
  Object.keys(T.recipes).sort().forEach((n) => { const r = T.recipes[n]; const o = document.createElement("option"); o.value = n; o.textContent = `${n} (${COMP_NAME[r[0]]} + ${COMP_NAME[r[1]]})`; fsel.appendChild(o); });
  fsel.onchange = () => { if (fsel.value) { S.items.push(fsel.value); fsel.value = ""; update(); } };

  ["level", "gold", "hp"].forEach((k) => { const el = $("#" + k); el.oninput = () => { S[k] = +el.value || 0; save(); renderResults(); }; });
  $("#reset").onclick = () => { if (confirmReset()) { S = blank(); update(); } };
  function confirmReset() { const b = $("#reset"); if (b.dataset.c) { delete b.dataset.c; b.textContent = "Nouvelle partie"; return true; } b.dataset.c = 1; b.textContent = "Sûr ? reclique"; setTimeout(() => { delete b.dataset.c; b.textContent = "Nouvelle partie"; }, 2500); return false; }

  // ---------- Traits ----------
  function traitCounts(names) {
    const cnt = {};
    new Set(names).forEach((n) => U[n].traits.forEach((t) => (cnt[t] = (cnt[t] || 0) + 1)));
    return cnt;
  }
  function renderTraits() {
    const board = S.units.filter((u) => u.zone === "board").map((u) => u.name);
    const cnt = traitCounts(board);
    const rows = Object.entries(cnt).map(([t, n]) => {
      const bp = T.traits[t] || [1];
      const lvl = bp.filter((b) => n >= b).length;
      const next = bp.find((b) => n < b);
      return { t, n, lvl, next, bp };
    }).sort((a, b) => b.lvl - a.lvl || b.n - a.n);
    $("#traits").innerHTML = rows.length ? rows.map((r) =>
      `<span class="trait${r.lvl ? " act t" + Math.min(r.lvl, 3) : ""}" title="Paliers : ${r.bp.join(" / ")}">${esc(tfr(r.t))} ${r.n}${r.next ? "/" + r.next : ""}</span>`).join("")
      : '<span class="muted">Ajoute des champions sur ton plateau.</span>';
  }

  // ---------- Moteur de recommandation ----------
  const copiesOf = (star) => (star === 3 ? 9 : star === 2 ? 3 : 1);
  const starFromCopies = (c) => (c >= 9 ? 3 : c >= 3 ? 2 : 1);
  const costF = (c) => 1 + 0.3 * (c - 1);
  const TIERW = { S: 1, A: 0.8, B: 0.6, C: 0.4 };

  function inventory() {
    const own = {}, shop = {};
    S.units.forEach((u) => {
      if (u.zone === "shop") shop[u.name] = (shop[u.name] || 0) + 1;
      else own[u.name] = (own[u.name] || 0) + copiesOf(u.star);
    });
    return { own, shop };
  }

  // Associe tes objets/composants aux objets idéaux de la compo (gourmand, par ordre de priorité).
  function matchItems(comp) {
    const pool = Object.assign({}, S.comps);
    const full = S.items.slice();
    const wanted = [];
    comp.carries.forEach(([u, its], i) => its.forEach((it) => wanted.push({ u, it, w: i === 0 ? 1.3 : 1 })));
    comp.tanks.forEach(([u, its]) => its.forEach((it) => wanted.push({ u, it, w: 0.8 })));
    const plan = [];
    let got = 0, tot = 0;
    // 1) objets complets exacts
    wanted.forEach((x) => { const i = full.indexOf(x.it); if (i >= 0) { full.splice(i, 1); x.done = "have"; } });
    // 2) deux composants
    wanted.forEach((x) => {
      if (x.done) return;
      const [a, b] = T.recipes[x.it];
      if ((pool[a] || 0) >= 1 && (pool[b] || 0) >= (a === b ? 2 : 1)) { pool[a]--; pool[b]--; x.done = "craft"; }
    });
    // 3) un seul composant
    wanted.forEach((x) => {
      if (x.done) return;
      const [a, b] = T.recipes[x.it];
      const k = (pool[a] || 0) > 0 ? a : (pool[b] || 0) > 0 ? b : null;
      if (k) { pool[k]--; x.done = "half"; x.missing = k === a ? b : a; }
    });
    wanted.forEach((x) => {
      tot += x.w;
      got += x.w * (x.done === "have" || x.done === "craft" ? 1 : x.done === "half" ? 0.4 : 0);
      if (x.done) plan.push(x);
    });
    const anyItems = S.items.length + Object.values(S.comps).reduce((a, b) => a + b, 0);
    return { score: anyItems ? got / tot : null, plan, leftover: pool };
  }

  function scoreComp(comp, inv) {
    const roles = {};
    comp.board.forEach((n) => (roles[n] = 1));
    comp.tanks.forEach(([n]) => (roles[n] = 2));
    comp.carries.forEach(([n], i) => (roles[n] = i === 0 ? 3.2 : 2.4));
    const rerollCost = comp.style.startsWith("reroll") ? +comp.style.slice(-1) : 0;
    let sum = 0, max = 0;
    const have = [], fromShop = [], missing = [];
    comp.board.forEach((n) => {
      const u = U[n], w = roles[n] * costF(u.cost);
      const isRerollUnit = rerollCost && u.cost === rerollCost && roles[n] > 1;
      max += w * (isRerollUnit ? 1.6 : 1);
      const owned = inv.own[n] || 0, sh = inv.shop[n] || 0;
      const affordable = S.gold >= u.cost;
      if (owned) {
        const st = starFromCopies(owned);
        let v = w * (st === 3 ? 2.6 : st === 2 ? 1.8 : owned === 2 ? 1.25 : 1);
        if (isRerollUnit) v *= st >= 2 ? 1.6 : 1.1;
        if (sh && affordable) v += w * 0.25;
        sum += v;
        have.push({ n, st, copies: owned, role: roles[n] });
      } else if (sh) {
        sum += w * (affordable ? 0.55 : 0.3);
        fromShop.push(n);
      } else missing.push(n);
    });
    const unitScore = Math.min(sum / max, 1.3) / 1.3;

    const items = matchItems(comp);
    // Adéquation au moment de la partie
    const L = S.level || 1;
    let fit = 0.6;
    const fitNotes = [];
    if (rerollCost) {
      const target = rerollCost + 4; // 1→5, 2→6, 3→7
      if (L <= target) fit = 0.85;
      if (L > target + 1) { fit = 0.25; fitNotes.push(`Tu es niveau ${L} : un peu tard pour un reroll ${rerollCost} coût, sauf si tes unités sont déjà 2★.`); }
      const coreStars = have.filter((h) => U[h.n].cost === rerollCost && h.role > 1 && h.st >= 2).length;
      if (coreStars) fit = Math.min(1, fit + 0.15 * coreStars);
    } else {
      if (L >= 7) fit = 0.85;
      if (L <= 5 && S.hp < 50) { fit = 0.35; fitNotes.push("Peu de PV et niveau bas : une compo « fast 8 » risque de te faire perdre trop de vie avant d'être prête."); }
      if (S.gold >= 40) fit = Math.min(1, fit + 0.1);
    }
    const tierW = TIERW[comp.tier] || 0.5;
    const nUnits = S.units.filter((u) => u.zone !== "shop").length + Object.keys(inv.shop).length;
    // Sans aucune info, on classe surtout par tier.
    const wU = nUnits ? 0.58 : 0.1, wI = items.score == null ? 0 : 0.2, wT = nUnits ? 0.13 : 0.75, wF = 0.09;
    const total = (wU * unitScore + wI * (items.score || 0) + wT * tierW + wF * fit) / (wU + wI + wT + wF);
    return { comp, total, unitScore, items, fit, fitNotes, have, fromShop, missing, roles, rerollCost };
  }

  function explain(r) {
    const c = r.comp, out = [];
    const carry = c.carries[0][0];
    const hc = r.have.find((h) => h.n === carry);
    if (hc) out.push(["g", `Tu as déjà la carry principale <b>${esc(carry)}</b> ${"★".repeat(hc.st)}${hc.copies === 2 ? " (2 copies, presque 2★)" : ""}.`]);
    else if (r.fromShop.includes(carry)) out.push(["g", `<b>${esc(carry)}</b>, la carry principale, est dans ta boutique : achète-la.`]);
    else out.push(["b", `Il te manque la carry principale <b>${esc(carry)}</b> (${U[carry].cost} 🪙).`]);
    const others = r.have;
    if (others.length) out.push(["g", `Tu as ${others.length}/${c.board.length} unités de la compo : ${others.map((h) => esc(h.n) + (h.st > 1 ? " " + "★".repeat(h.st) : "")).join(", ")}.`]);
    const shopOthers = r.fromShop.filter((n) => n !== carry);
    if (shopOthers.length) out.push(["g", `Dans ta boutique, achète : ${shopOthers.map(esc).join(", ")}.`]);
    // traits que tu atteindrais
    const myNames = r.have.map((h) => h.n).concat(r.fromShop);
    const tc = traitCounts(c.board), mine = traitCounts(myNames.length ? myNames : []);
    const key = Object.entries(tc).filter(([t, n]) => T.traits[t] && n >= T.traits[t][0]).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([t, n]) => `${tfr(t)} ${mine[t] || 0}→${T.traits[t].filter((b) => b <= n).pop()}`);
    if (key.length) out.push(["", `Traits visés : ${key.join(", ")}.`]);
    // objets
    const p = r.items.plan;
    const craft = p.filter((x) => x.done === "craft").slice(0, 3).map((x) => { const [a, b] = T.recipes[x.it]; return `${esc(x.it)} (${COMP_NAME[a]} + ${COMP_NAME[b]}) sur ${esc(x.u)}`; });
    const have = p.filter((x) => x.done === "have").map((x) => `${esc(x.it)} sur ${esc(x.u)}`);
    const half = p.filter((x) => x.done === "half").slice(0, 2).map((x) => `${esc(x.it)} pour ${esc(x.u)} (il te manque : ${COMP_NAME[x.missing]})`);
    if (have.length) out.push(["g", `Tes objets collent : ${have.join(", ")}.`]);
    if (craft.length) out.push(["g", `À fabriquer : ${craft.join(" ; ")}.`]);
    if (half.length) out.push(["", `En cours : ${half.join(" ; ")}.`]);
    if (r.items.score != null && r.items.score < 0.15) out.push(["b", "Tes composants ne correspondent pas bien aux objets de cette compo."]);
    r.fitNotes.forEach((n) => out.push(["b", n]));
    return out;
  }

  function renderResults() {
    const inv = inventory();
    const res = T.comps.map((c) => scoreComp(c, inv)).sort((a, b) => b.total - a.total);
    $("#nbcomps").textContent = T.comps.length + " compos méta analysées";
    $("#results").innerHTML = res.slice(0, 6).map((r, i) => {
      const c = r.comp;
      const pct = Math.round(r.total * 100);
      const carries = new Set(c.carries.map((x) => x[0]));
      const board = c.board.map((n) => {
        const own = inv.own[n], sh = inv.shop[n];
        const cls = own ? "have" : sh ? "shop" : "";
        const st = own ? " " + "★".repeat(starFromCopies(own)) : sh ? " 🛒" : "";
        return `<span class="bu k${U[n].cost} ${cls}${carries.has(n) ? " carry" : ""}" title="${esc(U[n].traits.map(tfr).join(", "))}">${face(n, "mini")}${esc(n)}${st}</span>`;
      }).join("");
      const why = explain(r).map(([k, t]) => `<li class="${k}">${t}</li>`).join("");
      const items = c.carries.concat(c.tanks).map(([u, its]) => `<div><b>${esc(u)}</b> : ${its.map(esc).join(", ")}</div>`).join("");
      // unités à vendre pour la meilleure compo
      let sell = "";
      if (i === 0) {
        const keep = new Set(c.board);
        const out = [...new Set(S.units.filter((u) => u.zone !== "shop" && !keep.has(u.name)).map((u) => u.name))];
        if (out.length) sell = `<div class="muted" style="margin-top:6px">Hors compo (à vendre quand tu as les remplaçants) : ${out.map(esc).join(", ")}</div>`;
      }
      return `<div class="res${i === 0 ? " top" : ""}">
        <div class="res-h"><span class="rank">#${i + 1}</span><span class="tier t${c.tier}">${c.tier}</span><span class="res-name">${esc(c.name)}</span><span class="score">${pct}%</span></div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="style">${STYLE[c.style]} · ${esc(c.tip)}</div>
        <div class="board">${board}</div>
        <ul class="why">${why}</ul>
        ${sell}
        <details><summary>Objets idéaux</summary><div class="muted" style="margin-top:4px">${items}</div></details>
      </div>`;
    }).join("") + (res.length > 6 ? `<details><summary>Voir les ${res.length - 6} autres compos</summary>${res.slice(6).map((r) => `<div class="muted">${Math.round(r.total * 100)}% · <span class="tier t${r.comp.tier}">${r.comp.tier}</span> ${esc(r.comp.name)}</div>`).join("")}</details>` : "");
    renderShopAdvice(res, inv);
    ADV.comp = `${res[0].comp.name} (${Math.round(res[0].total * 100)}%)`;
    renderPlacement(res[0]);
    renderGamePlan(res, inv);
    renderItemPlan(res[0]);
  }

  // Résumé pour le HUD par-dessus le jeu (version bureau)
  const ADV = { comp: "", buy: [], craft: [], place: "", put: [], out: [], sell: [], crafts: [] };

  // ---------- Placement conseillé ----------
  const FRONT = ["Frontman", "Bodyguard", "Juggernaut", "Country", "Emo", "Synthwave", "Slayer", "Disco", "Beat Master", "Melodic Heart", "Gu Feng"];
  const BACK = ["Trickshot", "Arcanist", "Hitmaker", "Encore", "Prodigy", "Indie", "Composer", "Producer", "Tango", "8-Bit", "Hype Man", "Goth"];
  function renderPlacement(top) {
    const best = {};
    S.units.filter((u) => u.zone !== "shop").forEach((u) => { if (!best[u.name] || best[u.name].star < u.star) best[u.name] = u; });
    const owned = Object.values(best);
    const box = $("#placement");
    if (!owned.length) { box.innerHTML = '<span class="muted">Ajoute tes champions (ou lance la lecture) pour voir où les placer.</span>'; return; }
    const comp = top.comp, carries = comp.carries.map((x) => x[0]), tanks = comp.tanks.map((x) => x[0]);
    const N = Math.max(1, Math.min(10, S.level || 1));
    const tc = traitCounts(owned.map((u) => u.name));
    // Début de partie : on joue les unités les plus fortes et les traits actifs maintenant.
    // Plus le niveau monte, plus la compo visée compte.
    const early = N <= 5;
    const wComp = Math.max(0.15, Math.min(1, (N - 3) / 4));
    const power = (u) => U[u.name].cost * (u.star === 3 ? 4.5 : u.star === 2 ? 2.2 : 1) * 10;
    const compBonus = (n) => carries.includes(n) ? 30 : tanks.includes(n) ? 22 : comp.board.includes(n) ? 12 : 0;
    const chosen = [];
    const pool = owned.slice();
    while (chosen.length < N && pool.length) {
      const cur = traitCounts(chosen.map((u) => u.name));
      let bi = 0, bv = -1e9;
      pool.forEach((u, i) => {
        let v = power(u) + wComp * compBonus(u.name);
        U[u.name].traits.forEach((t) => { const bp = T.traits[t]; if (bp && bp.includes((cur[t] || 0) + 1)) v += 9; else if (bp && (cur[t] || 0) + 1 < bp[0]) v += 2; });
        if (v > bv) { bv = v; bi = i; }
      });
      chosen.push(pool.splice(bi, 1)[0]);
    }
    const role = (n) => carries.includes(n) ? "carry" : tanks.includes(n) ? "tank"
      : U[n].traits.some((t) => FRONT.includes(t)) && !U[n].traits.some((t) => BACK.includes(t)) ? "tank"
      : U[n].traits.some((t) => BACK.includes(t)) ? "back" : "tank";
    const grid = Array.from({ length: 4 }, () => Array(7).fill(null));
    const front = chosen.filter((u) => role(u.name) === "tank");
    const back = chosen.filter((u) => role(u.name) !== "tank").sort((a, b) => (role(b.name) === "carry") - (role(a.name) === "carry") || carries.indexOf(a.name) - carries.indexOf(b.name));
    const fcols = [3, 2, 4, 1, 5, 0, 6], bcols = [6, 5, 0, 4, 1, 3, 2];
    front.forEach((u, i) => { const r = i < 7 ? 0 : 1; grid[r][fcols[i % 7]] = u; });
    back.forEach((u, i) => { const r = i < 7 ? 3 : 2; grid[r][bcols[i % 7]] = u; });
    const cell = (u) => u ? `<div class="hex k${U[u.name].cost} ${role(u.name)}" title="${esc(U[u.name].traits.map(tfr).join(", "))}">${esc(u.name)}${u.star > 1 ? "<i>" + "★".repeat(u.star) + "</i>" : ""}</div>` : '<div class="hex"></div>';
    const rows = grid.map((r, i) => `<div class="hexrow${i % 2 ? " odd" : ""}">${r.map(cell).join("")}</div>`).join("");
    // conseils
    const tips = [];
    if (early) {
      const off = chosen.filter((u) => !comp.board.includes(u.name)).map((u) => u.name);
      tips.push(`Début de partie : joue tes unités les plus fortes et les traits que tu peux activer maintenant, même hors compo${off.length ? " (" + off.map(esc).join(", ") + ")" : ""}. Ça te fait garder des PV et de l'or ; tu choisiras ta compo vers le niveau 6-7 selon ce qui tombe.`);
    }
    const onBoard = new Set(S.units.filter((u) => u.zone === "board").map((u) => u.name));
    const put = chosen.filter((u) => !onBoard.has(u.name)).map((u) => u.name);
    const out = [...onBoard].filter((n) => !chosen.some((u) => u.name === n));
    ADV.put = put; ADV.out = out;
    ADV.place = put.length ? "Pose sur le plateau : " + put.join(", ") : out.length ? "Remets sur le banc : " + out.join(", ") : "";
    if (put.length) tips.push(`Pose sur le plateau : <b>${put.map(esc).join(", ")}</b>.`);
    if (out.length) tips.push(`Remets sur le banc : ${out.map(esc).join(", ")}.`);
    const c0 = back.find((u) => role(u.name) === "carry") || back[0];
    if (c0) tips.push(`<b>${esc(c0.name)}</b> dans le coin arrière : c'est ta carry, loin des assassins et protégée par la ligne avant.`);
    if (front.length) tips.push(`Devant : ${front.map((u) => esc(u.name)).join(", ")} ${front.length > 1 ? "encaissent les coups, côte à côte au centre" : "encaisse les coups"}.`);
    const act = traitCounts(chosen.map((u) => u.name));
    const actives = Object.entries(act).filter(([t, n]) => T.traits[t] && n >= T.traits[t][0]).map(([t, n]) => `${tfr(t)} ${n}`);
    const near = Object.entries(act).filter(([t, n]) => T.traits[t] && T.traits[t].find((b) => b > n) === n + 1)
      .map(([t]) => { const add = owned.find((u) => !chosen.includes(u) && U[u.name].traits.includes(t)); return add ? `${esc(add.name)} activerait ${tfr(t)} ${act[t] + 1}` : null; }).filter(Boolean);
    if (actives.length) tips.push(`Traits actifs avec ce placement : ${actives.join(", ")}.`);
    if (near.length) tips.push(`À un champion près : ${near.slice(0, 2).join(" ; ")} (en échange d'une unité plus faible).`);
    box.innerHTML = `<div class="muted" style="margin-bottom:6px">Niveau ${N} : ${N} champion${N > 1 ? "s" : ""} sur le plateau · ${early ? "plateau le plus fort maintenant, direction possible" : "pour viser"} « ${esc(comp.name)} »</div>
      <div class="hexes"><div class="side">Vers l'ennemi ↑</div>${rows}</div><ul class="why">${tips.map((t) => `<li>${t}</li>`).join("")}</ul>`;
  }

  // ---------- Plan de partie : maintenant / milieu / fin ----------
  const ROLL = {
    reroll1: "Reste niveau 5 et relance doucement au-dessus de 50 or jusqu'aux 3★.",
    reroll2: "Monte niveau 6 vers 3-1 et relance au-dessus de 50 or jusqu'aux 3★.",
    reroll3: "Monte niveau 7 vers 3-5 et relance au-dessus de 50 or pour les 3★.",
    fast8: "Garde ton économie (50 or), monte niveau 8 vers 4-1 et relance pour les 4 coûts.",
  };
  function renderGamePlan(res, inv) {
    const box = $("#gameplan");
    const top = res[0], alt = res[1], c = top.comp;
    const ownedN = new Set(S.units.filter((u) => u.zone !== "shop").map((u) => u.name));
    const L = S.level || 1;
    const has = (n) => ownedN.has(n) ? `<b>${esc(n)}</b>` : esc(n);
    const rc = c.style.startsWith("reroll") ? +c.style.slice(-1) : 0;
    // milieu de partie : unités du plateau final qu'on peut déjà jouer (coût ≤ 3, ou déjà possédées)
    const mid = c.board.filter((n) => ownedN.has(n) || U[n].cost <= (rc ? 3 : 3)).slice(0, rc ? rc + 4 : 7);
    const midLvl = rc ? rc + 4 : 7;
    const keep = [...ownedN].filter((n) => c.board.includes(n) || (alt && alt.comp.board.includes(n)));
    const sell = [...ownedN].filter((n) => (L >= 6 || U[n].cost <= 2) && !res.slice(0, 3).some((r) => r.comp.board.includes(n)) && !S.units.some((u) => u.name === n && u.zone === "board") && !(ADV.put || []).includes(n) && L >= 4);
    ADV.sell = sell;
    const phase = (t, lvl, now, body) => `<div class="phase${now ? " now" : ""}"><div class="ph">${t}<small>${lvl}</small></div>${body}</div>`;
    const pct = Math.round(top.unitScore * 100);
    box.innerHTML = `<div class="phases">
      ${phase("Maintenant", "niveau " + L, L <= 5, `<div>Joue ton plateau le plus fort (voir « Placement conseillé »).</div>${keep.length ? `<div class="muted">À garder pour la suite : ${keep.map(esc).join(", ")}</div>` : ""}${sell.length ? `<div class="muted">Revendable quand le banc est plein : ${sell.map(esc).join(", ")}</div>` : ""}`)}
      ${phase("Milieu de partie", "niveau " + midLvl, L > 5 && L < 8, `<div>Transition vers <b>${esc(c.name)}</b> : ${mid.map(has).join(", ")}.</div><div class="muted">${ROLL[c.style]}</div>`)}
      ${phase("Fin de partie", rc ? "niveau " + (rc + 5) + "+" : "niveau 8-9", L >= 8, `<div>${c.board.map(has).join(", ")}</div><div class="muted">Carry : ${c.carries.map((x) => esc(x[0])).join(" et ")} · tank : ${c.tanks.map((x) => esc(x[0])).join(", ")}</div>`)}
    </div>
    <div class="muted" style="margin-top:8px">Tu as ${pct}% de cette compo. ${alt ? `Plan B si elle est prise par d'autres joueurs ou si ça ne tombe pas : <b>${esc(alt.comp.name)}</b> (${Math.round(alt.total * 100)}%).` : ""} En gras : ce que tu as déjà.</div>`;
  }

  // ---------- Plan d'objets ----------
  const TANK_ITEMS = ["Warmog's Armor", "Gargoyle Stoneplate", "Crownguard", "Bramble Vest", "Sunfire Cape", "Dragon's Claw", "Evenshroud", "Protector's Vow", "Spirit Visage", "Steadfast Heart", "Adaptive Helm"];
  function renderItemPlan(top) {
    const box = $("#itemplan");
    const nComp = Object.values(S.comps).reduce((a, b) => a + b, 0);
    if (!nComp && !S.items.length) { ADV.craft = []; ADV.crafts = []; box.innerHTML = '<span class="muted">Ajoute tes composants (ou lance la lecture) pour savoir quoi fabriquer et pour qui.</span>'; return; }
    const comp = top.comp, it = top.items;
    const best = {};
    S.units.filter((u) => u.zone !== "shop").forEach((u) => { if (!best[u.name] || best[u.name].star < u.star) best[u.name] = u; });
    const owned = Object.values(best);
    const tankish = (n) => comp.tanks.some((x) => x[0] === n) || (U[n].traits.some((t) => FRONT.includes(t)) && !U[n].traits.some((t) => BACK.includes(t)));
    const strength = (u) => U[u.name].cost * (u.star === 3 ? 9 : u.star === 2 ? 3 : 1);
    // qui porte l'objet maintenant : la cible si tu l'as, sinon une unité du même rôle en attendant
    const holder = (target, isTank) => {
      if (best[target]) return { n: target, temp: false };
      const pool = owned.filter((u) => tankish(u.name) === isTank).sort((a, b) => strength(b) - strength(a));
      return pool[0] ? { n: pool[0].name, temp: true } : null;
    };
    const line = (x) => {
      const isTank = comp.tanks.some((t) => t[0] === x.u);
      const h = holder(x.u, isTank);
      const who = !h ? `<b>${esc(x.u)}</b> (pas encore sur ton banc)` : h.temp ? `<b>${esc(h.n)}</b> en attendant ${esc(x.u)}` : `<b>${esc(h.n)}</b>`;
      const [a, b] = T.recipes[x.it];
      if (x.done === "have") return ["g", `Tu as déjà <b>${esc(x.it)}</b> : mets-le sur ${who}.`];
      if (x.done === "craft") return ["g", `Fusionne <b>${COMP_NAME[a]} + ${COMP_NAME[b]}</b> → <b>${esc(x.it)}</b> pour ${who}.`];
      return ["", `Garde <b>${COMP_NAME[x.missing === a ? b : a]}</b> : avec ${COMP_NAME[x.missing]} ça fera <b>${esc(x.it)}</b> pour ${who}.`];
    };
    const order = { have: 0, craft: 1, half: 2 };
    ADV.crafts = it.plan.filter((x) => x.done !== "half").map((x) => {
      const h = holder(x.u, comp.tanks.some((t) => t[0] === x.u));
      return { item: x.it, parts: x.done === "have" ? [x.it] : T.recipes[x.it], to: h ? h.n : x.u };
    });
    ADV.craft = it.plan.filter((x) => x.done !== "half").slice(0, 2).map((x) => { const h = holder(x.u, comp.tanks.some((t) => t[0] === x.u)); return `${x.it.replace(/'s\b.*$/, "").split(" ")[0]} → ${h ? h.n : x.u}`; });
    const out = it.plan.slice().sort((p, q) => order[p.done] - order[q.done]).map(line);
    // objets complets et composants qui ne servent pas à la compo
    const used = new Set(it.plan.filter((x) => x.done === "have").map((x) => x.it));
    S.items.filter((x) => !used.has(x)).forEach((x) => {
      const isTank = TANK_ITEMS.includes(x);
      const pool = owned.filter((u) => tankish(u.name) === isTank).sort((a, b) => strength(b) - strength(a));
      out.push(["b", `<b>${esc(x)}</b> n'est pas idéal pour cette compo : mets-le sur ${pool[0] ? "<b>" + esc(pool[0].name) + "</b>" : (isTank ? "ton meilleur tank" : "ta meilleure carry")} pour gagner tes combats en attendant.`]);
    });
    const left = Object.entries(it.leftover).filter(([, n]) => n > 0);
    if (left.length) out.push(["", `Composants libres : ${left.map(([k, n]) => (n > 1 ? n + "× " : "") + COMP_NAME[k]).join(", ")}. Garde-les pour ta compo, ou fusionne-les si tu perds trop de PV.`]);
    box.innerHTML = `<div class="muted" style="margin-bottom:4px">Pour « ${esc(comp.name)} »</div><ul class="why">${out.map(([k, t]) => `<li class="${k}">${t}</li>`).join("")}</ul>`;
  }

  function renderShopAdvice(res, inv) {
    const shop = S.units.filter((u) => u.zone === "shop");
    $("#shopcard").style.display = shop.length ? "" : "none";
    const top = res.slice(0, 3);
    ADV.buy = [];
    $("#shopadv").innerHTML = shop.map((u) => {
      const n = u.name, c = U[n].cost, own = inv.own[n] || 0;
      const inTop = top.findIndex((r) => r.comp.board.includes(n));
      let v, cls, why;
      const inShop = shop.filter((x) => x.name === n).length;
      const ownedTraits = new Set(S.units.filter((x) => x.zone !== "shop").flatMap((x) => U[x.name].traits));
      const shared = U[n].traits.filter((t) => ownedTraits.has(t) && T.traits[t]);
      const early = (S.level || 1) <= 4;
      if (S.gold < c) { v = "Pas assez d'or"; cls = "skip"; why = `Coûte ${c} 🪙.`; }
      else if (own % 3 + inShop >= 3 && c <= 3 && S.gold >= c * (3 - own % 3)) { v = "Acheter"; cls = "buy"; why = inShop >= 3 ? `Les ${inShop} : 2★ direct !` : "Avec ceux de la boutique, ça fait un 2★."; }
      else if (own && own % 3 === 2) { v = "Acheter"; cls = "buy"; why = "Ça te fait monter une étoile."; }
      else if (early && c <= 2 && (own || inShop >= 2)) { v = "Acheter"; cls = "buy"; why = "Une paire en début de partie : bientôt 2★."; }
      else if (early && shared.length && c <= 3) { v = "Acheter"; cls = "buy"; why = `Active ${shared.map(tfr).join(", ")} avec tes unités.`; }
      else if (inTop === 0) { v = "Acheter"; cls = "buy"; why = `Dans ta meilleure compo${top[0].comp.carries.some((x) => x[0] === n) ? " (carry !)" : ""}.`; }
      else if (inTop > 0) { v = "Plutôt oui"; cls = "maybe"; why = `Utile pour la compo #${inTop + 1}.`; }
      else if (own) { v = "Si l'or le permet"; cls = "maybe"; why = `Tu en as déjà ${own} copie${own > 1 ? "s" : ""}.`; }
      else if (S.level <= 4 && c <= 2) { v = "Possible"; cls = "maybe"; why = "Utile pour tenir le début de partie."; }
      else { v = "Ignorer"; cls = "skip"; why = "Pas dans tes compos."; }
      if (cls === "buy") ADV.buy.push(n);
      return `<div class="sa k${c}">${face(n, "pic")}<b>${esc(n)}</b>${c} 🪙<div class="v ${cls}">${v}</div><div class="muted">${why}</div></div>`;
    }).join("");
  }

  function update() {
    save();
    $("#level").value = S.level; $("#gold").value = S.gold; $("#hp").value = S.hp;
    renderPool(); renderZones(); renderComps(); renderTraits(); renderResults();
  }
  // Point d'entrée pour la lecture en direct (live.js).
  window.TFTApp = {
    names: T.units.map((u) => u[0]),
    cost: (n) => (U[n] ? U[n].cost : 0),
    newGame() { S.units = []; S.comps = {}; S.items = []; update(); },
    advice: () => ADV,
    itemShort: (k) => ({ BF: "Épée", BOW: "Arc", ROD: "Baguette", TEAR: "Larme", VEST: "Cotte", CLOAK: "Cape", BELT: "Ceinture", GLOVE: "Gants", SPAT: "Spatule" })[k] || k.replace(/'s\b.*$/, "").split(" ")[0],
    itemLabel: (k) => COMP_NAME[k] || (T.recipes[k] ? k : null),
    itemChoices: () => T.components.concat(Object.keys(T.recipes).sort().map((n) => [n, n])),
    apply({ shop, gold, level, bought, items, units }) {
      if (units) {
        S.units = S.units.filter((u) => u.zone === "shop");
        units.forEach((u) => U[u.name] && S.units.push({ id: ++uid, name: u.name, star: u.star || 1, zone: u.zone }));
        bought = [];
      }
      if (items) {
        S.comps = {}; S.items = [];
        items.forEach((k) => { if (COMP_NAME[k]) S.comps[k] = (S.comps[k] || 0) + 1; else if (T.recipes[k]) S.items.push(k); });
      }
      (bought || []).forEach((n) => { if (U[n]) { S.units.push({ id: ++uid, name: n, star: 1, zone: "bench" }); combine(n); } });
      if (shop) {
        S.units = S.units.filter((u) => u.zone !== "shop");
        shop.slice(0, 5).forEach((n) => U[n] && S.units.push({ id: ++uid, name: n, star: 1, zone: "shop" }));
      }
      if (gold != null) S.gold = gold;
      if (level != null) S.level = level;
      update();
    },
  };
  update();
  loadPortraits().then(update).catch(() => {});
})();
