const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  isDesktop: true,
  sendHud: (data) => ipcRenderer.send("hud", data),
  onHud: (cb) => ipcRenderer.on("hud", (_e, data) => cb(data)),
});
