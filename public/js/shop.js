/* shop.js – Startseite, Sitzplatzwahl, Warenkorb, Buchung */
(function () {
  const PT = window.PT;
  const { esc, fmtEur, $ } = PT;
  const MAX_TICKETS = 20;
  let filter = "Alle";

  /* ---------- Einstellungen (Name, Hero, Farbe, Footer) ---------- */
  PT.applySettings = () => {
    const s = PT.state.settings;
    document.documentElement.style.setProperty("--accent", s.accent || "#e43b4f");
    document.title = s.shopName || "Ticketshop";
    $("#brandName").textContent = s.shopName || "Ticketshop";
    $("#brandIcon").textContent = s.brandIcon || "🎟️";
    $("#heroPill").textContent = `${s.heroIcon || "🎟️"} ${s.shopName || ""}`;
    $("#heroEyebrow").textContent = s.heroEyebrow || "";
    $("#heroTitle").innerHTML = esc(s.heroTitle || "").replace(/\n/g, "<br>");
    $("#heroText").textContent = s.heroText || "";
    $("#heroWm").textContent = s.heroIcon || "";
    const n = $("#noticeBox");
    n.hidden = !s.noticeText;
    n.textContent = s.noticeText || "";
    $("#footerLine").textContent = `© ${new Date().getFullYear()} ${s.shopName || ""}${s.footerText ? " · " + s.footerText : ""}`;
    const links = [];
    if (s.privacyUrl) links.push(`<a href="${esc(s.privacyUrl)}" target="_blank" rel="noopener">Datenschutz</a>`);
    if (s.imprintUrl) links.push(`<a href="${esc(s.imprintUrl)}" target="_blank" rel="noopener">Impressum</a>`);
    if (s.contactEmail) links.push(`<a href="mailto:${esc(s.contactEmail)}">Kontakt</a>`);
    links.push(`<a href="#/konto">Meine Buchungen</a>`, `<a href="#/admin">Admin</a>`);
    $("#footerLinks").innerHTML = links.join("");
  };

  /* ---------- Laden ---------- */
  PT.loadShop = async (silent) => {
    try {
      const data = await PT.api("init");
      PT.state.settings = data.settings || {};
      PT.state.events = data.events || [];
      PT.state.groups = data.groups || [];
      PT.state.payment = data.payment || { cash: true, online: false };
      const first = !PT.state.loaded;
      PT.state.loaded = true;
      PT.applySettings();
      PT.pruneCart();
      const view = PT.currentView();
      if (view === "shop") PT.renderShop();
      else if (first && view === "konto") PT.renderAccount();
    } catch (err) {
      PT.state.loaded = true;
      if (!silent) $("#eventsGrid").innerHTML = `<div class="empty" style="grid-column:1/-1"><span class="big">⚠️</span>${esc(err.message)}</div>`;
    }
  };

  /* ---------- Startseite ---------- */
  PT.renderShop = () => {
    if (!PT.state.loaded) { $("#eventsGrid").innerHTML = `<div class="skeleton" style="height:380px"></div><div class="skeleton" style="height:380px"></div><div class="skeleton" style="height:380px"></div>`; return; }
    const evs = PT.state.events;
    const cats = ["Alle", ...new Set(evs.map((e) => e.category).filter(Boolean))];
    if (!cats.includes(filter)) filter = "Alle";
    $("#filters").innerHTML = cats.length > 2
      ? cats.map((c) => `<button class="filter ${c === filter ? "active" : ""}" data-act="filter" data-v="${esc(c)}">${esc(c)}</button>`).join("")
      : "";
    const list = evs.filter((e) => filter === "Alle" || e.category === filter);
    const groups = (PT.state.groups || []).filter((g) => list.some((e) => e.groupId === g.id));
    const ungrouped = list.filter((e) => !groups.some((g) => g.id === e.groupId));
    const head = (t, d) => `<div class="group-head"><h3>${esc(t)}</h3>${d ? `<p>${esc(d)}</p>` : ""}</div>`;
    $("#eventsGrid").innerHTML = list.length
      ? groups.map((g) => head(g.name, g.description) + list.filter((e) => e.groupId === g.id).map((e) => PT.cardHTML(e)).join("")).join("")
        + (groups.length && ungrouped.length ? head("Einzelevents") : "") + ungrouped.map((e) => PT.cardHTML(e)).join("")
      : `<div class="empty" style="grid-column:1/-1"><span class="big">🎫</span>Aktuell sind keine Events vorhanden. Schau bald wieder vorbei!</div>`;
  };
  PT.renderers.shop = () => PT.renderShop();

  /* ---------- Sitzplatzwahl ---------- */
  const S = (PT.seat = { ev: null, taken: {}, block: null, picked: [], qty: 1 });

  const cartCount = (evId, code) => PT.state.cart.filter((i) => i.eventId === evId && i.block === code).reduce((s, i) => s + (i.qty || 1), 0);
  const takenSet = (code) => new Set([...(S.taken[code] || []), ...PT.state.cart.filter((i) => i.eventId === S.ev.id && i.block === code && i.seat).map((i) => i.seat)]);
  const freeIn = (b) => {
    const cap = PT.blockCap(S.ev.seatmap, b);
    return Math.max(0, cap - (S.taken[b.code] || []).length - cartCount(S.ev.id, b.code));
  };

  async function openSeats(id) {
    const ev = PT.state.events.find((e) => e.id === id);
    if (!ev) return;
    if (!PT.avail(ev).canBook) { PT.toast("Dieses Event ist aktuell nicht buchbar."); return; }
    Object.assign(S, { ev, taken: {}, block: null, picked: [], qty: 1 });
    $("#seatTitle").textContent = ev.title;
    $("#seatSub").textContent = `${PT.fmtDate(ev.date)}${ev.venue ? " · " + ev.venue : ""}`;
    $("#seatBody").innerHTML = `<div class="skeleton"></div>`;
    PT.openModal("seatModal");
    try {
      S.taken = (await PT.api("seats", { query: "&event=" + encodeURIComponent(id) })).taken || {};
    } catch (err) {
      PT.toast(err.message);
    }
    if (ev.seatmap.blocks.length === 1) S.block = ev.seatmap.blocks[0].code;
    renderSeats();
  }

  function renderSeats() {
    const ev = S.ev, sm = ev.seatmap;
    const map = PT.mapHTML(sm, (b) => {
      const free = freeIn(b);
      return `<button class="sm-block ${S.block === b.code ? "sel" : ""}" data-act="pick-block" data-code="${esc(b.code)}" ${free ? "" : "disabled"}>
        ${esc(b.name)}<small>${fmtEur(PT.unitPrice(ev, b.code))}</small><small>${free ? free + " frei" : "ausverkauft"}</small></button>`;
    });
    $("#seatBody").innerHTML = `<div class="seat-layout">
      <div class="sm-box">${map}<p class="muted" style="font-size:.82rem;margin-top:14px">${sm.mode === "ga" ? "Wähle einen Bereich und die Anzahl deiner Tickets." : "Wähle einen Bereich, danach deine Sitzplätze."}</p></div>
      <div class="seat-panel">${panelHTML()}</div></div>`;
  }

  function panelHTML() {
    const ev = S.ev, sm = ev.seatmap;
    const b = sm.blocks.find((x) => x.code === S.block);
    if (!b) return `<h3>Bereich auswählen</h3><p class="muted">Noch kein Bereich gewählt.</p>`;
    const unit = PT.unitPrice(ev, b.code);
    const head = `<h3>${esc(b.name)}</h3><p class="muted">${fmtEur(unit)} pro ${sm.mode === "ga" ? "Ticket" : "Platz"}</p>`;

    if (sm.mode === "ga") {
      const free = freeIn(b);
      const maxQty = Math.max(0, Math.min(10, free, MAX_TICKETS - PT.state.cart.reduce((s, i) => s + (i.qty || 1), 0)));
      S.qty = Math.max(maxQty ? 1 : 0, Math.min(S.qty, maxQty));
      return `${head}
        <div class="stepper"><button data-act="qty" data-d="-1" ${S.qty <= 1 ? "disabled" : ""} aria-label="Weniger">−</button><b>${S.qty}</b><button data-act="qty" data-d="1" ${S.qty >= maxQty ? "disabled" : ""} aria-label="Mehr">+</button></div>
        <p class="muted" style="font-size:.85rem">Noch ${free} Tickets verfügbar</p>
        <div class="line"><span>Zwischensumme</span><strong>${fmtEur(S.qty * unit)}</strong></div>
        <button class="btn primary block" data-act="add-cart" ${S.qty ? "" : "disabled"}>In den Warenkorb</button>`;
    }

    const taken = takenSet(b.code), inCart = new Set(PT.state.cart.filter((i) => i.eventId === ev.id && i.block === b.code).map((i) => i.seat));
    let rows = "";
    for (let r = 1; r <= b.rows; r++) {
      let seats = "";
      for (let c = 1; c <= b.cols; c++) {
        const id = PT.seatId(b.code, r, c);
        const cls = S.picked.includes(id) ? "sel" : inCart.has(id) ? "incart" : taken.has(id) ? "taken" : "";
        const gap = b.cols >= 8 && c === Math.floor(b.cols / 2) ? " gap" : "";
        seats += `<button class="seat ${cls}${gap}" data-act="toggle-seat" data-seat="${id}" ${cls === "taken" || cls === "incart" ? "disabled" : ""} title="${esc(PT.seatLabel(id))}" aria-label="${esc(PT.seatLabel(id))}" aria-pressed="${cls === "sel"}">${c}</button>`;
      }
      rows += `<div class="srow"><span class="rl">${r}</span>${seats}</div>`;
    }
    const n = S.picked.length;
    return `${head}
      <div class="seat-scroll">${rows}</div>
      <div class="legend"><span><i style="background:#dff3e7"></i>frei</span><span><i style="background:var(--accent)"></i>gewählt</span><span><i style="background:#d9deea"></i>belegt</span><span><i style="background:#ffe9b8"></i>im Warenkorb</span></div>
      <div class="line"><span>Gewählt</span><strong>${n} ${n === 1 ? "Platz" : "Plätze"}</strong></div>
      ${n ? `<div class="chips" style="padding:8px 0">${S.picked.map((s) => `<span class="chip">${esc(PT.seatLabel(s))}</span>`).join("")}</div>` : ""}
      <div class="line"><span>Zwischensumme</span><strong>${fmtEur(n * unit)}</strong></div>
      <button class="btn primary block" data-act="add-cart" ${n ? "" : "disabled"}>In den Warenkorb</button>`;
  }

  function refreshPanel() {
    const panel = $(".seat-panel");
    const sc = panel.querySelector(".seat-scroll");
    const left = sc ? sc.scrollLeft : 0;
    panel.innerHTML = panelHTML();
    const sc2 = panel.querySelector(".seat-scroll");
    if (sc2) sc2.scrollLeft = left;
  }

  /* ---------- Warenkorb ---------- */
  PT.pruneCart = () => {
    const before = PT.state.cart.length;
    PT.state.cart = PT.state.cart.filter((i) => {
      const ev = PT.state.events.find((e) => e.id === i.eventId);
      return ev && ev.active && ev.seatmap.blocks.some((b) => b.code === i.block);
    });
    if (PT.state.cart.length !== before) PT.saveCart(); else PT.updateCartBadge();
  };
  const cartTotal = () => PT.state.cart.reduce((s, i) => {
    const ev = PT.state.events.find((e) => e.id === i.eventId);
    return s + (ev ? PT.unitPrice(ev, i.block) * (i.qty || 1) : 0);
  }, 0);

  PT.renderCart = (msg) => {
    const root = $("#cartBody");
    const cart = PT.state.cart;
    if (PT.lastOrder) {
      const o = PT.lastOrder;
      root.innerHTML = `<div class="success"><span class="big">🎉</span><h3>Buchung bestätigt!</h3>
        <p class="muted">Deine Buchungsnummer: <b style="color:var(--ink)">${esc(o.orderId)}</b></p>
        <p style="margin-top:10px">${o.ticketCount} ${o.ticketCount === 1 ? "Ticket" : "Tickets"} · ${fmtEur(o.total)}</p>
        ${o.payment === "bar" ? `<div class="alert info" style="margin-top:12px;text-align:left"><b>Bitte zahle ${fmtEur(o.total)} bar an der Kasse.</b> Deine Plätze sind bis dahin für dich reserviert.</div>` : ""}
        <p class="muted" style="margin-top:10px">${o.mailStatus === "gesendet" ? `Die Bestätigung wurde an ${esc(o.email)} gesendet.` : "Die Bestätigungs-E-Mail konnte nicht gesendet werden – deine Tickets findest du aber unter „Meine Buchungen“."}</p>
        <div class="row-end" style="justify-content:center">
          ${PT.state.session ? `<button class="btn primary" data-act="to-konto">Meine Tickets ansehen</button>` : `<button class="btn primary" data-act="login-after-order">Anmelden & Tickets ansehen</button>`}
          <button class="btn secondary" data-act="close-modal" data-v="cartModal">Weiter stöbern</button>
        </div></div>`;
      return;
    }
    if (!cart.length) {
      root.innerHTML = `<div class="empty"><span class="big">🛒</span>Dein Warenkorb ist noch leer.</div>`;
      return;
    }
    const groups = new Map();
    cart.forEach((i, idx) => { if (!groups.has(i.eventId)) groups.set(i.eventId, []); groups.get(i.eventId).push({ ...i, idx }); });
    const lines = [...groups.entries()].map(([id, items]) => {
      const ev = PT.state.events.find((e) => e.id === id);
      if (!ev) return "";
      return `<div class="cart-group"><h4>${esc(ev.title)}</h4><div class="muted" style="font-size:.84rem;padding-bottom:6px">${esc(PT.fmtDate(ev.date))}</div>
        ${items.map((i) => {
          const b = ev.seatmap.blocks.find((x) => x.code === i.block);
          const label = i.seat ? PT.seatLabel(i.seat) : `${i.qty} × Ticket`;
          return `<div class="line"><div><b>${esc(b.name)}</b><div class="muted" style="font-size:.84rem">${esc(label)}</div></div>
            <div style="display:flex;align-items:center;gap:10px"><b>${fmtEur(PT.unitPrice(ev, i.block) * (i.qty || 1))}</b>
            <button class="btn secondary sm" data-act="remove-cart" data-i="${i.idx}" aria-label="Entfernen">✕</button></div></div>`;
        }).join("")}</div>`;
    }).join("");

    const user = PT.state.session;
    const who = user
      ? `<div class="form-grid"><div class="field"><label for="buyName">Name</label><input id="buyName" autocomplete="name" value="${esc(user.name || "")}" placeholder="Vor- und Nachname" /></div>
         <div class="field"><label for="buyEmail">E-Mail (angemeldet)</label><input id="buyEmail" type="email" value="${esc(user.email)}" disabled /></div></div>`
      : `<div class="form-grid"><div class="field"><label for="buyName">Vor- und Nachname</label><input id="buyName" autocomplete="name" placeholder="Max Mustermann" /></div>
         <div class="field"><label for="buyEmail">E-Mail-Adresse</label><input id="buyEmail" type="email" autocomplete="email" placeholder="name@beispiel.de" /></div></div>
         <p class="muted" style="font-size:.84rem;margin:-4px 0 10px">Tipp: <a href="#" data-act="open-login" style="color:var(--accent);font-weight:700">Melde dich an</a>, um deine Tickets jederzeit unter „Meine Buchungen“ zu sehen.</p>`;
    const priv = PT.state.settings.privacyUrl;
    const total = cartTotal(), pay = PT.state.payment || {};
    const opts = [];
    if (total > 0 && pay.online) opts.push({ id: "online", ic: "💳", t: "Online bezahlen", d: "Karte, PayPal, SEPA-Lastschrift, Klarna, Apple Pay, Google Pay u. a." });
    if (total > 0 && pay.cash) opts.push({ id: "bar", ic: "💶", t: "Bar an der Kasse zahlen", d: "Deine Plätze werden reserviert, bezahlt wird bei Abholung." });
    if (!opts.find((o) => o.id === PT.payChoice)) PT.payChoice = opts[0]?.id || "";
    const payHTML = total === 0 ? "" : opts.length
      ? `<h3 style="margin:14px 0 12px;font-size:1.05rem">Zahlungsart</h3><div class="paytiles">${opts.map((o) => `<button type="button" class="paytile ${o.id === PT.payChoice ? "on" : ""}" data-act="pay-choice" data-v="${o.id}"><span class="ic">${o.ic}</span><span><b>${o.t}</b><small>${o.d}</small></span></button>`).join("")}</div>`
      : `<div class="alert err">Aktuell ist keine Zahlungsart aktiviert. Bitte kontaktiere den Veranstalter.</div>`;
    root.innerHTML = `${msg ? `<div class="alert err">${esc(msg)}</div>` : ""}${lines}
      <div class="total-line"><span>Gesamt</span><span>${fmtEur(cartTotal())}</span></div>
      <h3 style="margin:14px 0 12px;font-size:1.05rem">Deine Daten</h3>${who}${payHTML}
      <label class="check"><input id="buyPrivacy" type="checkbox" /><span>Ich stimme der Verarbeitung meiner Daten zur Abwicklung der Buchung zu${priv ? ` (<a href="${esc(priv)}" target="_blank" rel="noopener">Datenschutz</a>)` : ""}.</span></label>
      <button class="btn primary block lg" id="buyBtn" data-act="submit-order" ${total > 0 && !opts.length ? "disabled" : ""}>${buyLabel()}</button>`;
  };

  const buyLabel = () => (cartTotal() === 0 ? "Kostenlos buchen" : PT.payChoice === "online" ? "Weiter zur Zahlung" : "Verbindlich reservieren");

  async function submitOrder() {
    const name = $("#buyName").value.trim();
    const email = $("#buyEmail").value.trim().toLowerCase();
    if (!name) return PT.toast("Bitte gib deinen Namen an.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return PT.toast("Bitte gib eine gültige E-Mail-Adresse an.");
    if (!$("#buyPrivacy").checked) return PT.toast("Bitte stimme der Datenverarbeitung zu.");
    const btn = $("#buyBtn");
    btn.disabled = true; btn.textContent = "Wird gebucht …";
    try {
      const items = PT.state.cart.map((i) => i.seat ? { eventId: i.eventId, block: i.block, seat: i.seat } : { eventId: i.eventId, block: i.block, qty: i.qty });
      const res = await PT.api("book", { method: "POST", auth: PT.state.session ? "user" : "", body: { customerName: name, customerEmail: email, items, payment: PT.payChoice } });
      PT.state.cart = []; PT.saveCart();
      if (res.checkoutUrl) { btn.textContent = "Weiterleitung zur Zahlung …"; location.href = res.checkoutUrl; return; }
      PT.lastOrder = res;
      if (PT.state.session && !PT.state.session.name) { PT.state.session.name = name; PT.LS.set("pt_session", PT.state.session); }
      PT.lastEmail = email;
      PT.renderCart();
      PT.loadShop(true);
    } catch (err) {
      if (err.status === 409 && err.data?.conflicts) {
        const gone = err.data.conflicts;
        PT.state.cart = PT.state.cart.filter((i) => !gone.some((c) => c.eventId === i.eventId && c.block === i.block && (c.ga || c.seat === i.seat)));
        PT.saveCart();
        PT.loadShop(true);
      }
      PT.renderCart(err.message);
    }
  }

  /* ---------- Rückkehr von der Online-Zahlung (?paid=… / ?payfail=…) ---------- */
  PT.handlePaymentReturn = async () => {
    const q = new URLSearchParams(location.search);
    const id = q.get("paid"), fail = q.get("payfail");
    if (!id && !fail) return;
    history.replaceState(null, "", location.pathname + "#/");
    const root = $("#cartBody");
    PT.lastOrder = null;
    PT.openModal("cartModal");
    if (fail) {
      root.innerHTML = `<div class="success"><span class="big">↩️</span><h3>Zahlung abgebrochen</h3><p class="muted">Es wurde nichts abgebucht. Deine Plätze bleiben noch etwa 30 Minuten reserviert – danach werden sie wieder freigegeben.</p><div class="row-end" style="justify-content:center"><button class="btn secondary" data-act="close-modal" data-v="cartModal">Schließen</button></div></div>`;
      return;
    }
    root.innerHTML = `<div class="success"><span class="big">⏳</span><h3>Zahlung wird bestätigt …</h3><p class="muted">Einen Moment bitte.</p></div>`;
    let st = null;
    for (let i = 0; i < 12; i++) {
      try { st = await PT.api("order-status", { query: "&id=" + encodeURIComponent(id) }); } catch {}
      if (st && st.status === "bestätigt") break;
      await new Promise((r) => setTimeout(r, 1500));
    }
    const ok = st && st.status === "bestätigt";
    root.innerHTML = `<div class="success"><span class="big">${ok ? "🎉" : "⏳"}</span><h3>${ok ? "Zahlung erfolgreich!" : "Zahlung wird noch geprüft"}</h3>
      <p class="muted">Buchungsnummer: <b style="color:var(--ink)">${esc(id)}</b></p>
      <p class="muted" style="margin-top:10px">${ok ? "Deine Bestätigung ist per E-Mail unterwegs." : "Bei Methoden wie SEPA kann die Bestätigung etwas dauern. Du erhältst sie per E-Mail."}</p>
      <div class="row-end" style="justify-content:center">${PT.state.session ? `<button class="btn primary" data-act="to-konto">Meine Tickets ansehen</button>` : `<button class="btn primary" data-act="login-after-order">Anmelden & Tickets ansehen</button>`}<button class="btn secondary" data-act="close-modal" data-v="cartModal">Schließen</button></div></div>`;
    PT.loadShop(true);
  };

  /* ---------- Aktionen ---------- */
  Object.assign(PT.actions, {
    filter: (d) => { filter = d.v; PT.renderShop(); },
    "book-event": (d) => openSeats(d.id),
    "pick-block": (d) => { S.block = d.code; S.picked = []; S.qty = 1; renderSeats(); },
    "toggle-seat": (d) => {
      const i = S.picked.indexOf(d.seat);
      if (i >= 0) S.picked.splice(i, 1);
      else if (S.picked.length + PT.state.cart.reduce((s, x) => s + (x.qty || 1), 0) >= MAX_TICKETS) return PT.toast(`Maximal ${MAX_TICKETS} Tickets pro Bestellung.`);
      else S.picked.push(d.seat);
      refreshPanel();
    },
    qty: (d) => { S.qty += Number(d.d); refreshPanel(); },
    "add-cart": () => {
      const cart = PT.state.cart;
      if (S.ev.seatmap.mode === "ga") {
        const ex = cart.find((i) => i.eventId === S.ev.id && i.block === S.block && !i.seat);
        if (ex) ex.qty += S.qty; else cart.push({ eventId: S.ev.id, block: S.block, qty: S.qty });
      } else {
        S.picked.forEach((seat) => cart.push({ eventId: S.ev.id, block: S.block, seat, qty: 1 }));
      }
      S.picked = []; S.qty = 1;
      PT.saveCart();
      PT.closeModal("seatModal");
      PT.toast("Zum Warenkorb hinzugefügt.");
    },
    "open-cart": () => { PT.lastOrder = null; PT.renderCart(); PT.openModal("cartModal"); },
    "remove-cart": (d) => { PT.state.cart.splice(Number(d.i), 1); PT.saveCart(); PT.renderCart(); },
    "submit-order": submitOrder,
    "pay-choice": (d) => { PT.payChoice = d.v; PT.$$(".paytile").forEach((t) => t.classList.toggle("on", t.dataset.v === d.v)); $("#buyBtn").textContent = buyLabel(); },
    "to-konto": () => { PT.closeModal("cartModal"); PT.lastOrder = null; PT.go("konto"); }
  });
})();
