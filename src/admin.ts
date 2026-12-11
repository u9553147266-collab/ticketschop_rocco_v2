// Admin-API: Events (inkl. Karten-Design + Sitzplan), Buchungen, Einstellungen, Bilder
import type { Env } from "./util.ts";
import { HttpError, clip, readJson, rid, round2 } from "./util.ts";
import { requireSession } from "./auth.ts";
import { EVENT_COLUMNS, isValidSeat, normalizeDesign, normalizeSeatmap, parseEventRow } from "./model.ts";
import { getSettings, saveSettings } from "./settings.ts";

export function parseBookingRow(row: any) {
  let items: any[] = [];
  try { items = JSON.parse(row.items_json || "[]"); } catch {}
  return {
    id: row.id as string,
    customerName: row.customer_name as string,
    customerEmail: row.customer_email as string,
    items,
    ticketCount: Number(row.ticket_count),
    total: Number(row.total || 0),
    status: row.status as string,
    mailStatus: row.mail_status as string,
    createdAt: row.created_at as string
  };
}

async function soldCounts(db: D1Database): Promise<Record<string, number>> {
  const res = await db.prepare("SELECT event_id, COUNT(*) AS c FROM tickets GROUP BY event_id").all();
  const out: Record<string, number> = {};
  for (const r of (res.results || []) as any[]) out[r.event_id] = Number(r.c);
  return out;
}

