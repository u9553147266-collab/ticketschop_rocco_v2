// Stornierung, Ausschluss und Löschen von Buchungen (mit Erstattung + Benachrichtigung)
import type { Env } from "./util.ts";
import { HttpError, berlinNowMs, eventMs, round2 } from "./util.ts";
import { getSettings } from "./settings.ts";
import type { Settings } from "./settings.ts";
import { cancelMail, deleteMail, excludeMail, sendMail } from "./mail.ts";
import { refund } from "./stripe.ts";

export const BOOKING_COLUMNS =
  "id, customer_name, customer_email, items_json, ticket_count, total, status, mail_status, created_at, payment_method, payment_status, payment_intent, cancel_note";

const parseItems = (row: any): any[] => { try { return JSON.parse(row.items_json || "[]"); } catch { return []; } };

/** Darf der Kunde diese Buchung noch selbst stornieren? */
export function canCustomerCancel(s: Settings, row: any): boolean {
  if (row.status === "storniert" || s.cancelEnabled !== "1") return false;
  const items = parseItems(row);
  if (!items.length) return false;
  const limit = Number(s.cancelHours) * 3600e3;
  return items.every((i) => i.date && eventMs(i.date) - berlinNowMs() >= limit);
}

/** Erstattet online bezahlte Beträge; liefert erstattete Cent */
async function maybeRefund(env: Env, row: any, amount: number): Promise<number> {
  if (row.payment_method !== "online" || row.payment_status !== "bezahlt" || !row.payment_intent || !env.STRIPE_SECRET_KEY || amount <= 0) return 0;
  const cents = Math.round(amount * 100);
  try { await refund(env, row.payment_intent, cents); return cents; }
  catch (e) { console.error("Erstattung fehlgeschlagen:", e); return 0; }
}

async function loadBooking(db: D1Database, id: string) {
  const row: any = await db.prepare(`SELECT ${BOOKING_COLUMNS} FROM bookings WHERE id = ?`).bind(id).first();
  if (!row) throw new HttpError(404, "Buchung nicht gefunden.");
  return row;
}

/** Storniert eine komplette Buchung: Plätze frei, Erstattung, Mail */
export async function cancelBooking(env: Env, id: string, by: "kunde" | "admin", reason = "", notify = true) {
  const db = env.paradis_db;
  const row = await loadBooking(db, id);
  if (row.status === "storniert") throw new HttpError(409, "Diese Buchung ist bereits storniert.");
  const refundedCents = await maybeRefund(env, row, Number(row.total));
  await db.batch([
    db.prepare("UPDATE bookings SET status = 'storniert', payment_status = CASE WHEN ? > 0 THEN 'erstattet' ELSE payment_status END, cancel_note = ? WHERE id = ?").bind(refundedCents, reason.slice(0, 300), id),
    db.prepare("DELETE FROM tickets WHERE booking_id = ?").bind(id)
  ]);
  if (notify) {
    const s = await getSettings(db);
    await sendMail(env, { to: row.customer_email, ...cancelMail(s, { orderId: id, name: row.customer_name, items: parseItems(row), by, reason, refundedCents }) });
  }
  return { refunded: refundedCents > 0 };
}

/** Entfernt einen Kunden aus einem Event (Tickets dieses Events werden entwertet) */
export async function excludeFromEvent(env: Env, eventId: string, email: string, reason: string, notify = true) {
  const db = env.paradis_db;
  const ev: any = await db.prepare("SELECT title FROM events WHERE id = ?").bind(eventId).first();
  if (!ev) throw new HttpError(404, "Event nicht gefunden.");
  const res = await db.prepare(`SELECT ${BOOKING_COLUMNS} FROM bookings WHERE lower(customer_email) = ? AND status != 'storniert'`).bind(email.toLowerCase()).all();
  let refundedCents = 0, touched = 0, name = "";
  for (const row of (res.results || []) as any[]) {
    const items = parseItems(row);
    const gone = items.filter((i) => i.eventId === eventId);
    if (!gone.length) continue;
    touched++; name = row.customer_name;
    const keep = items.filter((i) => i.eventId !== eventId);
    const amount = round2(gone.reduce((s, i) => s + Number(i.price || 0), 0));
    refundedCents += await maybeRefund(env, row, amount);
    const stmts = [db.prepare("DELETE FROM tickets WHERE booking_id = ? AND event_id = ?").bind(row.id, eventId)];
    if (keep.length) {
      stmts.push(db.prepare("UPDATE bookings SET items_json = ?, ticket_count = ?, total = ? WHERE id = ?")
        .bind(JSON.stringify(keep), keep.length, round2(keep.reduce((s, i) => s + Number(i.price || 0), 0)), row.id));
    } else {
      stmts.push(db.prepare("UPDATE bookings SET status = 'storniert', cancel_note = ? WHERE id = ?").bind(`Ausgeschlossen: ${ev.title}`, row.id));
    }
    await db.batch(stmts);
  }
  if (!touched) throw new HttpError(404, "Für diese E-Mail gibt es keine aktive Buchung zu diesem Event.");
  if (notify) {
    const s = await getSettings(db);
    await sendMail(env, { to: email, ...excludeMail(s, { name, eventTitle: ev.title, reason, refundedCents }) });
  }
  return { bookings: touched, refundedCents };
}

/** Löscht Buchungen (z. B. Kundendaten) endgültig; aktive werden vorher storniert/erstattet */
export async function deleteBookings(env: Env, ids: string[], reason: string, notify: boolean) {
  const db = env.paradis_db;
  let refundedCents = 0, name = "", email = "";
  for (const id of ids) {
    const row = await loadBooking(db, id);
    name = row.customer_name; email = row.customer_email;
    if (row.status !== "storniert") refundedCents += await maybeRefund(env, row, Number(row.total));
    await db.batch([
      db.prepare("DELETE FROM tickets WHERE booking_id = ?").bind(id),
      db.prepare("DELETE FROM bookings WHERE id = ?").bind(id)
    ]);
  }
  if (notify && ids.length) {
    const s = await getSettings(db);
    await sendMail(env, { to: email, ...deleteMail(s, { name, count: ids.length, reason, refundedCents }) });
  }
  return { deleted: ids.length };
}
