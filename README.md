# ScreenMirrow 🖥️➡️👀

Bildschirm teilen über das Internet – mit Räumen, Raumcode und Passwort.
Der Zuschauer braucht nur einen Browser. Der Host kann die Webseite **oder** die Desktop-App (mehr FPS, mehr Bitrate, Systemton) nutzen.

```
Host (Browser oder App)  ──WebRTC (direkt, P2P)──►  Zuschauer (Browser)
          │                                              │
          └──────── Supabase (Räume + Verbindungsaufbau) ─┘
```

- **Supabase** speichert die Räume (Passwort verschlüsselt mit bcrypt) und vermittelt den Verbindungsaufbau (Realtime).
- Das **Video selbst geht direkt** von dir zu den Zuschauern (WebRTC) – Supabase sieht es nie.
- **GitHub Pages** hostet die Webseite kostenlos, **GitHub Actions** baut die `.exe`.

---

## Schritt 1 – Supabase einrichten (5 Minuten)

1. Auf **https://supabase.com** kostenlos registrieren → **New project** (Name z.B. `screenmirrow`, Region `Frankfurt`).
2. Links auf **SQL Editor** → **New query** → den kompletten Inhalt von [`supabase/schema.sql`](supabase/schema.sql) einfügen → **Run**.
   Es sollte „Success“ kommen.
3. Links auf **Project Settings → API** (bzw. **Data API / API Keys**) und zwei Werte kopieren:
   - **Project URL** (z.B. `https://abcdefgh.supabase.co`)
   - **anon public key** (oder **Publishable key** `sb_publishable_…`)
4. Öffne [`web/config.js`](web/config.js) und trage die beiden Werte bei `SUPABASE_URL` und `SUPABASE_ANON_KEY` ein.

> Der anon/publishable Key ist absichtlich öffentlich. Die Datenbank ist trotzdem geschützt: Niemand kann die Raum-Tabelle lesen, nur die Funktionen `create_room` / `join_room` aufrufen – und die prüfen das Passwort.

## Schritt 2 – Auf GitHub hochladen

1. Auf **https://github.com/new** ein neues Repository anlegen, Name: `ScreenMirrow` (Public, ohne README).
2. In PowerShell im Ordner `ScreenMirrow`:

```powershell
git init
```
```powershell
git add .
```
```powershell
git commit -m "ScreenMirrow"
```
```powershell
git branch -M main
```
```powershell
git remote add origin https://github.com/DEIN-GITHUB-NAME/ScreenMirrow.git
```
```powershell
git push -u origin main
```

## Schritt 3 – Webseite online stellen (GitHub Pages)

1. Im Repository auf **Settings → Pages**.
2. Bei **Source** → **GitHub Actions** auswählen.
3. Unter **Actions** läuft jetzt „Webseite veröffentlichen“. Nach ~1 Minute ist die Seite online unter
   `https://DEIN-GITHUB-NAME.github.io/ScreenMirrow/`
4. Trage diese Adresse in `web/config.js` bei `SITE_URL` ein, und bei `DOWNLOAD_URL` deinen GitHub-Namen. Dann wieder hochladen:

```powershell
git commit -am "Config"; git push
```

## Schritt 4 – Desktop-App bauen & zum Download anbieten

Einfach einen Versions-Tag pushen – GitHub baut die `.exe` automatisch und hängt sie an ein Release:

```powershell
git tag v1.0.0
```
```powershell
git push origin v1.0.0
```

Nach ~5 Minuten liegt unter **Releases** die Datei `ScreenMirrow-Setup.exe`. Der Button **„Desktop-App laden“** auf der Webseite zeigt automatisch immer auf das neueste Release.
Für ein Update: Version in `desktop/package.json` erhöhen, neuen Tag pushen (`v1.0.1`, …).

> Windows zeigt beim ersten Start evtl. „Der Computer wurde durch Windows geschützt“ (weil die App nicht signiert ist) → **Weitere Informationen → Trotzdem ausführen**.

## Schritt 5 (empfohlen) – TURN-Server für „schwierige“ Netzwerke

Meistens klappt die direkte Verbindung. Bei manchen Netzen (Handy-Hotspot, Schul-/Firmen-WLAN, CGNAT) braucht man einen **TURN-Server**, der das Bild weiterleitet. Kostenlos:

1. Auf **https://www.metered.ca/stun-turn** registrieren (Free: 50 GB/Monat).
2. Dort unter „TURN Server“ → Zugangsdaten anzeigen lassen.
3. In `web/config.js` den auskommentierten TURN-Block aktivieren und Username/Passwort eintragen, dann pushen.

Ob ein Zuschauer direkt oder über TURN verbunden ist, sieht er im 📊-Statistik-Overlay.

### Besser: Cloudflare TURN (1000 GB/Monat gratis)

