/* cards.js – Eventkarten (4 Layouts), Sitzplan-Darstellung, Voreinstellungen */
(function () {
  const PT = window.PT;
  const { esc, fmtEur } = PT;

  /* ---------- Voreinstellungen für den Kartendesigner ---------- */
  PT.PALETTES = [
    { name: "Nachtblau", from: "#182648", to: "#304b82", accent: "#e43b4f" },
    { name: "Sonnenuntergang", from: "#7c2d12", to: "#ea580c", accent: "#fbbf24" },
    { name: "Wald", from: "#14532d", to: "#16a34a", accent: "#facc15" },
    { name: "Violett", from: "#3b1d6e", to: "#7c3aed", accent: "#f472b6" },
    { name: "Rubin", from: "#7f1d1d", to: "#dc2626", accent: "#fde68a" },
    { name: "Petrol", from: "#0f766e", to: "#0891b2", accent: "#f97316" },
    { name: "Gold & Schwarz", from: "#0a0a0a", to: "#3f3f46", accent: "#eab308" },
    { name: "Schiefer", from: "#334155", to: "#64748b", accent: "#38bdf8" }
  ];
  PT.LAYOUTS = [
    { id: "versus", icon: "⚔️", name: "Duell", hint: "Zwei Seiten, z. B. Sport" },
    { id: "headline", icon: "🎤", name: "Titel", hint: "Großer Titel, z. B. Konzert" },
    { id: "poster", icon: "🖼️", name: "Poster", hint: "Mit Hintergrundbild" },
    { id: "minimal", icon: "📄", name: "Clean", hint: "Hell, z. B. Workshop" }
  ];
  PT.EMOJIS = "⚽ 🏀 🏈 🎾 🏐 🏒 🥊 🏎️ 🎤 🎸 🎹 🎻 🥁 🎷 🎭 🎬 🎪 🎨 📚 🎓 💼 💡 🧠 🍷 🍽️ ☕ 🎄 🎃 ✨ 🎉 🏆 🚀 🌍 🏛️ 🎟️ 🏃 🚴 🧘 🎮 🎲 🔴 🔵 ⚪ ⚫ 🟢 🟡 ⚓ 🦁 🐺 🦅 🐻".split(" ");
  PT.SEATMAP_PRESETS = {
    stadium: { label: "🏟️ Stadion", mode: "seats", areaLabel: "SPIELFELD", areaPos: "center", blocks: [
      { code: "A", name: "Block A", mult: 1, rows: 5, cols: 6 }, { code: "B", name: "Block B (VIP)", mult: 1.3, rows: 5, cols: 6 },
      { code: "C", name: "Block C", mult: 0.9, rows: 5, cols: 6 }, { code: "D", name: "Block D", mult: 0.9, rows: 5, cols: 6 },
      { code: "E", name: "Block E", mult: 1.1, rows: 5, cols: 6 }, { code: "F", name: "Block F", mult: 1, rows: 5, cols: 6 }] },
    stage: { label: "🎭 Bühne & Parkett", mode: "seats", areaLabel: "BÜHNE", areaPos: "top", blocks: [
      { code: "V", name: "VIP", mult: 1.5, rows: 3, cols: 10 }, { code: "P", name: "Parkett", mult: 1, rows: 8, cols: 12 },
      { code: "R", name: "Rang", mult: 0.8, rows: 5, cols: 14 }] },
    hall: { label: "🪑 Saal bestuhlt", mode: "seats", areaLabel: "PODIUM", areaPos: "top", blocks: [
      { code: "V", name: "Vordere Reihen", mult: 1.2, rows: 4, cols: 10 }, { code: "H", name: "Hintere Reihen", mult: 1, rows: 6, cols: 10 }] },
    ga: { label: "🎪 Stehplätze", mode: "ga", areaLabel: "VERANSTALTUNGSFLÄCHE", areaPos: "top", blocks: [
      { code: "S", name: "Stehplatz", mult: 1, capacity: 200 }, { code: "P", name: "Premium", mult: 1.6, capacity: 40 }] },
    workshop: { label: "💼 Workshop / Kontingent", mode: "ga", areaLabel: "SEMINARRAUM", areaPos: "top", blocks: [
      { code: "T", name: "Teilnahme", mult: 1, capacity: 30 }] }
  };

  /* ---------- Modell-Hilfen ---------- */
  PT.designOf = (ev) => {
    const d = ev.design || {};
    return {
      layout: d.layout || "headline",
      palette: { from: "#182648", to: "#304b82", accent: "#e43b4f", ...(d.palette || {}) },
      icon: d.icon || "🎟️",
      sideA: { name: "", icon: "🔴", ...(d.sideA || {}) },
      sideB: { name: "", icon: "⚪", ...(d.sideB || {}) },
      badge: d.badge || "",
      imageId: d.imageId || "",
      overlay: d.overlay ?? 45
    };
  };
  PT.blockCap = (sm, b) => (sm.mode === "ga" ? Number(b.capacity) || 0 : (Number(b.rows) || 0) * (Number(b.cols) || 0));
  PT.capacityOf = (sm) => (sm.blocks || []).reduce((s, b) => s + PT.blockCap(sm, b), 0);
  PT.minPrice = (ev) => {
    const m = Math.min(...(ev.seatmap?.blocks || [{ mult: 1 }]).map((b) => Number(b.mult) || 1));
    return Math.round(Number(ev.price || 0) * m * 100) / 100;
  };
  PT.unitPrice = (ev, code) => {
    const b = ev.seatmap.blocks.find((x) => x.code === code);
    return Math.round(Number(ev.price || 0) * (b ? Number(b.mult) : 1) * 100) / 100;
  };
  PT.avail = (ev) => {
    const cap = ev.capacity || 0;
    const free = Math.max(0, cap - (ev.sold || 0));
    if (!ev.active) return { key: "closed", label: "Vorverkauf geschlossen", free, cap, canBook: false };
    if (free <= 0) return { key: "sold", label: "Ausverkauft", free, cap, canBook: false };
    if (cap && free / cap <= 0.15) return { key: "few", label: "Fast ausverkauft", free, cap, canBook: true };
    return { key: "open", label: "Buchung offen", free, cap, canBook: true };
  };
  PT.imgUrl = (id) => `/api/shop?action=image&id=${encodeURIComponent(id)}`;
  PT.seatLabel = (seat) => {
    let m = String(seat).match(/^[^-]+-T(\d+)$/);
    if (m) return `Ticket Nr. ${Number(m[1])}`;
    m = String(seat).match(/^[^-]+-(\d+?)(\d{2})$/);
    if (m) return `Reihe ${Number(m[1])} · Platz ${Number(m[2])}`;
    return String(seat);
  };
  PT.seatId = (code, r, c) => `${code}-${r}${String(c).padStart(2, "0")}`;

  /* ---------- Eventkarte ---------- */
  PT.cardVars = (d) => `--c1:${d.palette.from};--c2:${d.palette.to};--ca:${d.palette.accent}`;
  PT.cardBg = (d) => {
    if (!d.imageId) return "";
    const [r, g, b] = PT.hexToRgb(d.palette.from);
    const o = Math.min(0.95, Math.max(0, d.overlay / 100));
    return `background-image:linear-gradient(180deg,rgba(${r},${g},${b},${(o * 0.45).toFixed(2)}),rgba(${r},${g},${b},${o.toFixed(2)})),url('${PT.imgUrl(d.imageId)}');background-size:cover;background-position:center;`;
  };

  PT.cardHTML = (ev, opts = {}) => {
    const d = PT.designOf(ev);
    const a = PT.avail(ev);
    const hasSides = d.layout === "versus" && (d.sideA.name || d.sideB.name);
    const layout = d.layout === "versus" && !hasSides ? "headline" : d.layout;
    const title = esc(ev.title || "Neues Event");
    const sub = ev.subtitle ? `<p class="ecard-sub">${esc(ev.subtitle)}</p>` : "";
    let main;
    if (layout === "versus") {
      main = `<div class="ecard-main"><div class="vs-row">
          <div class="vs-side"><span class="vs-icon">${esc(d.sideA.icon)}</span>${esc(d.sideA.name || "Team A")}</div>
          <span class="vs-mid">VS</span>
          <div class="vs-side"><span class="vs-icon">${esc(d.sideB.icon)}</span>${esc(d.sideB.name || "Team B")}</div>
        </div>${sub}</div>`;
    } else if (layout === "minimal") {
      main = `<div class="ecard-main"><div class="min-icon">${esc(d.icon)}</div><h3 class="ecard-title">${title}</h3>${sub}</div>`;
    } else {
      main = `<div class="ecard-main"><h3 class="ecard-title">${title}</h3>${sub}</div>`;
    }
    const wm = layout === "headline" || layout === "versus" ? `<span class="ecard-wm" aria-hidden="true">${esc(d.icon)}</span>` : "";
    const pct = a.cap ? Math.min(100, Math.round(((a.cap - a.free) / a.cap) * 100)) : 0;
    const btn = opts.preview
      ? `<button class="btn primary block" disabled>${a.canBook ? "Tickets auswählen" : esc(a.label)}</button>`
      : `<button class="btn primary block" data-act="book-event" data-id="${esc(ev.id)}" ${a.canBook ? "" : "disabled"}>${a.canBook ? "Tickets auswählen" : esc(a.label)}</button>`;
    return `<article class="ecard l-${layout}" style="${PT.cardVars(d)}">
      <div class="ecard-top" style="${layout === "poster" ? PT.cardBg(d) : ""}">
        <div class="ecard-meta">
          <div class="chips"><span class="echip">${esc(ev.category || "Event")}</span>${d.badge ? `<span class="echip accent">${esc(d.badge)}</span>` : ""}</div>
          <span class="ecard-date">${esc(PT.fmtDateShort(ev.date))}</span>
        </div>
        ${wm}${main}
      </div>
      <div class="ecard-body">
        <div class="einfo">${ev.venue ? `<span>📍 ${esc(ev.venue)}</span>` : ""}${ev.scope ? `<span>ℹ️ ${esc(ev.scope)}</span>` : ""}</div>
        ${a.cap ? `<div class="cap"><div class="cap-bar"><i style="width:${pct}%"></i></div><span>${a.free} von ${a.cap} Plätzen frei</span></div>` : ""}
        <div class="ecard-foot"><div class="price">ab <b>${fmtEur(PT.minPrice(ev))}</b></div><span class="status ${a.key}">${esc(a.label)}</span></div>
        ${btn}
      </div>
    </article>`;
  };

  /* ---------- Sitzplan-Schema (Bereiche um eine Fläche angeordnet) ---------- */
  PT.mapHTML = (sm, blockFn) => {
    const blocks = sm.blocks || [];
    const area = sm.areaLabel ? `<div class="sm-area">${esc(sm.areaLabel)}</div>` : `<div class="sm-area empty"></div>`;
    const row = (list) => (list.length ? `<div class="sm-row" style="--n:${Math.min(list.length, 4)}">${list.map(blockFn).join("")}</div>` : "");
    const chunk = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
    if (sm.areaPos === "center" && blocks.length > 1) {
      const half = Math.ceil(blocks.length / 2);
      return `<div class="sm-stack">${row(blocks.slice(0, half))}${area}${row(blocks.slice(half))}</div>`;
    }
    return `<div class="sm-stack">${area}${chunk(blocks, 4).map(row).join("")}</div>`;
  };

  /* ---------- Ticket-Streifen (Meine Buchungen) ---------- */
  PT.stubHTML = (group, cancelled) => {
    const ev = PT.state.events.find((e) => e.id === group.eventId);
    const d = PT.designOf(ev || {});
    const sum = group.items.reduce((s, i) => s + Number(i.price || 0), 0);
    const seats = group.items.map((i) => `<span class="chip">${esc(i.blockName || i.block)} · ${esc(i.seatLabel || PT.seatLabel(i.seat))}</span>`).join("");
    const when = group.date || ev?.date || "";
    return `<div class="stub${cancelled ? " cancelled" : ""}" style="${PT.cardVars(d)}">
      <div class="stub-l" aria-hidden="true">${esc(d.icon)}</div>
      <div class="stub-m"><b>${esc(group.title)}</b>
        <span class="muted">${esc(PT.fmtDate(when))}${group.venue || ev?.venue ? " · " + esc(group.venue || ev.venue) : ""}</span>
        <div class="chips">${seats}</div></div>
      <div class="stub-r">${fmtEur(sum)}</div>
    </div>`;
  };
  PT.groupItems = (items) => {
    const map = new Map();
    for (const i of items) {
      if (!map.has(i.eventId)) map.set(i.eventId, { eventId: i.eventId, title: i.eventTitle || i.eventId, date: i.date, venue: i.venue, items: [] });
      map.get(i.eventId).items.push(i);
    }
    return [...map.values()];
  };
})();
