/* admin.js – Adminbereich: Übersicht, Events + Kartendesigner, Buchungen, Auswertung, Einstellungen */
(function () {
  const PT = window.PT;
  const { esc, fmtEur, $, $$ } = PT;
  const A = (PT.adminUI = { tab: "overview", data: null, draft: null, isNew: false, filter: "", emojiTarget: "design.icon", loading: false, settings: null });

  /* ---------- Sitzung ---------- */
  PT.clearAdmin = (expired) => {
    PT.state.admin = null; PT.LS.del("pt_admin"); A.data = null;
    if (expired) PT.toast("Admin-Sitzung abgelaufen. Bitte neu anmelden.");
    if (PT.currentView() === "admin") PT.renderAdmin();
  };
  async function adminLogin() {
    const pw = $("#adminPw").value;
    if (!pw) return PT.toast("Bitte Passwort eingeben.");
    try {
      const s = await PT.api("admin-login", { method: "POST", body: { password: pw } });
      PT.state.admin = { token: s.token, expiresAt: s.expiresAt };
      PT.LS.set("pt_admin", PT.state.admin);
      await loadAdmin();
    } catch (err) { PT.toast(err.message); }
  }
  async function loadAdmin() {
    A.loading = true; PT.renderAdmin();
    try {
      A.data = await PT.api("admin-dashboard", { method: "POST", auth: "admin" });
      A.settings = prepSettings(A.data.settings);
    } catch (err) { PT.toast(err.message); }
    A.loading = false; PT.renderAdmin();
  }
  const PM_LABELS = { card: "Karte (inkl. Apple Pay & Google Pay)", paypal: "PayPal", sepa_debit: "SEPA-Lastschrift", klarna: "Klarna (Rechnung / Raten)", link: "Link (Stripe)", ideal: "iDEAL", bancontact: "Bancontact", eps: "EPS", p24: "Przelewy24", twint: "TWINT", amazon_pay: "Amazon Pay", revolut_pay: "Revolut Pay" };
  function prepSettings(s) {
    const x = PT.clone(s), list = x.payMethods === "auto" ? [] : String(x.payMethods).split(",");
    x.payCashEnabled = x.payCashEnabled === "1"; x.payOnlineEnabled = x.payOnlineEnabled === "1"; x.cancelEnabled = x.cancelEnabled === "1";
    x.cancelHours = Number(x.cancelHours) || 0; x.payAuto = x.payMethods === "auto";
    x.pm = Object.fromEntries(Object.keys(PM_LABELS).map((k) => [k, list.includes(k)]));
    return x;
  }
  const call = async (action, body) => PT.api(action, { method: "POST", auth: "admin", body });

  /* ---------- Rahmen ---------- */
  PT.renderAdmin = () => {
    const root = $("#adminRoot");
    if (!PT.state.admin) {
      root.innerHTML = `<div class="panel login-card"><div style="font-size:40px;text-align:center">🔐</div>
        <h2 style="text-align:center;margin:6px 0 4px">Adminbereich</h2>
        <p class="muted" style="text-align:center;margin-bottom:18px">Zugang nur mit dem in Cloudflare hinterlegten Passwort (<code>ADMIN_PASSWORD</code>).</p>
        <div class="field"><label for="adminPw">Passwort</label><input id="adminPw" type="password" autocomplete="current-password" /></div>
        <button class="btn primary block" data-act="admin-login">Anmelden</button></div>`;
      $("#adminPw").addEventListener("keydown", (e) => { if (e.key === "Enter") adminLogin(); });
      return;
    }
    if (!A.data) { root.innerHTML = `<div class="skeleton"></div><div class="skeleton"></div>`; if (!A.loading) loadAdmin(); return; }
    const tabs = [["overview", "📊 Übersicht"], ["events", "🎟️ Events"], ["bookings", "🧾 Buchungen"], ["analysis", "👥 Auswertung"], ["settings", "⚙️ Shop-Einstellungen"]];
    root.innerHTML = `<div class="admin-layout"><aside class="admin-nav">
        ${tabs.map(([id, l]) => `<button class="${A.tab === id ? "active" : ""}" data-act="admin-tab" data-v="${id}">${l}</button>`).join("")}
        <div class="sep"></div><button data-act="admin-reload">↻ Aktualisieren</button><button data-act="admin-logout">Abmelden</button></aside>
      <section id="adminMain"></section></div>`;
    renderTab();
  };
  PT.renderers.admin = () => PT.renderAdmin();

  function renderTab() {
    const m = $("#adminMain");
    if (!m) return;
    ({ overview: tabOverview, events: tabEvents, bookings: tabBookings, analysis: tabAnalysis, settings: tabSettings }[A.tab])(m);
  }

  /* ---------- Übersicht ---------- */
  function tabOverview(m) {
    const d = A.data, valid = d.bookings.filter((b) => b.status !== "storniert");
    const tickets = valid.reduce((s, b) => s + b.ticketCount, 0), revenue = valid.reduce((s, b) => s + b.total, 0);
    m.innerHTML = `<div class="kpis">
        <div class="kpi"><small>Umsatz</small><strong>${fmtEur(revenue)}</strong></div>
        <div class="kpi"><small>Verkaufte Tickets</small><strong>${tickets}</strong></div>
        <div class="kpi"><small>Buchungen</small><strong>${valid.length}</strong></div>
        <div class="kpi"><small>Aktive Events</small><strong>${d.events.filter((e) => e.active).length} / ${d.events.length}</strong></div></div>
      <h3 style="margin-bottom:12px">Events im Überblick</h3>
      <div class="tbl-wrap"><table><thead><tr><th>Event</th><th>Datum</th><th>Auslastung</th><th>Umsatz</th><th>Status</th></tr></thead><tbody>
      ${d.events.map((e) => {
        const sum = d.eventSummary.find((x) => x.eventId === e.id), pct = e.capacity ? Math.round((e.sold / e.capacity) * 100) : 0;
        return `<tr><td><b>${esc(e.title)}</b><div class="muted">${esc(e.category)}</div></td><td>${esc(PT.fmtDate(e.date))}</td>
          <td><div class="cap-bar"><i style="width:${pct}%"></i></div><small class="muted">${e.sold} / ${e.capacity} (${pct} %)</small></td>
          <td>${fmtEur(sum ? sum.totalRevenue : 0)}</td><td><span class="badge ${e.active ? "" : "grey"}">${e.active ? "Aktiv" : "Pausiert"}</span></td></tr>`;
      }).join("") || `<tr><td colspan="5" class="muted">Noch keine Events.</td></tr>`}</tbody></table></div>
      <h3 style="margin:24px 0 12px">Letzte Buchungen</h3>${bookingsTable(d.bookings.slice(0, 5), false)}`;
  }

  /* ---------- Events: Liste ---------- */
  function tabEvents(m) {
    if (A.draft) return renderEditor(m);
    m.innerHTML = `<div class="toolbar"><h3>Events</h3><button class="btn primary" data-act="ev-new">+ Neues Event</button></div>
      <div class="panel" style="margin-bottom:20px"><div class="toolbar" style="margin-bottom:6px"><b>Gruppen</b><button class="btn secondary sm" data-act="grp-new">+ Gruppe</button></div>
        <p class="note" style="margin-bottom:6px">Fasse Termine zusammen (Saison, Reihe, Festival). Events ohne Gruppe erscheinen als Einzelevents.</p>
        ${A.data.groups.map((g) => `<div class="group-row"><div><b>${esc(g.name)}</b> <span class="note">· ${A.data.events.filter((e) => e.groupId === g.id).length} Events</span>${g.description ? `<div class="note">${esc(g.description)}</div>` : ""}</div>
          <div style="display:flex;gap:6px"><button class="btn secondary sm" data-act="grp-edit" data-id="${esc(g.id)}">Umbenennen</button><button class="btn danger sm" data-act="grp-del" data-id="${esc(g.id)}">Löschen</button></div></div>`).join("") || `<p class="muted">Noch keine Gruppen – alle Events sind Einzelevents.</p>`}</div>
      <div class="grid">${A.data.events.map((e) => `<div class="admin-ev">${PT.cardHTML(e, { preview: true })}
        <div class="admin-ev-actions">
          <button class="btn secondary sm" data-act="ev-edit" data-id="${esc(e.id)}">✏️ Bearbeiten</button>
          <button class="btn secondary sm" data-act="ev-toggle" data-id="${esc(e.id)}" data-active="${e.active ? 0 : 1}">${e.active ? "⏸ Pausieren" : "▶ Freigeben"}</button>
          <button class="btn secondary sm" data-act="ev-dup" data-id="${esc(e.id)}">⧉ Duplizieren</button>
          ${e.sold ? `<button class="btn danger sm" data-act="ev-cancel" data-id="${esc(e.id)}">Event absagen</button>` : `<button class="btn danger sm" data-act="ev-del" data-id="${esc(e.id)}">Löschen</button>`}</div></div>`).join("") ||
        `<div class="empty" style="grid-column:1/-1"><span class="big">🎟️</span>Noch keine Events. Lege dein erstes Event an!</div>`}</div>`;
  }

  /* ---------- Events: Editor + Kartendesigner ---------- */
  const newDraft = () => ({
    title: "", subtitle: "", category: "Konzert", date: "", venue: "", scope: "", description: "", price: 25, active: false, groupId: "",
    design: { layout: "headline", palette: { from: PT.PALETTES[0].from, to: PT.PALETTES[0].to, accent: PT.PALETTES[0].accent }, icon: "🎤", sideA: { name: "", icon: "🔴" }, sideB: { name: "", icon: "⚪" }, badge: "", imageId: "", overlay: 45 },
    seatmap: normPreset(PT.SEATMAP_PRESETS.ga), groupId: ""
  });
  function normPreset(p) {
    return { mode: p.mode, areaLabel: p.areaLabel, areaPos: p.areaPos, blocks: p.blocks.map((b) => ({ code: b.code, name: b.name, mult: b.mult, rows: b.rows || 5, cols: b.cols || 6, capacity: b.capacity || 50 })) };
  }
  const previewEvent = () => {
    const d = A.draft, sold = A.isNew ? 0 : (A.data.events.find((e) => e.id === d.id)?.sold || 0);
    return { ...d, id: d.id || "preview", price: Number(d.price) || 0, capacity: PT.capacityOf(d.seatmap), sold, date: d.date };
  };
  const updatePreview = () => {
    const el = $("#edPreview");
    if (el) el.innerHTML = PT.cardHTML(previewEvent(), { preview: true });
    const form = $("#edForm");
    if (form) form.dataset.layout = A.draft.design.layout;
    const cap = $("#edCap"); if (cap) cap.textContent = PT.capacityOf(A.draft.seatmap);
  };

  function renderEditor(m) {
    const d = A.draft;
    const cats = ["Sport", "Konzert", "Workshop", "Theater", "Festival", "Party", "Vortrag", "Sonstiges"];
    m.innerHTML = `<div class="toolbar"><h3>${A.isNew ? "Neues Event" : "Event bearbeiten"}</h3>
        <div style="display:flex;gap:8px"><button class="btn secondary" data-act="ed-cancel">Abbrechen</button><button class="btn primary" data-act="ed-save">💾 Speichern</button></div></div>
      <div class="ed-layout"><div class="ed-form" id="edForm" data-layout="${esc(d.design.layout)}">
        <div class="panel"><h4>1 · Grunddaten</h4>
          <div class="field"><label>Titel *</label><input data-bind="title" maxlength="120" placeholder="z. B. Sommerfestival 2027" /></div>
          <div class="field"><label>Untertitel</label><input data-bind="subtitle" maxlength="160" placeholder="z. B. Open Air mit 5 Bands" /></div>
          <div class="form-grid">
            <div class="field"><label>Kategorie</label><input data-bind="category" list="catList" maxlength="30" /><datalist id="catList">${cats.map((c) => `<option value="${c}">`).join("")}</datalist></div>
            <div class="field"><label>Datum & Uhrzeit *</label><input type="datetime-local" data-bind="date" /></div>
            <div class="field"><label>Ort</label><input data-bind="venue" maxlength="120" placeholder="z. B. Stadthalle" /></div>
            <div class="field"><label>Basispreis (€)</label><input type="number" min="0" step="0.5" data-type="number" data-bind="price" /><small>Der Bereichs-Faktor (unten) wird darauf angewendet.</small></div>
          </div>
          <div class="field"><label>Gruppe (optional)</label><select data-bind="groupId"><option value="">– Einzelevent (keine Gruppe) –</option>${A.data.groups.map((g) => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join("")}</select><small>Gruppen legst du oben im Tab „Events“ an, z. B. „Saison 2026/27“ oder „Workshop-Reihe“.</small></div>
          <div class="field"><label>Zusatzinfo (optional)</label><input data-bind="scope" maxlength="120" placeholder="z. B. Einlass ab 18:30 Uhr" /></div>
          <label class="check"><input type="checkbox" data-bind="active" /><span><b style="color:var(--ink)">Vorverkauf geöffnet</b> – Kunden können sofort buchen.</span></label></div>

        <div class="panel"><h4>2 · Kartendesign</h4>
          <div class="label" style="margin-bottom:8px">Layout</div>
          <div class="tiles">${PT.LAYOUTS.map((l) => `<button type="button" class="tile ${d.design.layout === l.id ? "on" : ""}" data-act="ed-layout" data-v="${l.id}"><span>${l.icon}</span>${l.name}<small>${l.hint}</small></button>`).join("")}</div>
          <div class="label" style="margin-bottom:8px">Farbschema</div>
          <div class="swatches">${PT.PALETTES.map((p, i) => `<button type="button" class="swatch" data-act="ed-palette" data-i="${i}" style="background:linear-gradient(135deg,${p.from},${p.to});box-shadow:inset 0 -4px 0 ${p.accent}" title="${esc(p.name)}">${esc(p.name)}</button>`).join("")}</div>
          <div class="form-grid three">
            <div class="field"><label>Farbe 1</label><input type="color" data-bind="design.palette.from" /></div>
            <div class="field"><label>Farbe 2</label><input type="color" data-bind="design.palette.to" /></div>
            <div class="field"><label>Akzent</label><input type="color" data-bind="design.palette.accent" /></div>
          </div>
          <div class="form-grid">
            <div class="field"><label>Hauptsymbol</label><input class="inp-emoji" data-emoji data-bind="design.icon" maxlength="8" /></div>
            <div class="field"><label>Label auf der Karte (optional)</label><input data-bind="design.badge" maxlength="24" placeholder="z. B. Matchday, Live, Neu" /></div>
          </div>
          <div class="only-versus"><div class="form-grid">
            <div class="field"><label>Seite A – Name</label><input data-bind="design.sideA.name" maxlength="40" placeholder="z. B. Paradies FC" /></div>
            <div class="field"><label>Seite A – Symbol</label><input class="inp-emoji" data-emoji data-bind="design.sideA.icon" maxlength="8" /></div>
            <div class="field"><label>Seite B – Name</label><input data-bind="design.sideB.name" maxlength="40" placeholder="z. B. FC Beispiel" /></div>
            <div class="field"><label>Seite B – Symbol</label><input class="inp-emoji" data-emoji data-bind="design.sideB.icon" maxlength="8" /></div>
          </div></div>
          <div class="label">Symbol auswählen <span class="muted" id="emojiTargetLbl" style="font-weight:500"></span></div>
          <div class="emojis">${PT.EMOJIS.map((e) => `<button type="button" data-act="ed-emoji" data-v="${e}">${e}</button>`).join("")}</div>
          <div class="label" style="margin-bottom:8px">Hintergrundbild <span class="muted" style="font-weight:500">(für das Layout „Poster“)</span></div>
          <div class="drop">${d.design.imageId ? `<img class="thumb" src="${PT.imgUrl(d.design.imageId)}" alt="" />` : ""}
            <input type="file" id="edImage" accept="image/png,image/jpeg,image/webp" hidden />
            <button type="button" class="btn secondary sm" data-act="ed-image">${d.design.imageId ? "Bild ersetzen" : "Bild hochladen"}</button>
            ${d.design.imageId ? `<button type="button" class="btn danger sm" data-act="ed-image-del">Entfernen</button>` : ""}</div>
          <div class="field" style="margin-top:12px"><label>Abdunklung des Bildes</label><input type="range" min="0" max="90" data-type="number" data-bind="design.overlay" /></div></div>

        <div class="panel"><h4>3 · Sitzplan & Preise</h4>
          <div class="label" style="margin-bottom:8px">Vorlage wählen</div>
          <div class="presets">${Object.entries(PT.SEATMAP_PRESETS).sort((x, y) => (y[1].mode === "ga") - (x[1].mode === "ga")).map(([k, p]) => `<button type="button" class="btn secondary sm" data-act="ed-preset" data-k="${k}">${p.label}</button>`).join("")}</div>
          <p class="note" style="margin:-6px 0 12px">Ohne Platzwahl (Stehplätze, Workshops): Kunden wählen nur die Anzahl. Mit Platzwahl (Stadion, Saal): Kunden suchen sich konkrete Sitze aus.</p>
          <div class="form-grid three">
            <div class="field"><label>Art</label><select data-bind="seatmap.mode"><option value="ga">Ohne Platzwahl (Kontingent)</option><option value="seats">Mit Sitzplatzwahl</option></select></div>
            <div class="field"><label>Beschriftung der Fläche</label><input data-bind="seatmap.areaLabel" maxlength="40" placeholder="z. B. BÜHNE" /></div>
            <div class="field"><label>Position der Fläche</label><select data-bind="seatmap.areaPos"><option value="top">Oben</option><option value="center">In der Mitte</option></select></div>
          </div>
          <div id="blockEditor">${blockEditorHTML()}</div></div>

        <div class="panel"><h4>4 · Beschreibung (optional)</h4>
          <div class="field"><textarea data-bind="description" maxlength="2000" placeholder="Weitere Infos zum Event …"></textarea></div></div>
        <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn secondary" data-act="ed-cancel">Abbrechen</button><button class="btn primary" data-act="ed-save">💾 Speichern</button></div>
      </div>
      <aside class="ed-preview"><div class="label">Live-Vorschau</div><div id="edPreview"></div>
        <div class="panel muted" style="font-size:.86rem">Gesamtkapazität: <b style="color:var(--ink)" id="edCap">0</b> Plätze</div></aside></div>`;
    const form = $("#edForm");
    PT.syncInputs(form, d);
    PT.bindInputs(form, d, (path) => {
      if (path === "seatmap.mode") return rerenderBlocks();
      if (path.startsWith("seatmap.")) refreshMiniMap();
      updatePreview();
    });
    form.addEventListener("focusin", (e) => {
      if (e.target.dataset && e.target.dataset.emoji !== undefined) { A.emojiTarget = e.target.dataset.bind; markEmojiTarget(); }
    });
    $("#edImage").addEventListener("change", uploadImage);
    markEmojiTarget(); updatePreview();
  }
  const EMOJI_LABELS = { "design.icon": "Hauptsymbol", "design.sideA.icon": "Seite A", "design.sideB.icon": "Seite B" };
  function markEmojiTarget() {
    $$(".inp-emoji").forEach((i) => i.classList.toggle("target", i.dataset.bind === A.emojiTarget));
    const l = $("#emojiTargetLbl"); if (l) l.textContent = `· gilt für: ${EMOJI_LABELS[A.emojiTarget] || "Hauptsymbol"}`;
  }

  function blockEditorHTML() {
    const sm = A.draft.seatmap, ga = sm.mode === "ga";
    return `<div class="block-table"><table><thead><tr><th>Kürzel</th><th>Name</th><th>Preisfaktor</th>${ga ? "<th>Kontingent</th>" : "<th>Reihen</th><th>Plätze/Reihe</th>"}<th></th></tr></thead><tbody>
      ${sm.blocks.map((b, i) => `<tr><td style="width:80px"><input data-bind="seatmap.blocks.${i}.code" maxlength="3" style="text-transform:uppercase" /></td>
        <td><input data-bind="seatmap.blocks.${i}.name" maxlength="40" /></td>
        <td style="width:100px"><input type="number" step="0.05" min="0.1" max="10" data-type="number" data-bind="seatmap.blocks.${i}.mult" /></td>
        ${ga ? `<td style="width:110px"><input type="number" min="1" max="5000" data-type="number" data-bind="seatmap.blocks.${i}.capacity" /></td>`
             : `<td style="width:90px"><input type="number" min="1" max="40" data-type="number" data-bind="seatmap.blocks.${i}.rows" /></td><td style="width:100px"><input type="number" min="1" max="60" data-type="number" data-bind="seatmap.blocks.${i}.cols" /></td>`}
        <td><button type="button" class="btn danger sm" data-act="ed-block-del" data-i="${i}" ${sm.blocks.length < 2 ? "disabled" : ""} aria-label="Bereich entfernen">✕</button></td></tr>`).join("")}
      </tbody></table></div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;flex-wrap:wrap;gap:8px">
        <button type="button" class="btn secondary sm" data-act="ed-block-add" ${sm.blocks.length >= 12 ? "disabled" : ""}>+ Bereich hinzufügen</button>
        <small class="muted">Preis = Basispreis × Faktor (z. B. 1,5 für VIP, 0,8 für günstige Plätze)</small></div>
      <div class="sm-box" style="margin-top:14px">${PT.mapHTML(sm, (b) => `<div class="sm-block static">${esc(b.name)}<small>${PT.blockCap(sm, b)} ${ga ? "Tickets" : "Plätze"} · ×${b.mult}</small></div>`)}</div>`;
  }
  function refreshMiniMap() {
    const box = $("#blockEditor .sm-box");
    if (!box) return;
    const sm = A.draft.seatmap, ga = sm.mode === "ga";
    box.innerHTML = PT.mapHTML(sm, (b) => `<div class="sm-block static">${esc(b.name)}<small>${PT.blockCap(sm, b)} ${ga ? "Tickets" : "Plätze"} · ×${b.mult}</small></div>`);
  }
  function rerenderBlocks() {
    const el = $("#blockEditor"); el.innerHTML = blockEditorHTML();
    PT.syncInputs($("#edForm"), A.draft); updatePreview();
  }

  /* Bild verkleinern (max. 1400 px, JPEG) und hochladen */
  function resizeImage(file) {
    return new Promise((resolve, reject) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        let q = 0.82, out = c.toDataURL("image/jpeg", q);
        while (out.length > 440000 && q > 0.4) { q -= 0.1; out = c.toDataURL("image/jpeg", q); }
        out.length > 470000 ? reject(new Error("Das Bild ist zu groß. Bitte wähle ein kleineres Bild.")) : resolve(out);
      };
      img.onerror = () => reject(new Error("Das Bild konnte nicht gelesen werden."));
      img.src = url;
    });
  }
  async function uploadImage(e) {
    const f = e.target.files[0]; if (!f) return;
    try {
      const dataUrl = await resizeImage(f);
      const r = await call("admin-upload-image", { dataUrl });
      A.draft.design.imageId = r.id;
      if (A.draft.design.layout !== "poster") A.draft.design.layout = "poster";
      redrawEditor(); PT.toast("Bild hochgeladen – Layout „Poster“ aktiviert.");
    } catch (err) { PT.toast(err.message); }
  }
  function redrawEditor() { const y = window.scrollY; renderEditor($("#adminMain")); window.scrollTo(0, y); }

  async function saveEvent() {
    const d = A.draft;
    if (!d.title.trim()) return PT.toast("Bitte gib einen Titel an.");
    if (!d.date) return PT.toast("Bitte gib Datum und Uhrzeit an.");
    try {
      const body = { ...PT.clone(d), price: Number(d.price) || 0 };
      await call("admin-save-event", body);
      PT.toast("Event gespeichert ✓");
      A.draft = null;
      await Promise.all([loadAdmin(), PT.loadShop(true)]);
    } catch (err) { PT.toast(err.message); }
  }

  /* ---------- Buchungen ---------- */
  function bookingsTable(list, withActions) {
    if (!list.length) return `<div class="empty">Keine Buchungen gefunden.</div>`;
    return `<div class="tbl-wrap"><table><thead><tr><th>Nr.</th><th>Kunde</th><th>Tickets</th><th>Summe</th><th>Status</th><th>Zahlung</th>${withActions ? "<th>Aktionen</th>" : ""}</tr></thead><tbody>
      ${list.map((b) => `<tr><td><b>${esc(b.id)}</b><div class="muted">${esc(PT.fmtCreated(b.createdAt))}</div></td>
        <td>${esc(b.customerName)}<div class="muted">${esc(b.customerEmail)}</div></td>
        <td>${PT.groupItems(b.items).map((g) => `<div><b>${esc(g.title)}</b> · ${g.items.map((i) => esc(i.seatLabel || PT.seatLabel(i.seat))).join(", ")}</div>`).join("")}</td>
        <td>${fmtEur(b.total)}</td><td><span class="badge ${b.status === "storniert" ? "off" : b.status === "zahlung offen" ? "warn" : ""}">${esc(b.status)}</span></td>
        <td>${esc(({ bar: "Bar", online: "Online", kostenlos: "Kostenlos" })[b.paymentMethod] || "–")}<div><span class="badge ${b.paymentStatus === "bezahlt" ? "" : "warn"}">${esc(b.paymentStatus)}</span></div></td>
        ${withActions ? `<td><div class="admin-ev-actions">${b.status !== "storniert" && b.paymentStatus !== "bezahlt" && b.status !== "zahlung offen" ? `<button class="btn secondary sm" data-act="bk-paid" data-id="${esc(b.id)}">Als bezahlt</button>` : ""}${b.status === "storniert" ? "" : `<button class="btn danger sm" data-act="bk-cancel" data-id="${esc(b.id)}">Stornieren</button>`}<button class="btn danger sm" data-act="bk-delete" data-id="${esc(b.id)}">Löschen</button></div></td>` : ""}</tr>`).join("")}</tbody></table></div>`;
  }
  const filteredBookings = () => {
    const q = A.filter.trim().toLowerCase();
    return A.data.bookings.filter((b) => !q || [b.id, b.customerName, b.customerEmail, ...b.items.map((i) => i.eventTitle)].join(" ").toLowerCase().includes(q));
  };
  function tabBookings(m) {
    m.innerHTML = `<div class="toolbar"><h3>Buchungen</h3><div style="display:flex;gap:8px;flex-wrap:wrap">
      <input class="inp" id="bkSearch" placeholder="Suchen (Name, E-Mail, Nr., Event)" value="${esc(A.filter)}" style="min-width:240px" />
      <button class="btn secondary" data-act="bk-csv">⬇ CSV</button></div></div><div id="bkTable">${bookingsTable(filteredBookings(), true)}</div>`;
    $("#bkSearch").addEventListener("input", (e) => { A.filter = e.target.value; $("#bkTable").innerHTML = bookingsTable(filteredBookings(), true); });
  }
  function exportCsv() {
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["Buchung", "Datum", "Name", "E-Mail", "Event", "Bereich", "Platz", "Preis", "Status", "Zahlung"]];
    for (const b of filteredBookings()) for (const i of b.items) rows.push([b.id, b.createdAt, b.customerName, b.customerEmail, i.eventTitle, i.blockName || i.block, i.seatLabel || PT.seatLabel(i.seat), String(i.price).replace(".", ","), b.status, b.paymentMethod + "/" + b.paymentStatus]);
    const blob = new Blob(["\ufeff" + rows.map((r) => r.map(q).join(";")).join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "buchungen.csv"; a.click(); URL.revokeObjectURL(a.href);
  }

  /* ---------- Auswertung ---------- */
  function tabAnalysis(m) {
    const d = A.data;
    m.innerHTML = `<h3 style="margin-bottom:12px">Wer hat welches Event gebucht?</h3>
      ${d.eventSummary.map((e) => `<div class="panel" style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><b>${esc(e.eventTitle)}</b><span><span class="badge">${e.totalTickets} Tickets</span> <b>${fmtEur(e.totalRevenue)}</b></span></div>
        ${e.buyers.length ? `<div class="tbl-wrap" style="margin-top:10px"><table><thead><tr><th>Kunde</th><th>E-Mail</th><th>Tickets</th><th>Betrag</th><th></th></tr></thead><tbody>${e.buyers.map((b) => `<tr><td>${esc(b.name)}</td><td>${esc(b.email)}</td><td><b>${b.count}×</b></td><td>${fmtEur(b.sum)}</td><td><button class="btn danger sm" data-act="exclude" data-event="${esc(e.eventId)}" data-email="${esc(b.email)}" data-title="${esc(e.eventTitle)}">Ausschließen</button></td></tr>`).join("")}</tbody></table></div>` : `<p class="muted" style="margin-top:8px">Noch keine Buchungen.</p>`}</div>`).join("") || `<div class="empty">Noch keine Daten.</div>`}
      <h3 style="margin:26px 0 12px">Kunden (${d.customerSummary.length})</h3>
      ${d.customerSummary.length ? `<div class="tbl-wrap"><table><thead><tr><th>Kunde</th><th>E-Mail</th><th>Events</th><th>Tickets</th><th>Summe</th><th></th></tr></thead><tbody>${d.customerSummary.map((c) => `<tr><td><b>${esc(c.customerName)}</b></td><td>${esc(c.customerEmail)}</td><td>${Object.entries(c.eventsBreakdown).map(([n, k]) => `${esc(n)}: <b>${k}×</b>`).join("<br>")}</td><td><b>${c.totalTickets}</b></td><td>${fmtEur(c.totalRevenue)}</td><td><button class="btn danger sm" data-act="cust-del" data-email="${esc(c.customerEmail)}">Daten löschen</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Noch keine Kunden.</div>`}`;
  }

  /* ---------- Einstellungen ---------- */
  function tabSettings(m) {
    m.innerHTML = `<div class="toolbar"><h3>Shop-Einstellungen</h3><button class="btn primary" data-act="set-save">💾 Speichern</button></div>
      <div class="panel" id="setForm"><p class="muted" style="margin-bottom:14px">Diese Angaben gelten für den ganzen Shop – so passt er zu jedem Thema, nicht nur zu Fußball.</p>
        <div class="form-grid"><div class="field"><label>Shop-Name</label><input data-bind="shopName" maxlength="60" /></div>
          <div class="field"><label>Logo-Symbol</label><input data-bind="brandIcon" maxlength="8" /></div>
          <div class="field"><label>Akzentfarbe (Buttons)</label><input type="color" data-bind="accent" /></div>
          <div class="field"><label>Hero-Symbol (großes Hintergrundsymbol)</label><input data-bind="heroIcon" maxlength="8" /></div></div>
        <div class="field"><label>Hero – kleine Zeile</label><input data-bind="heroEyebrow" maxlength="60" /></div>
        <div class="field"><label>Hero – Überschrift (Zeilenumbruch mit Enter)</label><textarea data-bind="heroTitle" maxlength="120" style="min-height:70px"></textarea></div>
        <div class="field"><label>Hero – Text</label><textarea data-bind="heroText" maxlength="400" style="min-height:70px"></textarea></div>
        <div class="field"><label>Hinweisbox auf der Startseite (leer = ausgeblendet)</label><input data-bind="noticeText" maxlength="400" /></div>
        <div class="form-grid"><div class="field"><label>Footer-Text</label><input data-bind="footerText" maxlength="120" /></div>
          <div class="field"><label>Kontakt-E-Mail</label><input data-bind="contactEmail" maxlength="120" /></div>
          <div class="field"><label>Link Datenschutz</label><input data-bind="privacyUrl" maxlength="300" placeholder="https://…" /></div>
          <div class="field"><label>Link Impressum</label><input data-bind="imprintUrl" maxlength="300" placeholder="https://…" /></div></div></div>
      <div class="panel" id="payForm" style="margin-top:16px"><h4 style="margin-bottom:6px">Zahlung</h4>
        <p class="note" style="margin-bottom:12px">Lege fest, wie deine Kunden bezahlen dürfen. Sind beide Wege aktiv, wählen sie an der Kasse selbst.</p>
        <label class="check"><input type="checkbox" data-bind="payCashEnabled" /><span><b style="color:var(--ink)">Barzahlung an der Kasse erlauben</b> – Plätze werden reserviert, du markierst später „Als bezahlt“.</span></label>
        <label class="check"><input type="checkbox" data-bind="payOnlineEnabled" /><span><b style="color:var(--ink)">Online-Zahlung erlauben</b> (über Stripe)</span></label>
        <div id="payOnlineBox" style="margin-left:26px">
          <label class="check"><input type="checkbox" data-bind="payAuto" /><span><b style="color:var(--ink)">Alle in Stripe aktivierten Methoden automatisch anbieten</b> (empfohlen)</span></label>
          <div id="pmList" class="check-grid">${Object.entries(PM_LABELS).map(([k, l]) => `<label class="check" style="margin:2px 0"><input type="checkbox" data-bind="pm.${k}" /><span>${l}</span></label>`).join("")}</div>
          <div class="alert ${A.data.stripeReady && A.data.webhookReady ? "ok" : "info"}" style="margin-top:12px;font-size:.84rem">
            <b>Stripe-Anbindung:</b> Zugangsschlüssel ${A.data.stripeReady ? "✓ hinterlegt" : "✗ fehlt"} · Webhook-Geheimnis ${A.data.webhookReady ? "✓ hinterlegt" : "✗ fehlt"}<br>
            Lege in Cloudflare die Secrets <span class="code">STRIPE_SECRET_KEY</span> und <span class="code">STRIPE_WEBHOOK_SECRET</span> an. In Stripe (Entwickler → Webhooks) trägst du als Endpunkt ein: <span class="code">${esc(location.origin)}/api/shop?action=stripe-webhook</span> mit den Ereignissen <span class="code">checkout.session.completed</span>, <span class="code">checkout.session.async_payment_succeeded</span>, <span class="code">checkout.session.async_payment_failed</span> und <span class="code">checkout.session.expired</span>. Welche Methoden Stripe wirklich anbietet, aktivierst du im Stripe-Dashboard unter Einstellungen → Zahlungsmethoden.</div>
        </div></div>
      <div class="panel" style="margin-top:16px" id="cancelForm"><h4 style="margin-bottom:6px">Stornierung durch Kunden</h4>
        <label class="check"><input type="checkbox" data-bind="cancelEnabled" /><span><b style="color:var(--ink)">Kunden dürfen selbst stornieren</b> (Plätze werden frei, online bezahlte Beträge automatisch erstattet)</span></label>
        <div class="field" style="max-width:320px"><label>Frist: bis wie viele Stunden vor Eventbeginn?</label><input type="number" min="0" max="720" data-type="number" data-bind="cancelHours" /><small>0 = bis zum Beginn des Events</small></div></div>`;
    const upd = () => { $("#payOnlineBox").style.opacity = A.settings.payOnlineEnabled ? 1 : .45; $("#pmList").style.display = A.settings.payAuto ? "none" : ""; };
    PT.syncInputs(m, A.settings); upd();
    PT.bindInputs(m, A.settings, upd);
  }

  /* ---------- Aktionen ---------- */
  const evById = (id) => A.data.events.find((e) => e.id === id);
  const toDraft = (e) => ({ id: e.id, groupId: e.groupId || "", title: e.title, subtitle: e.subtitle, category: e.category, date: e.date, venue: e.venue, scope: e.scope, description: e.description, price: e.price, active: e.active, design: PT.clone(PT.designOf(e)), seatmap: PT.clone(e.seatmap) });
  Object.assign(PT.actions, {
    "admin-login": adminLogin,
    "admin-tab": (d) => { A.tab = d.v; A.draft = null; renderAdminKeep(); },
    "admin-reload": () => loadAdmin(),
    "admin-logout": async () => { PT.clearAdmin(); PT.toast("Admin abgemeldet."); },
    "ev-new": () => { A.draft = newDraft(); A.isNew = true; A.emojiTarget = "design.icon"; renderTab(); window.scrollTo(0, 0); },
    "ev-edit": (d) => { A.draft = toDraft(evById(d.id)); A.isNew = false; A.emojiTarget = "design.icon"; renderTab(); window.scrollTo(0, 0); },
    "ev-dup": (d) => { A.draft = toDraft(evById(d.id)); delete A.draft.id; A.draft.title += " (Kopie)"; A.draft.active = false; A.isNew = true; renderTab(); window.scrollTo(0, 0); },
    "ev-toggle": async (d) => { await call("admin-toggle-event", { id: d.id, active: d.active === "1" }); await Promise.all([loadAdmin(), PT.loadShop(true)]); PT.toast("Status aktualisiert."); },
    "ev-del": async (d) => {
      const e = evById(d.id);
      if (!(await PT.confirm({ title: "Event löschen?", text: `„${e.title}“ wird endgültig gelöscht.`, ok: "Löschen", danger: true }))) return;
      try { await call("admin-delete-event", { id: d.id }); await Promise.all([loadAdmin(), PT.loadShop(true)]); PT.toast("Event gelöscht."); } catch (err) { PT.toast(err.message); }
    },
    "ed-cancel": () => { A.draft = null; renderTab(); },
    "ed-save": saveEvent,
    "ed-layout": (d) => { A.draft.design.layout = d.v; redrawEditor(); },
    "ed-palette": (d) => { const p = PT.PALETTES[Number(d.i)]; Object.assign(A.draft.design.palette, { from: p.from, to: p.to, accent: p.accent }); PT.syncInputs($("#edForm"), A.draft); updatePreview(); },
    "ed-emoji": (d) => { PT.setPath(A.draft, A.emojiTarget, d.v); PT.syncInputs($("#edForm"), A.draft); updatePreview(); },
    "ed-image": () => $("#edImage").click(),
    "ed-image-del": () => { A.draft.design.imageId = ""; redrawEditor(); },
    "ed-preset": async (d) => {
      const ok = await PT.confirm({ title: "Vorlage übernehmen?", text: "Der aktuelle Sitzplan wird durch die Vorlage ersetzt.", ok: "Übernehmen" });
      if (!ok) return;
      A.draft.seatmap = normPreset(PT.SEATMAP_PRESETS[d.k]); rerenderBlocks();
    },
    "ed-block-add": () => {
      const sm = A.draft.seatmap, used = new Set(sm.blocks.map((b) => b.code));
      const code = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").find((c) => !used.has(c)) || "Z";
      sm.blocks.push({ code, name: `Bereich ${code}`, mult: 1, rows: 5, cols: 8, capacity: 50 }); rerenderBlocks();
    },
    "ed-block-del": (d) => { A.draft.seatmap.blocks.splice(Number(d.i), 1); rerenderBlocks(); },
    "bk-cancel": async (d) => {
      const r = await PT.ask({ title: "Buchung stornieren?", text: `${d.id} wird storniert, die Plätze werden wieder frei, online Bezahltes wird erstattet.`, reason: true, ok: "Stornieren", danger: true });
      if (!r) return; await call("admin-cancel-booking", { id: d.id, reason: r.reason, notify: r.notify }); await done("Buchung storniert.");
    },
    "bk-csv": exportCsv,
    "set-save": async () => {
      const S = A.settings, list = Object.keys(S.pm).filter((k) => S.pm[k]);
      const r = await call("admin-save-settings", { settings: { ...S, payMethods: S.payAuto || !list.length ? "auto" : list.join(",") } });
      PT.state.settings = r.settings; A.settings = prepSettings(r.settings); A.data.settings = r.settings; PT.applySettings(); PT.loadShop(true); PT.toast("Einstellungen gespeichert ✓");
    }
  });
  const done = async (msg) => { await Promise.all([loadAdmin(), PT.loadShop(true)]); PT.toast(msg); };
  Object.assign(PT.actions, {
    "grp-new": async () => { const r = await PT.ask({ title: "Neue Gruppe", input: { label: "Name der Gruppe", value: "" }, ok: "Anlegen" }); if (r && r.input) { await call("admin-save-group", { name: r.input }); await done("Gruppe angelegt."); } },
    "grp-edit": async (d) => { const g = A.data.groups.find((x) => x.id === d.id); const r = await PT.ask({ title: "Gruppe umbenennen", input: { label: "Name", value: g.name }, ok: "Speichern" }); if (r && r.input) { await call("admin-save-group", { id: g.id, name: r.input, description: g.description }); await done("Gruppe gespeichert."); } },
    "grp-del": async (d) => { if (await PT.confirm({ title: "Gruppe löschen?", text: "Die Events bleiben erhalten und werden zu Einzelevents.", ok: "Löschen", danger: true })) { await call("admin-delete-group", { id: d.id }); await done("Gruppe gelöscht."); } },
    "ev-cancel": async (d) => {
      const e = evById(d.id), r = await PT.ask({ title: "Event absagen?", text: `„${e.title}“ wird geschlossen, alle ${e.sold} gebuchten Tickets werden storniert, online bezahlte Beträge erstattet und alle Kunden per E-Mail informiert.`, reason: true, ok: "Event absagen", danger: true });
      if (!r) return; const res = await call("admin-cancel-event", { eventId: d.id, reason: r.reason }); await done(`Event abgesagt – ${res.customers} Kunde(n) informiert.`);
    },
    "bk-paid": async (d) => { await call("admin-mark-paid", { id: d.id }); await done("Als bezahlt markiert."); },
    "bk-delete": async (d) => {
      const r = await PT.ask({ title: "Buchung löschen?", text: `${d.id} wird endgültig gelöscht, Plätze werden frei, online Bezahltes wird erstattet.`, reason: true, ok: "Löschen", danger: true });
      if (r) { await call("admin-delete-booking", { id: d.id, reason: r.reason, notify: r.notify }); await done("Buchung gelöscht."); }
    },
    exclude: async (d) => {
      const r = await PT.ask({ title: "Kunden ausschließen?", text: `${d.email} wird von „${d.title}“ ausgeschlossen. Seine Tickets für dieses Event werden entwertet und erstattet.`, reason: true, ok: "Ausschließen", danger: true });
      if (r) { await call("admin-exclude", { eventId: d.event, email: d.email, reason: r.reason, notify: r.notify }); await done("Kunde ausgeschlossen."); }
    },
    "cust-del": async (d) => {
      const r = await PT.ask({ title: "Kundendaten löschen?", text: `Alle Buchungen von ${d.email} werden endgültig gelöscht (aktive vorher storniert und erstattet).`, reason: true, ok: "Alles löschen", danger: true });
      if (r) { await call("admin-delete-customer", { email: d.email, reason: r.reason, notify: r.notify }); await done("Kundendaten gelöscht."); }
    }
  });
  function renderAdminKeep() { PT.renderAdmin(); window.scrollTo(0, 0); }
})();
