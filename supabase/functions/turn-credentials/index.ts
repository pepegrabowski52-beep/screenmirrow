// =====================================================================
//  Supabase Edge Function: turn-credentials
//  Gibt kurzlebige Cloudflare-TURN-Zugangsdaten aus – aber nur an Leute,
//  die wirklich in einem gültigen Raum sind (geheime Channel-ID nötig).
//  Der Cloudflare-API-Token bleibt geheim auf dem Server.
//
//  Benötigte Secrets (Supabase -> Edge Functions -> Secrets):
//    CF_TURN_KEY_ID     = "Turn Token ID" aus Cloudflare
//    CF_TURN_API_TOKEN  = "API Token" aus Cloudflare
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const TTL = 86400; // 24 Stunden

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const { channel } = await req.json().catch(() => ({}));
    if (typeof channel !== "string" || !/^[0-9a-f-]{36}$/i.test(channel)) {
      return json({ error: "channel fehlt" }, 400);
    }

    // Nur für existierende, nicht abgelaufene Räume
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });
    const { data: room, error } = await db
      .from("rooms")
      .select("code")
      .eq("channel_secret", channel)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (error) throw error;
    if (!room) return json({ error: "Raum nicht gefunden" }, 403);

    const keyId = Deno.env.get("CF_TURN_KEY_ID");
    const token = Deno.env.get("CF_TURN_API_TOKEN");
    if (!keyId || !token) return json({ error: "Cloudflare-Secrets fehlen" }, 500);

    const call = (path: string) =>
      fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: TTL }),
      });

    let res = await call("generate-ice-servers");
    if (res.status === 404) res = await call("generate"); // ältere API-Variante
    if (!res.ok) return json({ error: `Cloudflare ${res.status}: ${await res.text()}` }, 502);

    const out = await res.json();
    const list = Array.isArray(out.iceServers) ? out.iceServers : [out.iceServers];
    // Port 53 wird von Browsern oft blockiert -> rausfiltern (Empfehlung von Cloudflare)
    const iceServers = list
      .filter(Boolean)
      .map((s: { urls: string | string[] }) => ({
        ...s,
        urls: (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => !/:53(\?|$)/.test(u)),
      }))
      .filter((s: { urls: string[] }) => s.urls.length);

    return json({ iceServers, ttl: TTL });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
