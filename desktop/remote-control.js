// ScreenMirrow Desktop – Fernsteuerung (Maus + Tastatur) mit Zustimmung des Hosts
//
// Sicherheitsregeln:
//  - Ohne ausdrückliches "Erlauben" im Windows-Dialog wird KEINE Eingabe ausgeführt.
//    Die Erlaubnis liegt hier im Hauptprozess, nicht in der Oberfläche.
//  - Immer nur eine Person, nur für den gerade geteilten ganzen Bildschirm.
//  - Eine Leiste bleibt sichtbar, solange gesteuert wird. Stoppen: Leiste, App
//    oder Strg+Umschalt+F12.
//  - Bricht die Verbindung ab, werden gedrückte Tasten automatisch losgelassen.
const { BrowserWindow, dialog, globalShortcut, ipcMain, screen } = require("electron");
const path = require("path");

const HOTKEY = "Control+Shift+F12";
const HOTKEY_LABEL = "Strg+Umschalt+F12";
const REQUEST_TIMEOUT = 30000; // Anfrage läuft nach 30 s ab
const SILENCE_RELEASE = 3000;  // 3 s nichts gehört -> gedrückte Tasten loslassen

// KeyboardEvent.code -> Scancode (0xE0xx = erweiterte Taste)
const SCAN = {
  Escape: 0x01, Digit1: 0x02, Digit2: 0x03, Digit3: 0x04, Digit4: 0x05, Digit5: 0x06, Digit6: 0x07, Digit7: 0x08,
  Digit8: 0x09, Digit9: 0x0a, Digit0: 0x0b, Minus: 0x0c, Equal: 0x0d, Backspace: 0x0e, Tab: 0x0f,
  KeyQ: 0x10, KeyW: 0x11, KeyE: 0x12, KeyR: 0x13, KeyT: 0x14, KeyY: 0x15, KeyU: 0x16, KeyI: 0x17, KeyO: 0x18, KeyP: 0x19,
  BracketLeft: 0x1a, BracketRight: 0x1b, Enter: 0x1c, ControlLeft: 0x1d,
  KeyA: 0x1e, KeyS: 0x1f, KeyD: 0x20, KeyF: 0x21, KeyG: 0x22, KeyH: 0x23, KeyJ: 0x24, KeyK: 0x25, KeyL: 0x26,
  Semicolon: 0x27, Quote: 0x28, Backquote: 0x29, ShiftLeft: 0x2a, Backslash: 0x2b,
  KeyZ: 0x2c, KeyX: 0x2d, KeyC: 0x2e, KeyV: 0x2f, KeyB: 0x30, KeyN: 0x31, KeyM: 0x32,
  Comma: 0x33, Period: 0x34, Slash: 0x35, ShiftRight: 0x36, NumpadMultiply: 0x37, AltLeft: 0x38, Space: 0x39, CapsLock: 0x3a,
  F1: 0x3b, F2: 0x3c, F3: 0x3d, F4: 0x3e, F5: 0x3f, F6: 0x40, F7: 0x41, F8: 0x42, F9: 0x43, F10: 0x44, F11: 0x57, F12: 0x58,
  ScrollLock: 0x46, Numpad7: 0x47, Numpad8: 0x48, Numpad9: 0x49, NumpadSubtract: 0x4a, Numpad4: 0x4b, Numpad5: 0x4c,
  Numpad6: 0x4d, NumpadAdd: 0x4e, Numpad1: 0x4f, Numpad2: 0x50, Numpad3: 0x51, Numpad0: 0x52, NumpadDecimal: 0x53,
  IntlBackslash: 0x56, NumLock: 0xe045, NumpadEnter: 0xe01c, ControlRight: 0xe01d, NumpadDivide: 0xe035, AltRight: 0xe038,
  Home: 0xe047, ArrowUp: 0xe048, PageUp: 0xe049, ArrowLeft: 0xe04b, ArrowRight: 0xe04d, End: 0xe04f, ArrowDown: 0xe050,
  PageDown: 0xe051, Insert: 0xe052, Delete: 0xe053, MetaLeft: 0xe05b, MetaRight: 0xe05c, ContextMenu: 0xe05d,
};
// Maustaste (MouseEvent.button) -> [drücken, loslassen, Zusatzdaten]
const BUTTONS = { 0: [0x0002, 0x0004, 0], 1: [0x0020, 0x0040, 0], 2: [0x0008, 0x0010, 0], 3: [0x0080, 0x0100, 1], 4: [0x0080, 0x0100, 2] };

