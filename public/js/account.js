/* account.js – Anmeldung per E-Mail-Code, dauerhafte Sitzung, „Meine Buchungen“ */
(function () {
  const PT = window.PT;
  const { esc, fmtEur, $ } = PT;
  const L = (PT.login = { step: "email", email: "", error: "", info: "", busy: false, then: null });

  /* ---------- Sitzung ---------- */
  PT.setSession = (s) => {
    PT.state.session = { token: s.token, email: s.email, name: s.name || "", expiresAt: s.expiresAt };
    PT.LS.set("pt_session", PT.state.session);
    PT.renderAuthNav();
  };
  PT.clearSession = (expired) => {
    PT.state.session = null;
    PT.LS.del("pt_session");
    PT.renderAuthNav();
    if (expired) PT.toast("Deine Sitzung ist abgelaufen. Bitte melde dich neu an.");
    if (PT.currentView() === "konto") PT.renderAccount();
  };
  PT.renderAuthNav = () => {
    const s = PT.state.session;
    const b = $("#authBtn");
    b.textContent = s ? `👤 ${s.email.length > 22 ? s.email.slice(0, 20) + "…" : s.email}` : "Anmelden";
    b.title = s ? "Mein Konto" : "";
  };
  PT.restoreSession = async () => {
    PT.renderAuthNav();
    if (!PT.state.session) return;
    try {
      const me = await PT.api("me", { auth: "user" });
      PT.state.session.name = me.name || PT.state.session.name;
      PT.state.session.email = me.email;
      PT.LS.set("pt_session", PT.state.session);
      PT.renderAuthNav();
    } catch (err) {
      /* 401 räumt die Sitzung bereits auf; bei Netzfehlern bleibt sie erhalten */
    }
  };

  /* ---------- Login-Dialog ---------- */
  PT.openLogin = (opts = {}) => {
    Object.assign(L, { step: "email", error: "", info: "", busy: false, then: opts.then || null });
    if (opts.email) L.email = opts.email;
    renderLogin();
    PT.openModal("loginModal");
  };

  function renderLogin() {
    const root = $("#loginBody");
    const err = L.error ? `<div class="alert err">${esc(L.error)}</div>` : "";
    const info = L.info ? `<div class="alert ok">${esc(L.info)}</div>` : "";
    if (L.step === "email") {
      root.innerHTML = `${err}
        <p class="muted" style="margin-bottom:14px">Wir senden dir einen 6-stelligen Code per E-Mail – kein Passwort nötig.</p>
        <div class="field"><label for="loginEmail">E-Mail-Adresse</label>
          <input id="loginEmail" type="email" autocomplete="email" placeholder="name@beispiel.de" value="${esc(L.email)}" /></div>
        <button class="btn primary block" data-act="login-send" ${L.busy ? "disabled" : ""}>${L.busy ? "Wird gesendet …" : "Code senden"}</button>`;
      const inp = $("#loginEmail");
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") PT.actions["login-send"](); });
    } else {
      root.innerHTML = `${err}${info}
        <p class="muted" style="margin-bottom:14px">Wir haben einen Code an <b style="color:var(--ink)">${esc(L.email)}</b> gesendet. Er ist 10 Minuten gültig.</p>
        <div class="field"><label for="loginCode">Code</label>
          <input id="loginCode" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="······" /></div>
        <button class="btn primary block" data-act="login-verify" ${L.busy ? "disabled" : ""}>${L.busy ? "Wird geprüft …" : "Anmelden"}</button>
        <div class="row-end" style="justify-content:space-between;margin-top:14px">
          <button class="btn secondary sm" data-act="login-back">Andere E-Mail</button>
          <button class="btn secondary sm" data-act="login-send">Code erneut senden</button>
        </div>`;
      const c = $("#loginCode");
      c.focus();
      c.addEventListener("input", () => { c.value = c.value.replace(/\D/g, "").slice(0, 6); if (c.value.length === 6) PT.actions["login-verify"](); });
      c.addEventListener("keydown", (e) => { if (e.key === "Enter") PT.actions["login-verify"](); });
    }
  }

  async function sendCode() {
    const el = $("#loginEmail");
    const email = (el ? el.value : L.email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { L.error = "Bitte gib eine gültige E-Mail-Adresse ein."; return renderLogin(); }
    L.email = email; L.error = ""; L.busy = true; renderLogin();
    try {
      await PT.api("auth-request", { method: "POST", body: { email } });
      L.step = "code"; L.info = "Code gesendet – bitte prüfe dein Postfach (auch den Spam-Ordner).";
    } catch (err) { L.error = err.message; }
    L.busy = false; renderLogin();
  }

  async function verifyCode() {
    if (L.busy) return;
    const code = ($("#loginCode").value || "").trim();
    if (code.length !== 6) { L.error = "Bitte gib den 6-stelligen Code ein."; L.info = ""; return renderLogin(); }
    L.busy = true; L.error = ""; L.info = ""; renderLogin(); $("#loginCode").value = code;
    try {
      const s = await PT.api("auth-verify", { method: "POST", body: { email: L.email, code } });
      PT.setSession(s);
      PT.closeModal("loginModal");
      PT.toast("Angemeldet als " + s.email);
      const then = L.then;
      L.then = null;
      if (then) then(); else if (PT.currentView() === "konto") PT.renderAccount();
      if (PT.$("#cartModal.show")) PT.renderCart();
    } catch (err) {
      L.busy = false; L.error = err.message; renderLogin();
    }
  }

  /* ---------- Meine Buchungen ---------- */
  PT.renderAccount = async function () {
    const root = $("#kontoRoot");
    const s = PT.state.session;
    if (!s) {
      root.innerHTML = `<div class="panel login-card" style="text-align:center">
        <div style="font-size:44px">🔐</div><h2 style="margin:8px 0">Meine Buchungen</h2>
        <p class="muted" style="margin-bottom:18px">Melde dich mit deiner E-Mail-Adresse an, um deine Tickets zu sehen. Du bleibst angemeldet, bis du dich abmeldest.</p>
        <button class="btn primary lg" data-act="open-login">Mit E-Mail anmelden</button></div>`;
      return;
    }
    root.innerHTML = `<div class="page-head"><div><h2>Meine Buchungen</h2><p class="muted">${esc(s.email)}</p></div>
      <button class="btn secondary" data-act="logout">Abmelden</button></div><div class="skeleton"></div><div class="skeleton"></div>`;
    let bookings, bookingsMeta = {};
    try {
      const res = await PT.api("my-bookings", { auth: "user" });
      bookings = res.bookings; bookingsMeta = res;
    } catch (err) {
      if (!PT.state.session) return;
      root.innerHTML += `<div class="alert err">${esc(err.message)}</div>`;
      return;
    }
    const isUpcoming = (b) => b.status !== "storniert" && b.items.some((i) => !PT.isPast(i.date || PT.state.events.find((e) => e.id === i.eventId)?.date));
    const upcoming = bookings.filter(isUpcoming), past = bookings.filter((b) => !isUpcoming(b));
    const card = (b) => {
      const cancelled = b.status === "storniert";
      const pay = cancelled ? "" : b.status === "zahlung offen" ? `<span class="badge warn">Zahlung ausstehend</span>`
        : b.paymentStatus === "bezahlt" ? `<span class="badge">Bezahlt</span>`
        : b.paymentStatus === "wird geprüft" ? `<span class="badge warn">Zahlung wird geprüft</span>`
        : b.paymentMethod === "bar" ? `<span class="badge warn">Zahlung an der Kasse offen</span>` : "";
      const cancelBtn = cancelled || b.status === "zahlung offen" ? ""
        : b.canCancel ? `<button class="btn danger sm" data-act="cancel-booking" data-id="${esc(b.id)}" data-paid="${b.paymentMethod === "online" && b.paymentStatus === "bezahlt" ? 1 : 0}">Stornieren</button>`
        : bookingsMeta.cancelEnabled ? `<span class="note">Online-Storno nicht mehr möglich (bis ${bookingsMeta.cancelHours} Std. vor Beginn)</span>` : "";
      return `<article class="booking">
        <div class="booking-head"><div><b>${esc(b.id)}</b><div class="muted" style="font-size:.84rem">gebucht am ${esc(PT.fmtCreated(b.createdAt))}</div></div>
          <div class="badges"><span class="badge ${cancelled ? "off" : ""}">${cancelled ? "Storniert" : b.status === "zahlung offen" ? "Offen" : "Bestätigt"}</span>${pay}</div></div>
        <div class="booking-body">${PT.groupItems(b.items).map((g) => PT.stubHTML(g, cancelled)).join("")}</div>
        <div class="booking-foot"><span>${b.ticketCount} ${b.ticketCount === 1 ? "Ticket" : "Tickets"}${b.mailStatus === "gesendet" ? " · Bestätigung per E-Mail gesendet" : ""}${cancelled && b.cancelNote ? " · " + esc(b.cancelNote) : ""}</span><span style="display:flex;gap:12px;align-items:center">${cancelBtn}<b style="color:var(--ink)">${fmtEur(b.total)}</b></span></div></article>`;
    };
    root.innerHTML = `<div class="page-head"><div><h2>Meine Buchungen</h2><p class="muted">${esc(s.email)}</p></div>
      <button class="btn secondary" data-act="logout">Abmelden</button></div>
      ${bookings.length ? "" : `<div class="empty"><span class="big">🎫</span>Du hast noch keine Buchungen.<div class="row-end" style="justify-content:center"><button class="btn primary" data-act="go" data-v="shop">Events ansehen</button></div></div>`}
      ${upcoming.length ? `<div class="subhead" style="margin-top:0">Kommende Events</div>${upcoming.map(card).join("")}` : ""}
      ${past.length ? `<div class="subhead">Vergangene & stornierte Buchungen</div>${past.map(card).join("")}` : ""}`;
  };
  PT.renderers.konto = () => PT.renderAccount();

  /* ---------- Aktionen ---------- */
  Object.assign(PT.actions, {
    "open-login": () => PT.openLogin({ email: PT.lastEmail || "" }),
    "auth-btn": () => (PT.state.session ? PT.go("konto") : PT.openLogin({})),
    "login-send": sendCode,
    "login-verify": verifyCode,
    "login-back": () => { L.step = "email"; L.error = ""; L.info = ""; renderLogin(); },
    "login-after-order": () => { PT.closeModal("cartModal"); PT.openLogin({ email: PT.lastEmail || "", then: () => PT.go("konto") }); },
    "cancel-booking": async (d) => {
      const ok = await PT.confirm({ title: "Buchung stornieren?", text: d.paid === "1" ? `Die Buchung ${d.id} wird storniert. Der bezahlte Betrag wird erstattet.` : `Die Buchung ${d.id} wird storniert und die Plätze werden freigegeben.`, ok: "Jetzt stornieren", danger: true });
      if (!ok) return;
      await PT.api("cancel-booking", { method: "POST", auth: "user", body: { id: d.id } });
      PT.toast("Buchung storniert. Du erhältst eine Bestätigung per E-Mail.");
      PT.loadShop(true); PT.renderAccount();
    },
    logout: async () => {
      try { await PT.api("auth-logout", { method: "POST", auth: "user" }); } catch {}
      PT.clearSession();
      PT.toast("Abgemeldet.");
    }
  });
})();
