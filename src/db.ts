// Datenbank-Schema: wird beim ersten Request automatisch angelegt bzw. aktualisiert.
// Es ist keine manuelle Migration nötig. Jede Stufe läuft nur einmal (Tabelle "meta").
import { seatId } from "./model.ts";

const SCHEMA_VERSION = 3;
let ready: Promise<void> | null = null;

export function ensureSchema(db: D1Database): Promise<void> {
  if (!ready) {
    ready = migrate(db).catch((err) => {
      ready = null; // beim nächsten Request erneut versuchen
      throw err;
    });
  }
  return ready;
}

const tolerant = async (db: D1Database, sql: string) => {
  try {
    await db.prepare(sql).run();
  } catch (e: any) {
    if (!/duplicate column|already exists/i.test(String(e?.message))) throw e;
  }
};

async function migrate(db: D1Database) {
  await db.prepare("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)").run();
  const row: any = await db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").first();
  const current = row ? Number(row.value) : 0;
  if (current >= SCHEMA_VERSION) return;

  // --- Stufe 1: Basis + neue Spalten + neue Tabellen ---
  const base = [
    "CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Event', event_date TEXT NOT NULL, venue TEXT NOT NULL DEFAULT '', scope TEXT NOT NULL DEFAULT '', price REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')))",
    "CREATE TABLE IF NOT EXISTS bookings (id TEXT PRIMARY KEY, customer_name TEXT NOT NULL, customer_email TEXT NOT NULL, items_json TEXT NOT NULL, ticket_count INTEGER NOT NULL DEFAULT 1, total REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'bestätigt', mail_status TEXT NOT NULL DEFAULT 'ausstehend', created_at TEXT NOT NULL DEFAULT (datetime('now')))"
  ];
  for (const sql of base) await db.prepare(sql).run();

  await tolerant(db, "ALTER TABLE events ADD COLUMN subtitle TEXT NOT NULL DEFAULT ''");
  await tolerant(db, "ALTER TABLE events ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  await tolerant(db, "ALTER TABLE events ADD COLUMN design_json TEXT NOT NULL DEFAULT '{}'");
  await tolerant(db, "ALTER TABLE events ADD COLUMN seatmap_json TEXT NOT NULL DEFAULT '{}'");

  await tolerant(db, "ALTER TABLE events ADD COLUMN group_id TEXT NOT NULL DEFAULT ''");
  await tolerant(db, "ALTER TABLE bookings ADD COLUMN payment_method TEXT NOT NULL DEFAULT ''");
  await tolerant(db, "ALTER TABLE bookings ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'unbekannt'");
  await tolerant(db, "ALTER TABLE bookings ADD COLUMN stripe_session TEXT NOT NULL DEFAULT ''");
  await tolerant(db, "ALTER TABLE bookings ADD COLUMN payment_intent TEXT NOT NULL DEFAULT ''");
  await tolerant(db, "ALTER TABLE bookings ADD COLUMN cancel_note TEXT NOT NULL DEFAULT ''");

  const tables = [
    "CREATE TABLE IF NOT EXISTS event_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')))",
    // Jedes Ticket = eine Zeile. UNIQUE verhindert Doppelbuchungen auch bei gleichzeitigen Käufen.
    "CREATE TABLE IF NOT EXISTS tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, booking_id TEXT NOT NULL, event_id TEXT NOT NULL, block TEXT NOT NULL, seat TEXT NOT NULL, price REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (event_id, block, seat))",
    "CREATE INDEX IF NOT EXISTS idx_tickets_booking ON tickets (booking_id)",
    "CREATE INDEX IF NOT EXISTS idx_bookings_email ON bookings (customer_email)",
    "CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, kind TEXT NOT NULL, expires_at INTEGER NOT NULL)",
    "CREATE TABLE IF NOT EXISTS login_codes (email TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0)",
    "CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL)",
    "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS event_images (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))"
  ];
  for (const sql of tables) await db.prepare(sql).run();

  // --- Stufe 2: bestehende Buchungen in die Ticket-Tabelle übernehmen ---
  if (current < 2) {
    const bk = await db.prepare("SELECT id, items_json FROM bookings WHERE status != 'storniert'").all();
    const stmts: D1PreparedStatement[] = [];
    for (const b of (bk.results || []) as any[]) {
      let items: any[] = [];
      try { items = JSON.parse(b.items_json || "[]"); } catch {}
      for (const it of items) {
        if (!it?.eventId || !it?.block || !it?.seat) continue;
        stmts.push(
          db.prepare("INSERT OR IGNORE INTO tickets (booking_id, event_id, block, seat, price) VALUES (?, ?, ?, ?, ?)")
            .bind(b.id, String(it.eventId), String(it.block), normalizeLegacySeat(String(it.block), String(it.seat)), Number(it.price || 0))
        );
      }
    }
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));

    // Demo-Events nur anlegen, wenn die Tabelle leer ist (gelöschte Events kommen nicht mehr zurück)
    const cnt: any = await db.prepare("SELECT COUNT(*) AS c FROM events").first();
    if (!cnt || Number(cnt.c) === 0) {
      for (const e of DEMO_EVENTS) {
        await db.prepare(
          "INSERT OR IGNORE INTO events (id, title, subtitle, category, event_date, venue, scope, price, active, design_json, seatmap_json) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)"
        ).bind(e.id, e.title, e.subtitle, e.category, e.date, e.venue, e.price, e.active, JSON.stringify(e.design), JSON.stringify(e.seatmap)).run();
      }
    } else {
      // Die drei ursprünglichen Demo-Events bekommen ein Design + passenden Sitzplan, falls noch keins gesetzt ist
      for (const e of DEMO_EVENTS) {
        await db.prepare(
          "UPDATE events SET design_json = ?, seatmap_json = ?, subtitle = CASE WHEN subtitle = '' THEN ? ELSE subtitle END, scope = CASE WHEN scope LIKE '%Plätze%' THEN '' ELSE scope END WHERE id = ? AND design_json = '{}' AND seatmap_json = '{}'"
        ).bind(JSON.stringify(e.design), JSON.stringify(e.seatmap), e.subtitle, e.id).run();
      }
      // Alle übrigen Alt-Events erhalten den bisherigen Stadion-Sitzplan (6 Blöcke à 30 Plätze)
      await db.prepare("UPDATE events SET seatmap_json = ? WHERE seatmap_json = '{}'").bind(JSON.stringify(LEGACY_SEATMAP)).run();
    }
  }

  await db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(String(SCHEMA_VERSION)).run();
}

