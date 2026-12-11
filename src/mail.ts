// E-Mail-Versand über Resend (Login-Codes + Buchungsbestätigungen)
import type { Env } from "./util.ts";
import { esc } from "./util.ts";
import type { Settings } from "./settings.ts";

interface MailInput { to: string; subject: string; html: string; text: string }

export async function sendMail(env: Env, m: MailInput): Promise<{ ok: boolean; error?: string }> {
  if (!env.RESEND_API_KEY) return { ok: false, error: "not-configured" };
  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.NOREPLY_FROM || "Ticketshop <onboarding@resend.dev>",
        to: [m.to],
        subject: m.subject,
        html: m.html,
        text: m.text
      })
    });
    if (!resp.ok) return { ok: false, error: `resend ${resp.status}: ${(await resp.text()).slice(0, 300)}` };
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
}

function shell(s: Settings, preheader: string, inner: string): string {
  const accent = /^#[0-9a-f]{6}$/i.test(s.accent) ? s.accent : "#e43b4f";
  return `<!doctype html><html lang="de"><body style="margin:0;background:#f6f7fb;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#17213a">
<span style="display:none;max-height:0;overflow:hidden">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="100%" style="max-width:560px;background:#fff;border-radius:18px;overflow:hidden;border:1px solid #e8ebf3" cellpadding="0" cellspacing="0">
<tr><td style="background:#101a35;color:#fff;padding:20px 26px;font-size:18px;font-weight:800">
<span style="display:inline-block;background:${accent};border-radius:10px;padding:5px 8px;margin-right:8px">${esc(s.brandIcon)}</span>${esc(s.shopName)}</td></tr>
<tr><td style="padding:26px">${inner}</td></tr>
<tr><td style="padding:16px 26px;background:#f6f7fb;color:#69738b;font-size:12px">Dies ist eine automatische Nachricht. Bitte antworte nicht auf diese E-Mail.${s.contactEmail ? ` Fragen? ${esc(s.contactEmail)}` : ""}</td></tr>
</table></td></tr></table></body></html>`;
}

export function loginMail(s: Settings, code: string) {
  return {
    subject: `Dein Anmeldecode: ${code}`,
    text: `Dein Anmeldecode für ${s.shopName} lautet ${code}. Er ist 10 Minuten gültig. Wenn du ihn nicht angefordert hast, kannst du diese Mail ignorieren.`,
    html: shell(s, `Dein Code: ${code}`, `
      <h2 style="margin:0 0 8px;font-size:20px">Dein Anmeldecode</h2>
      <p style="margin:0 0 18px;color:#69738b">Gib diesen Code im Ticketshop ein. Er ist 10 Minuten gültig.</p>
      <div style="font-size:34px;letter-spacing:8px;font-weight:800;background:#f6f7fb;border-radius:14px;padding:18px;text-align:center">${esc(code)}</div>
      <p style="margin:18px 0 0;color:#69738b;font-size:13px">Du hast den Code nicht angefordert? Dann kannst du diese E-Mail einfach ignorieren.</p>`)
  };
}

const eur = (n: number) => Number(n).toFixed(2).replace(".", ",") + " €";
const when = (d: string) => {
  const m = String(d || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}, ${m[4]}:${m[5]} Uhr` : "";
};

export function bookingMail(s: Settings, o: { orderId: string; name: string; items: any[]; total: number }) {
  const groups = new Map<string, any[]>();
  for (const it of o.items) {
    const list = groups.get(it.eventId) || [];
    list.push(it);
    groups.set(it.eventId, list);
  }
  const blocks = [...groups.values()].map((list) => {
    const f = list[0];
    const rows = list.map((i) => `<tr><td style="padding:4px 0;color:#17213a">${esc(i.blockName || i.block)} · ${esc(i.seatLabel)}</td><td align="right" style="padding:4px 0">${eur(i.price)}</td></tr>`).join("");
    return `<div style="border:1px solid #e8ebf3;border-radius:14px;padding:16px;margin:0 0 12px">
      <div style="font-weight:800;font-size:16px">${esc(f.eventTitle)}</div>
      <div style="color:#69738b;font-size:13px;margin:2px 0 10px">${esc(when(f.date))}${f.venue ? " · " + esc(f.venue) : ""}</div>
      <table width="100%" style="font-size:14px" cellpadding="0" cellspacing="0">${rows}</table></div>`;
  }).join("");
  const text = o.items.map((i) => `- ${i.eventTitle} | ${i.blockName || i.block}, ${i.seatLabel} (${eur(i.price)})`).join("\n");
  return {
    subject: `Buchungsbestätigung ${o.orderId} – ${s.shopName}`,
    text: `Hallo ${o.name},\n\nvielen Dank für deine Buchung ${o.orderId} bei ${s.shopName}.\n\n${text}\n\nGesamt: ${eur(o.total)}\n\nDeine Tickets findest du jederzeit unter „Meine Buchungen“.`,
    html: shell(s, `Buchung ${o.orderId} bestätigt`, `
      <h2 style="margin:0 0 6px;font-size:20px">Buchung bestätigt ✓</h2>
      <p style="margin:0 0 18px;color:#69738b">Hallo ${esc(o.name)}, vielen Dank! Deine Buchungsnummer: <strong style="color:#17213a">${esc(o.orderId)}</strong></p>
      ${blocks}
      <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px"><tr><td style="font-weight:800;font-size:16px">Gesamt</td><td align="right" style="font-weight:800;font-size:16px">${eur(o.total)}</td></tr></table>
      <p style="margin:18px 0 0;color:#69738b;font-size:13px">Alle Buchungen siehst du jederzeit im Shop unter „Meine Buchungen“.</p>`)
  };
}