// ---------------------------------------------------------------------
// Windows SendInput (erst beim ersten Erlauben geladen)
// ---------------------------------------------------------------------
let native = null;
function loadNative() {
  if (native) return native;
  const koffi = require("koffi");
  const user32 = koffi.load("user32.dll");
  koffi.struct("SM_MOUSEINPUT", { dx: "int32", dy: "int32", mouseData: "uint32", dwFlags: "uint32", time: "uint32", dwExtraInfo: "uintptr_t" });
  koffi.struct("SM_KEYBDINPUT", { wVk: "uint16", wScan: "uint16", dwFlags: "uint32", time: "uint32", dwExtraInfo: "uintptr_t" });
  koffi.union("SM_INPUTUNION", { mi: "SM_MOUSEINPUT", ki: "SM_KEYBDINPUT" });
  const INPUT = koffi.struct("SM_INPUT", { type: "uint32", u: "SM_INPUTUNION" });
  const size = koffi.sizeof(INPUT);
  const SendInput = user32.func("uint32 __stdcall SendInput(uint32 n, SM_INPUT *inputs, int size)");
  const GetSystemMetrics = user32.func("int __stdcall GetSystemMetrics(int index)");
  native = {
    mouse: (dwFlags, dx = 0, dy = 0, mouseData = 0) =>
      SendInput(1, [{ type: 0, u: { mi: { dx, dy, mouseData: mouseData >>> 0, dwFlags, time: 0, dwExtraInfo: 0 } } }], size),
    key: (scan, down) =>
      SendInput(1, [{ type: 1, u: { ki: { wVk: 0, wScan: scan & 0xff, dwFlags: 0x0008 | (scan > 0xff ? 0x0001 : 0) | (down ? 0 : 0x0002), time: 0, dwExtraInfo: 0 } } }], size),
    virtualScreen: () => ({ x: GetSystemMetrics(76), y: GetSystemMetrics(77), w: GetSystemMetrics(78), h: GetSystemMetrics(79) }),
  };
  return native;
}

