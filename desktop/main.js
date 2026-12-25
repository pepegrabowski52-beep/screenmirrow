// ScreenMirrow Desktop – Electron Hauptprozess
const { app, BrowserWindow, desktopCapturer, ipcMain, session, shell } = require("electron");
const { autoUpdater } = require("electron-updater");
const { setupRemoteControl } = require("./remote-control");
const path = require("path");
const fs = require("fs");

// Streaming soll weiterlaufen, auch wenn das Fenster minimiert ist
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

// Im Build liegt die Webseite unter ./web, im Entwicklungsmodus unter ../web
const webDir = fs.existsSync(path.join(__dirname, "web", "index.html"))
  ? path.join(__dirname, "web")
  : path.join(__dirname, "..", "web");

let lastSources = new Map();
let selected = { id: null, audio: false };
let mainWin = null;
let remoteControl = null;

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 820,
    minHeight: 560,
    backgroundColor: "#0b0b12",
    title: "ScreenMirrow",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  mainWin = win;
  // Fenster zu, neu geladen oder abgestürzt -> Fernsteuerung sofort beenden
  win.on("closed", () => { if (mainWin === win) { mainWin = null; remoteControl.stop(); } });
  win.webContents.on("did-start-navigation", (d) => { if (d.isMainFrame && !d.isSameDocument) remoteControl.stop(); });
  win.webContents.on("render-process-gone", () => remoteControl.stop());

  // Links (z.B. Download, GitHub) im normalen Browser öffnen
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (/^https?:\/\//.test(url)) { e.preventDefault(); shell.openExternal(url); }
  });

  win.webContents.once("did-finish-load", () => setupAutoUpdate(win));
  win.loadFile(path.join(webDir, "index.html"));
}

// ---------------------------------------------------------------------
// Automatische Updates über GitHub Releases:
// Beim Start prüfen -> neue Version laden -> App schließt, installiert,
// startet neu. Die Webseite in der App zeigt dabei den Fortschritt an.
// ---------------------------------------------------------------------
function setupAutoUpdate(win) {
  if (!app.isPackaged) return; // nicht im Entwicklungsmodus (npm start)

  const send = (status) => {
    if (!win.isDestroyed()) win.webContents.send("update-status", status);
  };

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.disableWebInstaller = true;

  autoUpdater.on("update-available", (info) => send({ state: "downloading", version: info.version, percent: 0 }));
  autoUpdater.on("download-progress", (p) => send({ state: "downloading", percent: Math.round(p.percent) }));
  autoUpdater.on("update-downloaded", (info) => {
    send({ state: "installing", version: info.version });
    // kurz anzeigen, dann schließen + still installieren + neu starten
    setTimeout(() => autoUpdater.quitAndInstall(true, true), 2500);
  });
  autoUpdater.on("error", (err) => send({ state: "error", message: String((err && err.message) || err) }));

  autoUpdater.checkForUpdates().catch(() => {});
}

app.whenReady().then(() => {
  // Liste der Bildschirme/Fenster für die eigene Auswahl in der App
  ipcMain.handle("get-sources", async () => {
    const sources = await desktopCapturer.getSources({
      types: ["screen", "window"],
      thumbnailSize: { width: 400, height: 225 },
      fetchWindowIcons: false,
    });
    lastSources = new Map(sources.map((s) => [s.id, s]));
    return sources.map((s) => ({
      id: s.id,
      name: s.name,
      kind: s.id.startsWith("screen:") ? "screen" : "window",
      thumbnail: s.thumbnail.toDataURL(),
    }));
  });

  ipcMain.handle("app-version", () => app.getVersion());

  ipcMain.handle("select-source", (_e, id, audio) => {
    selected = { id, audio: !!audio };
    return true;
  });

  // getDisplayMedia() aus der Webseite -> gewählte Quelle + Systemton (Loopback)
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    let source = selected.id && lastSources.get(selected.id);
    if (!source) {
      const screens = await desktopCapturer.getSources({ types: ["screen"] });
      source = screens[0];
    }
    const streams = { video: source };
    if (selected.audio && process.platform === "win32") streams.audio = "loopback";
    callback(streams);
  });

  remoteControl = setupRemoteControl({ getMainWindow: () => mainWin, getSource: (id) => lastSources.get(id) });

  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
