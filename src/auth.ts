// Anmeldung: E-Mail-Einmalcode für Kunden, Passwort für Admin. Sitzungen werden gehasht in D1 gespeichert.
import type { Env } from "./util.ts";
import { HttpError, isEmail, nowSec, randomToken, safeEqual, sha256 } from "./util.ts";
import { sendMail, loginMail } from "./mail.ts";
import { getSettings } from "./settings.ts";

const USER_TTL = 60 * 60 * 24 * 30; // 30 Tage
const ADMIN_TTL = 60 * 60 * 24 * 3; // 3 Tage
const CODE_TTL = 60 * 10; // 10 Minuten

export type SessionKind = "user" | "admin";

export async function createSession(db: D1Database, email: string, kind: SessionKind) {
  const token = randomToken();
  const ttl = kind === "admin" ? ADMIN_TTL : USER_TTL;
  const expiresAt = nowSec() + ttl;
  await db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(nowSec()).run();
  await db.prepare("INSERT INTO sessions (token_hash, email, kind, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256(token), email, kind, expiresAt).run();
  return { token, expiresAt };
}

export function bearer(request: Request): string {
  const h = request.headers.get("Authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

export async function getSession(db: D1Database, request: Request, kind: SessionKind) {
  const token = bearer(request);
  if (!token) return null;
  const row: any = await db.prepare("SELECT email, kind, expires_at FROM sessions WHERE token_hash = ?")
    .bind(await sha256(token)).first();
  if (!row || row.kind !== kind || Number(row.expires_at) <= nowSec()) return null;
  return { email: String(row.email), expiresAt: Number(row.expires_at) };
}

export async function requireSession(db: D1Database, request: Request, kind: SessionKind) {
  const s = await getSession(db, request, kind);
  if (!s) throw new HttpError(401, kind === "admin" ? "Admin-Sitzung abgelaufen. Bitte neu anmelden." : "Bitte melde dich an.", { auth: true });
  return s;
}

export async function destroySession(db: D1Database, request: Request) {
  const token = bearer(request);
  if (token) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
}

/** Einfaches Zähler-Limit pro Schlüssel und Zeitfenster. Wirft 429 bei Überschreitung. */
export async function rateLimit(db: D1Database, key: string, limit: number, windowSec: number, message = "Zu viele Versuche. Bitte warte kurz.") {
  const now = nowSec();
  const row: any = await db.prepare(
    "INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?) " +
    "ON CONFLICT(key) DO UPDATE SET count = CASE WHEN reset_at <= ? THEN 1 ELSE count + 1 END, " +
    "reset_at = CASE WHEN reset_at <= ? THEN ? ELSE reset_at END RETURNING count"
  ).bind(key, now + windowSec, now, now, now + windowSec).first();
  if (row && Number(row.count) > limit) throw new HttpError(429, message);
}

const hashCode = (env: Env, email: string, code: string) => sha256(`${email}:${code}:${env.ADMIN_PASSWORD || "pt"}`);

export async function requestLoginCode(env: Env, email: string, ip: string) {
  const db = env.paradis_db;
  if (!isEmail(email)) throw new HttpError(400, "Bitte gib eine gültige E-Mail-Adresse ein.");
  await rateLimit(db, `code:ip:${ip}`, 15, 3600);
  await rateLimit(db, `code:mail:${email}`, 4, 600, "Du hast schon mehrere Codes angefordert. Bitte warte ein paar Minuten.");

  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  const code = String(n).padStart(6, "0");
  await db.prepare(
    "INSERT INTO login_codes (email, code_hash, expires_at, attempts) VALUES (?, ?, ?, 0) " +
    "ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0"
  ).bind(email, await hashCode(env, email, code), nowSec() + CODE_TTL).run();

  const settings = await getSettings(db);
  const sent = await sendMail(env, { to: email, ...loginMail(settings, code) });
  if (!sent.ok) {
    console.error("Login-Mail fehlgeschlagen:", sent.error);
    throw new HttpError(502, sent.error === "not-configured"
      ? "E-Mail-Versand ist noch nicht eingerichtet (RESEND_API_KEY fehlt)."
      : "Der Code konnte nicht gesendet werden. Prüfe in Resend, ob die Absender-Domain verifiziert ist.");
  }
}

export async function verifyLoginCode(env: Env, email: string, code: string, ip: string) {
  const db = env.paradis_db;
  await rateLimit(db, `verify:ip:${ip}`, 30, 600);
  const row: any = await db.prepare("SELECT code_hash, expires_at, attempts FROM login_codes WHERE email = ?").bind(email).first();
  if (!row || Number(row.expires_at) <= nowSec()) throw new HttpError(400, "Der Code ist abgelaufen. Bitte fordere einen neuen an.");
  if (Number(row.attempts) >= 5) throw new HttpError(429, "Zu viele Fehlversuche. Bitte fordere einen neuen Code an.");

  const ok = safeEqual(String(row.code_hash), await hashCode(env, email, code.replace(/\D/g, "")));
  if (!ok) {
    await db.prepare("UPDATE login_codes SET attempts = attempts + 1 WHERE email = ?").bind(email).run();
    throw new HttpError(400, "Der Code stimmt nicht.");
  }
  await db.prepare("DELETE FROM login_codes WHERE email = ?").bind(email).run();
  const session = await createSession(db, email, "user");
  const last: any = await db.prepare("SELECT customer_name FROM bookings WHERE lower(customer_email) = ? ORDER BY created_at DESC LIMIT 1").bind(email).first();
  return { ...session, email, name: last ? String(last.customer_name) : "" };
}

export async function adminLogin(env: Env, password: string, ip: string) {
  const db = env.paradis_db;
  await rateLimit(db, `admin:ip:${ip}`, 8, 600, "Zu viele Anmeldeversuche. Bitte warte 10 Minuten.");
  if (!env.ADMIN_PASSWORD) throw new HttpError(500, "ADMIN_PASSWORD ist in Cloudflare nicht gesetzt.");
  const a = await sha256(password);
  const b = await sha256(env.ADMIN_PASSWORD);
  if (!safeEqual(a, b)) throw new HttpError(401, "Falsches Admin-Passwort.");
  return createSession(db, "admin", "admin");
}
