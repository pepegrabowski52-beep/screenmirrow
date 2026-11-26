// Brücke zwischen Webseite und Electron (sicher über contextBridge)
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktopApi", {
  getSources: () => ipcRenderer.invoke("get-sources"),
  selectSource: (id, audio) => ipcRenderer.invoke("select-source", id, audio),
  getVersion: () => ipcRenderer.invoke("app-version"),
  onUpdateStatus: (cb) => ipcRenderer.on("update-status", (_e, status) => cb(status)),
  platform: process.platform,
});
