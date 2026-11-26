// Brücke zwischen Webseite und Electron (sicher über contextBridge)
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktopApi", {
  getSources: () => ipcRenderer.invoke("get-sources"),
  selectSource: (id, audio) => ipcRenderer.invoke("select-source", id, audio),
  platform: process.platform,
});
