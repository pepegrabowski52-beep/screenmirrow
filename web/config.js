// =====================================================================
//  ScreenMirrow – Konfiguration
//  Trage hier deine eigenen Werte ein (siehe README.md).
//  Der Anon/Publishable-Key ist öffentlich – das ist okay so.
// =====================================================================
window.APP_CONFIG = {
  // Supabase -> Project Settings -> API (bzw. "Data API" / "API Keys")
  SUPABASE_URL: "https://bwcuqumswjtldsggpdsu.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_bJ_7qtxcYbYh6YoEXeKCPA_qcAtppAN",

  // Adresse deiner Webseite (für Einladungslinks, auch aus der Desktop-App)
  // z.B. "https://deinname.github.io/ScreenMirrow/"
  SITE_URL: "https://pepegrabowski52-beep.github.io/screenmirrow/",

  // Download-Link der Desktop-App (GitHub Release)
  DOWNLOAD_URL: "https://github.com/pepegrabowski52-beep/screenmirrow/releases/latest/download/ScreenMirrow-Setup.exe",

  // Supabase Edge Function, die Cloudflare-TURN-Zugangsdaten ausgibt
  // (supabase/functions/turn-credentials). Klappt sie nicht, werden die
  // ICE_SERVERS unten benutzt.
  // Freies TURN-Kontingent pro Monat (für die Verbrauchsanzeige in der App)
  TURN_LIMIT_MB: 500,

  // Leer = aus (es wird nur der TURN-Server aus ICE_SERVERS benutzt).
  // Zum Einschalten: "turn-credentials"
  TURN_FUNCTION: "",

  // STUN/TURN-Server für die Verbindung zwischen verschiedenen Netzwerken.
  // STUN reicht meistens. Für Handy-Netz / strenge Firewalls einen TURN-Server
  // eintragen (z.B. kostenlos bei metered.ca -> "Open Relay", siehe README).
  ICE_SERVERS: [
    { urls: "stun:stun.l.google.com:19302" },
    // TURN von metered.ca (Free: 500 MB/Monat, stoppt am Limit, keine Kosten)
    {
      urls: [
        "turn:de.relay.metered.ca:80",
        "turn:de.relay.metered.ca:80?transport=tcp",
        "turns:de.relay.metered.ca:443?transport=tcp",
      ],
      username: "856d6be9f425c59e2f73d941",
      credential: "wp1P8OObp4t84l/Y",
    },
  ],
};
