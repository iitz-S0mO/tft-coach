// Coach TFT, version bureau : la fenêtre du coach + un HUD transparent par-dessus le jeu.
// On ne fait que capturer l'image de l'écran (comme un logiciel de stream) : rien n'est lu
// dans la mémoire du jeu et rien n'y est injecté.
const { app, BrowserWindow, desktopCapturer, session, screen, ipcMain, globalShortcut, Menu } = require("electron");
const path = require("path");
const fs = require("fs");

let coach = null, overlay = null, overlayOn = true;

function gameDisplay() { return screen.getPrimaryDisplay(); }

function createWindows() {
  Menu.setApplicationMenu(null);
  const d = gameDisplay();

  coach = new BrowserWindow({
    width: 1280, height: 900, title: "Coach TFT", backgroundColor: "#0e1116",
    webPreferences: { preload: path.join(__dirname, "preload.js"), backgroundThrottling: false },
  });
  // la fenêtre du coach n'apparaît pas dans la capture (si elle est devant le jeu)
  coach.setContentProtection(true);
  coach.loadFile(path.join(__dirname, "app", "index.html"));
  // lance la lecture tout seul au démarrage (un clic simulé, la capture n'ouvre pas de fenêtre de choix)
  coach.webContents.on("did-finish-load", () => {
    setTimeout(() => coach && coach.webContents.executeJavaScript('document.getElementById("livebtn").textContent.includes("Arrêter") || document.getElementById("livebtn").click()', true).catch(() => {}), 800);
  });
  coach.on("closed", () => { coach = null; app.quit(); });

  overlay = new BrowserWindow({
    x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
    transparent: true, frame: false, alwaysOnTop: true, skipTaskbar: true, focusable: false,
    resizable: false, movable: false, hasShadow: false, fullscreenable: false, enableLargerThanScreen: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), backgroundThrottling: false },
  });
  overlay.setIgnoreMouseEvents(true);             // les clics passent au jeu
  overlay.setAlwaysOnTop(true, "screen-saver");
  overlay.setContentProtection(true);             // le HUD n'est pas relu par la capture
  overlay.loadFile(path.join(__dirname, "overlay.html"));
  // Windows rétrécit parfois la fenêtre à la zone sans la barre des tâches : on force tout l'écran
  overlay.once("ready-to-show", () => overlay.setBounds(d.bounds));
  overlay.webContents.once("did-finish-load", () => overlay.setBounds(d.bounds));
}

app.whenReady().then(() => {
  // La capture démarre sans fenêtre de choix : on prend l'écran principal (là où tourne le jeu).
  session.defaultSession.setDisplayMediaRequestHandler((req, cb) => {
    desktopCapturer.getSources({ types: ["screen"] }).then((sources) => {
      const d = gameDisplay();
      cb({ video: sources.find((s) => s.display_id === String(d.id)) || sources[0] });
    }).catch(() => cb({}));
  });

  createWindows();

  if (process.env.COACH_TESTIMG) { // test : affiche une capture du jeu en plein écran derrière
    const d = gameDisplay();
    const t = new BrowserWindow({ x: 0, y: 0, width: d.bounds.width, height: d.bounds.height, frame: false, show: true });
    t.loadURL("file://" + process.env.COACH_TESTIMG);
    coach.minimize(); overlay.hide();
  }
  if (process.env.COACH_DEBUG) {
    for (const [n, w] of [["coach", coach], ["hud", overlay]]) w.webContents.on("console-message", (e) => console.log(`[${n}]`, e.message || e));
    setTimeout(async () => {
      console.log("[status]", await coach.webContents.executeJavaScript('document.getElementById("livestatus").textContent'));
      const snap = await coach.webContents.executeJavaScript("window.__coachSnapshot && window.__coachSnapshot()");
      if (snap && snap.png) { fs.writeFileSync("/tmp/coach-snap.png", Buffer.from(snap.png.split(",")[1], "base64")); fs.writeFileSync("/tmp/coach-snap.json", snap.info); }
      console.log("[panel]", await overlay.webContents.executeJavaScript('document.getElementById("panel").textContent'));
      if (process.env.COACH_DEBUG === "quit") app.quit();
    }, 15000);
  }

  ipcMain.on("hud", (_e, data) => { if (overlay && overlayOn) overlay.webContents.send("hud", data); });

  // Raccourcis : Alt+H montre/cache le HUD, Alt+C affiche la fenêtre du coach.
  globalShortcut.register("Alt+H", () => {
    overlayOn = !overlayOn;
    if (!overlay) return;
    if (overlayOn) overlay.showInactive(); else overlay.hide();
  });
  // Alt+P : mode capture d'écran. Le HUD devient visible sur tes captures, et la lecture se met
  // en pause pendant ce temps (sinon l'appli relirait ses propres cadres).
  let shotMode = false;
  globalShortcut.register("Alt+P", () => {
    shotMode = !shotMode;
    if (overlay) overlay.setContentProtection(!shotMode);
    if (coach) coach.webContents.executeJavaScript(`window.__coachPaused = ${shotMode}`).catch(() => {});
    if (overlay) overlay.webContents.executeJavaScript(`(function(){const s=document.getElementById("shot");s.textContent="Mode capture : lecture en pause · Alt+P pour reprendre";s.style.display="${shotMode ? "block" : "none"}"})()`).catch(() => {});
  });
  // Alt+S : enregistre ce que voit l'appli dans Images\Coach TFT (pour régler la lecture)
  globalShortcut.register("Alt+S", async () => {
    if (!coach) return;
    try {
      const snap = await coach.webContents.executeJavaScript("window.__coachSnapshot && window.__coachSnapshot()");
      if (!snap || !snap.png) return;
      const dir = path.join(app.getPath("pictures"), "Coach TFT");
      fs.mkdirSync(dir, { recursive: true });
      const base = path.join(dir, "vue-" + new Date().toISOString().replace(/[:.]/g, "-"));
      fs.writeFileSync(base + ".png", Buffer.from(snap.png.split(",")[1], "base64"));
      fs.writeFileSync(base + ".json", snap.info);
      if (overlay) overlay.webContents.executeJavaScript(`(function(){const s=document.getElementById("shot");s.textContent="Image enregistrée dans Images\\\\Coach TFT";s.style.display="block";setTimeout(()=>s.style.display="none",2500)})()`).catch(() => {});
    } catch (e) { console.error(e); }
  });
  globalShortcut.register("Alt+C", () => {
    if (!coach) return;
    if (coach.isMinimized()) coach.restore();
    coach.show(); coach.focus();
  });
});

app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => app.quit());
