// Brücke für die rote "steuert deinen PC"-Leiste: sie kann nur stoppen
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("controlBar", { stop: () => ipcRenderer.send("control-bar-stop") });
