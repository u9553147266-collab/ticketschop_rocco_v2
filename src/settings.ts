// Shop-weite Einstellungen (Name, Hero-Text, Akzentfarbe …) – im Admin-Bereich änderbar
import { clip } from "./util.ts";

export interface Settings {
  shopName: string;
  brandIcon: string;
  heroEyebrow: string;
  heroTitle: string;
  heroText: string;
  heroIcon: string;
  accent: string;
  noticeText: string;
  footerText: string;
  privacyUrl: string;
  imprintUrl: string;
  contactEmail: string;
}

export const DEFAULT_SETTINGS: Settings = {
  shopName: "Paradies Ticketshop",
  brandIcon: "🎟️",
  heroEyebrow: "Willkommen im Ticketshop",
  heroTitle: "Events erleben.\nDeinen Platz sichern.",
  heroText: "Entdecke kommende Veranstaltungen, wähle deine Plätze und sichere dir deine Tickets – schnell, übersichtlich und sicher.",
  heroIcon: "🎟️",
  accent: "#e43b4f",
  noticeText: "",
  footerText: "Gemeinsam erleben",
  privacyUrl: "",
  imprintUrl: "",
  contactEmail: ""
};

export async function getSettings(db: D1Database): Promise<Settings> {
  const res = await db.prepare("SELECT key, value FROM settings").all();
  const out: Settings = { ...DEFAULT_SETTINGS };
  for (const r of (res.results || []) as any[]) {
    if (r.key in out) (out as any)[r.key] = String(r.value);
  }
  return out;
}

const LIMITS: Record<keyof Settings, number> = {
  shopName: 60, brandIcon: 8, heroEyebrow: 60, heroTitle: 120, heroText: 400, heroIcon: 8,
  accent: 7, noticeText: 400, footerText: 120, privacyUrl: 300, imprintUrl: 300, contactEmail: 120
};

export async function saveSettings(db: D1Database, input: any): Promise<Settings> {
  const stmts: D1PreparedStatement[] = [];
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    if (!(key in (input || {}))) continue;
    let value = clip(input[key], LIMITS[key]);
    if (key === "accent" && !/^#[0-9a-f]{6}$/i.test(value)) value = DEFAULT_SETTINGS.accent;
    if ((key === "privacyUrl" || key === "imprintUrl") && value && !/^(https?:\/\/|\/)/i.test(value)) value = "";
    if (key === "shopName" && !value) value = DEFAULT_SETTINGS.shopName;
    stmts.push(db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, value));
  }
  if (stmts.length) await db.batch(stmts);
  return getSettings(db);
}
