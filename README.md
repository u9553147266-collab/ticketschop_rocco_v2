# Ticketshop (Cloudflare Worker + D1 + Resend)

Themenunabhängiger Ticketshop: Sport, Konzert, Workshop, Festival …

## Struktur
- `src/index.ts` – Router/API · `src/bookings.ts` – Buchung (Preis & Plätze serverseitig)
- `src/auth.ts` – E-Mail-Code-Login (Kunden) & Admin-Login · `src/mail.ts` – Resend-Mails
- `src/model.ts` – Kartendesign & Sitzplan (Validierung) · `src/db.ts` – Schema (automatisch)
- `public/index.html`, `public/css/style.css`, `public/js/*.js` – Oberfläche

## Cloudflare
- D1-Binding: `paradis_db` · Secrets/Variablen: `ADMIN_PASSWORD`, `RESEND_API_KEY`, `NOREPLY_FROM`
- Online-Zahlung (optional): `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
- Das Datenbankschema wird beim ersten Aufruf automatisch angelegt/aktualisiert.
- `NOREPLY_FROM` z. B. `Ticketshop <tickets@deine-domain.de>`. Ohne verifizierte Domain in Resend
  kann nur an die eigene Resend-Adresse gesendet werden (Login-Codes/Bestätigungen für fremde Kunden scheitern dann).

## Admin
`/#/admin` – Events mit Kartendesigner, Sitzplan, Buchungen, Auswertung, Shop-Einstellungen.

## Zahlung (Stripe)
1. Stripe-Account anlegen, Zahlungsmethoden unter Einstellungen → Zahlungsmethoden aktivieren (Karte, PayPal, SEPA, Klarna …).
2. Secret Key als `STRIPE_SECRET_KEY` in Cloudflare hinterlegen.
3. Webhook in Stripe anlegen: `https://DEINE-URL/api/shop?action=stripe-webhook` mit den Ereignissen
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`.
   Das Signing-Secret (`whsec_…`) als `STRIPE_WEBHOOK_SECRET` hinterlegen.
4. Im Admin unter „Shop-Einstellungen“ Barzahlung und/oder Online-Zahlung ein- bzw. ausschalten.