/** Altes Format "A-11" (Reihe 1, Platz 1) -> "A-101". Das Format "A-101" bleibt unverändert. */
function normalizeLegacySeat(block: string, seat: string): string {
  const m = seat.match(/^([A-Z0-9]+)-(\d)(\d)$/);
  return m ? seatId(m[1], Number(m[2]), Number(m[3])) : seat;
}

const LEGACY_SEATMAP = {
  mode: "seats", areaLabel: "BÜHNE / SPIELFELD", areaPos: "center",
  blocks: [
    { code: "A", name: "Bereich A", mult: 1.0, rows: 5, cols: 6, capacity: 30 },
    { code: "B", name: "Bereich B VIP", mult: 1.3, rows: 5, cols: 6, capacity: 30 },
    { code: "C", name: "Bereich C", mult: 0.9, rows: 5, cols: 6, capacity: 30 },
    { code: "D", name: "Bereich D", mult: 0.9, rows: 5, cols: 6, capacity: 30 },
    { code: "E", name: "Bereich E", mult: 1.1, rows: 5, cols: 6, capacity: 30 },
    { code: "F", name: "Bereich F", mult: 1.0, rows: 5, cols: 6, capacity: 30 }
  ]
};

const DEMO_EVENTS = [
  {
    id: "evt-1", title: "Paradies FC vs. Fortuna Düsseldorf", subtitle: "Heimspiel · Anstoß 15:30 Uhr", category: "Sport",
    date: "2026-12-12T15:30", venue: "Stadion am Paradies", price: 29, active: 1,
    design: {
      layout: "versus", palette: { from: "#182648", to: "#304b82", accent: "#e43b4f" }, icon: "⚽",
      sideA: { name: "Paradies FC", icon: "🔴" }, sideB: { name: "Fortuna Düsseldorf", icon: "⚪" }, badge: "Matchday", imageId: "", overlay: 45
    },
    seatmap: LEGACY_SEATMAP
  },
  {
    id: "evt-2", title: "Winterlichter Live & Akustik-Nacht", subtitle: "Bestuhltes Konzert mit Gastmusikern", category: "Konzert",
    date: "2026-12-19T20:00", venue: "Kulturhalle Nord", price: 42, active: 1,
    design: {
      layout: "headline", palette: { from: "#3b1d6e", to: "#c2410c", accent: "#fbbf24" }, icon: "🎤",
      sideA: { name: "", icon: "🔴" }, sideB: { name: "", icon: "⚪" }, badge: "Live", imageId: "", overlay: 45
    },
    seatmap: {
      mode: "ga", areaLabel: "BÜHNE", areaPos: "top",
      blocks: [
        { code: "S", name: "Stehplatz", mult: 1.0, rows: 1, cols: 1, capacity: 200 },
        { code: "V", name: "VIP", mult: 1.6, rows: 1, cols: 1, capacity: 30 }
      ]
    }
  },
  {
    id: "evt-3", title: "Business & Event-Organisation Workshop", subtitle: "Tagesworkshop mit praktischen Übungen", category: "Workshop",
    date: "2027-01-14T10:00", venue: "Seminarzentrum Mitte", price: 79, active: 0,
    design: {
      layout: "minimal", palette: { from: "#0f766e", to: "#115e59", accent: "#0f766e" }, icon: "💼",
      sideA: { name: "", icon: "🔴" }, sideB: { name: "", icon: "⚪" }, badge: "Tagesevent", imageId: "", overlay: 45
    },
    seatmap: {
      mode: "ga", areaLabel: "SEMINARRAUM", areaPos: "top",
      blocks: [{ code: "T", name: "Teilnahme", mult: 1, rows: 1, cols: 1, capacity: 40 }]
    }
  }
];

