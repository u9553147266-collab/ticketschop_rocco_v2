// Buchungslogik: Preise und Plätze werden ausschließlich serverseitig geprüft und berechnet.
import type { Env } from "./util.ts";
import { HttpError, clip, isEmail, readJson, rid, round2 } from "./util.ts";
import { EVENT_COLUMNS, blockCapacity, gaSeatId, isValidSeat, parseEventRow } from "./model.ts";
import { getSession, rateLimit } from "./auth.ts";
import { getSettings } from "./settings.ts";
import { createCheckout, type CheckoutLine } from "./stripe.ts";
import { sendMail, bookingMail } from "./mail.ts";

const MAX_TICKETS = 20;

interface Line { event: ReturnType<typeof parseEventRow>; block: string; seat: string }

export function seatLabel(seat: string): string {
  let m = seat.match(/^[^-]+-T(\d+)$/);
  if (m) return `Ticket Nr. ${Number(m[1])}`;
  m = seat.match(/^[^-]+-(\d+?)(\d{2})$/);
  if (m) return `Reihe ${Number(m[1])} · Platz ${Number(m[2])}`;
  return seat;
}

export async function handleBook(env: Env, request: Request, ip: string) {
  const db = env.paradis_db;
  const body = await readJson(request);
  await rateLimit(db, `book:ip:${ip}`, 20, 3600, "Zu viele Buchungen in kurzer Zeit. Bitte versuche es später erneut.");

  await releaseExpired(db);
  const session = await getSession(db, request, "user");
  const name = clip(body.customerName, 100);
  const email = session ? session.email : clip(body.customerEmail, 254).toLowerCase();
  if (!name) throw new HttpError(400, "Bitte gib deinen Namen an.");
  if (!isEmail(email)) throw new HttpError(400, "Bitte gib eine gültige E-Mail-Adresse an.");

  const req: any[] = Array.isArray(body.items) ? body.items : [];
  if (!req.length) throw new HttpError(400, "Dein Warenkorb ist leer.");

  // Events laden
  const events = new Map<string, ReturnType<typeof parseEventRow>>();
  for (const id of new Set(req.map((i) => String(i?.eventId || "")))) {
    const row = await db.prepare(`SELECT ${EVENT_COLUMNS} FROM events WHERE id = ?`).bind(id).first();
    if (!row) throw new HttpError(400, "Ein Event aus deinem Warenkorb existiert nicht mehr.");
    events.set(id, parseEventRow(row));
  }

  // Anfrage in Einzelplätze auflösen und validieren
  const lines: Line[] = [];
  const conflicts: { eventId: string; block: string; seat?: string; ga?: boolean }[] = [];
  const gaWanted = new Map<string, { event: Line["event"]; block: string; qty: number }>();
  const seen = new Set<string>();

  for (const it of req) {
    const ev = events.get(String(it?.eventId || ""))!;
    if (!ev.active) throw new HttpError(400, `„${ev.title}“ ist aktuell nicht buchbar.`);
    const block = ev.seatmap.blocks.find((b) => b.code === String(it?.block || ""));
    if (!block) throw new HttpError(400, "Ungültiger Bereich im Warenkorb.");

    if (ev.seatmap.mode === "ga") {
      const qty = Math.round(Number(it?.qty || 1));
      if (!(qty >= 1 && qty <= MAX_TICKETS)) throw new HttpError(400, "Ungültige Ticketanzahl.");
      const key = `${ev.id}|${block.code}`;
      const cur = gaWanted.get(key);
      if (cur) cur.qty += qty; else gaWanted.set(key, { event: ev, block: block.code, qty });
    } else {
      const seat = String(it?.seat || "");
      if (!isValidSeat(ev.seatmap, block.code, seat)) throw new HttpError(400, "Ungültiger Sitzplatz im Warenkorb.");
      const key = `${ev.id}|${block.code}|${seat}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push({ event: ev, block: block.code, seat });
    }
  }

  // Stehplatz-/Kontingent-Tickets: nächste freie Nummern vergeben
  for (const g of gaWanted.values()) {
    const cap = blockCapacity(g.event.seatmap, g.event.seatmap.blocks.find((b) => b.code === g.block)!);
    const res = await db.prepare("SELECT seat FROM tickets WHERE event_id = ? AND block = ?").bind(g.event.id, g.block).all();
    const used = new Set((res.results || []).map((r: any) => String(r.seat)));
    let n = 1, got = 0;
    while (got < g.qty && n <= cap) {
      const id = gaSeatId(g.block, n);
      if (!used.has(id)) { lines.push({ event: g.event, block: g.block, seat: id }); got++; }
      n++;
    }
    if (got < g.qty) conflicts.push({ eventId: g.event.id, block: g.block, ga: true });
  }

  if (lines.length > MAX_TICKETS) throw new HttpError(400, `Pro Bestellung sind maximal ${MAX_TICKETS} Tickets möglich.`);

  // Bereits vergebene Plätze melden
  for (const l of lines) {
    if (l.event.seatmap.mode === "ga") continue;
    const hit = await db.prepare("SELECT 1 AS x FROM tickets WHERE event_id = ? AND block = ? AND seat = ?").bind(l.event.id, l.block, l.seat).first();
    if (hit) conflicts.push({ eventId: l.event.id, block: l.block, seat: l.seat });
  }
  if (conflicts.length) {
    throw new HttpError(409, conflicts.some((c) => c.ga)
      ? "Für einen Bereich sind nicht mehr genug Plätze frei."
      : "Mindestens ein Platz wurde gerade von jemand anderem gebucht. Bitte wähle neu.", { conflicts });
  }

  // Preise serverseitig berechnen
  const items = lines.map((l) => {
    const b = l.event.seatmap.blocks.find((x) => x.code === l.block)!;
    return {
      eventId: l.event.id, eventTitle: l.event.title, date: l.event.date, venue: l.event.venue,
      block: l.block, blockName: b.name, seat: l.seat, seatLabel: seatLabel(l.seat),
      price: round2(l.event.price * b.mult)
    };
  });
  const total = round2(items.reduce((s, i) => s + i.price, 0));
  const orderId = rid("PT-", 8);

  // Zahlungsart prüfen (Admin legt fest, was erlaubt ist)
  const settings = await getSettings(db);
  const cashOk = settings.payCashEnabled === "1";
  const onlineOk = settings.payOnlineEnabled === "1" && Boolean(env.STRIPE_SECRET_KEY);
  let method = String(body.payment || "");
  if (total === 0) method = "kostenlos";
  else if (method === "bar" && !cashOk) throw new HttpError(400, "Barzahlung ist für diesen Shop nicht aktiviert.");
  else if (method === "online" && !onlineOk) throw new HttpError(400, "Online-Zahlung ist aktuell nicht verfügbar.");
  else if (method !== "bar" && method !== "online") throw new HttpError(400, "Bitte wähle eine Zahlungsart.");
  const pending = method === "online";

  // Buchung + Tickets atomar speichern (UNIQUE-Index verhindert Doppelbuchungen bei Gleichzeitigkeit)
  try {
    await db.batch([
      db.prepare("INSERT INTO bookings (id, customer_name, customer_email, items_json, ticket_count, total, status, mail_status, payment_method, payment_status) VALUES (?, ?, ?, ?, ?, ?, ?, 'ausstehend', ?, ?)")
        .bind(orderId, name, email, JSON.stringify(items), items.length, total, pending ? "zahlung offen" : "bestätigt", method, method === "kostenlos" ? "bezahlt" : "offen"),
      ...items.map((i) => db.prepare("INSERT INTO tickets (booking_id, event_id, block, seat, price) VALUES (?, ?, ?, ?, ?)")
        .bind(orderId, i.eventId, i.block, i.seat, i.price))
    ]);
  } catch (e: any) {
    if (/UNIQUE|constraint/i.test(String(e?.message))) {
      throw new HttpError(409, "Mindestens ein Platz wurde gerade von jemand anderem gebucht. Bitte wähle neu.", { conflicts: [] });
    }
    throw e;
  }

  // Online: weiter zu Stripe. Die Bestätigung kommt erst nach erfolgreicher Zahlung (Webhook).
  if (pending) {
    const grouped = new Map<string, CheckoutLine>();
    for (const i of items) {
      const k = `${i.eventId}|${i.block}`;
      const g = grouped.get(k) || { name: `${i.eventTitle} – ${i.blockName}`, cents: Math.round(i.price * 100), qty: 0 };
      g.qty++; grouped.set(k, g);
    }
    try {
      const co = await createCheckout(env, { orderId, email, lines: [...grouped.values()], methods: settings.payMethods, origin: new URL(request.url).origin });
      await db.prepare("UPDATE bookings SET stripe_session = ? WHERE id = ?").bind(co.id, orderId).run();
      return { ok: true, orderId, total, checkoutUrl: co.url, ticketCount: items.length, email };
    } catch (e: any) {
      console.error("Stripe-Fehler:", e?.message);
      await db.batch([db.prepare("DELETE FROM tickets WHERE booking_id = ?").bind(orderId), db.prepare("UPDATE bookings SET status = 'storniert', cancel_note = 'Zahlung nicht gestartet' WHERE id = ?").bind(orderId)]);
      throw new HttpError(502, "Die Online-Zahlung konnte nicht gestartet werden. Bitte versuche es erneut oder zahle bar.");
    }
  }

  const mailStatus = await sendConfirmation(env, orderId);
  return { ok: true, orderId, total, mailStatus, ticketCount: items.length, email, payment: method };
}

/** Bestätigungsmail senden und Status speichern */
export async function sendConfirmation(env: Env, orderId: string): Promise<string> {
  const db = env.paradis_db;
  let status = "nicht konfiguriert";
  if (env.RESEND_API_KEY) {
    const row: any = await db.prepare("SELECT customer_name, customer_email, items_json, total, payment_method, payment_status FROM bookings WHERE id = ?").bind(orderId).first();
    if (row) {
      const settings = await getSettings(db);
      const sent = await sendMail(env, { to: row.customer_email, ...bookingMail(settings, { orderId, name: row.customer_name, items: JSON.parse(row.items_json), total: Number(row.total), payment: { method: row.payment_method, status: row.payment_status } }) });
      if (!sent.ok) console.error("Buchungsmail fehlgeschlagen:", sent.error);
      status = sent.ok ? "gesendet" : "fehler";
    }
  }
  await db.prepare("UPDATE bookings SET mail_status = ? WHERE id = ?").bind(status, orderId).run();
  return status;
}

/** Online-Buchungen ohne Zahlung nach 40 Minuten freigeben */
export async function releaseExpired(db: D1Database) {
  const res = await db.prepare("SELECT id FROM bookings WHERE status = 'zahlung offen' AND created_at < datetime('now', '-40 minutes')").all();
  for (const r of (res.results || []) as any[]) {
    await db.batch([
      db.prepare("DELETE FROM tickets WHERE booking_id = ?").bind(r.id),
      db.prepare("UPDATE bookings SET status = 'storniert', cancel_note = 'Zahlung nicht abgeschlossen' WHERE id = ?").bind(r.id)
    ]);
  }
}

/** Stripe-Webhook: Zahlung bestätigt / abgelaufen */
export async function handleStripeEvent(env: Env, evt: any) {
  const db = env.paradis_db;
  const obj = evt?.data?.object || {};
  const orderId = String(obj.client_reference_id || obj.metadata?.orderId || "");
  if (!orderId) return;
  const row: any = await db.prepare("SELECT status FROM bookings WHERE id = ?").bind(orderId).first();
  if (!row) return;
  const paid = evt.type === "checkout.session.async_payment_succeeded" || (evt.type === "checkout.session.completed" && obj.payment_status === "paid");
  if (paid && row.status !== "bestätigt") {
    await db.prepare("UPDATE bookings SET status = 'bestätigt', payment_status = 'bezahlt', payment_intent = ? WHERE id = ?").bind(String(obj.payment_intent || ""), orderId).run();
    await sendConfirmation(env, orderId);
  } else if (evt.type === "checkout.session.completed" && obj.payment_status !== "paid") {
    await db.prepare("UPDATE bookings SET payment_intent = ?, payment_status = 'wird geprüft' WHERE id = ?").bind(String(obj.payment_intent || ""), orderId).run(); // z. B. SEPA: Zahlung noch unterwegs
  } else if ((evt.type === "checkout.session.expired" || evt.type === "checkout.session.async_payment_failed") && row.status === "zahlung offen") {
    await db.batch([
      db.prepare("DELETE FROM tickets WHERE booking_id = ?").bind(orderId),
      db.prepare("UPDATE bookings SET status = 'storniert', cancel_note = 'Zahlung nicht abgeschlossen' WHERE id = ?").bind(orderId)
    ]);
  }
}
