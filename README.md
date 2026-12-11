# Ticketshop (Cloudflare Worker + D1 + Resend)

Themenunabhängiger Ticketshop: Sport, Konzert, Workshop, Festival …

## Struktur
- `src/index.ts` – Router/API · `src/bookings.ts` – Buchung (Preis & Plätze serverseitig)
- `src/auth.ts` – E-Mail-Code-Login (Kunden) & Admin-Login · `src/mail.ts` – Resend-Mails
- `src/model.ts` – Kartendesign & Sitzplan (Validierung) · `src/db.ts` – Schema (automatisch)
- `public/index.html`, `public/css/style.css`, `public/js/*.js` – Oberfläche

## Cloudflare
- D1-Binding: `paradis_db` · Secrets/Variablen: `ADMIN_PASSWORD`, `RESEND_API_KEY`, `NOREPLY_FROM`
- Das Datenbankschema wird beim ersten Aufruf automatisch angelegt/aktualisiert.
- `NOREPLY_FROM` z. B. `Ticketshop <tickets@deine-domain.de>`. Ohne verifizierte Domain in Resend
  kann nur an die eigene Resend-Adresse gesendet werden (Login-Codes/Bestätigungen für fremde Kunden scheitern dann).

## Admin
`/#/admin` – Events mit Kartendesigner, Sitzplan, Buchungen, Auswertung, Shop-Einstellungen.