// ---------------------------------------------------------------------
// getMainWindow(): das App-Fenster, getSource(id): Quelle aus desktopCapturer
// ---------------------------------------------------------------------
function setupRemoteControl({ getMainWindow, getSource }) {
  let active = null;  // { rect, keys, buttons, lastAt, timer, bar }
  let pending = null; // AbortController der offenen Anfrage

  const fromMainWindow = (e) => {
    const win = getMainWindow();
    return !!win && !win.isDestroyed() && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame;
  };

  function displayOf(sourceId) {
    if (typeof sourceId !== "string" || !sourceId.startsWith("screen:")) return null;
    const source = getSource(sourceId);
    const all = screen.getAllDisplays();
    return (source && all.find((d) => String(d.id) === source.display_id)) || (all.length === 1 ? all[0] : null);
  }

  function releaseAll() {
    if (!active) return;
    for (const code of active.keys) native.key(SCAN[code], false);
    for (const b of active.buttons) native.mouse(BUTTONS[b][1], 0, 0, BUTTONS[b][2]);
    active.keys.clear();
    active.buttons.clear();
  }

  function stop(reason) {
    if (pending) { pending.abort(); pending = null; }
    if (!active) return;
    releaseAll();
    const { timer, bar } = active;
    active = null;
    clearInterval(timer);
    globalShortcut.unregister(HOTKEY);
    if (!bar.isDestroyed()) bar.destroy();
    const win = getMainWindow();
    if (reason && win && !win.isDestroyed()) win.webContents.send("control-stopped", reason);
  }

  function showBar(name, display, hotkeyOk) {
    const width = 460, height = 46;
    const bar = new BrowserWindow({
      width, height,
      x: Math.round(display.workArea.x + (display.workArea.width - width) / 2),
      y: display.workArea.y + 8,
      frame: false, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
      skipTaskbar: true, focusable: false, alwaysOnTop: true, backgroundColor: "#b91c3c", show: false,
      webPreferences: { preload: path.join(__dirname, "control-bar-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    bar.setAlwaysOnTop(true, "screen-saver");
    bar.once("ready-to-show", () => { if (!bar.isDestroyed()) bar.showInactive(); });
    // Leiste weg = Steuerung weg
    bar.on("closed", () => { if (active && active.bar === bar) stop("host"); });
    bar.loadFile(path.join(__dirname, "control-bar.html"), { query: { name, hotkey: hotkeyOk ? HOTKEY_LABEL : "" } });
    return bar;
  }

  async function request(name, sourceId) {
    if (process.platform !== "win32") return { ok: false, reason: "unsupported" };
    if (active || pending) return { ok: false, reason: "busy" };
    if (!displayOf(sourceId)) return { ok: false, reason: "window" };

    const cleanName = String(name || "").replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 30) || "Zuschauer";
    const win = getMainWindow();
    const ctrl = new AbortController();
    pending = ctrl;
    const timeout = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT);
    if (win.isMinimized()) win.restore();
    win.show();
    win.flashFrame(true);

    let answer;
    try {
      answer = await dialog.showMessageBox(win, {
        type: "warning",
        title: "Fernsteuerung erlauben?",
        message: `„${cleanName}“ möchte deinen PC steuern.`,
        detail:
          "Wenn du erlaubst, kann diese Person deine Maus und Tastatur benutzen – also alles anklicken, öffnen, schreiben und löschen, was du auch kannst.\n\n" +
          "Erlaube das nur Leuten, die du kennst und denen du vertraust. Schließe vorher Banking, Passwörter und private Chats.\n\n" +
          `Stoppen geht jederzeit: rote Leiste oben oder ${HOTKEY_LABEL}.`,
        buttons: ["Ablehnen", "Erlauben"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        signal: ctrl.signal,
      });
    } catch {
      answer = { response: 0 };
    } finally {
      clearTimeout(timeout);
      if (!win.isDestroyed()) win.flashFrame(false);
    }
    const aborted = ctrl.signal.aborted;
    if (pending === ctrl) pending = null;
    if (aborted) return { ok: false, reason: "timeout" };
    if (answer.response !== 1) return { ok: false, reason: "denied" };

    // Bildschirm nach der Bestätigung frisch bestimmen
    const display = displayOf(sourceId);
    if (!display || active || win.isDestroyed()) return { ok: false, reason: "window" };
    try {
      loadNative();
    } catch (e) {
      console.error("Fernsteuerung nicht verfügbar", e);
      return { ok: false, reason: "unsupported" };
    }
    let hotkeyOk = false;
    try { hotkeyOk = globalShortcut.register(HOTKEY, () => stop("host")); } catch {}
    active = {
      rect: screen.dipToScreenRect(null, display.bounds),
      keys: new Set(),
      buttons: new Set(),
      lastAt: Date.now(),
      timer: setInterval(() => { if (active && Date.now() - active.lastAt > SILENCE_RELEASE) releaseAll(); }, 500),
      bar: null,
    };
    active.bar = showBar(cleanName, display, hotkeyOk);
    return { ok: true };
  }

  const unit = (v) => typeof v === "number" && v >= 0 && v <= 1;

  function moveTo(x, y) {
    const { rect } = active;
    const v = native.virtualScreen();
    const px = rect.x + Math.min(rect.width - 1, Math.round(x * rect.width));
    const py = rect.y + Math.min(rect.height - 1, Math.round(y * rect.height));
    // MOVE | ABSOLUTE | VIRTUALDESK, Koordinaten 0..65535 über alle Monitore
    native.mouse(0xc001, Math.round(((px - v.x) * 65535) / (v.w - 1)), Math.round(((py - v.y) * 65535) / (v.h - 1)));
  }

  function input(m) {
    if (!active || !m || typeof m !== "object") return;
    active.lastAt = Date.now();
    switch (m.t) {
      case "m":
        if (unit(m.x) && unit(m.y)) moveTo(m.x, m.y);
        break;
      case "d":
      case "u": {
        const b = Object.hasOwn(BUTTONS, m.b) ? BUTTONS[m.b] : null;
        if (!b) return;
        if (unit(m.x) && unit(m.y)) moveTo(m.x, m.y);
        if (m.t === "d") { active.buttons.add(m.b); native.mouse(b[0], 0, 0, b[2]); }
        else if (active.buttons.delete(m.b)) native.mouse(b[1], 0, 0, b[2]);
        break;
      }
      case "w": {
        if (unit(m.x) && unit(m.y)) moveTo(m.x, m.y);
        const wheel = (v) => (Number.isFinite(v) ? Math.max(-1200, Math.min(1200, Math.round(v * 1.2))) : 0);
        const dy = wheel(m.dy), dx = wheel(m.dx);
        if (dy) native.mouse(0x0800, 0, 0, -dy);
        if (dx) native.mouse(0x1000, 0, 0, dx);
        break;
      }
      case "k": {
        if (typeof m.c !== "string" || !Object.hasOwn(SCAN, m.c)) return;
        if (m.d) { active.keys.add(m.c); native.key(SCAN[m.c], true); }
        else if (active.keys.delete(m.c)) native.key(SCAN[m.c], false);
        break;
      }
    }
  }

  ipcMain.handle("control-request", (e, name, sourceId) => (fromMainWindow(e) ? request(name, sourceId) : { ok: false, reason: "denied" }));
  ipcMain.on("control-stop", (e) => { if (fromMainWindow(e)) stop(); });
  ipcMain.on("control-input", (e, m) => { if (fromMainWindow(e)) input(m); });
  ipcMain.on("control-bar-stop", (e) => { if (active && !active.bar.isDestroyed() && e.sender === active.bar.webContents) stop("host"); });

  // Monitor abgesteckt / Auflösung geändert -> Koordinaten stimmen nicht mehr
  screen.on("display-removed", () => stop("display"));
  screen.on("display-metrics-changed", (_e, _d, changed) => { if (changed.includes("bounds") || changed.includes("scaleFactor")) stop("display"); });

  return { stop };
}

module.exports = { setupRemoteControl };
