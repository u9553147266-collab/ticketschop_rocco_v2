// Datenmodell für Eventkarten-Design und Sitzplan (Validierung + Hilfsfunktionen)
import { HttpError, clip } from "./util.ts";

export type Layout = "versus" | "headline" | "poster" | "minimal";
export const LAYOUTS: Layout[] = ["versus", "headline", "poster", "minimal"];

export interface Design {
  layout: Layout;
  palette: { from: string; to: string; accent: string };
  icon: string;
  sideA: { name: string; icon: string };
  sideB: { name: string; icon: string };
  badge: string;
  imageId: string;
  overlay: number;
}

export interface Block {
  code: string;
  name: string;
  mult: number;
  rows: number;
  cols: number;
  capacity: number;
}

export interface Seatmap {
  mode: "seats" | "ga";
  areaLabel: string;
  areaPos: "center" | "top";
  blocks: Block[];
}

export const defaultDesign = (): Design => ({
  layout: "headline",
  palette: { from: "#182648", to: "#304b82", accent: "#e43b4f" },
  icon: "🎟️",
  sideA: { name: "", icon: "🔴" },
  sideB: { name: "", icon: "⚪" },
  badge: "",
  imageId: "",
  overlay: 45
});

const hex = (v: unknown, fallback: string): string =>
  typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fallback;

const num = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

export function normalizeDesign(raw: any): Design {
  const d = defaultDesign();
  const r = raw && typeof raw === "object" ? raw : {};
  const p = r.palette && typeof r.palette === "object" ? r.palette : {};
  const a = r.sideA && typeof r.sideA === "object" ? r.sideA : {};
  const b = r.sideB && typeof r.sideB === "object" ? r.sideB : {};
  return {
    layout: LAYOUTS.includes(r.layout) ? r.layout : d.layout,
    palette: { from: hex(p.from, d.palette.from), to: hex(p.to, d.palette.to), accent: hex(p.accent, d.palette.accent) },
    icon: clip(r.icon, 8) || d.icon,
    sideA: { name: clip(a.name, 40), icon: clip(a.icon, 8) || d.sideA.icon },
    sideB: { name: clip(b.name, 40), icon: clip(b.icon, 8) || d.sideB.icon },
    badge: clip(r.badge, 24),
    imageId: /^[A-Za-z0-9_-]{6,40}$/.test(String(r.imageId || "")) ? String(r.imageId) : "",
    overlay: Math.round(num(r.overlay, 0, 90, d.overlay))
  };
}

export const defaultSeatmap = (): Seatmap => ({
  mode: "seats",
  areaLabel: "BÜHNE",
  areaPos: "top",
  blocks: [{ code: "A", name: "Parkett", mult: 1, rows: 6, cols: 10, capacity: 0 }]
});

export function normalizeSeatmap(raw: any): Seatmap {
  const r = raw && typeof raw === "object" ? raw : {};
  const mode = r.mode === "ga" ? "ga" : "seats";
  const list = Array.isArray(r.blocks) ? r.blocks : [];
  if (!list.length) throw new HttpError(400, "Der Sitzplan braucht mindestens einen Bereich.");
  if (list.length > 12) throw new HttpError(400, "Maximal 12 Bereiche pro Event.");

  const seen = new Set<string>();
  const blocks: Block[] = list.map((b: any, i: number) => {
    const code = clip(b?.code, 3).toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!code) throw new HttpError(400, `Bereich ${i + 1}: Kürzel fehlt (A–Z, 0–9).`);
    if (seen.has(code)) throw new HttpError(400, `Kürzel „${code}“ ist doppelt vergeben.`);
    seen.add(code);
    return {
      code,
      name: clip(b?.name, 40) || `Bereich ${code}`,
      mult: Math.round(num(b?.mult, 0.1, 10, 1) * 100) / 100,
      rows: Math.round(num(b?.rows, 1, 40, 5)),
      cols: Math.round(num(b?.cols, 1, 60, 6)),
      capacity: Math.round(num(b?.capacity, 1, 5000, 50))
    };
  });

  const sm: Seatmap = {
    mode,
    areaLabel: clip(r.areaLabel, 40),
    areaPos: r.areaPos === "center" ? "center" : "top",
    blocks
  };
  if (totalCapacity(sm) > 20000) throw new HttpError(400, "Maximal 20.000 Plätze pro Event.");
  return sm;
}

export const blockCapacity = (sm: Seatmap, b: Block): number => (sm.mode === "ga" ? b.capacity : b.rows * b.cols);
export const totalCapacity = (sm: Seatmap): number => sm.blocks.reduce((s, b) => s + blockCapacity(sm, b), 0);

/** Sitz-ID im Sitzplatz-Modus: Block + Reihe + 2-stellige Platznummer, z. B. A-101 (Reihe 1, Platz 1) */
export const seatId = (code: string, row: number, col: number): string => `${code}-${row}${String(col).padStart(2, "0")}`;
/** Ticket-ID im Stehplatz-/Kontingent-Modus, z. B. A-T001 */
export const gaSeatId = (code: string, n: number): string => `${code}-T${String(n).padStart(3, "0")}`;

export function isValidSeat(sm: Seatmap, blockCode: string, seat: string): boolean {
  const block = sm.blocks.find((b) => b.code === blockCode);
  if (!block) return false;
  if (sm.mode === "ga") {
    const m = seat.match(/^([A-Z0-9]+)-T(\d{3,4})$/);
    if (!m || m[1] !== blockCode) return false;
    const n = Number(m[2]);
    return n >= 1 && n <= block.capacity && gaSeatId(blockCode, n) === seat;
  }
  const m = seat.match(/^([A-Z0-9]+)-(\d+?)(\d{2})$/);
  if (!m || m[1] !== blockCode) return false;
  const row = Number(m[2]);
  const col = Number(m[3]);
  return row >= 1 && row <= block.rows && col >= 1 && col <= block.cols && seatId(blockCode, row, col) === seat;
}

const parseJson = <T>(s: unknown, fallback: T): T => {
  try { return JSON.parse(String(s || "")) as T; } catch { return fallback; }
};

export function parseEventRow(row: any, sold = 0) {
  const seatmap = (() => {
    try { return normalizeSeatmap(parseJson(row.seatmap_json, null)); } catch { return defaultSeatmap(); }
  })();
  return {
    id: row.id as string,
    groupId: (row.group_id || "") as string,
    title: row.title as string,
    subtitle: (row.subtitle || "") as string,
    description: (row.description || "") as string,
    category: row.category as string,
    date: (row.date ?? row.event_date) as string,
    venue: (row.venue || "") as string,
    scope: (row.scope || "") as string,
    price: Number(row.price || 0),
    active: Boolean(row.active),
    design: normalizeDesign(parseJson(row.design_json, {})),
    seatmap,
    capacity: totalCapacity(seatmap),
    sold
  };
}

export const EVENT_COLUMNS =
  "id, title, subtitle, description, category, event_date AS date, venue, scope, price, active, design_json, seatmap_json, group_id";
