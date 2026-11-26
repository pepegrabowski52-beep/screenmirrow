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

  // STUN/TURN-Server für die Verbindung zwischen verschiedenen Netzwerken.
  // STUN reicht meistens. Für Handy-Netz / strenge Firewalls einen TURN-Server
  // eintragen (z.B. kostenlos bei metered.ca -> "Open Relay", siehe README).
  ICE_SERVERS: [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
    { urls: "stun:stun.cloudflare.com:3478" },
    // {
    //   urls: ["turn:global.relay.metered.ca:80", "turn:global.relay.metered.ca:443?transport=tcp"],
    //   username: "DEIN-TURN-USER",
    //   credential: "DEIN-TURN-PASSWORT",
    // },
  ],
};
