// Paradies Ticketshop – Cloudflare Worker (API unter /api/shop, alles andere = statische Dateien aus /public)
import type { Env } from "./util.ts";
import { HttpError, clientIp, clip, json, readJson } from "./util.ts";
import { ensureSchema } from "./db.ts";
import { EVENT_COLUMNS, parseEventRow } from "./model.ts";
import { adminLogin, createSession, destroySession, getSession, rateLimit, requestLoginCode, requireSession, verifyLoginCode } from "./auth.ts";
import { getSettings } from "./settings.ts";
import { handleBook } from "./bookings.ts";
import { handleAdmin, parseBookingRow } from "./admin.ts";

export type { Env };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/shop")) return handleApi(request, env, url);
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not Found", { status: 404 });
  }
};

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  const action = url.searchParams.get("action") || "";
  const db = env.paradis_db;
  if (!db) return json({ ok: false, error: "D1-Binding 'paradis_db' fehlt in Cloudflare." }, 500);

  try {
    await ensureSchema(db);
    const ip = clientIp(request);
    const get = request.method === "GET";
    const post = request.method === "POST";

    // ---------- öffentlich ----------
    if (get && action === "init") {
      const [settings, evRes, cnt] = await Promise.all([
        getSettings(db),
        db.prepare(`SELECT ${EVENT_COLUMNS} FROM events ORDER BY event_date ASC`).all(),
        db.prepare("SELECT event_id, COUNT(*) AS c FROM tickets GROUP BY event_id").all()
      ]);
      const sold: Record<string, number> = {};
      for (const r of (cnt.results || []) as any[]) sold[r.event_id] = Number(r.c);
      const events = ((evRes.results || []) as any[]).map((r) => parseEventRow(r, sold[r.id] || 0));
      return json({ ok: true, settings, events });
    }

    if (get && action === "seats") {
      const eventId = clip(url.searchParams.get("event"), 60);
      const res = await db.prepare("SELECT block, seat FROM tickets WHERE event_id = ?").bind(eventId).all();
      const taken: Record<string, string[]> = {};
      for (const r of (res.results || []) as any[]) (taken[r.block] ||= []).push(r.seat);
      return json({ ok: true, taken });
    }

    if (get && action === "image") {
      const row: any = await db.prepare("SELECT mime, data FROM event_images WHERE id = ?").bind(clip(url.searchParams.get("id"), 40)).first();
      if (!row) return new Response("Not found", { status: 404 });
      const bin = Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0));
      return new Response(bin, { headers: { "Content-Type": row.mime, "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
    }

    if (post && action === "book") return json(await handleBook(env, request, ip));

    // ---------- Kunden-Login ----------
    if (post && action === "auth-request") {
      const body = await readJson(request);
      await requestLoginCode(env, clip(body.email, 254).toLowerCase(), ip);
      return json({ ok: true });
    }

    if (post && action === "auth-verify") {
      const body = await readJson(request);
      const s = await verifyLoginCode(env, clip(body.email, 254).toLowerCase(), clip(body.code, 12), ip);
      return json({ ok: true, ...s });
    }

    if (get && action === "me") {
      const s = await requireSession(db, request, "user");
      const last: any = await db.prepare("SELECT customer_name FROM bookings WHERE lower(customer_email) = ? ORDER BY created_at DESC LIMIT 1").bind(s.email).first();
      return json({ ok: true, email: s.email, name: last ? String(last.customer_name) : "", expiresAt: s.expiresAt });
    }

    if (post && action === "auth-logout") {
      await destroySession(db, request);
      return json({ ok: true });
    }

    if (get && action === "my-bookings") {
      const s = await requireSession(db, request, "user");
      const res = await db.prepare(
        "SELECT id, customer_name, customer_email, items_json, ticket_count, total, status, mail_status, created_at FROM bookings WHERE lower(customer_email) = ? ORDER BY created_at DESC"
      ).bind(s.email).all();
      return json({ ok: true, email: s.email, bookings: ((res.results || []) as any[]).map(parseBookingRow) });
    }

    // ---------- Admin ----------
    if (post && action === "admin-login") {
      const body = await readJson(request);
      const s = await adminLogin(env, String(body.password || ""), ip);
      return json({ ok: true, ...s });
    }
    if (action.startsWith("admin-")) {
      return json(await handleAdmin(env, request, action));
    }

    return json({ ok: false, error: "Unbekannte Aktion." }, 404);
  } catch (err: any) {
    if (err instanceof HttpError) return json({ ok: false, error: err.message, ...err.extra }, err.status);
    console.error("API-Fehler:", err?.stack || err);
    return json({ ok: false, error: "Serverfehler. Bitte versuche es erneut." }, 500);
  }
}
