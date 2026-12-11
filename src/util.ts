// Gemeinsame Hilfsfunktionen für das Backend

export interface Env {
  paradis_db: D1Database;
  ASSETS?: Fetcher;
  ADMIN_PASSWORD?: string;
  RESEND_API_KEY?: string;
  NOREPLY_FROM?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
}

export class HttpError extends Error {
  status: number;
  extra: Record<string, unknown>;
  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin"
};

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
      ...headers
    }
  });
}

export const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m] as string));

export const round2 = (n: number): number => Math.round(n * 100) / 100;

export const clip = (s: unknown, max: number): string => String(s ?? "").trim().slice(0, max);

export const isEmail = (s: string): boolean => s.length <= 254 && /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(s);

export const clientIp = (req: Request): string => req.headers.get("CF-Connecting-IP") || "local";

export const nowSec = (): number => Math.floor(Date.now() / 1000);

const ID_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Zufällige, gut lesbare ID, z. B. PT-K7M2QX9A */
export function rid(prefix: string, len = 8): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return prefix + Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join("");
}

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function readJson(request: Request): Promise<any> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const data = JSON.parse(text);
    return data && typeof data === "object" ? data : {};
  } catch {
    throw new HttpError(400, "Ungültige Anfrage.");
  }
}

/** Aktuelle Zeit in Deutschland als Millisekunden (naive Ortszeit wie bei Event-Terminen, beide als UTC gelesen) */
export function berlinNowMs(): number {
  const s = new Date().toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }).replace(" ", "T");
  return Date.parse(s + "Z");
}
export const eventMs = (date: string): number => Date.parse(String(date).slice(0, 16) + ":00Z");