export async function handleAdmin(env: Env, request: Request, action: string) {
  const db = env.paradis_db;
  await requireSession(db, request, "admin");
  const body = request.method === "POST" ? await readJson(request) : {};

  switch (action) {
    case "admin-dashboard": {
      const sold = await soldCounts(db);
      const evRes = await db.prepare(`SELECT ${EVENT_COLUMNS} FROM events ORDER BY event_date ASC`).all();
      const events = ((evRes.results || []) as any[]).map((r) => parseEventRow(r, sold[r.id] || 0));
      const bkRes = await db.prepare("SELECT id, customer_name, customer_email, items_json, ticket_count, total, status, mail_status, created_at FROM bookings ORDER BY created_at DESC LIMIT 1000").all();
      const bookings = ((bkRes.results || []) as any[]).map(parseBookingRow);

      const eventSummary: Record<string, any> = {};
      const customerSummary: Record<string, any> = {};
      for (const ev of events) {
        eventSummary[ev.id] = { eventId: ev.id, eventTitle: ev.title, totalTickets: 0, totalRevenue: 0, buyers: {} };
      }
      for (const b of bookings) {
        if (b.status === "storniert") continue;
        const ck = b.customerEmail.toLowerCase();
        const cs = (customerSummary[ck] ||= { customerName: b.customerName, customerEmail: b.customerEmail, totalTickets: 0, totalRevenue: 0, eventsBreakdown: {} });
        for (const it of b.items) {
          const price = Number(it.price || 0);
          const es = (eventSummary[it.eventId] ||= { eventId: it.eventId, eventTitle: it.eventTitle || it.eventId, totalTickets: 0, totalRevenue: 0, buyers: {} });
          es.totalTickets += 1;
          es.totalRevenue = round2(es.totalRevenue + price);
          const by = (es.buyers[ck] ||= { name: b.customerName, email: b.customerEmail, count: 0, sum: 0 });
          by.count += 1;
          by.sum = round2(by.sum + price);
          cs.totalTickets += 1;
          cs.totalRevenue = round2(cs.totalRevenue + price);
          const t = it.eventTitle || it.eventId;
          cs.eventsBreakdown[t] = (cs.eventsBreakdown[t] || 0) + 1;
        }
      }
      return {
        ok: true, events, bookings,
        eventSummary: Object.values(eventSummary).map((e: any) => ({ ...e, buyers: Object.values(e.buyers) })),
        customerSummary: Object.values(customerSummary),
        settings: await getSettings(db)
      };
    }

    case "admin-save-event": {
      const title = clip(body.title, 120);
      const date = clip(body.date, 20);
      if (!title) throw new HttpError(400, "Bitte gib einen Titel an.");
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(date)) throw new HttpError(400, "Bitte gib Datum und Uhrzeit an.");
      const price = Number(body.price);
      if (!Number.isFinite(price) || price < 0 || price > 100000) throw new HttpError(400, "Ungültiger Preis.");
      const design = normalizeDesign(body.design);
      const seatmap = normalizeSeatmap(body.seatmap);
      if (design.imageId) {
        const img = await db.prepare("SELECT 1 AS x FROM event_images WHERE id = ?").bind(design.imageId).first();
        if (!img) design.imageId = "";
      }
      const fields = [
        title, clip(body.subtitle, 160), clip(body.category, 30) || "Event", date.slice(0, 16), clip(body.venue, 120),
        clip(body.scope, 120), clip(body.description, 2000), round2(price), body.active ? 1 : 0,
        JSON.stringify(design), JSON.stringify(seatmap)
      ];

      if (body.id) {
        const id = String(body.id);
        const exists = await db.prepare("SELECT 1 AS x FROM events WHERE id = ?").bind(id).first();
        if (!exists) throw new HttpError(404, "Event nicht gefunden.");
        // Sitzplan-Änderung darf keine bereits gebuchten Plätze entfernen
        const tk = await db.prepare("SELECT block, seat FROM tickets WHERE event_id = ?").bind(id).all();
        const orphan = ((tk.results || []) as any[]).filter((t) => !isValidSeat(seatmap, t.block, t.seat)).length;
        if (orphan) throw new HttpError(409, `Diese Sitzplan-Änderung würde ${orphan} bereits gebuchte(n) Platz/Plätze ungültig machen. Bitte storniere die Buchungen zuerst oder passe den Plan an.`);
        await db.prepare(
          "UPDATE events SET title = ?, subtitle = ?, category = ?, event_date = ?, venue = ?, scope = ?, description = ?, price = ?, active = ?, design_json = ?, seatmap_json = ? WHERE id = ?"
        ).bind(...fields, id).run();
        await cleanupImages(db);
        return { ok: true, id };
      }

      const id = rid("evt-", 8).toLowerCase();
      await db.prepare(
        "INSERT INTO events (title, subtitle, category, event_date, venue, scope, description, price, active, design_json, seatmap_json, id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(...fields, id).run();
      return { ok: true, id };
    }

    case "admin-toggle-event": {
      await db.prepare("UPDATE events SET active = ? WHERE id = ?").bind(body.active ? 1 : 0, String(body.id || "")).run();
      return { ok: true };
    }

    case "admin-delete-event": {
      const id = String(body.id || "");
      const c: any = await db.prepare("SELECT COUNT(*) AS c FROM tickets WHERE event_id = ?").bind(id).first();
      if (Number(c?.c) > 0) {
        throw new HttpError(409, `Dieses Event hat ${c.c} gebuchte Tickets. Bitte deaktiviere es oder storniere zuerst die Buchungen.`);
      }
      await db.prepare("DELETE FROM events WHERE id = ?").bind(id).run();
      await cleanupImages(db);
      return { ok: true };
    }

    case "admin-cancel-booking": {
      const id = String(body.id || "");
      const row: any = await db.prepare("SELECT status FROM bookings WHERE id = ?").bind(id).first();
      if (!row) throw new HttpError(404, "Buchung nicht gefunden.");
      await db.batch([
        db.prepare("UPDATE bookings SET status = 'storniert' WHERE id = ?").bind(id),
        db.prepare("DELETE FROM tickets WHERE booking_id = ?").bind(id)
      ]);
      return { ok: true };
    }

    case "admin-save-settings": {
      return { ok: true, settings: await saveSettings(db, body.settings) };
    }

    case "admin-upload-image": {
      const m = String(body.dataUrl || "").match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!m) throw new HttpError(400, "Bitte lade ein JPEG-, PNG- oder WebP-Bild hoch.");
      if (m[2].length > 480_000) throw new HttpError(413, "Das Bild ist zu groß (max. ca. 350 KB). Es wird normalerweise automatisch verkleinert.");
      const id = rid("img", 12);
      await db.prepare("INSERT INTO event_images (id, mime, data) VALUES (?, ?, ?)").bind(id, m[1], m[2]).run();
      return { ok: true, id };
    }
  }
  throw new HttpError(404, "Unbekannte Aktion.");
}

/** Entfernt Bilder, die von keinem Event mehr verwendet werden (nicht frisch hochgeladene). */
async function cleanupImages(db: D1Database) {
  await db.prepare(
    "DELETE FROM event_images WHERE created_at < datetime('now', '-1 day') AND id NOT IN (SELECT json_extract(design_json, '$.imageId') FROM events WHERE json_extract(design_json, '$.imageId') IS NOT NULL)"
  ).run();
}
