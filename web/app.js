/* =====================================================================
 *  ScreenMirrow – Bildschirm teilen über WebRTC
 *  Signalisierung: Supabase Realtime (Broadcast + Presence)
 *  Räume/Passwörter: Supabase Postgres-Funktionen (siehe supabase/schema.sql)
 *  Läuft im Browser UND in der Desktop-App (Electron, window.desktopApi)
 * ===================================================================== */
(() => {
  "use strict";

  const cfg = window.APP_CONFIG || {};
  const desktop = window.desktopApi || null;
  const isDesktop = !!desktop;
  const $ = (s) => document.querySelector(s);
  const HOST_KEY = "screenmirrow_host";
  const SETTINGS_KEY = "screenmirrow_settings";
  const NEWS_SEEN_KEY = "screenmirrow_news_seen";

  // ------------------------------------------------------------------
  // Qualitätsmodi + empfohlene Hardware
  // ------------------------------------------------------------------
  const RES_LABEL = { 480: "480p", 720: "720p", 1080: "1080p", 1440: "1440p", 2160: "4K", 2880: "5K", 4320: "8K" };
  const resLabel = (h) => RES_LABEL[h] || h + "p";
  const CUSTOM_RES = [480, 720, 1080, 1440, 2160, 2880, 4320];
  const QUALITY = {
    ultralow: {
      label: "Ultra Low", emoji: "🐢", res: 480, fps: 15, bitrate: 0.8e6, hint: "motion", degradation: "maintain-framerate",
      rec: { cpu: "Jeder Dual-Core (z.B. Intel Celeron / Pentium)", gpu: "Keine Grafikkarte nötig", net: "≈ 1 Mbit/s Upload pro Zuschauer" },
    },
    medium: {
      label: "Medium", emoji: "⚖️", res: 720, fps: 30, bitrate: 3e6, hint: "", degradation: "balanced",
      rec: { cpu: "Intel Core i3 / AMD Ryzen 3", gpu: "Onboard-Grafik (Intel UHD / AMD Radeon Vega)", net: "≈ 3 Mbit/s Upload pro Zuschauer" },
    },
    high: {
      label: "High", emoji: "🔥", res: 1080, fps: 60, bitrate: 10e6, hint: "motion", degradation: "maintain-framerate",
      rec: { cpu: "Intel Core i5 / AMD Ryzen 5", gpu: "GTX 1650 / RX 6500 XT / Intel Iris Xe", net: "≈ 10 Mbit/s Upload pro Zuschauer" },
    },
    killer: {
      label: "Killer", emoji: "⚡", res: 2160, fps: 120, bitrate: 35e6, hint: "motion", degradation: "maintain-framerate",
      rec: { cpu: "Intel Core i7 (12. Gen+) / AMD Ryzen 7 5800X", gpu: "RTX 3070 / RX 6800 oder besser", net: "≈ 35 Mbit/s Upload pro Zuschauer", extra: "4K-Monitor mit 120 Hz" },
    },
    maximum: {
      label: "Maximum", emoji: "💀", res: 4320, fps: 280, bitrate: 80e6, hint: "motion", degradation: "maintain-framerate", experimental: true,
      rec: { cpu: "Intel Core i9-14900K / AMD Ryzen 9 7950X3D", gpu: "RTX 4090 / RX 7900 XTX", net: "≈ 80 Mbit/s Upload pro Zuschauer", extra: "8K-Monitor oder 240-Hz+-Monitor" },
    },
    custom: { label: "Custom", emoji: "🛠️" },
  };
  const TIERS = ["ultralow", "medium", "high", "killer", "maximum"];
  // alte Einstellungen (vor v1.4) auf neue Modi umstellen
  const QUALITY_MIGRATE = { balanced: "high", smooth: "high", sharp: "high", saver: "medium" };

  function customQuality(resIn, fpsIn) {
    const res = CUSTOM_RES.includes(+resIn) ? +resIn : 1080;
    const fps = Math.min(280, Math.max(1, Math.round(+fpsIn) || 60));
    const pixelRate = Math.round((res * 16) / 9) * res * fps;
    const bitrate = Math.min(80e6, Math.max(0.5e6, pixelRate * 0.05));
    // Empfehlung vom kleinsten Modus übernehmen, der mindestens so viel leistet
    const tier = TIERS.find((k) => Math.round((QUALITY[k].res * 16) / 9) * QUALITY[k].res * QUALITY[k].fps >= pixelRate) || "maximum";
    const t = QUALITY[tier];
    return {
      label: `Custom (${resLabel(res)} · ${fps} FPS)`, emoji: "🛠️", res, fps, bitrate,
      hint: fps >= 45 ? "motion" : "", degradation: fps >= 45 ? "maintain-framerate" : "balanced",
      experimental: res > 2160 || fps > 144, tierLabel: t.label,
      rec: { ...t.rec, net: `≈ ${Math.ceil(bitrate / 1e6)} Mbit/s Upload pro Zuschauer` },
    };
  }
  // Delay-Modi für Zuschauer: wie viel Puffer der Browser vor dem Abspielen hält
  const DELAY_MODES = {
    low:    { label: "Niedrig", emoji: "⚡", target: 0,    desc: "So wenig Verzögerung wie möglich (Gaming)" },
    normal: { label: "Normal",  emoji: "⚖️", target: null, desc: "Standard des Browsers" },
    smooth: { label: "Flüssig", emoji: "🌊", target: 400,  desc: "Mehr Puffer – ruckelt weniger bei schlechtem Internet" },
  };
  const DELAY_ORDER = ["low", "normal", "smooth"];

  function resolveQuality(key, res, fps) {
    if (key === "custom") return customQuality(res, fps);
    return QUALITY[key] || QUALITY.high;
  }

  // ------------------------------------------------------------------
  // Einstellungen (nur Desktop-App; die Webseite nutzt immer die Standards)
  // ------------------------------------------------------------------
  const DEFAULTS = {
    quality: "high", customRes: "1440", customFps: "90", codec: isDesktop ? "h264" : "auto", audio: true,
    delayMode: "low", showDelay: true, allowControl: true,
    autoShare: false, autoCopy: true, joinSound: true,
    name: "", roomName: "",
    theme: "dark", accent: "violet", glow: true, compact: false,
  };
  // [Akzent, Verlauf-Ende, Zweitfarbe]
  const ACCENTS = {
    violet: ["#7c5cff", "#5b8cff", "#22d3ee", "Violett"],
    blue:   ["#3b82f6", "#06b6d4", "#38bdf8", "Blau"],
    green:  ["#16a34a", "#14b8a6", "#4ade80", "Grün"],
    pink:   ["#db2777", "#f43f5e", "#f472b6", "Pink"],
    orange: ["#ea580c", "#f59e0b", "#fbbf24", "Orange"],
    red:    ["#dc2626", "#e11d48", "#fb7185", "Rot"],
  };
  const settings = loadSettings();

  function loadSettings() {
    let saved = {};
    if (isDesktop) { try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"); } catch {} }
    if (QUALITY_MIGRATE[saved.quality]) saved.quality = QUALITY_MIGRATE[saved.quality];
    if (saved.quality && !QUALITY[saved.quality]) delete saved.quality;
    return { ...DEFAULTS, ...saved };
  }
  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch {}
  }

  // Aktuell im Raum gewählter Modus
  const preset = () => {
    const q = resolveQuality($("#qualitySelect").value, $("#customRes").value, $("#customFps").value);
    return { ...q, maxHeight: q.res };
  };

  // ------------------------------------------------------------------
  // Zustand
  // ------------------------------------------------------------------
  const S = {
    role: null,            // "host" | "viewer"
    code: null, roomName: null, channel: null, hostToken: null, name: "",
    myId: randomId(),
    rt: null,              // Supabase Realtime Channel
    presenceKeys: new Set(),
    // Host
    stream: null,
    viewers: new Map(),    // viewerId -> Name
    viewerStats: new Map(), // viewerId -> { delay, rtt, at } (von App-Zuschauern gemeldet)
    hostStatsTimer: null,
    peers: new Map(),      // viewerId -> { pc, sid, pendingIce, outIce, offerSent }
    keepAlive: null,
    // Viewer
    pc: null, sid: null, pendingIce: [], failCount: 0, hostOnline: false,
    statsTimer: null, lastStats: null,
  };

  // ------------------------------------------------------------------
  // Hilfsfunktionen
  // ------------------------------------------------------------------
  function randomId() {
    return (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/-/g, "").slice(0, 16);
  }
  function randomCode(len = 6) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const arr = new Uint32Array(len);
    crypto.getRandomValues(arr);
    return Array.from(arr, (n) => chars[n % chars.length]).join("");
  }
  let toastTimer;
  function toast(msg, error = false) {
    const t = $("#toast");
    t.textContent = msg;
    t.className = "toast" + (error ? " error" : "");
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), error ? 6000 : 3000);
  }
  function show(view) {
    if (view !== "viewer") releaseControl(); // sonst landen Tasteneingaben weiter beim Host
    for (const v of ["home", "host", "viewer", "news", "settings"]) $("#view-" + v).hidden = v !== view;
    const nav = view === "news" || view === "settings" ? view : "home";
    document.querySelectorAll(".navbtn").forEach((b) => b.classList.toggle("active", b.dataset.nav === nav));
    $("#navHome").textContent = S.role ? "🔴 Raum" : "Start";
    window.scrollTo(0, 0);
  }
  function goHome() {
    show(S.role === "host" ? "host" : S.role === "viewer" ? "viewer" : "home");
  }
  function errMsg(e) {
    return (e && (e.message || e.error_description || e.msg)) || String(e);
  }
  function isConfigured() {
    return cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_URL.includes("DEIN-PROJEKT") && window.supabase;
  }
  function shareBase() {
    if (cfg.SITE_URL) return cfg.SITE_URL;
    if (location.protocol.startsWith("http")) return location.origin + location.pathname;
    return "";
  }

  // ------------------------------------------------------------------
  // Supabase
  // ------------------------------------------------------------------
  let sb = null;
  if (isConfigured()) {
    sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: { persistSession: false },
      realtime: { params: { eventsPerSecond: 40 } },
    });
  }

  async function rpc(fn, args) {
    if (!sb) throw new Error("Supabase ist nicht eingerichtet (web/config.js).");
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data;
  }

  // TURN-Zugangsdaten (Cloudflare) über die Supabase-Funktion holen.
  // Fallback: ICE_SERVERS aus config.js (z.B. metered.ca).
  async function loadIceServers() {
    S.iceServers = null;
    S.iceAt = Date.now();
    if (!sb || !cfg.TURN_FUNCTION || !S.channel) return;
    try {
      const call = sb.functions.invoke(cfg.TURN_FUNCTION, { body: { channel: S.channel } });
      const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error("Timeout")), 5000));
      const { data, error } = await Promise.race([call, timeout]);
      if (error) throw error;
      if (data && Array.isArray(data.iceServers) && data.iceServers.length) {
        S.iceServers = data.iceServers;
        console.info("TURN: Cloudflare aktiv");
      }
    } catch (e) {
      console.warn("TURN: Cloudflare nicht verfügbar, nutze config.js", e);
    }
  }
  async function iceServers() {
    if (Date.now() - (S.iceAt || 0) > 20 * 3600 * 1000) await loadIceServers(); // Zugangsdaten gelten 24h
    return S.iceServers || cfg.ICE_SERVERS;
  }

  function send(payload) {
    if (!S.rt) return;
    S.rt.send({ type: "broadcast", event: "signal", payload: { from: S.role === "host" ? "host" : S.myId, ...payload } });
  }

  function connectRealtime(onSignal, onSubscribed) {
    return new Promise((resolve, reject) => {
      const ch = sb.channel("room-" + S.channel, {
        config: { broadcast: { self: false }, presence: { key: S.role === "host" ? "host" : S.myId } },
      });
      ch.on("broadcast", { event: "signal" }, ({ payload }) => {
        Promise.resolve(onSignal(payload)).catch((e) => console.error("Signal-Fehler", e));
      });
      ch.on("presence", { event: "sync" }, () => {
        const state = ch.presenceState();
        S.presenceKeys = new Set(Object.keys(state));
        onPresence(state);
      });
      ch.on("presence", { event: "leave" }, ({ key }) => onPresenceLeave(key));

      let first = true;
      ch.subscribe(async (status, err) => {
        if (status === "SUBSCRIBED") {
          await ch.track({ role: S.role, name: S.name || null }).catch(() => {});
          if (first) { first = false; S.rt = ch; resolve(ch); }
          onSubscribed && onSubscribed();
        } else if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT") && first) {
          first = false;
          reject(err || new Error("Realtime-Verbindung fehlgeschlagen (" + status + ")"));
        }
      });
    });
  }

  async function disconnectRealtime() {
    if (S.rt) {
      const ch = S.rt;
      S.rt = null;
      try { await ch.untrack(); } catch {}
      try { await sb.removeChannel(ch); } catch {}
    }
  }

  function onPresence(state) {
    if (S.role !== "viewer") return;
    const wasOnline = S.hostOnline;
    S.hostOnline = !!state.host;
    clearTimeout(S.offlineTimer);
    if (S.hostOnline && !wasOnline && !viewerPcBusy()) {
      // Host ist (wieder) da, wir haben aber keine Verbindung -> neu anfragen
      setWaiting("Verbinde mit dem Host…");
      sendJoin();
    }
    if (!S.hostOnline) {
      // Presence kommt beim Beitreten verzögert an -> kurz abwarten, bevor "offline" angezeigt wird
      S.offlineTimer = setTimeout(() => {
        if (S.role === "viewer" && !S.hostOnline && !(S.pc && S.pc.connectionState === "connected")) {
          setWaiting("Der Host ist gerade offline. Warte…");
        }
      }, 3000);
    }
  }

  function onPresenceLeave(key) {
    if (S.role !== "host" || key === "host") return;
    const peer = S.peers.get(key);
    // Verbundene Peers nicht sofort killen – WebRTC merkt selbst, wenn es abreißt
    if (!peer || peer.pc.connectionState !== "connected") removeViewer(key);
  }

  // ==================================================================
  //  HOST
  // ==================================================================
  async function createRoom(e) {
    e.preventDefault();
    const code = $("#createCode").value.trim().toUpperCase();
    const pass = $("#createPass").value;
    const name = $("#createName").value.trim();
    const btn = e.submitter || $("#createForm button[type=submit]");
    btn.disabled = true;
    try {
      const data = await rpc("create_room", { p_code: code, p_password: pass, p_name: name || null });
      const room = { code: data.code, channel: data.channel, hostToken: data.host_token, name };
      try { localStorage.setItem(HOST_KEY, JSON.stringify(room)); } catch {}
      await enterHost(room);
      if (isDesktop) {
        if (settings.autoCopy) copyLink();
        if (settings.autoShare) startShare();
      }
    } catch (err) {
      toast(errMsg(err), true);
    } finally {
      btn.disabled = false;
    }
  }

  async function enterHost(room) {
    S.role = "host";
    S.code = room.code; S.channel = room.channel; S.hostToken = room.hostToken; S.roomName = room.name;
    const ok = await rpc("touch_room", { p_code: S.code, p_host_token: S.hostToken });
    if (!ok) {
      forgetHostRoom();
      throw new Error("Dieser Raum existiert nicht mehr.");
    }
    await loadIceServers();
    await connectRealtime(hostOnSignal, () => send({ type: "hello" }));
    if (isDesktop && !S.stream) {
      // Stream-Voreinstellungen aus den Einstellungen
      $("#qualitySelect").value = settings.quality;
      $("#customRes").value = String(settings.customRes);
      $("#customFps").value = settings.customFps;
      $("#codecSelect").value = settings.codec;
      $("#audioCheck").checked = !!settings.audio;
      onQualityChange();
    }
    $("#hostCode").textContent = S.code;
    $("#hostRoomName").textContent = S.roomName ? "· " + S.roomName : "";
    renderViewers();
    updateHostUI();
    show("host");
    clearInterval(S.keepAlive);
    S.keepAlive = setInterval(() => rpc("touch_room", { p_code: S.code, p_host_token: S.hostToken }).catch(() => {}), 30 * 60 * 1000);
    clearInterval(S.hostStatsTimer);
    S.hostStatsTimer = setInterval(pollHostStats, 3000);
  }

  async function hostOnSignal(m) {
    if (m.to && m.to !== "host") return;
    const id = m.from;
    switch (m.type) {
      case "join": {
        const isNew = !S.viewers.has(id);
        S.viewers.set(id, (m.name || "Zuschauer").slice(0, 30));
        renderViewers();
        if (isNew) onViewerJoined(S.viewers.get(id));
        if (S.chatLog.length) send({ type: "chat-history", to: id, items: S.chatLog.slice(-30) });
        if (S.stream) await createPeer(id);
        else send({ type: "waiting", to: id });
        break;
      }
      case "answer": {
        const peer = S.peers.get(id);
        if (!peer || peer.sid !== m.sid || peer.pc.signalingState !== "have-local-offer") return;
        await peer.pc.setRemoteDescription({ type: m.sdp.type, sdp: boostStartBitrate(m.sdp.sdp) });
        for (const c of peer.pendingIce.splice(0)) await peer.pc.addIceCandidate(c).catch(() => {});
        await applyEncoding(peer.pc);
        break;
      }
      case "ice": {
        const peer = S.peers.get(id);
        if (!peer || peer.sid !== m.sid) return;
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(m.candidate).catch(() => {});
        else peer.pendingIce.push(m.candidate);
        break;
      }
      case "leave":
        removeViewer(id);
        break;
      case "chat":
        if (S.viewers.has(id)) onChat(m);
        break;
      case "react":
        if (S.viewers.has(id)) onReact(m);
        break;
      case "stats":
        if (!S.viewers.has(id)) return;
        S.viewerStats.set(id, { delay: +m.delay || null, rtt: m.rtt != null ? +m.rtt : null, at: Date.now() });
        renderViewers();
        break;
    }
  }

  async function createPeer(viewerId) {
    const ice = await iceServers();
    if (!S.stream) return;
    closePeer(viewerId);
    const sid = randomId();
    const pc = new RTCPeerConnection({ iceServers: ice });
    const peer = { pc, sid, pendingIce: [], outIce: [], offerSent: false };
    S.peers.set(viewerId, peer);

    for (const t of S.stream.getTracks()) pc.addTrack(t, S.stream);
    setCodecPreferences(pc);
    setupHostControlChannel(viewerId, peer);

    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      const c = e.candidate.toJSON();
      if (peer.offerSent) send({ type: "ice", to: viewerId, sid, candidate: c });
      else peer.outIce.push(c);
    };
    pc.onconnectionstatechange = () => {
      if (S.peers.get(viewerId) !== peer) return;
      const st = pc.connectionState;
      renderViewers();
      if (st === "connected") applyEncoding(pc);
      if (st === "failed") dropPeer(viewerId);
      if (st === "disconnected") {
        setTimeout(() => {
          if (S.peers.get(viewerId) === peer && pc.connectionState === "disconnected") dropPeer(viewerId);
        }, 10000);
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    send({ type: "offer", to: viewerId, sid, sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
    peer.offerSent = true;
    for (const c of peer.outIce.splice(0)) send({ type: "ice", to: viewerId, sid, candidate: c });
    renderViewers();
  }

  function dropPeer(viewerId) {
    closePeer(viewerId);
    if (!S.presenceKeys.has(viewerId)) S.viewers.delete(viewerId);
    renderViewers();
  }

  function closePeer(viewerId) {
    const peer = S.peers.get(viewerId);
    if (!peer) return;
    if (S.control && S.control.peer === peer) endControl("Verbindung getrennt");
    S.peers.delete(viewerId);
    peer.pc.onconnectionstatechange = null;
    peer.pc.onicecandidate = null;
    try { peer.pc.close(); } catch {}
  }

  function removeViewer(viewerId) {
    closePeer(viewerId);
    S.viewers.delete(viewerId);
    renderViewers();
  }

  function setCodecPreferences(pc) {
    const choice = $("#codecSelect").value;
    if (choice === "auto" || typeof RTCRtpTransceiver === "undefined" || !RTCRtpTransceiver.prototype.setCodecPreferences) return;
    const mime = { h264: "video/h264", vp9: "video/vp9", av1: "video/av1" }[choice];
    for (const tr of pc.getTransceivers()) {
      if (!tr.sender.track || tr.sender.track.kind !== "video") continue;
      for (const capsOf of [RTCRtpSender, RTCRtpReceiver]) {
        const caps = capsOf.getCapabilities && capsOf.getCapabilities("video");
        if (!caps) continue;
        const preferred = caps.codecs.filter((c) => c.mimeType.toLowerCase() === mime);
        if (!preferred.length) continue;
        const rest = caps.codecs.filter((c) => c.mimeType.toLowerCase() !== mime);
        try { tr.setCodecPreferences([...preferred, ...rest]); break; } catch {}
      }
    }
  }

  // Chrome startet WebRTC mit ~300 kbit/s und braucht lange zum Hochfahren.
  // Mit x-google-start-bitrate ist das Bild nach 1-2 Sekunden scharf.
  function boostStartBitrate(sdp) {
    const kbps = Math.round(Math.min(preset().bitrate / 2, 4e6) / 1000);
    const param = "x-google-start-bitrate=" + kbps;
    const lines = sdp.split("\r\n");
    const codecPts = new Set();
    let inVideo = false;
    for (const l of lines) {
      if (l.startsWith("m=")) inVideo = l.startsWith("m=video");
      const m = inVideo && l.match(/^a=rtpmap:(\d+) (VP8|VP9|H264|AV1)\//i);
      if (m) codecPts.add(m[1]);
    }
    const withFmtp = new Set();
    let out = lines.map((l) => {
      const m = l.match(/^a=fmtp:(\d+) /);
      if (m && codecPts.has(m[1]) && !l.includes("x-google-start-bitrate")) { withFmtp.add(m[1]); return l + ";" + param; }
      return l;
    });
    // Codecs ohne fmtp-Zeile (z.B. VP8) bekommen eine eigene
    out = out.flatMap((l) => {
      const m = l.match(/^a=rtpmap:(\d+) /);
      return m && codecPts.has(m[1]) && !withFmtp.has(m[1]) ? [l, `a=fmtp:${m[1]} ${param}`] : [l];
    });
    return out.join("\r\n");
  }

  // Nacheinander ausführen – parallele setParameters-Aufrufe stören sich gegenseitig
  function applyEncoding(pc) {
    pc._enc = (pc._enc || Promise.resolve()).then(() => applyEncodingNow(pc)).catch(() => {});
    return pc._enc;
  }

  async function applyEncodingNow(pc) {
    if (pc.connectionState === "closed") return;
    const p = preset();
    const track = S.stream && S.stream.getVideoTracks()[0];
    const h = (track && track.getSettings().height) || 1080;
    const scale = Math.max(1, h / p.maxHeight);
    for (const sender of pc.getSenders()) {
      if (!sender.track || sender.track.kind !== "video") continue;
      const params = sender.getParameters();
      if (!params.encodings || !params.encodings.length) continue;
      const enc = params.encodings[0];
      enc.maxBitrate = p.bitrate;
      enc.maxFramerate = p.fps;
      enc.scaleResolutionDownBy = scale;
      enc.priority = "high";
      enc.networkPriority = "high";
      params.degradationPreference = p.degradation;
      try { await sender.setParameters(params); } catch (e) { console.warn("setParameters", e); }
    }
  }

  async function captureStream() {
    const p = preset();
    const audio = $("#audioCheck").checked;
    let sourceId = null;

    if (isDesktop) {
      sourceId = await pickSource();
      if (!sourceId) return null;
      await desktop.selectSource(sourceId, audio);
    }
    lastPickedSource = sourceId;

    const constraints = {
      video: { frameRate: { ideal: p.fps, max: p.fps }, width: { max: 7680 }, height: { max: 4320 } },
      audio: audio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
    };
    if (!isDesktop) Object.assign(constraints, { systemAudio: "include", selfBrowserSurface: "exclude", surfaceSwitching: "include" });

    try {
      return await navigator.mediaDevices.getDisplayMedia(constraints);
    } catch (e) {
      if (e.name === "NotAllowedError" && !isDesktop) return null; // Nutzer hat abgebrochen
      if (isDesktop && audio) {
        toast("Systemton nicht verfügbar – teile nur das Bild.", true);
        await desktop.selectSource(sourceId, false);
        return navigator.mediaDevices.getDisplayMedia({ ...constraints, audio: false });
      }
      throw e;
    }
  }

  async function startShare() {
    let stream;
    try {
      stream = await captureStream();
    } catch (e) {
      toast("Bildschirm konnte nicht geteilt werden: " + errMsg(e), true);
      return;
    }
    if (!stream) return;

    const p = preset();
    const vt = stream.getVideoTracks()[0];
    try { vt.contentHint = p.hint; } catch {}
    vt.onended = () => { if (S.stream === stream) stopShare(); };

    const old = S.stream;
    endControl("Der Host teilt jetzt etwas anderes"); // Erlaubnis gilt nur für den bisherigen Bildschirm
    S.stream = stream;
    S.sourceId = lastPickedSource;
    $("#hostPreview").srcObject = stream;

    if (old) {
      // Bildschirm wechseln: Tracks austauschen ohne Neuverbindung, wenn möglich
      const sameShape = old.getAudioTracks().length === stream.getAudioTracks().length;
      if (sameShape) {
        for (const peer of S.peers.values()) {
          for (const sender of peer.pc.getSenders()) {
            const kind = sender.track && sender.track.kind;
            const nt = kind && stream.getTracks().find((t) => t.kind === kind);
            if (nt) await sender.replaceTrack(nt).catch(() => {});
          }
          applyEncoding(peer.pc);
        }
      } else {
        restartAllPeers();
      }
      old.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    } else {
      send({ type: "host-ready" });
    }
    sendControlCaps();
    updateHostUI();
  }

  function restartAllPeers() {
    for (const id of [...S.peers.keys()]) closePeer(id);
    if (S.stream) for (const id of S.viewers.keys()) createPeer(id).catch(console.error);
    renderViewers();
  }

  function stopShare() {
    for (const id of [...S.peers.keys()]) closePeer(id);
    if (S.stream) S.stream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    S.stream = null;
    $("#hostPreview").srcObject = null;
    send({ type: "stream-ended" });
    updateHostUI();
    renderViewers();
  }

  async function onQualityChange() {
    const fpsEl = $("#customFps");
    fpsEl.value = Math.min(280, Math.max(1, Math.round(+fpsEl.value) || 60));
    const p = preset();
    // H.264 kann kein 8K -> automatisch auf AV1 umstellen
    if (p.res > 2160 && $("#codecSelect").value === "h264") {
      $("#codecSelect").value = "av1";
      toast("Für über 4K wurde der Codec auf AV1 umgestellt (H.264 schafft kein 8K).");
      if (S.stream && S.peers.size) restartAllPeers();
    }
    if (S.stream) {
      const vt = S.stream.getVideoTracks()[0];
      try { vt.contentHint = p.hint; } catch {}
      await vt.applyConstraints({ frameRate: { ideal: p.fps, max: p.fps } }).catch(() => {});
      for (const peer of S.peers.values()) applyEncoding(peer.pc);
    }
    updateHostUI();
  }

  function updateHostUI() {
    const live = !!S.stream;
    $("#hostEmpty").hidden = live;
    $("#livePill").hidden = !live;
    $("#stopShare").disabled = !live;
    $("#switchShare").disabled = !live;
    const p = preset();
    const n = Math.max(1, S.viewers.size);
    $("#customBox").hidden = $("#qualitySelect").value !== "custom";
    renderRec($("#qualityRec"), p);
    $("#qualityInfo").textContent =
      `${p.emoji} ${p.label}: bis ${resLabel(p.res)} · ${p.fps} FPS · bis ${(p.bitrate / 1e6).toFixed(1)} Mbit/s pro Zuschauer ` +
      `(dein Upload: ~${((p.bitrate * n) / 1e6).toFixed(0)} Mbit/s bei ${n} Zuschauer${n > 1 ? "n" : ""}).`;
    if (live) {
      const s = S.stream.getVideoTracks()[0].getSettings();
      const audio = S.stream.getAudioTracks().length ? " · mit Ton" : " · ohne Ton";
      $("#hostTrackInfo").textContent = `${s.width || "?"}×${s.height || "?"} @ ${Math.round(s.frameRate || p.fps)} FPS${audio}`;
    } else {
      $("#hostTrackInfo").textContent = "";
    }
  }

  // Karte "Empfohlene Hardware" für einen Modus
  function renderRec(el, q) {
    if (!el || !q.rec) return;
    el.textContent = "";
    const title = document.createElement("div");
    title.className = "rec-title";
    title.append("Empfohlene Hardware");
    const sub = document.createElement("span");
    sub.textContent = q.tierLabel ? `wie ${q.tierLabel}` : `${resLabel(q.res)} · ${q.fps} FPS`;
    title.appendChild(sub);
    el.appendChild(title);
    const rows = [["🧠 CPU", q.rec.cpu], ["🎮 GPU", q.rec.gpu], ["🌐 Internet", q.rec.net]];
    if (q.rec.extra) rows.push(["🖥️ Monitor", q.rec.extra]);
    for (const [k, v] of rows) {
      const row = document.createElement("div");
      row.className = "rec-row";
      const b = document.createElement("b");
      b.textContent = k;
      const s = document.createElement("span");
      s.textContent = v;
      row.append(b, s);
      el.appendChild(row);
    }
    if (q.experimental) {
      const n = document.createElement("div");
      n.className = "rec-note exp";
      n.textContent = "💀 Experimentell: Mehr als dein Monitor hat, geht nicht – und was wirklich ankommt, hängt von Grafikkarte, Encoder und Internet ab. Die echten Werte siehst du unter der Vorschau.";
      el.appendChild(n);
    }
    if (q.bitrate >= 15e6) {
      const min = Math.max(1, Math.round((500 * 8) / (q.bitrate / 1e6) / 60));
      const n = document.createElement("div");
      n.className = "rec-note warn";
      n.textContent = `⚠️ Läuft ein Zuschauer über den TURN-Umweg (z.B. Handynetz), sind die 500 MB nach ca. ${min} Min. verbraucht.`;
      el.appendChild(n);
    }
  }

  // Auswahllisten für Modi + Custom-Auflösungen füllen
  function fillQualitySelects() {
    document.querySelectorAll(".quality-select").forEach((sel) => {
      sel.textContent = "";
      for (const [key, q] of Object.entries(QUALITY)) {
        const o = document.createElement("option");
        o.value = key;
        o.textContent = key === "custom"
          ? `${q.emoji} Custom – eigene Auflösung & FPS`
          : `${q.emoji} ${q.label} – ${resLabel(q.res)} · bis ${q.fps} FPS${q.experimental ? " (experimentell)" : ""}`;
        sel.appendChild(o);
      }
      sel.value = "high";
    });
    document.querySelectorAll(".custom-res").forEach((sel) => {
      sel.textContent = "";
      for (const r of CUSTOM_RES) {
        const o = document.createElement("option");
        o.value = String(r);
        o.textContent = resLabel(r);
        sel.appendChild(o);
      }
      sel.value = "1080";
    });
    $("#customFps").value = 60;
  }

  // Einstellungen-Seite: Custom-Felder + Empfehlung für den Standard-Modus
  function renderSettingsQuality() {
    $("#settingsCustomBox").hidden = settings.quality !== "custom";
    renderRec($("#settingsRec"), resolveQuality(settings.quality, settings.customRes, settings.customFps));
  }

  // Host: Ping zu jedem Zuschauer messen (für Zuschauer, die keinen Delay melden)
  async function pollHostStats() {
    if (S.role !== "host") return;
    for (const peer of S.peers.values()) {
      if (peer.pc.connectionState !== "connected") continue;
      try {
        const stats = await peer.pc.getStats();
        let pair = null;
        stats.forEach((r) => {
          if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded") pair = r;
        });
        if (!pair) continue;
        if (pair.currentRoundTripTime != null) peer.rtt = Math.round(pair.currentRoundTripTime * 1000);
        // TURN-Verbrauch: läuft die Verbindung über einen Relay, zählt jedes Byte (pro Relay-Seite)
        const local = stats.get(pair.localCandidateId);
        const remote = stats.get(pair.remoteCandidateId);
        const relays = (local && local.candidateType === "relay" ? 1 : 0) + (remote && remote.candidateType === "relay" ? 1 : 0);
        peer.relay = relays > 0;
        const total = (pair.bytesSent || 0) + (pair.bytesReceived || 0);
        const prev = peer.pairBytes && peer.pairBytes.id === pair.id ? peer.pairBytes.total : 0;
        if (relays && total > prev) addTurnBytes((total - prev) * relays);
        peer.pairBytes = { id: pair.id, total };
      } catch {}
    }
    if (S.peers.size) renderViewers();
  }

  function renderViewers() {
    const list = $("#viewerList");
    list.textContent = "";
    $("#viewerCount").textContent = S.viewers.size;
    if (!S.viewers.size) {
      const li = document.createElement("li");
      li.className = "muted";
      li.textContent = "Noch niemand da…";
      list.appendChild(li);
    }
    for (const [id, name] of S.viewers) {
      const peer = S.peers.get(id);
      const st = peer ? peer.pc.connectionState : S.stream ? "wartet" : "bereit";
      let label = { new: "verbinde…", connecting: "verbinde…", connected: "verbunden", disconnected: "wackelt…", failed: "fehlgeschlagen", closed: "getrennt" }[st] || st;
      let cls = "state " + st;
      if (st === "connected") {
        // Delay vom Zuschauer (App) – sonst Ping-Schätzung
        const vs = S.viewerStats.get(id);
        if (vs && vs.delay && Date.now() - vs.at < 10000) {
          label = `⏱ ~${vs.delay} ms`;
          cls = "state delay-" + delayClass(vs.delay);
        } else if (peer.rtt != null) {
          const est = Math.round(peer.rtt / 2 + 60); // ohne Zuschauer-Daten: halber Ping + typischer Puffer
          label = `⏱ ~${est} ms · Ping ${peer.rtt}`;
          cls = "state delay-" + delayClass(est);
        }
        if (peer.relay) label += " · TURN";
        if (S.control && S.control.peer === peer && S.control.active) { label = "🖱️ steuert"; cls = "state failed"; }
      }
      const li = document.createElement("li");
      const n = document.createElement("span");
      n.textContent = name;
      const b = document.createElement("span");
      b.className = cls;
      b.textContent = label;
      b.title = "Geschätzte Verzögerung vom Host bis zu diesem Zuschauer";
      li.append(n, b);
      list.appendChild(li);
    }
    updateHostUI();
  }

  async function closeRoom() {
    if (!confirm("Raum wirklich schließen? Alle Zuschauer fliegen raus.")) return;
    send({ type: "room-closed" });
    if (S.stream) stopShare();
    try { await rpc("close_room", { p_code: S.code, p_host_token: S.hostToken }); } catch {}
    forgetHostRoom();
    await leaveAll();
  }

  function copyLink() {
    const base = shareBase();
    const text = base ? `${base}${base.includes("?") ? "&" : "?"}room=${S.code}` : `Raumcode: ${S.code}`;
    navigator.clipboard.writeText(text).then(
      () => toast(base ? "Link kopiert! Passwort separat schicken 😉" : "Raumcode kopiert!"),
      () => (isDesktop ? toast("Kopieren hat nicht geklappt. Dein Link: " + text, true) : prompt("Kopiere diesen Link:", text))
    );
  }

  // ------------------------------------------------------------------
  // Bildschirm-Auswahl der Desktop-App
  // ------------------------------------------------------------------
  function pickSource() {
    return new Promise(async (resolve) => {
      const modal = $("#pickerModal");
      const grid = $("#sourceGrid");
      let kind = "screen";
      let sources = [];
      const finish = (val) => { modal.hidden = true; grid.textContent = ""; resolve(val); };

      const render = () => {
        grid.textContent = "";
        document.querySelectorAll("#pickerModal .tab").forEach((t) => t.classList.toggle("active", t.dataset.kind === kind));
        const list = sources.filter((s) => s.kind === kind);
        if (!list.length) grid.innerHTML = '<p class="muted">Nichts gefunden.</p>';
        for (const s of list) {
          const btn = document.createElement("button");
          btn.className = "source";
          const img = document.createElement("img");
          img.src = s.thumbnail;
          img.alt = "";
          const label = document.createElement("span");
          label.textContent = s.name;
          btn.append(img, label);
          btn.onclick = () => finish(s.id);
          grid.appendChild(btn);
        }
      };

      document.querySelectorAll("#pickerModal .tab").forEach((t) => (t.onclick = () => { kind = t.dataset.kind; render(); }));
      $("#pickerClose").onclick = () => finish(null);
      modal.onclick = (e) => { if (e.target === modal) finish(null); };

      grid.innerHTML = '<p class="muted">Lade Bildschirme…</p>';
      modal.hidden = false;
      try {
        sources = await desktop.getSources();
      } catch (e) {
        toast("Bildschirme konnten nicht geladen werden: " + errMsg(e), true);
        return finish(null);
      }
      render();
    });
  }

  // ==================================================================
  //  VIEWER
  // ==================================================================
  const VIEWER_KEY = "screenmirrow_viewer";

  async function joinRoom(e) {
    e.preventDefault();
    const code = $("#joinCode").value.trim().toUpperCase();
    const pass = $("#joinPass").value;
    const btn = e.submitter || $("#joinForm button[type=submit]");
    btn.disabled = true;
    try {
      const data = await rpc("join_room", { p_code: code, p_password: pass });
      const name = $("#joinName").value.trim() || "Zuschauer";
      try { localStorage.setItem("screenmirrow_name", name); } catch {}
      await enterViewer({ code: data.code, channel: data.channel, roomName: data.name, name });
    } catch (err) {
      toast(errMsg(err), true);
      await leaveAll(true);
    } finally {
      btn.disabled = false;
    }
  }

  async function enterViewer(v) {
    S.role = "viewer";
    S.code = v.code; S.channel = v.channel; S.roomName = v.roomName; S.name = v.name;
    S.failCount = 0;
    S.hostOnline = false;
    // Falls der Browser die Seite neu lädt (z.B. Handy hat Tab verworfen) -> automatisch wieder rein
    try { sessionStorage.setItem(VIEWER_KEY, JSON.stringify(v)); } catch {}
    $("#viewCode").textContent = S.code + (S.roomName ? " · " + S.roomName : "");
    setWaiting("Verbinde mit dem Host…");
    show("viewer");
    await loadIceServers();
    await connectRealtime(viewerOnSignal, onViewerSubscribed);
  }

  function onViewerSubscribed() {
    if (!viewerPcBusy()) sendJoin();
  }

  // Hat der Zuschauer gerade eine (entstehende) Verbindung?
  function viewerPcBusy() {
    return !!S.pc && ["new", "connecting", "connected"].includes(S.pc.connectionState);
  }

  function sendJoin() {
    send({ type: "join", name: S.name });
  }

  // ------------------------------------------------------------------
  // Handy: Chrome friert Tabs im Hintergrund ein -> beim Zurückkommen
  // (oder nach Netzwechsel WLAN <-> Mobil) alles frisch neu verbinden.
  // ------------------------------------------------------------------
  let hiddenAt = 0;
  let resyncing = false;
  let wakeLock = null;

  function withTimeout(promise, ms) {
    return Promise.race([promise, new Promise((r) => setTimeout(r, ms))]);
  }

  async function viewerResync(message) {
    if (resyncing || S.role !== "viewer") return;
    resyncing = true;
    try {
      closeViewerPc();
      S.failCount = 0;
      S.hostOnline = false;
      setWaiting(message);
      await withTimeout(disconnectRealtime(), 2000);
      if (S.role !== "viewer") return;
      await connectRealtime(viewerOnSignal, onViewerSubscribed);
    } catch (e) {
      console.warn("Neu verbinden fehlgeschlagen", e);
      setWaiting("Verbindung verloren – neuer Versuch in 3 Sekunden…");
      setTimeout(() => viewerResync("Verbinde neu…"), 3000);
    } finally {
      resyncing = false;
    }
  }

  async function requestWakeLock() {
    // Bildschirm beim Zuschauen nicht ausgehen lassen
    if (S.role !== "viewer" || document.hidden || !("wakeLock" in navigator)) return;
    try {
      if (!wakeLock || wakeLock.released) wakeLock = await navigator.wakeLock.request("screen");
    } catch {}
  }
  function releaseWakeLock() {
    try { if (wakeLock) wakeLock.release(); } catch {}
    wakeLock = null;
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (S.role !== "viewer") return;
    requestWakeLock();
    if (hiddenAt && Date.now() - hiddenAt > 8000) viewerResync("Willkommen zurück – verbinde neu…");
    else if (!viewerPcBusy()) sendJoin();
  });
  window.addEventListener("online", () => {
    if (S.role === "viewer") viewerResync("Netzwerk gewechselt – verbinde neu…");
  });

  async function viewerOnSignal(m) {
    if (m.to && m.to !== S.myId) return;
    switch (m.type) {
      case "offer":
        await handleOffer(m);
        break;
      case "ice":
        if (!S.pc || m.sid !== S.sid) return;
        if (S.pc.remoteDescription) await S.pc.addIceCandidate(m.candidate).catch(() => {});
        else S.pendingIce.push(m.candidate);
        break;
      case "waiting":
        setWaiting("Verbunden! Der Host teilt gerade noch nichts…");
        break;
      case "hello":
      case "host-ready":
        if (!S.pc || ["failed", "closed"].includes(S.pc.connectionState)) sendJoin();
        break;
      case "stream-ended":
        closeViewerPc();
        setWaiting("Der Host hat das Teilen beendet. Warte…");
        break;
      case "room-closed":
        toast("Der Host hat den Raum geschlossen.");
        await leaveAll();
        break;
      case "chat":
        onChat(m);
        break;
      case "react":
        onReact(m);
        break;
      case "chat-history":
        onChatHistory(m);
        break;
    }
  }

  async function handleOffer(m) {
    if (S.pc && S.sid === m.sid) return; // dasselbe Angebot doppelt (z.B. beim Neuverbinden)
    closeViewerPc();
    S.sid = m.sid;
    S.pendingIce = [];
    const pc = new RTCPeerConnection({ iceServers: await iceServers() });
    if (S.sid !== m.sid) { pc.close(); return; } // inzwischen kam ein neueres Angebot
    S.pc = pc;
    pc.ondatachannel = (e) => { if (e.channel.label === "control") setupViewerControlChannel(e.channel); };
    const outIce = [];
    let answerSent = false;

    pc.ontrack = (e) => {
      applyDelayMode(pc);
      const v = $("#remoteVideo");
      const stream = e.streams[0] || new MediaStream([e.track]);
      if (v.srcObject !== stream) v.srcObject = stream;
      v.play().catch(() => {});
      $("#unmuteBtn").hidden = !stream.getAudioTracks().length && e.track.kind !== "audio";
    };
    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      const c = e.candidate.toJSON();
      if (answerSent) send({ type: "ice", to: "host", sid: m.sid, candidate: c });
      else outIce.push(c);
    };
    pc.onconnectionstatechange = () => {
      if (pc !== S.pc) return;
      const st = pc.connectionState;
      if (st === "connected") {
        S.failCount = 0;
        $("#viewerWaiting").hidden = true;
        startStats();
        requestWakeLock();
      } else if (st === "failed") {
        closeViewerPc();
        S.failCount++;
        if (S.failCount < 3) {
          setWaiting("Verbindung verloren – versuche es erneut…");
          setTimeout(sendJoin, 1500);
        } else {
          setWaiting("Keine Verbindung möglich. Wahrscheinlich blockiert ein Netzwerk die direkte Verbindung – der Host sollte einen TURN-Server in config.js eintragen.");
        }
      } else if (st === "disconnected") {
        toast("Verbindung wackelt…");
      }
    };

    await pc.setRemoteDescription(m.sdp);
    for (const c of S.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    send({ type: "answer", to: "host", sid: m.sid, sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
    answerSent = true;
    for (const c of outIce.splice(0)) send({ type: "ice", to: "host", sid: m.sid, candidate: c });
  }

  function closeViewerPc() {
    stopStats();
    resetViewerControl();
    if (S.pc) {
      const pc = S.pc;
      S.pc = null;
      pc.onconnectionstatechange = null;
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.ondatachannel = null;
      try { pc.close(); } catch {}
    }
    $("#remoteVideo").srcObject = null;
  }

  function setWaiting(text) {
    $("#viewerWaitingText").textContent = text;
    $("#viewerWaiting").hidden = false;
  }

  // ------------------------------------------------------------------
  // Delay-Modus (Puffer beim Zuschauer)
  // ------------------------------------------------------------------
  function applyDelayMode(pc) {
    if (!pc) return;
    const m = DELAY_MODES[settings.delayMode] || DELAY_MODES.low;
    for (const r of pc.getReceivers()) {
      try { r.jitterBufferTarget = m.target; } catch {}
      try { r.playoutDelayHint = m.target == null ? null : m.target / 1000; } catch {}
    }
  }
  function updateDelayModeBtn() {
    const m = DELAY_MODES[settings.delayMode] || DELAY_MODES.low;
    $("#delayModeBtn").textContent = `${m.emoji} ${m.label}`;
    $("#delayModeBtn").title = `Delay-Modus: ${m.desc} – klicken zum Umschalten`;
  }
  function cycleDelayMode() {
    const i = DELAY_ORDER.indexOf(settings.delayMode);
    settings.delayMode = DELAY_ORDER[(i + 1) % DELAY_ORDER.length];
    saveSettings();
    syncSettingInputs();
    applyDelayMode(S.pc);
    updateDelayModeBtn();
    S.delayEma = null; // Anzeige neu einpendeln lassen
    const m = DELAY_MODES[settings.delayMode];
    toast(`${m.emoji} Delay-Modus: ${m.label} – ${m.desc}`);
  }
  const delayClass = (ms) => (ms < 100 ? "good" : ms < 200 ? "ok" : "bad");

  // Statistik + Delay (Auflösung, FPS, Bitrate, Verbindungsart, Verzögerung)
  function startStats() {
    stopStats();
    S.lastStats = null;
    S.delayEma = null;
    S.statsTick = 0;
    S.statsTimer = setInterval(pollStats, 1000);
  }
  function stopStats() {
    clearInterval(S.statsTimer);
    S.statsTimer = null;
    $("#delayBadge").hidden = true;
  }
  async function pollStats() {
    if (!S.pc) return;
    const stats = await S.pc.getStats();
    let vin = null, pair = null;
    stats.forEach((r) => {
      if (r.type === "inbound-rtp" && r.kind === "video") vin = r;
      if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded") pair = r;
    });
    if (!vin) return;
    const now = vin.timestamp;
    const last = S.lastStats;
    let mbps = 0;
    if (last) mbps = ((vin.bytesReceived - last.bytes) * 8) / ((now - last.ts) / 1000) / 1e6;

    // Delay = Netz (halber Ping) + Puffer (Jitter-Buffer) + Dekodieren + ~15 ms Aufnahme/Kodieren/Anzeige
    const jbC = vin.jitterBufferEmittedCount || 0, jbD = vin.jitterBufferDelay || 0;
    const decF = vin.framesDecoded || 0, decT = vin.totalDecodeTime || 0;
    const bufferMs = last && jbC > last.jbC ? ((jbD - last.jbD) / (jbC - last.jbC)) * 1000 : jbC ? (jbD / jbC) * 1000 : 0;
    const decodeMs = last && decF > last.decF ? ((decT - last.decT) / (decF - last.decF)) * 1000 : decF ? (decT / decF) * 1000 : 0;
    const rttMs = pair && pair.currentRoundTripTime != null ? pair.currentRoundTripTime * 1000 : null;
    const netMs = rttMs != null ? rttMs / 2 : 0;
    const raw = netMs + bufferMs + decodeMs + 15;
    S.delayEma = S.delayEma == null ? raw : S.delayEma * 0.6 + raw * 0.4;
    const delay = Math.round(S.delayEma);
    S.lastStats = { bytes: vin.bytesReceived, ts: now, jbC, jbD, decF, decT };

    const badge = $("#delayBadge");
    badge.hidden = !(isDesktop && settings.showDelay);
    badge.className = "delay-badge " + delayClass(delay);
    badge.textContent = `⏱ ~${delay} ms`;

    // Alle 3 Sekunden dem Host melden, damit er den Delay pro Zuschauer sieht
    if (++S.statsTick % 3 === 0) send({ type: "stats", to: "host", delay, rtt: rttMs != null ? Math.round(rttMs) : null });

    if ($("#statsBox").hidden) return;
    const codec = vin.codecId && stats.get(vin.codecId);
    const local = pair && stats.get(pair.localCandidateId);
    const remote = pair && stats.get(pair.remoteCandidateId);
    const relay = (local && local.candidateType === "relay") || (remote && remote.candidateType === "relay");
    const m = DELAY_MODES[settings.delayMode] || DELAY_MODES.low;
    $("#statsBox").textContent =
      `${vin.frameWidth || "?"}×${vin.frameHeight || "?"} @ ${Math.round(vin.framesPerSecond || 0)} FPS\n` +
      `${mbps.toFixed(1)} Mbit/s · ${codec ? codec.mimeType.replace("video/", "") : "?"}\n` +
      `Verbindung: ${pair ? (relay ? "TURN-Relay" : "Direkt (P2P)") : "?"}\n` +
      `Ping: ${rttMs != null ? Math.round(rttMs) + " ms" : "?"}\n` +
      `Delay: ~${delay} ms (${m.emoji} ${m.label})\n` +
      `  Netz ${Math.round(netMs)} · Puffer ${Math.round(bufferMs)} · Dekodieren ${Math.round(decodeMs)} · Rest ~15\n` +
      `Verlorene Pakete: ${vin.packetsLost || 0}`;
  }

  // ==================================================================
  //  Allgemein
  // ==================================================================
  async function leaveAll(silent = false) {
    if (S.role === "viewer" && !silent) send({ type: "leave" });
    try { sessionStorage.removeItem(VIEWER_KEY); } catch {}
    releaseWakeLock();
    clearInterval(S.keepAlive);
    clearInterval(S.hostStatsTimer);
    S.viewerStats.clear();
    toggleChat(false);
    resetChat();
    closeViewerPc();
    for (const id of [...S.peers.keys()]) closePeer(id);
    if (S.stream) S.stream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    S.stream = null;
    S.viewers.clear();
    await disconnectRealtime();
    S.role = null;
    $("#statsBox").hidden = true;
    show("home");
    refreshResumeBox();
  }

  function savedHostRoom() {
    try { return JSON.parse(localStorage.getItem(HOST_KEY) || "null"); } catch { return null; }
  }
  function forgetHostRoom() {
    try { localStorage.removeItem(HOST_KEY); } catch {}
  }
  function refreshResumeBox() {
    const r = savedHostRoom();
    $("#resumeBox").hidden = !r;
    if (r) $("#resumeCode").textContent = r.code;
  }

  // Desktop-App: Update-Fortschritt anzeigen (kommt vom Electron-Hauptprozess)
  function setupDesktopUpdates() {
    if (!desktop) return;
    if (desktop.getVersion) {
      desktop.getVersion().then((v) => ($("#desktopBadge").textContent = `Desktop-App v${v} · High Quality`)).catch(() => {});
    }
    if (!desktop.onUpdateStatus) return;
    desktop.onUpdateStatus((s) => {
      const modal = $("#updateModal");
      if (s.state === "error") {
        if (!modal.hidden) {
          modal.hidden = true;
          toast("Update fehlgeschlagen – versuche es beim nächsten Start erneut.", true);
        }
        return;
      }
      modal.hidden = false;
      if (s.state === "downloading") {
        if (s.version) modal.dataset.version = s.version;
        const v = modal.dataset.version ? ` v${modal.dataset.version}` : "";
        $("#updateText").textContent = `Version${v} wird heruntergeladen… ${s.percent || 0}%`;
        $("#updateBar").style.width = (s.percent || 0) + "%";
      } else if (s.state === "installing") {
        $("#updateText").textContent = `Version v${s.version} wird installiert…`;
        $("#updateBar").style.width = "100%";
      }
    });
  }

  // ------------------------------------------------------------------
  // Beitritts-Hinweis (Toast + Ton)
  // ------------------------------------------------------------------
  function onViewerJoined(name) {
    toast(`👋 ${name} ist beigetreten`);
    if (isDesktop && settings.joinSound) playPing();
  }
  function playPing() {
    try {
      const ctx = new AudioContext();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t = ctx.currentTime;
      o.type = "sine";
      o.frequency.setValueAtTime(880, t);
      o.frequency.setValueAtTime(1320, t + 0.12);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.4);
      o.onended = () => ctx.close();
    } catch {}
  }

  // ------------------------------------------------------------------
  // Einstellungen-Seite + Design
  // ------------------------------------------------------------------
  function applyDesign() {
    if (!isDesktop) return;
    const root = document.documentElement;
    root.dataset.theme = settings.theme;
    root.dataset.glow = settings.glow ? "on" : "off";
    root.dataset.compact = settings.compact ? "on" : "off";
    const [a, b, c] = ACCENTS[settings.accent] || ACCENTS.violet;
    root.style.setProperty("--accent", a);
    root.style.setProperty("--accent-b", b);
    root.style.setProperty("--accent2", c);
    document.querySelectorAll(".swatch").forEach((s) => s.classList.toggle("active", s.dataset.accent === settings.accent));
  }

  function syncSettingInputs() {
    document.querySelectorAll("[data-setting]").forEach((el) => {
      const v = settings[el.dataset.setting];
      if (el.type === "checkbox") el.checked = !!v;
      else el.value = v ?? "";
    });
  }

  function prefillForms() {
    if (!isDesktop) return;
    $("#joinName").value = settings.name || "";
    $("#createName").value = settings.roomName || "";
  }

  function setupSettings() {
    if (!isDesktop) return;
    syncSettingInputs();
    document.querySelectorAll("[data-setting]").forEach((el) => {
      const isText = el.tagName === "INPUT" && el.type !== "checkbox";
      el.addEventListener(isText ? "input" : "change", () => {
        if (el.dataset.setting === "customFps") el.value = Math.min(280, Math.max(1, Math.round(+el.value) || 60));
        settings[el.dataset.setting] = el.type === "checkbox" ? el.checked : el.value;
        saveSettings();
        applyDesign();
        renderSettingsQuality();
        if (el.dataset.setting === "allowControl") { if (!settings.allowControl) endControl("Der Host hat die Fernsteuerung ausgeschaltet"); sendControlCaps(); }
        if (el.dataset.setting === "delayMode") { applyDelayMode(S.pc); updateDelayModeBtn(); }
        if (el.dataset.setting === "name" || el.dataset.setting === "roomName") prefillForms();
      });
    });

    const box = $("#accentSwatches");
    for (const [key, [color, , , label]] of Object.entries(ACCENTS)) {
      const b = document.createElement("button");
      b.className = "swatch";
      b.style.background = color;
      b.title = label;
      b.dataset.accent = key;
      b.onclick = () => { settings.accent = key; saveSettings(); applyDesign(); };
      box.appendChild(b);
    }

    $("#resetSettings").onclick = () => {
      if (!confirm("Alle Einstellungen auf Standard zurücksetzen?")) return;
      Object.assign(settings, DEFAULTS);
      saveSettings();
      syncSettingInputs();
      applyDesign();
      prefillForms();
      renderSettingsQuality();
      sendControlCaps();
      toast("Einstellungen zurückgesetzt");
    };

    if (desktop.getVersion) desktop.getVersion().then((v) => ($("#aboutVersion").textContent = "v" + v)).catch(() => {});
    applyDesign();
    prefillForms();
    renderSettingsQuality();
  }

  // ------------------------------------------------------------------
  // News (kommen als news.json von der Webseite -> ohne App-Update änderbar)
  // ------------------------------------------------------------------
  let newsItems = [];
  function seenNews() {
    try { return new Set(JSON.parse(localStorage.getItem(NEWS_SEEN_KEY) || "[]")); } catch { return new Set(); }
  }
  function markNewsSeen() {
    try { localStorage.setItem(NEWS_SEEN_KEY, JSON.stringify(newsItems.map((n) => n.id))); } catch {}
    $("#newsBadge").hidden = true;
  }
  async function loadNews() {
    if (!isDesktop) return;
    const base = shareBase();
    if (!base) return;
    try {
      const res = await fetch(base + "news.json?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      newsItems = Array.isArray(data.items) ? data.items : [];
      renderNews();
      if (!$("#view-news").hidden) markNewsSeen();
    } catch (e) {
      if (!newsItems.length) $("#newsList").innerHTML = '<p class="muted">News konnten nicht geladen werden. Bist du online?</p>';
    }
  }
  function renderNews() {
    const list = $("#newsList");
    list.textContent = "";
    const seen = seenNews();
    if (!newsItems.length) list.innerHTML = '<p class="muted">Noch keine News.</p>';
    for (const it of newsItems) {
      const card = document.createElement("article");
      card.className = "news-item" + (seen.has(it.id) ? "" : " unread");
      const meta = document.createElement("div");
      meta.className = "news-meta";
      if (it.tag) {
        const tag = document.createElement("span");
        tag.className = "news-tag";
        tag.textContent = it.tag;
        meta.appendChild(tag);
      }
      if (it.date) {
        const d = document.createElement("span");
        d.className = "muted small";
        const dt = new Date(it.date);
        d.textContent = isNaN(dt) ? it.date : dt.toLocaleDateString("de-DE", { day: "2-digit", month: "long", year: "numeric" });
        meta.appendChild(d);
      }
      const h = document.createElement("h3");
      h.textContent = it.title || "";
      const p = document.createElement("p");
      p.textContent = it.text || "";
      card.append(meta, h, p);
      if (it.link && /^https:\/\//.test(it.link)) {
        const a = document.createElement("a");
        a.href = it.link;
        a.target = "_blank";
        a.rel = "noopener";
        a.textContent = it.linkText || "Mehr erfahren →";
        card.appendChild(a);
      }
      list.appendChild(card);
    }
    const unread = newsItems.filter((n) => !seen.has(n.id)).length;
    $("#newsBadge").hidden = !unread;
    $("#newsBadge").textContent = unread;
  }

  // ------------------------------------------------------------------
  // Navigation + gesperrte Features auf der Webseite
  // ------------------------------------------------------------------
  // ==================================================================
  //  CHAT + REAKTIONEN (über den Supabase-Kanal, nur App)
  // ==================================================================
  const REACTIONS = ["🔥", "😂", "👍", "❤️", "😮", "👏", "💀", "🎉"];
  let lastChatAt = 0;
  let lastReactAt = 0;

  const myChatName = () => (S.role === "host" ? settings.name || "Host" : S.name || "Zuschauer").slice(0, 30);
  const chatLogEl = () => (S.role === "host" ? $("#hostChatLog") : $("#viewerChatLog"));
  const cleanText = (t, max) => (typeof t === "string" ? t.trim().slice(0, max) : "");

  function addChatMessage({ name, text, host, me, system, quiet }) {
    const log = chatLogEl();
    if (!log) return;
    const empty = log.querySelector(".chat-empty");
    if (empty) empty.remove();
    const div = document.createElement("div");
    if (system) {
      div.className = "msg msg-system";
      div.textContent = text;
    } else {
      div.className = "msg" + (host ? " host" : "") + (me ? " me" : "");
      const b = document.createElement("b");
      b.className = "msg-name";
      b.textContent = (host ? "👑 " : "") + name;
      const s = document.createElement("span");
      s.textContent = text;
      div.append(b, s);
    }
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    log.appendChild(div);
    while (log.children.length > 200) log.firstChild.remove();
    if (atBottom || me) log.scrollTop = log.scrollHeight;
    if (S.role === "viewer" && !system && !me && !quiet && $("#chatDrawer").hidden) {
      showChatBubble(name, text, host);
      S.chatUnread = (S.chatUnread || 0) + 1;
      $("#chatBadge").textContent = S.chatUnread;
      $("#chatBadge").hidden = false;
    }
  }

  function showChatBubble(name, text, host) {
    const box = $("#chatBubbles");
    const el = document.createElement("div");
    el.className = "chat-bubble";
    const b = document.createElement("b");
    b.textContent = (host ? "👑 " : "") + name;
    el.append(b, document.createTextNode(text));
    box.appendChild(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => { el.style.opacity = "0"; }, 6000);
    setTimeout(() => el.remove(), 6600);
  }

  function resetChat() {
    for (const id of ["#hostChatLog", "#viewerChatLog"]) {
      $(id).innerHTML = '<p class="chat-empty">Noch keine Nachrichten. Sag Hallo! 👋</p>';
    }
    S.chatLog = [];
    S.chatUnread = 0;
    $("#chatBadge").hidden = true;
    $("#chatBubbles").textContent = "";
  }

  function pushChatLog(msg) {
    S.chatLog.push({ name: msg.name, text: msg.text, host: !!msg.host });
    if (S.chatLog.length > 50) S.chatLog.shift();
  }

  function sendChat(raw) {
    const text = cleanText(raw, 300);
    if (!text || !S.rt) return false;
    if (Date.now() - lastChatAt < 700) { toast("Nicht so schnell 😅"); return false; }
    lastChatAt = Date.now();
    const msg = { name: myChatName(), text, host: S.role === "host" };
    send({ type: "chat", name: msg.name, text });
    addChatMessage({ ...msg, me: true });
    if (S.role === "host") pushChatLog(msg);
    return true;
  }

  function onChat(m) {
    const text = cleanText(m.text, 300);
    if (!text) return;
    const host = m.from === "host";
    const name = host
      ? cleanText(m.name, 30) || "Host"
      : (S.role === "host" && S.viewers.get(m.from)) || cleanText(m.name, 30) || "Zuschauer";
    addChatMessage({ name, text, host });
    if (S.role === "host") pushChatLog({ name, text, host });
  }

  function onChatHistory(m) {
    if (!Array.isArray(m.items) || !$("#viewerChatLog").querySelector(".chat-empty")) return;
    for (const it of m.items.slice(-30)) {
      const text = cleanText(it && it.text, 300);
      if (text) addChatMessage({ name: cleanText(it.name, 30) || "?", text, host: !!it.host, quiet: true });
    }
    addChatMessage({ system: true, text: "– Ältere Nachrichten –" });
  }

  function sendReaction(emoji) {
    if (!REACTIONS.includes(emoji) || !S.rt) return;
    if (Date.now() - lastReactAt < 250) return;
    lastReactAt = Date.now();
    send({ type: "react", emoji, name: myChatName() });
    showReaction(emoji, "Du");
  }

  function onReact(m) {
    if (!REACTIONS.includes(m.emoji)) return;
    const name = m.from === "host" ? "Host" : (S.role === "host" && S.viewers.get(m.from)) || cleanText(m.name, 20);
    showReaction(m.emoji, name);
  }

  function showReaction(emoji, name) {
    const box = S.role === "host" ? $("#hostReactions") : $("#viewerReactions");
    if (!box || box.children.length > 25) return;
    const el = document.createElement("div");
    el.className = "reaction";
    el.style.left = 6 + Math.random() * 60 + "%";
    el.textContent = emoji;
    if (name) {
      const s = document.createElement("small");
      s.textContent = name;
      el.appendChild(s);
    }
    box.appendChild(el);
    setTimeout(() => el.remove(), 2700);
  }

  function toggleChat(open) {
    const d = $("#chatDrawer");
    const show = typeof open === "boolean" ? open : d.hidden;
    d.hidden = !show;
    $("#viewerStage").classList.toggle("chat-open", show);
    if (show) {
      S.chatUnread = 0;
      $("#chatBadge").hidden = true;
      $("#chatBubbles").textContent = "";
      const log = $("#viewerChatLog");
      log.scrollTop = log.scrollHeight;
      setTimeout(() => $("#viewerChatInput").focus(), 50);
    }
  }

  function setupChat() {
    document.querySelectorAll("[data-react-bar]").forEach((bar) => {
      for (const e of REACTIONS) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = e;
        b.title = "Reaktion senden";
        b.onclick = () => sendReaction(e);
        bar.appendChild(b);
      }
    });
    $("#hostChatForm").onsubmit = (e) => { e.preventDefault(); if (sendChat($("#hostChatInput").value)) $("#hostChatInput").value = ""; };
    $("#viewerChatForm").onsubmit = (e) => { e.preventDefault(); if (sendChat($("#viewerChatInput").value)) $("#viewerChatInput").value = ""; };
    $("#chatBtn").onclick = () => toggleChat();
    $("#chatClose").onclick = () => toggleChat(false);
    $("#chatDrawer").addEventListener("keydown", (e) => { if (e.key === "Escape") toggleChat(false); });
    resetChat();
  }

  // ==================================================================
  //  FERNSTEUERUNG (nur App)
  //  Läuft über einen DataChannel der direkten Verbindung. Damit gehört
  //  jede Anfrage und Eingabe fest zu genau diesem Zuschauer. Die
  //  Zustimmung holt der Electron-Hauptprozess per Windows-Dialog ein.
  // ==================================================================
  let lastPickedSource = null;
  const controlSend = (dc, msg) => { try { if (dc && dc.readyState === "open") dc.send(JSON.stringify(msg)); } catch {} };
  const parseControl = (data) => { try { const m = JSON.parse(data); return m && typeof m === "object" ? m : null; } catch { return null; } };

  // ---------- Host ----------
  const controlPossible = () => !!(desktop && desktop.controlRequest && settings.allowControl && S.stream && String(S.sourceId).startsWith("screen:"));

  function sendControlCaps() {
    if (S.role !== "host") return;
    for (const peer of S.peers.values()) controlSend(peer.dc, { t: "caps", ok: controlPossible() });
  }

  function setupHostControlChannel(viewerId, peer) {
    if (!desktop || !desktop.controlRequest) return;
    const dc = (peer.dc = peer.pc.createDataChannel("control"));
    dc.onopen = () => controlSend(dc, { t: "caps", ok: controlPossible() });
    dc.onclose = () => { if (S.control && S.control.peer === peer) endControl("Verbindung getrennt"); };
    dc.onmessage = (e) => {
      if (S.peers.get(viewerId) !== peer) return;
      const m = parseControl(e.data);
      if (!m) return;
      const mine = S.control && S.control.peer === peer;
      if (m.t === "req") onControlRequest(viewerId, peer);
      else if (m.t === "end") { if (mine) endControl(null); }
      else if (mine && S.control.active) desktop.controlInput(m);
    };
  }

  const DENY_TEXT = {
    denied: "Der Host hat abgelehnt",
    timeout: "Der Host hat nicht geantwortet",
    busy: "Gerade steuert oder fragt schon jemand anderes",
    window: "Das geht nur, wenn der Host einen ganzen Bildschirm teilt",
    off: "Der Host hat Fernsteuerung ausgeschaltet",
    wait: "Bitte warte kurz, bevor du nochmal fragst",
    unsupported: "Fernsteuerung ist auf dem PC des Hosts nicht verfügbar",
  };

  async function onControlRequest(viewerId, peer) {
    const deny = (reason) => controlSend(peer.dc, { t: "res", ok: false, reason });
    if (!settings.allowControl) return deny("off");
    if (!controlPossible()) return deny("window");
    if (S.control) return deny("busy");
    if (Date.now() < (S.controlBlock.get(viewerId) || 0)) return deny("wait");
    const c = (S.control = { peer, viewerId, name: S.viewers.get(viewerId) || "Zuschauer", active: false });
    const res = await desktop.controlRequest(c.name, S.sourceId).catch(() => ({ ok: false, reason: "unsupported" }));
    if (S.control !== c) { if (res.ok) desktop.controlStop(); return; } // inzwischen abgebrochen
    if (!res.ok) {
      S.control = null;
      S.controlBlock.set(viewerId, Date.now() + 20000); // nicht mit Anfragen nerven können
      return deny(res.reason);
    }
    c.active = true;
    controlSend(peer.dc, { t: "res", ok: true });
    toast(`🖱️ ${c.name} steuert jetzt deinen PC`);
    renderControlBanner();
    renderViewers();
  }

  // Beendet Anfrage oder Steuerung. reason = Text für den Zuschauer (null = er hat selbst beendet)
  function endControl(reason) {
    const c = S.control;
    if (!c) return;
    S.control = null;
    desktop.controlStop();
    if (reason) controlSend(c.peer.dc, { t: "end", reason });
    if (c.active) toast("🖱️ Fernsteuerung beendet");
    renderControlBanner();
    renderViewers();
  }

  function renderControlBanner() {
    const c = S.control && S.control.active ? S.control : null;
    $("#controlBanner").hidden = !c;
    if (c) $("#controlBannerText").textContent = `🖱️ ${c.name} steuert gerade deinen PC`;
  }

  // ---------- Zuschauer ----------
  const V = { dc: null, possible: false, pending: false, active: false, keys: new Set(), buttons: new Set(), move: null, raf: 0, beat: null };

  function setupViewerControlChannel(dc) {
    V.dc = dc;
    dc.onmessage = (e) => {
      if (V.dc !== dc) return;
      const m = parseControl(e.data);
      if (!m) return;
      if (m.t === "caps") { V.possible = !!m.ok; updateControlBtn(); }
      else if (m.t === "res") {
        if (!V.pending) { if (m.ok) controlSend(dc, { t: "end" }); return; } // schon abgebrochen
        V.pending = false;
        if (m.ok) startControlling();
        else { toast("🖱️ " + (DENY_TEXT[m.reason] || DENY_TEXT.denied) + "."); updateControlBtn(); }
      } else if (m.t === "end") {
        const was = V.active || V.pending;
        stopControlling();
        if (was) toast("🖱️ Steuerung beendet: " + (cleanText(m.reason, 80) || "vom Host gestoppt") + ".");
      }
    };
    dc.onclose = () => { if (V.dc === dc) resetViewerControl(); };
  }

  function updateControlBtn() {
    const b = $("#controlBtn");
    b.hidden = !V.possible && !V.pending;
    b.textContent = V.pending ? "⏳ Warte auf Host… (Abbrechen)" : "🖱️ Steuerung anfragen";
  }

  function startControlling() {
    V.active = true;
    toggleChat(false);
    $("#viewerStage").classList.add("controlling");
    $("#controlPill").hidden = false;
    clearInterval(V.beat);
    V.beat = setInterval(() => controlSend(V.dc, { t: "hb" }), 1000); // "bin noch da"
    // Im Vollbild auch Tasten wie Esc, Windows und Alt+Tab weitergeben
    try { navigator.keyboard && navigator.keyboard.lock().catch(() => {}); } catch {}
    toast("🖱️ Erlaubt! Maus und Tastatur gehen jetzt an den PC des Hosts.");
    updateControlBtn();
  }

  function stopControlling() {
    V.pending = false;
    if (V.active) {
      releaseHeld();
      V.active = false;
      clearInterval(V.beat);
      try { navigator.keyboard && navigator.keyboard.unlock(); } catch {}
    }
    V.move = null;
    $("#viewerStage").classList.remove("controlling");
    $("#controlPill").hidden = true;
    updateControlBtn();
  }

  // Zuschauer gibt die Steuerung selbst ab (oder bricht die Anfrage ab)
  function releaseControl() {
    if (!V.active && !V.pending) return;
    const dc = V.dc;
    stopControlling();
    controlSend(dc, { t: "end" });
  }

  function resetViewerControl() {
    stopControlling();
    V.dc = null;
    V.possible = false;
    updateControlBtn();
  }

  function releaseHeld() {
    for (const c of V.keys) controlSend(V.dc, { t: "k", c, d: 0 });
    for (const b of V.buttons) controlSend(V.dc, { t: "u", b });
    V.keys.clear();
    V.buttons.clear();
  }

  // Mausposition -> 0..1 auf dem Bild (schwarze Ränder herausgerechnet)
  function controlPoint(e, clamp) {
    const v = $("#remoteVideo");
    const r = v.getBoundingClientRect();
    if (!v.videoWidth || !r.width) return null;
    const scale = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    const w = v.videoWidth * scale, h = v.videoHeight * scale;
    let x = (e.clientX - r.left - (r.width - w) / 2) / w;
    let y = (e.clientY - r.top - (r.height - h) / 2) / h;
    if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
    x = Math.min(1, Math.max(0, x));
    y = Math.min(1, Math.max(0, y));
    return { x: +x.toFixed(5), y: +y.toFixed(5) };
  }

  function flushMove() {
    V.raf = 0;
    if (!V.active || !V.move) return;
    if (V.dc.bufferedAmount < 65536) controlSend(V.dc, { t: "m", ...V.move });
    V.move = null;
  }

  function setupControl() {
    S.controlBlock = new Map();
    $("#controlStopBtn").onclick = () => endControl("vom Host gestoppt");
    if (desktop && desktop.onControlStopped) {
      desktop.onControlStopped((why) => endControl(why === "display" ? "Bildschirm des Hosts hat sich geändert" : "vom Host gestoppt"));
    }
    $("#controlEndBtn").onclick = releaseControl;
    $("#controlMoveBtn").onclick = () => $("#controlPill").classList.toggle("bottom");
    $("#controlBtn").onclick = () => {
      if (V.pending) return releaseControl();
      if (!V.dc || V.dc.readyState !== "open") return;
      V.pending = true;
      controlSend(V.dc, { t: "req" });
      updateControlBtn();
    };

    const video = $("#remoteVideo");
    video.addEventListener("pointermove", (e) => {
      if (!V.active) return;
      const p = controlPoint(e, V.buttons.size > 0);
      if (!p) return;
      V.move = p;
      if (!V.raf) V.raf = requestAnimationFrame(flushMove);
    });
    // mousedown/up statt pointerdown/up: meldet auch weitere Tasten, wenn schon eine gedrückt ist
    video.addEventListener("pointerdown", (e) => { if (V.active) try { video.setPointerCapture(e.pointerId); } catch {} });
    video.addEventListener("mousedown", (e) => {
      if (!V.active) return;
      e.preventDefault();
      if (document.activeElement) document.activeElement.blur();
      const p = controlPoint(e, false);
      if (!p) return;
      V.move = null;
      V.buttons.add(e.button);
      controlSend(V.dc, { t: "d", b: e.button, ...p });
    });
    window.addEventListener("mouseup", (e) => {
      if (!V.active || !V.buttons.delete(e.button)) return;
      e.preventDefault();
      V.move = null;
      controlSend(V.dc, { t: "u", b: e.button, ...(controlPoint(e, true) || {}) });
    });
    video.addEventListener("contextmenu", (e) => { if (V.active) e.preventDefault(); });
    video.addEventListener("wheel", (e) => {
      if (!V.active) return;
      e.preventDefault();
      const f = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 300 : 1;
      controlSend(V.dc, { t: "w", dx: e.deltaX * f, dy: e.deltaY * f, ...(controlPoint(e, false) || {}) });
    }, { passive: false });

    const onKey = (e, down) => {
      if (!V.active || !e.code || (e.target.closest && e.target.closest("input, textarea, select"))) return;
      e.preventDefault();
      e.stopPropagation();
      if (down) V.keys.add(e.code);
      else if (!V.keys.delete(e.code)) return;
      controlSend(V.dc, { t: "k", c: e.code, d: down ? 1 : 0 });
    };
    window.addEventListener("keydown", (e) => onKey(e, true), true);
    window.addEventListener("keyup", (e) => onKey(e, false), true);
    // Fenster verliert den Fokus -> nichts gedrückt lassen
    window.addEventListener("blur", () => { if (V.active) releaseHeld(); });
    renderControlBanner();
    updateControlBtn();
  }

  // ==================================================================
  //  TURN-VERBRAUCH (geschätzt, pro Monat, von diesem PC gehostet)
  // ==================================================================
  const TURN_KEY = "screenmirrow_turn";
  const TURN_LIMIT = (cfg.TURN_LIMIT_MB || 500) * 1e6;
  const monthKey = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); };
  const freshTurn = () => ({ month: monthKey(), bytes: 0, warned: 0 });

  function loadTurn() {
    let t = null;
    try { t = JSON.parse(localStorage.getItem(TURN_KEY) || "null"); } catch {}
    return t && t.month === monthKey() ? t : freshTurn();
  }
  let turnUsage = loadTurn();
  function saveTurn() {
    try { localStorage.setItem(TURN_KEY, JSON.stringify(turnUsage)); } catch {}
  }

  function addTurnBytes(n) {
    if (turnUsage.month !== monthKey()) turnUsage = freshTurn();
    turnUsage.bytes += n;
    const pct = turnUsage.bytes / TURN_LIMIT;
    if (pct >= 1 && turnUsage.warned < 2) {
      turnUsage.warned = 2;
      toast("📡 TURN-Kontingent wahrscheinlich aufgebraucht – Zuschauer im Handynetz kommen evtl. erst nächsten Monat wieder rein.", true);
    } else if (pct >= 0.8 && turnUsage.warned < 1) {
      turnUsage.warned = 1;
      toast("📡 80 % vom TURN-Kontingent verbraucht. Tipp: „Medium“ oder „Ultra Low“ spart Daten.", true);
    }
    saveTurn();
    renderTurnMeter();
  }

  function renderTurnMeter() {
    const mb = turnUsage.bytes / 1e6;
    const limitMb = Math.round(TURN_LIMIT / 1e6);
    const pct = Math.min(100, (turnUsage.bytes / TURN_LIMIT) * 100);
    document.querySelectorAll(".turn-meter").forEach((m) => {
      m.querySelector(".turn-text").textContent = `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} / ${limitMb} MB`;
      m.querySelector(".turn-bar").style.width = pct + "%";
      m.classList.toggle("warn", pct >= 80 && pct < 100);
      m.classList.toggle("full", pct >= 100);
    });
  }

  const LOCK_TEXT = {
    news: "Im News-Tab der App erfährst du sofort von Updates und neuen Features.",
    settings: "In der App speicherst du Stream-Voreinstellungen, passt das Design an und mehr.",
  };
  function openLock(kind) {
    $("#lockText").textContent = LOCK_TEXT[kind] || "Lade die kostenlose Desktop-App herunter, um mehr Features freizuschalten.";
    $("#lockModal").hidden = false;
  }
  function setupNav() {
    document.querySelectorAll(".navbtn").forEach((b) => {
      b.onclick = () => {
        const nav = b.dataset.nav;
        if (nav === "home") return goHome();
        if (!isDesktop) return openLock(nav);
        show(nav);
        if (nav === "news") { renderNews(); markNewsSeen(); loadNews(); }
      };
    });
    $("#lockClose").onclick = () => ($("#lockModal").hidden = true);
    $("#lockModal").onclick = (e) => { if (e.target === $("#lockModal")) $("#lockModal").hidden = true; };
    $("#lockDownload").href = cfg.DOWNLOAD_URL || "#";
    $("#unlockDownload").href = cfg.DOWNLOAD_URL || "#";
    $("#unlockBox").hidden = isDesktop;
    document.documentElement.classList.toggle("is-desktop", isDesktop);
  }

  function init() {
    setupDesktopUpdates();
    setupNav();
    fillQualitySelects();
    setupSettings();
    setupChat();
    setupControl();
    renderTurnMeter();
    $("#resetTurn").onclick = () => {
      if (!confirm("TURN-Zähler für diesen Monat auf 0 setzen?")) return;
      turnUsage = freshTurn();
      saveTurn();
      renderTurnMeter();
    };
    // Desktop vs. Browser
    $("#desktopBadge").hidden = !isDesktop;
    $("#downloadBtn").hidden = isDesktop;
    $("#upsell").hidden = isDesktop;
    $("#downloadBtn").href = cfg.DOWNLOAD_URL || "#";
    $("#upsellLink").href = cfg.DOWNLOAD_URL || "#";
    $("#configWarning").hidden = !!sb;

    $("#createCode").value = randomCode();
    $("#rerollCode").onclick = () => ($("#createCode").value = randomCode());
    if (!isDesktop) {
      try { $("#joinName").value = localStorage.getItem("screenmirrow_name") || ""; } catch {}
    }
    if (isDesktop) {
      loadNews();
      setInterval(loadNews, 30 * 60 * 1000);
    }

    const params = new URLSearchParams(location.search);
    const room = params.get("room");
    if (room) {
      $("#joinCode").value = room.toUpperCase();
      setTimeout(() => $("#joinPass").focus(), 50);
    }

    // Seite wurde neu geladen, während man Zuschauer war -> automatisch wieder beitreten
    let savedViewer = null;
    try { savedViewer = JSON.parse(sessionStorage.getItem(VIEWER_KEY) || "null"); } catch {}
    if (savedViewer && savedViewer.channel && sb) {
      enterViewer(savedViewer).catch(async (e) => { toast(errMsg(e), true); await leaveAll(true); });
    }

    $("#createForm").addEventListener("submit", createRoom);
    $("#joinForm").addEventListener("submit", joinRoom);
    $("#brandLink").onclick = (e) => { e.preventDefault(); goHome(); };

    // Host
    $("#startShare").onclick = startShare;
    // Die echte Aufnahmegröße steht erst mit dem ersten Bild fest
    $("#hostPreview").addEventListener("resize", () => { for (const peer of S.peers.values()) applyEncoding(peer.pc); updateHostUI(); });
    $("#switchShare").onclick = startShare;
    $("#stopShare").onclick = stopShare;
    $("#closeRoom").onclick = closeRoom;
    $("#copyLink").onclick = copyLink;
    $("#qualitySelect").onchange = onQualityChange;
    $("#customRes").onchange = onQualityChange;
    $("#customFps").onchange = onQualityChange;
    $("#codecSelect").onchange = () => { if (S.stream && S.peers.size) restartAllPeers(); };
    $("#resumeBtn").onclick = async () => {
      try { await enterHost(savedHostRoom()); }
      catch (e) { toast(errMsg(e), true); await leaveAll(true); }
    };
    $("#resumeForget").onclick = () => { forgetHostRoom(); refreshResumeBox(); };

    // Viewer
    const video = $("#remoteVideo");
    $("#leaveRoom").onclick = () => leaveAll();
    $("#unmuteBtn").onclick = () => {
      video.muted = !video.muted;
      if (!video.muted) video.play().catch(() => {});
      $("#unmuteBtn").textContent = video.muted ? "🔇 Ton an" : "🔊 Ton aus";
    };
    $("#statsBtn").onclick = () => { $("#statsBox").hidden = !$("#statsBox").hidden; pollStats(); };
    $("#delayModeBtn").hidden = !isDesktop;
    $("#delayModeBtn").onclick = cycleDelayMode;
    updateDelayModeBtn();
    const fullscreen = () => {
      const stage = $("#viewerStage");
      if (document.fullscreenElement) document.exitFullscreen();
      else (stage.requestFullscreen || stage.webkitRequestFullscreen || (() => {})).call(stage);
    };
    $("#fullscreenBtn").onclick = fullscreen;
    video.ondblclick = () => { if (!V.active) fullscreen(); };
    $("#controlFullBtn").onclick = fullscreen;
    $("#viewerStage").addEventListener("touchstart", (e) => {
      if (e.target.closest(".chat-drawer, .overlay-controls, .quick-react")) return;
      $(".overlay-controls").classList.toggle("show");
      $(".quick-react").classList.toggle("show");
    }, { passive: true });

    window.addEventListener("beforeunload", () => {
      if (S.role === "viewer") send({ type: "leave" });
      if (S.role === "host" && S.stream) send({ type: "stream-ended" });
    });

    refreshResumeBox();
    updateHostUI();
  }

  init();
})();
