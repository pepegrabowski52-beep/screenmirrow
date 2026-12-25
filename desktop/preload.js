// Brücke zwischen Webseite und Electron (sicher über contextBridge)
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktopApi", {
  getSources: () => ipcRenderer.invoke("get-sources"),
  selectSource: (id, audio) => ipcRenderer.invoke("select-source", id, audio),
  getVersion: () => ipcRenderer.invoke("app-version"),
  onUpdateStatus: (cb) => ipcRenderer.on("update-status", (_e, status) => cb(status)),
  // Fernsteuerung: Zustimmung + Ausführung liegen im Hauptprozess
  controlRequest: (name, sourceId) => ipcRenderer.invoke("control-request", name, sourceId),
  controlStop: () => ipcRenderer.send("control-stop"),
  controlInput: (msg) => ipcRenderer.send("control-input", msg),
  onControlStopped: (cb) => ipcRenderer.on("control-stopped", (_e, reason) => cb(reason)),
  platform: process.platform,
});
