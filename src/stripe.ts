// Stripe: Checkout-Sitzung, Webhook-Prüfung, Erstattungen (ohne SDK, direkt per fetch)
import type { Env } from "./util.ts";
import { safeEqual } from "./util.ts";

async function stripe(env: Env, path: string, params: URLSearchParams): Promise<any> {
  const resp = await fetch("https://api.stripe.com/v1" + path, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString()
  });
  const data: any = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data?.error?.message || `Stripe ${resp.status}`);
  return data;
}

export interface CheckoutLine { name: string; cents: number; qty: number }

export async function createCheckout(env: Env, o: { orderId: string; email: string; lines: CheckoutLine[]; methods: string; origin: string }) {
  const p = new URLSearchParams();
  p.set("mode", "payment");
  p.set("locale", "de");
  p.set("customer_email", o.email);
  p.set("client_reference_id", o.orderId);
  p.set("metadata[orderId]", o.orderId);
  p.set("payment_intent_data[metadata][orderId]", o.orderId);
  p.set("success_url", `${o.origin}/?paid=${encodeURIComponent(o.orderId)}#/`);
  p.set("cancel_url", `${o.origin}/?payfail=${encodeURIComponent(o.orderId)}#/`);
  p.set("expires_at", String(Math.floor(Date.now() / 1000) + 31 * 60));
  if (o.methods !== "auto") o.methods.split(",").forEach((m, i) => p.set(`payment_method_types[${i}]`, m));
  o.lines.forEach((l, i) => {
    p.set(`line_items[${i}][price_data][currency]`, "eur");
    p.set(`line_items[${i}][price_data][product_data][name]`, l.name.slice(0, 120));
    p.set(`line_items[${i}][price_data][unit_amount]`, String(l.cents));
    p.set(`line_items[${i}][quantity]`, String(l.qty));
  });
  const s = await stripe(env, "/checkout/sessions", p);
  return { id: String(s.id), url: String(s.url) };
}

export async function refund(env: Env, paymentIntent: string, cents?: number) {
  const p = new URLSearchParams();
  p.set("payment_intent", paymentIntent);
  if (cents) p.set("amount", String(cents));
  await stripe(env, "/refunds", p);
}

/** Prüft die Stripe-Signatur (Header "Stripe-Signature") */
export async function verifyWebhook(secret: string, payload: string, header: string): Promise<boolean> {
  const parts = Object.fromEntries(header.split(",").map((x) => x.split("=") as [string, string]));
  const t = parts.t, v1 = parts.v1;
  if (!t || !v1 || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${payload}`));
  const hex = Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
  return safeEqual(hex, v1);
}
