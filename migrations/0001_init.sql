CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Event',
  event_date TEXT NOT NULL,
  venue TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  items_json TEXT NOT NULL,
  ticket_count INTEGER NOT NULL DEFAULT 1,
  total REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'bestätigt',
  mail_status TEXT NOT NULL DEFAULT 'ausstehend',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO events (id, title, category, event_date, venue, scope, price, active) VALUES
('evt-1', 'Paradies FC vs. Fortuna Düsseldorf', 'Sport', '2026-12-12T15:30', 'Stadion am Paradies', '180 Plätze · 6 Blöcke', 29, 1),
('evt-2', 'Winterlichter Live & Akustik-Nacht', 'Konzert', '2026-12-19T20:00', 'Kulturhalle Nord', '180 Plätze · Bestuhlt', 42, 1),
('evt-3', 'Business & Event-Organisation Workshop', 'Workshop', '2027-01-14T10:00', 'Seminarzentrum Mitte', '180 Plätze · Tagesevent', 79, 0);
