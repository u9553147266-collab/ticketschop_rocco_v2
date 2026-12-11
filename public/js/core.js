/* core.js – Grundfunktionen: Zustand, API, Hilfsfunktionen, Dialoge, Router */
(function () {
  const PT = (window.PT = window.PT || {});

  /* ---------- sicherer localStorage ---------- */
  PT.LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} }
  };

  /* ---------- Zustand ---------- */
  const validSession = (s) => s && s.token && s.expiresAt * 1000 > Date.now() ? s : null;
  PT.state = {
    settings: {},
    events: [],
    cart: Array.isArray(PT.LS.get("pt_cart", [])) ? PT.LS.get("pt_cart", []) : [],
    session: validSession(PT.LS.get("pt_session", null)),
    admin: validSession(PT.LS.get("pt_admin", null))
  };
  PT.saveCart = () => { PT.LS.set("pt_cart", PT.state.cart); PT.updateCartBadge(); };
  PT.updateCartBadge = () => {
    const n = PT.state.cart.reduce((s, i) => s + (i.qty || 1), 0);
    document.getElementById("cartCount").textContent = n;
  };

  /* ---------- Hilfsfunktionen ---------- */
  PT.$ = (sel, root = document) => root.querySelector(sel);
  PT.$$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  PT.esc = (s) => String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  PT.fmtEur = (v) => Number(v || 0).toLocaleString("de-DE", { style: "currency", currency: "EUR" });
  const parseDate = (s) => { const d = new Date(s); return Number.isNaN(d.getTime()) ? null : d; };
  PT.fmtDate = (s) => {
    const d = parseDate(s);
    return d ? d.toLocaleString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " Uhr" : String(s || "");
  };
  PT.fmtDateShort = (s) => {
    const d = parseDate(s);
    return d ? d.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "short" }).replace(",", "") + " · " + d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : "";
  };
  PT.isPast = (s) => { const d = parseDate(s); return d ? d.getTime() < Date.now() : false; };
  /* SQLite speichert UTC ohne Zeitzone ("2026-12-11 10:00:00") */
  PT.fmtCreated = (s) => {
    const d = parseDate(String(s || "").replace(" ", "T") + "Z");
    return d ? d.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " Uhr" : String(s || "");
  };
  PT.hexToRgb = (hex) => {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || "");
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [16, 26, 53];
  };
  PT.getPath = (obj, path) => path.split(".").reduce((o, k) => (o == null ? o : o[k]), obj);
  PT.setPath = (obj, path, value) => {
    const keys = path.split(".");
    const last = keys.pop();
    const target = keys.reduce((o, k) => (o[k] ??= {}), obj);
    target[last] = value;
  };
  PT.clone = (o) => JSON.parse(JSON.stringify(o));

  let toastTimer;
  PT.toast = (msg) => {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 3800);
  };

  /* ---------- API ---------- */
  PT.api = async function (action, { method = "GET", body, auth, query = "" } = {}) {
    const headers = {};
    if (body) headers["Content-Type"] = "application/json";
    const tok = auth === "admin" ? PT.state.admin?.token : auth === "user" ? PT.state.session?.token : "";
    if (tok) headers.Authorization = "Bearer " + tok;
    let res, data;
    try {
      res = await fetch(`/api/shop?action=${action}${query}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
      data = await res.json();
    } catch {
      throw new Error("Der Server ist gerade nicht erreichbar. Bitte versuche es erneut.");
    }
    if (!res.ok || !data.ok) {
      const err = new Error(data.error || "Unbekannter Fehler.");
      err.status = res.status;
      err.data = data;
      if (res.status === 401 && data.auth) {
        if (auth === "admin") PT.clearAdmin(true);
        if (auth === "user") PT.clearSession(true);
      }
      throw err;
    }
    return data;
  };

  /* ---------- Dialoge ---------- */
  PT.openModal = (id) => {
    const el = document.getElementById(id);
    el.classList.add("show");
    document.body.style.overflow = "hidden";
    const f = el.querySelector("input:not([type=hidden]):not([disabled]), .dialog button");
    if (f && id !== "seatModal") setTimeout(() => f.focus({ preventScroll: true }), 30);
  };
  PT.closeModal = (id) => {
    document.getElementById(id).classList.remove("show");
    if (!document.querySelector(".modal.show")) document.body.style.overflow = "";
    if (id === "confirmModal" && PT._confirmResolve) { PT._confirmResolve(false); PT._confirmResolve = null; }
  };
  document.addEventListener("click", (e) => {
    if (e.target.classList?.contains("modal")) PT.closeModal(e.target.id);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const open = PT.$$(".modal.show");
    if (open.length) PT.closeModal(open[open.length - 1].id);
  });

  /* Allgemeiner Dialog. Optionen: title, text, ok, danger, input:{label,value}, reason:true (Hinweis + Mail-Checkbox).
     Ergebnis: false (abgebrochen) oder { input, reason, notify } */
  PT.ask = (o) =>
    new Promise((resolve) => {
      const $id = (i) => document.getElementById(i);
      $id("confirmTitle").textContent = o.title;
      $id("confirmText").textContent = o.text || "";
      const b = $id("confirmOk");
      b.textContent = o.ok || "OK";
      b.className = "btn " + (o.danger ? "danger" : "primary");
      $id("confirmInputWrap").hidden = !o.input;
      if (o.input) { $id("confirmInputLabel").textContent = o.input.label; $id("confirmInput").value = o.input.value || ""; }
      $id("confirmReasonWrap").hidden = !o.reason;
      $id("confirmReason").value = ""; $id("confirmNotify").checked = true;
      PT._confirmResolve = resolve;
      PT._confirmRead = () => ({ input: $id("confirmInput").value.trim(), reason: $id("confirmReason").value.trim(), notify: $id("confirmNotify").checked });
      PT.openModal("confirmModal");
      if (o.input) setTimeout(() => $id("confirmInput").focus(), 40);
    });
  PT.confirm = (o) => PT.ask(o).then((r) => !!r);

  /* ---------- Aktionen per data-act (Event-Delegation) ---------- */
  PT.actions = {
    "close-modal": (d) => PT.closeModal(d.v),
    "confirm-yes": () => { const r = PT._confirmResolve, v = PT._confirmRead ? PT._confirmRead() : {}; PT._confirmResolve = null; PT.closeModal("confirmModal"); r && r(v); },
    "confirm-no": () => PT.closeModal("confirmModal"),
    go: (d) => PT.go(d.v),
    "scroll-events": () => document.getElementById("eventsSection").scrollIntoView({ behavior: "smooth" })
  };
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (!el || el.disabled) return;
    const fn = PT.actions[el.dataset.act];
    if (!fn) return;
    if (el.tagName === "A") e.preventDefault();
    try {
      const r = fn(el.dataset, el, e);
      if (r && r.catch) r.catch((err) => PT.toast(err.message || "Fehler"));
    } catch (err) {
      PT.toast(err.message || "Fehler");
    }
  });

  /* Formularfelder mit data-bind="pfad.im.objekt" an ein Objekt binden */
  PT.bindInputs = (root, obj, onChange) => {
    if (root._boundObj !== undefined) { root._boundObj = obj; root._onChange = onChange; return; }
    root._boundObj = obj; root._onChange = onChange;
    const handler = (e) => {
      const el = e.target;
      const path = el.dataset && el.dataset.bind;
      if (!path) return;
      let v;
      if (el.type === "checkbox") v = el.checked;
      else if (el.dataset.type === "number") v = el.value === "" ? "" : Number(el.value);
      else if (el.dataset.type === "bool") v = el.value === "1";
      else v = el.value;
      PT.setPath(root._boundObj, path, v);
      root._onChange && root._onChange(path, v, e.type);
    };
    root.addEventListener("input", handler);
    root.addEventListener("change", handler);
  };
  PT.syncInputs = (root, obj) => {
    PT.$$("[data-bind]", root).forEach((el) => {
      const v = PT.getPath(obj, el.dataset.bind);
      if (el.type === "checkbox") el.checked = !!v;
      else if (el.dataset.type === "bool") el.value = v ? "1" : "0";
      else el.value = v ?? "";
    });
  };

  /* ---------- Router (#/ · #/konto · #/admin) ---------- */
  PT.renderers = {};
  const NAMES = { "": "shop", konto: "konto", admin: "admin" };
  PT.currentView = () => NAMES[location.hash.replace(/^#\/?/, "").split("?")[0]] || "shop";
  PT.go = (name) => {
    const target = name === "shop" ? "#/" : "#/" + name;
    if (location.hash === target || (name === "shop" && !location.hash)) PT.route();
    else location.hash = target;
  };
  PT.route = () => {
    const name = PT.currentView();
    ["shop", "konto", "admin"].forEach((n) => { document.getElementById("view-" + n).hidden = n !== name; });
    PT.$$(".nav-btn[data-v]").forEach((b) => b.classList.toggle("active", b.dataset.v === name));
    window.scrollTo(0, 0);
    PT.renderers[name] && PT.renderers[name]();
  };
  window.addEventListener("hashchange", PT.route);
})();