Die Supabase-Funktion [`supabase/functions/turn-credentials`](supabase/functions/turn-credentials/index.ts) holt kurzlebige Cloudflare-TURN-Zugangsdaten – nur für Leute, die in einem gültigen Raum sind. Der Cloudflare-Token bleibt geheim auf dem Server. Klappt die Funktion nicht, wird automatisch der TURN-Server aus `config.js` benutzt.

1. Cloudflare: **Realtime → TURN Server → Create** → *Turn Token ID* und *API Token* kopieren.
2. Supabase: **Edge Functions → Secrets** → `CF_TURN_KEY_ID` und `CF_TURN_API_TOKEN` anlegen.
3. Supabase: **Edge Functions → Deploy a new function → Via Editor** → Name `turn-credentials` → Code aus `index.ts` einfügen → Deploy.
4. In den Einstellungen der Funktion **„Verify JWT with legacy secret“ / „Enforce JWT Verification“ ausschalten** (der Publishable Key ist kein JWT).

## Fernsteuerung (nur App)

Zuschauer mit der App können anfragen, ob sie Maus und Tastatur des Hosts benutzen dürfen. Der Host bestätigt jedes Mal in einem Windows-Dialog. Stoppen: rote Leiste, App oder **Strg+Umschalt+F12**. Es geht nur bei einem ganzen geteilten Bildschirm und nur unter Windows. Programme, die als Administrator laufen, lassen sich nicht steuern (Windows-Schutz). Code: `desktop/remote-control.js`.

## Automatische Updates der Desktop-App

Die App prüft beim Start GitHub Releases. Gibt es eine neuere Version, wird sie heruntergeladen, die App schließt sich, installiert still und startet neu.
Neue Version veröffentlichen: `"version"` in `desktop/package.json` erhöhen, committen, pushen, Tag `vX.Y.Z` pushen.

---

## So benutzt man es

**Host:** Webseite (oder App) öffnen → *Raum erstellen* (Code wird zufällig erzeugt, Passwort ausdenken) → *Bildschirm teilen* → *Link kopieren* und zusammen mit dem Passwort an Freunde schicken.

**Zuschauer:** Link öffnen (Code ist schon ausgefüllt) → Passwort eingeben → *Beitreten*. Mit „🔇 Ton an“ den Ton einschalten, Doppelklick = Vollbild.

### Browser vs. Desktop-App

|                        | Browser               | Desktop-App                     |
|------------------------|-----------------------|---------------------------------|
| FPS                    | 30 (Flüssig: 60)      | **60**                          |
| Max. Bitrate/Zuschauer | 5–8 Mbit/s            | **10–18 Mbit/s**                |
| Auflösung „Scharf“     | bis 1440p             | **bis 4K**                      |
| Systemton              | nur Tab / je nach Browser | **ganzer PC-Ton**            |
| Codec                  | automatisch           | **H.264 (Hardware-Encoder)**    |
| Läuft minimiert weiter | eingeschränkt         | **ja**                          |

**Wichtig:** Jeder Zuschauer bekommt einen eigenen Stream von deinem PC. Dein **Upload** muss also `Bitrate × Zuschauer` schaffen. Bei 4+ Zuschauern oder schwachem Upload lieber „Ausgewogen“ oder „Datensparend“ wählen. Die Seite zeigt dir den geschätzten Upload an.

---

## Lokal testen / entwickeln

Webseite lokal starten (im Ordner `ScreenMirrow`):

```powershell
npx serve web
```

Desktop-App im Entwicklungsmodus starten:

```powershell
cd desktop; npm install; npm start
```

Desktop-App lokal als `.exe` bauen (landet in `desktop/dist/`):

```powershell
cd desktop; npm run dist
```

## Projektstruktur

```
site/                Die Webseite (eingefroren – bekommt keine neuen Features mehr)
web/                 Oberfläche der Desktop-App (hier kommen neue Features rein)
  config.js          ← Supabase-/TURN-Daten (bei Änderung auch site/config.js anpassen!)
  app.js             WebRTC + Supabase Logik
  news.json          News für die App – wird mit der Webseite veröffentlicht
desktop/             Electron Desktop-App (lädt die Dateien aus web/)
supabase/schema.sql  Datenbank: Räume + Passwortprüfung
.github/workflows/   Automatisch: Webseite veröffentlichen + .exe bauen
```

## Hinweise

- Supabase-Free-Projekte pausieren nach 7 Tagen ohne Nutzung – im Dashboard einfach wieder „Restore“ klicken.
- Räume laufen nach 24 Stunden ohne Host automatisch ab.
- Gut für bis zu ~5–8 Zuschauer gleichzeitig (abhängig von deinem Upload). Für viel mehr bräuchte man einen Medienserver (SFU, z.B. LiveKit).
