import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithCustomToken, signOut, onAuthStateChanged,
  connectAuthEmulator
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator,
  collection, doc, onSnapshot, query, where, orderBy, runTransaction, updateDoc, deleteDoc, setDoc,
  serverTimestamp, deleteField, Timestamp, terminate, clearIndexedDbPersistence
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
// the ?v= is so browsers holding an old cached copy pick up the new one
import { firebaseConfig, ADMIN_UID, LOCAL } from "/config.js?v=2";
import { qrSvg, qrPng } from "/qr.js";
import * as S from "/stats.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
// cache docs in indexeddb so the page shows up instantly on reload and
// reconnecting doesnt re-read everything
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});
if (LOCAL) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
}

const $ = (id) => document.getElementById(id);
const DAY = 86400000;
const SHORT = location.origin;
const SHORT_HOST = location.host;

// little stroke icons, inlined so theres nothing to load
const ICON = {
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5"/>',
  qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>',
  open: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  down: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>'
};
function icon(name) {
  return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[name] + "</svg>";
}
document.querySelectorAll("[data-icon]").forEach((e) => { e.innerHTML = icon(e.dataset.icon); });

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function iconBtn(name, label, onclick) {
  const b = el("button", "icon-btn");
  b.type = "button";
  b.innerHTML = icon(name);
  b.setAttribute("aria-label", label);
  b.title = label;
  b.onclick = onclick;
  return b;
}

function store(k, v) {
  try {
    if (v === undefined) return localStorage.getItem("liinkr_" + k);
    if (v === null) localStorage.removeItem("liinkr_" + k);
    else localStorage.setItem("liinkr_" + k, v);
  } catch (e) {}
  return null;
}

// ----- state -----

const state = {
  links: new Map(),   // code -> link
  hits: [],           // hit docs (no bots), each with .t in ms
  byCode: new Map(),  // code -> hits for that code
  bots: 0,
  first: 0,           // oldest hit we have
  range: S.RANGES[store("range")] ? store("range") : "30d",
  filters: [],
  sort: store("sort") || "new",
  search: "",
  view: "links",
  open: new Set()     // codes with their detail panel open
};

let unsubLinks = null, unsubHits = null, hitsSince = -1;
let linksReady = false, hitsReady = false;
let unseen = 0;

const tsMs = (t) => (t && t.toMillis ? t.toMillis() : 0);

// ----- toasts -----

function toast(msg, opts = {}) {
  const t = el("div", "toast" + (opts.bad ? " bad" : ""));
  t.appendChild(el("span", null, msg));
  let timer;
  const close = () => { clearTimeout(timer); t.classList.add("out"); setTimeout(() => t.remove(), 200); };
  if (opts.action) {
    const b = el("button", "toast-act", opts.action);
    b.type = "button";
    b.onclick = () => { close(); opts.onAction(); };
    t.appendChild(b);
  }
  $("toasts").appendChild(t);
  timer = setTimeout(close, opts.ms || 3200);
}

async function copy(text, label, quiet) {
  try {
    await navigator.clipboard.writeText(text);
    if (!quiet) toast("copied " + (label || text));
    return true;
  } catch (e) {
    if (!quiet) toast("couldnt copy, clipboard blocked", { bad: true });
    return false;
  }
}

// ----- auth -----

$("signinBtn").onclick = () => {
  // the auth emulator takes unsigned tokens, so locally just sign straight in as
  // the admin uid. (real firebase would laugh at this token, so its harmless.)
  if (LOCAL) {
    const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
    const now = Math.floor(Date.now() / 1000);
    const tok = b64({ alg: "none", typ: "JWT" }) + "." + b64({
      uid: ADMIN_UID, iat: now, exp: now + 3600,
      aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit"
    }) + ".";
    signInWithCustomToken(auth, tok).catch((e) => toast(e.message, { bad: true }));
    return;
  }
  signInWithPopup(auth, new GoogleAuthProvider()).catch((e) => {
    if (e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") toast(e.message, { bad: true });
  });
};

// signing out also wipes the local cache so nothing is left sitting in indexeddb
async function bye() {
  await signOut(auth);
  try { await terminate(db); await clearIndexedDbPersistence(db); } catch (e) {}
  location.reload();
}
$("signoutBtn2").onclick = bye;
$("meBtn").onclick = bye;

onAuthStateChanged(auth, (user) => {
  $("boot").hidden = true;
  $("signin").hidden = $("nope").hidden = $("main").hidden = true;
  stop();

  if (!user) { $("signin").hidden = false; return; }
  if (user.uid !== ADMIN_UID) {
    $("nopeWho").textContent = user.email || "that";
    $("nope").hidden = false;
    return;
  }

  const me = $("meBtn");
  me.textContent = "";
  me.title = "signed in as " + (user.email || "you") + ", click to sign out";
  if (user.photoURL) {
    const img = el("img");
    img.src = user.photoURL;
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.onerror = () => { me.textContent = (user.displayName || user.email || "?")[0].toUpperCase(); };
    me.appendChild(img);
  } else {
    me.textContent = (user.displayName || user.email || "?")[0].toUpperCase();
  }

  $("main").hidden = false;
  route();
  watchLinks();
  watchHits();
});

function stop() {
  if (unsubLinks) { unsubLinks(); unsubLinks = null; }
  if (unsubHits) { unsubHits(); unsubHits = null; }
  hitsSince = -1;
  linksReady = hitsReady = false;
}

// ----- data -----

function toLink(d) {
  const x = d.data({ serverTimestamps: "estimate" });
  return {
    code: d.id,
    url: x.url || "",
    clicks: x.clicks || 0,
    created: tsMs(x.created),
    lastHit: tsMs(x.lastHit),
    note: x.note || "",
    expires: tsMs(x.expires),
    disabled: !!x.disabled,
    raw: d.data()
  };
}

function watchLinks() {
  const q = query(collection(db, "links"), orderBy("created", "desc"));
  unsubLinks = onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
    setLive(!snap.metadata.fromCache);
    // an empty cache on first load isnt "no links", its "havent heard from the server yet"
    if (!linksReady && snap.empty && snap.metadata.fromCache && navigator.onLine) return;
    const changes = snap.docChanges();
    if (!changes.length && linksReady) return;
    for (const c of changes) {
      if (c.type === "removed") { state.links.delete(c.doc.id); continue; }
      const next = toLink(c.doc);
      const prev = state.links.get(next.code);
      state.links.set(next.code, next);
      // someone just clicked it
      if (prev && linksReady && next.clicks > prev.clicks) bumped(next.code);
    }
    linksReady = true;
    paint();
  }, (err) => toast("couldnt load links: " + err.message, { bad: true }));
}

// pull hits since some point and keep listening. we always need at least two
// weeks (sparklines) and enough to compare the chosen range to the one before it
function watchHits() {
  const need = S.needSince(state.range);
  const since = need === 0 ? 0 : Math.min(need, startOfDay() - 14 * DAY);
  // already have everything we need?
  if (unsubHits && (hitsSince === 0 || (since !== 0 && since >= hitsSince))) return;
  if (unsubHits) unsubHits();
  hitsSince = since;
  hitsReady = false;
  const ref = collection(db, "hits");
  const q = since ? query(ref, where("ts", ">=", Timestamp.fromMillis(since))) : ref;
  unsubHits = onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
    if (!hitsReady && snap.empty && snap.metadata.fromCache && navigator.onLine) return;
    if (hitsReady && !snap.docChanges().length) return;
    const rows = [];
    const byCode = new Map();
    let bots = 0, first = 0;
    snap.forEach((d) => {
      const r = d.data();
      r.t = tsMs(r.ts);
      if (!r.t) return;
      if (r.bot === true) { bots++; return; }
      rows.push(r);
      if (!byCode.has(r.code)) byCode.set(r.code, []);
      byCode.get(r.code).push(r);
      if (!first || r.t < first) first = r.t;
    });
    Object.assign(state, { hits: rows, byCode, bots, first });
    hitsReady = true;
    paint();
  }, (err) => toast("couldnt load clicks: " + err.message, { bad: true }));
}

function startOfDay() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

// batch up re-renders into one frame
let painting = false;
function paint() {
  if (painting) return;
  painting = true;
  requestAnimationFrame(() => {
    painting = false;
    renderList();
    if (state.view === "stats") renderStatsView();
    for (const code of state.open) renderDetailStats(code);
  });
}

function setLive(on) {
  const l = $("live");
  l.classList.toggle("on", on && navigator.onLine);
  l.querySelector("span").textContent = on && navigator.onLine ? "live" : "offline";
  l.title = on && navigator.onLine ? "live, updates as clicks come in" : "offline, showing cached data";
}
addEventListener("offline", () => setLive(false));
addEventListener("online", () => setLive(true));

// flash the row + keep a count in the tab title if youre looking elsewhere
function bumped(code) {
  const li = rows.get(code);
  if (li) {
    li.classList.remove("bump");
    void li.offsetWidth;
    li.classList.add("bump");
  }
  if (document.hidden) {
    unseen++;
    document.title = "(" + unseen + ") liinkr";
  }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && unseen) { unseen = 0; document.title = "liinkr"; }
});

// ----- urls + slugs -----

// accepts "example.com/thing" too and adds the https. refuses anything thats
// not http(s), so no javascript: links sneaking into the redirect
function normalizeUrl(s) {
  s = (s || "").trim();
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) {
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) return "";
    s = "https://" + s.replace(/^\/+/, "");
  }
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    if (!u.hostname.includes(".") && u.hostname !== "localhost") return "";
    return u.href;
  } catch (e) {
    return "";
  }
}

const cleanSlug = (s) => (s || "").toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-_]/g, "").slice(0, 64);

// random 6 char code, no lookalike chars (0/o, 1/l/i)
function randomCode(len = 6) {
  const chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const buf = crypto.getRandomValues(new Uint8Array(len));
  let out = "";
  for (const b of buf) out += chars[b % chars.length];
  return out;
}

function prettyUrl(u) {
  try {
    const x = new URL(u);
    return (x.host.replace(/^www\./, "") + x.pathname.replace(/\/$/, "") + x.search + x.hash);
  } catch (e) {
    return u;
  }
}
function hostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; }
}

const dateInput = (ms) => {
  if (!ms) return "";
  const d = new Date(ms);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
};
// expiry date means "through the end of that day"
const fromDateInput = (v) => {
  if (!v) return null;
  const [y, m, d] = v.split("-").map(Number);
  return new Date(y, m - 1, d, 23, 59, 59);
};

// ----- making links -----

const urlIn = $("url"), slugIn = $("slug"), noteIn = $("note"), expIn = $("expires");
$("host").textContent = SHORT_HOST + "/";
expIn.min = dateInput(Date.now());

slugIn.addEventListener("input", () => {
  const clean = cleanSlug(slugIn.value);
  if (slugIn.value !== clean) slugIn.value = clean;
  slugState();
});
function slugState() {
  const s = cleanSlug(slugIn.value);
  const st = $("slugState");
  st.className = "slug-state";
  st.textContent = "";
  if (!slugIn.value.trim()) { st.textContent = "blank = random"; return; }
  if (!s) { st.textContent = "letters, numbers, - and _ only"; st.classList.add("bad"); return; }
  if (s.startsWith("__")) { st.textContent = "cant start with __"; st.classList.add("bad"); return; }
  if (state.links.has(s)) { st.textContent = "taken"; st.classList.add("bad"); return; }
  st.innerHTML = icon("check");
  st.appendChild(document.createTextNode("free"));
  st.classList.add("ok");
}
slugState();

// heads up if you already shortened this exact url
urlIn.addEventListener("input", () => {
  const u = normalizeUrl(urlIn.value);
  const dupe = $("dupe");
  const hit = u && [...state.links.values()].find((l) => l.url === u);
  dupe.hidden = !hit;
  if (!hit) return;
  dupe.textContent = "you already shortened this as ";
  const b = el("button", "linkish code", "/" + hit.code);
  b.type = "button";
  b.onclick = () => copy(SHORT + "/" + hit.code);
  dupe.append(b, document.createTextNode(" (click to copy)"));
});

$("newLink").addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = normalizeUrl(urlIn.value);
  if (!url) { toast("that doesnt look like a web url", { bad: true }); urlIn.focus(); return; }

  const wanted = slugIn.value.trim();
  let code = cleanSlug(wanted).replace(/^-+|-+$/g, "");
  if (wanted && (!code || code.startsWith("__"))) { toast("cant use that slug", { bad: true }); slugIn.focus(); return; }
  if (code && state.links.has(code)) { toast("/" + code + " is already taken", { bad: true }); slugIn.focus(); return; }

  const data = { url, clicks: 0, created: serverTimestamp() };
  const note = noteIn.value.trim();
  if (note) data.note = note;
  const exp = fromDateInput(expIn.value);
  if (exp) data.expires = Timestamp.fromDate(exp);

  const btn = $("makeBtn");
  btn.disabled = true;
  try {
    // transaction so two tabs (or a random collision) can never overwrite a link
    for (let tries = 0; ; tries++) {
      let c = code;
      if (!wanted) {
        do { c = randomCode(tries > 3 ? 7 : 6); } while (state.links.has(c));
      }
      const ref = doc(db, "links", c);
      const ok = await runTransaction(db, async (tx) => {
        if ((await tx.get(ref)).exists()) return false;
        tx.set(ref, data);
        return true;
      });
      if (ok) { code = c; break; }
      if (wanted) throw new Error("/" + c + " is already taken");
      if (tries > 6) throw new Error("couldnt find a free code, weird. try again");
    }
  } catch (err) {
    toast(err.message, { bad: true });
    btn.disabled = false;
    return;
  }
  btn.disabled = false;

  urlIn.value = slugIn.value = noteIn.value = expIn.value = "";
  $("dupe").hidden = true;
  slugState();
  showMade(code, url);
  const copied = await copy(SHORT + "/" + code, null, true);
  toast("made " + SHORT_HOST + "/" + code + (copied ? ", copied it" : ""));
});

function showMade(code, url) {
  const box = $("made");
  box.textContent = "";
  const full = SHORT + "/" + code;
  const left = el("div", "made-txt");
  const a = el("a", "made-link", SHORT_HOST + "/" + code);
  a.href = full;
  a.target = "_blank";
  a.rel = "noopener";
  left.append(a, el("span", "muted", "→ " + prettyUrl(url)));
  const acts = el("div", "acts");
  acts.append(
    iconBtn("copy", "copy", () => copy(full)),
    iconBtn("qr", "qr code", () => showQr(code)),
    iconBtn("x", "dismiss", () => { box.hidden = true; })
  );
  box.append(left, acts);
  box.hidden = false;
}

// paste a url anywhere on the page (not in an input) to start a link
document.addEventListener("paste", (e) => {
  if ($("main").hidden || typing()) return;
  const text = (e.clipboardData.getData("text") || "").trim();
  if (!text || /\s/.test(text) || !normalizeUrl(text)) return;
  e.preventDefault();
  go("links");
  urlIn.value = text;
  urlIn.dispatchEvent(new Event("input"));
  slugIn.focus();
  toast("pasted. add a slug or just hit enter");
});

// ----- the list -----

const rows = new Map(); // code -> <li>
const linksEl = $("links");

$("search").addEventListener("input", (e) => { state.search = e.target.value.trim().toLowerCase(); renderList(); });
$("sort").value = state.sort;
$("sort").addEventListener("change", (e) => { state.sort = e.target.value; store("sort", state.sort); renderList(); });

function recent(code) {
  return S.dailyCounts(state.byCode.get(code) || [], 14);
}

function renderList() {
  if (!linksReady) return;
  let list = [...state.links.values()];
  const total = list.length;
  if (state.search) {
    list = list.filter((l) => (l.code + " " + l.url + " " + l.note).toLowerCase().includes(state.search));
  }
  const spark = new Map(list.map((l) => [l.code, recent(l.code)]));
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const sorters = {
    new: (a, b) => b.created - a.created,
    clicks: (a, b) => b.clicks - a.clicks || b.created - a.created,
    trending: (a, b) => sum(spark.get(b.code)) - sum(spark.get(a.code)) || b.clicks - a.clicks,
    recent: (a, b) => b.lastHit - a.lastHit || b.created - a.created,
    az: (a, b) => a.code.localeCompare(b.code)
  };
  list.sort(sorters[state.sort] || sorters.new);

  // drop rows for links that got deleted
  for (const [code, li] of rows) {
    if (!state.links.has(code)) { li.remove(); rows.delete(code); state.open.delete(code); }
  }

  // reuse rows + only move them if theyre out of place, so an open edit form
  // doesnt lose focus every time a click comes in
  const keep = new Set();
  list.forEach((l, i) => {
    let li = rows.get(l.code);
    if (!li) { li = makeRow(l.code); rows.set(l.code, li); }
    fillRow(li, l, spark.get(l.code));
    keep.add(li);
    const at = linksEl.children[i];
    if (at !== li) linksEl.insertBefore(li, at || null);
  });
  [...linksEl.children].forEach((li) => { if (!keep.has(li)) li.remove(); });

  const totalClicks = [...state.links.values()].reduce((a, l) => a + l.clicks, 0);
  $("count").textContent = state.search
    ? list.length + " of " + total + " links"
    : total + (total === 1 ? " link, " : " links, ") + S.fmt(totalClicks) + " clicks all time";

  const empty = $("empty");
  empty.hidden = list.length > 0;
  empty.textContent = total ? "nothing matches “" + state.search + "”" : "no links yet. paste a url up top to make your first one.";
}

function makeRow(code) {
  const li = el("li", "link");
  li.dataset.code = code;
  const row = el("div", "row");
  const main = el("button", "row-main");
  main.type = "button";
  main.setAttribute("aria-expanded", "false");
  main.onclick = () => toggleDetail(code);

  const fav = el("span", "fav");
  const img = el("img");
  img.alt = "";
  img.loading = "lazy";
  img.width = img.height = 20;
  img.onerror = () => { img.hidden = true; fav.dataset.letter = (fav.dataset.host || "?")[0]; };
  fav.appendChild(img);

  const info = el("span", "info");
  const line1 = el("span", "line1");
  const codeEl = el("span", "code");
  const badges = el("span", "badges");
  line1.append(codeEl, badges);
  const dest = el("span", "dest");
  const note = el("span", "note");
  info.append(line1, dest, note);

  const sparkWrap = el("span", "spark-wrap");
  const num = el("span", "num");
  const n = el("b");
  const last = el("em");
  num.append(n, last);

  main.append(fav, info, sparkWrap, num);

  const acts = el("div", "acts");
  acts.append(
    iconBtn("copy", "copy short link", () => copy(SHORT + "/" + code, SHORT_HOST + "/" + code)),
    iconBtn("qr", "qr code", () => showQr(code))
  );
  row.append(main, acts);

  const detail = el("div", "detail");
  detail.hidden = true;
  li.append(row, detail);
  li._r = { main, fav, img, codeEl, badges, dest, note, sparkWrap, n, last, detail, sparkKey: "" };
  return li;
}

function fillRow(li, l, spark) {
  const r = li._r;
  const host = hostOf(l.url);
  if (r.fav.dataset.host !== host) {
    r.fav.dataset.host = host;
    r.img.hidden = false;
    delete r.fav.dataset.letter;
    r.img.src = host ? "https://www.google.com/s2/favicons?sz=64&domain=" + encodeURIComponent(host) : "";
  }
  r.codeEl.textContent = "/" + l.code;
  r.dest.textContent = prettyUrl(l.url);
  r.dest.title = l.url;
  r.note.textContent = l.note;
  r.note.hidden = !l.note;

  r.badges.textContent = "";
  const expired = l.expires && l.expires < Date.now();
  if (l.disabled) r.badges.appendChild(el("span", "badge warn", "paused"));
  else if (expired) r.badges.appendChild(el("span", "badge warn", "expired"));
  else if (l.expires) r.badges.appendChild(el("span", "badge", "until " + S.shortDate(l.expires)));
  li.classList.toggle("dead", !!(l.disabled || expired));

  r.n.textContent = S.compact(l.clicks);
  r.last.textContent = l.lastHit ? S.relTime(l.lastHit) : "no clicks";
  r.last.title = l.lastHit ? "last click " + new Date(l.lastHit).toLocaleString() : "";

  // only redraw the sparkline when the numbers actually changed
  const key = (hitsReady ? "y" : "n") + spark.join(",");
  if (key !== r.sparkKey) {
    r.sparkKey = key;
    r.sparkWrap.textContent = "";
    const sum = spark.reduce((a, b) => a + b, 0);
    if (hitsReady) {
      r.sparkWrap.appendChild(S.sparkline(spark));
      r.sparkWrap.title = sum + " clicks in the last 14 days";
    }
  }
}

// ----- detail panel (edit + stats for one link) -----

function toggleDetail(code, force) {
  const li = rows.get(code);
  if (!li) return;
  const open = force != null ? force : !state.open.has(code);
  if (open) state.open.add(code); else state.open.delete(code);
  li.classList.toggle("open", open);
  li._r.main.setAttribute("aria-expanded", String(open));
  li._r.detail.hidden = !open;
  if (open) buildDetail(code);
  else li._r.detail.textContent = "";
}

function buildDetail(code) {
  const l = state.links.get(code);
  const li = rows.get(code);
  if (!l || !li) return;
  const box = li._r.detail;
  box.textContent = "";

  const top = el("div", "detail-top");
  const form = el("form", "edit");
  form.autocomplete = "off";
  const field = (label, input) => {
    const f = el("label", "field stacked");
    f.append(el("span", "field-label", label), input);
    return f;
  };
  const uIn = el("input");
  uIn.type = "text";
  uIn.inputMode = "url";
  uIn.value = l.url;
  uIn.spellcheck = false;
  const nIn = el("input");
  nIn.value = l.note;
  nIn.maxLength = 140;
  nIn.placeholder = "note to self";
  const eIn = el("input");
  eIn.type = "date";
  eIn.value = dateInput(l.expires);
  const pause = el("label", "switch");
  const pIn = el("input");
  pIn.type = "checkbox";
  pIn.checked = l.disabled;
  pause.append(pIn, el("span", "switch-ui"), el("span", null, "paused"));
  pause.title = "paused links send people to the fallback page instead";

  const two = el("div", "edit-two");
  two.append(field("expires", eIn), pause);
  form.append(field("goes to", uIn), field("note", nIn), two);

  const bar = el("div", "edit-bar");
  const save = el("button", "btn primary", "save");
  save.type = "submit";
  const del = el("button", "btn danger", "delete");
  del.type = "button";
  del.onclick = () => removeLink(code);
  const meta = el("span", "muted small");
  meta.textContent = "made " + (l.created ? new Date(l.created).toLocaleDateString() : "just now");
  bar.append(save, del, meta);
  form.appendChild(bar);

  form.onsubmit = async (e) => {
    e.preventDefault();
    const url = normalizeUrl(uIn.value);
    if (!url) { toast("that doesnt look like a web url", { bad: true }); uIn.focus(); return; }
    const exp = fromDateInput(eIn.value);
    const note = nIn.value.trim();
    save.disabled = true;
    try {
      await updateDoc(doc(db, "links", code), {
        url,
        note: note || deleteField(),
        expires: exp ? Timestamp.fromDate(exp) : deleteField(),
        disabled: pIn.checked ? true : deleteField(),
        updated: serverTimestamp()
      });
      toast("saved /" + code);
    } catch (err) {
      toast("couldnt save: " + err.message, { bad: true });
    }
    save.disabled = false;
  };

  const side = el("div", "detail-side");
  const qrBtn = el("button", "qr-thumb");
  qrBtn.type = "button";
  qrBtn.title = "bigger qr + download";
  qrBtn.innerHTML = qrSvg(SHORT + "/" + code, { border: 2 });
  qrBtn.onclick = () => showQr(code);
  const open = el("a", "btn ghost small", "open link");
  open.href = SHORT + "/" + code;
  open.target = "_blank";
  open.rel = "noopener";
  side.append(qrBtn, open);

  top.append(form, side);
  box.appendChild(top);

  const st = el("div", "detail-stats");
  st.appendChild(rangePicker());
  st.appendChild(el("div", "stats-body"));
  box.appendChild(st);
  renderDetailStats(code);
}

function renderDetailStats(code) {
  const li = rows.get(code);
  const l = state.links.get(code);
  if (!li || !l || !state.open.has(code)) return;
  const body = li._r.detail.querySelector(".stats-body");
  if (!body) return;
  syncRangePickers();
  body.classList.toggle("loading", !hitsReady);
  if (!hitsReady) { if (!body.firstChild) body.textContent = "loading clicks…"; return; }
  S.renderStats(body, {
    rows: state.byCode.get(code) || [],
    range: state.range,
    first: l.created || state.first,
    scoped: l
  });
}

function removeLink(code) {
  const l = state.links.get(code);
  if (!l) return;
  const saved = l.raw;
  deleteDoc(doc(db, "links", code))
    .then(() => {
      toast("deleted /" + code, {
        action: "undo",
        ms: 8000,
        onAction: () => setDoc(doc(db, "links", code), saved)
          .then(() => toast("brought back /" + code))
          .catch((e) => toast("couldnt restore: " + e.message, { bad: true }))
      });
    })
    .catch((e) => toast("couldnt delete: " + e.message, { bad: true }));
}

// ----- qr -----

let qrCode = "";
function showQr(code) {
  qrCode = code;
  const full = SHORT + "/" + code;
  $("qrBox").innerHTML = qrSvg(full, { border: 3 });
  $("qrUrl").textContent = SHORT_HOST + "/" + code;
  $("qrDialog").showModal();
}
$("qrPng").onclick = async () => S.download("liinkr-" + qrCode + ".png", await qrPng(SHORT + "/" + qrCode));
$("qrSvg").onclick = () => S.download("liinkr-" + qrCode + ".svg", qrSvg(SHORT + "/" + qrCode), "image/svg+xml");
$("qrDialog").addEventListener("click", (e) => { if (e.target === $("qrDialog")) $("qrDialog").close(); });

// ----- stats view -----

function rangePicker() {
  const wrap = el("div", "seg range-picker");
  wrap.setAttribute("role", "group");
  wrap.setAttribute("aria-label", "time range");
  for (const k in S.RANGES) {
    const b = el("button", null, S.RANGES[k].short);
    b.type = "button";
    b.dataset.range = k;
    b.title = S.RANGES[k].label;
    b.onclick = () => setRange(k);
    wrap.appendChild(b);
  }
  return wrap;
}

function syncRangePickers() {
  document.querySelectorAll(".range-picker button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.range === state.range));
  });
}

function setRange(k) {
  state.range = k;
  store("range", k);
  syncRangePickers();
  watchHits();
  paint();
}

function addFilter(dim, value) {
  state.filters = state.filters.filter((f) => f.dim !== dim).concat({ dim, value });
  renderStatsView();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function openLink(code) {
  go("links");
  if (!rows.has(code)) { toast("/" + code + " was deleted", { bad: true }); return; }
  state.search = "";
  $("search").value = "";
  renderList();
  toggleDetail(code, true);
  rows.get(code).scrollIntoView({ behavior: "smooth", block: "start" });
}

let lastShown = [];
function renderStatsView() {
  const tools = $("statsTools");
  if (!tools.firstChild) {
    tools.append(rangePicker(), el("div", "chips"));
    const exp = el("button", "btn ghost small");
    exp.type = "button";
    exp.innerHTML = icon("down");
    exp.appendChild(document.createTextNode(" csv"));
    exp.title = "download these clicks as a csv";
    exp.onclick = () => S.exportCsv("liinkr-clicks-" + state.range + ".csv", lastShown);
    const expL = el("button", "btn ghost small", "links csv");
    expL.type = "button";
    expL.title = "download all your links as a csv";
    expL.onclick = exportLinks;
    const right = el("div", "tools-right");
    right.append(exp, expL);
    tools.appendChild(right);
  }
  syncRangePickers();

  const chips = tools.querySelector(".chips");
  chips.textContent = "";
  for (const f of state.filters) {
    const c = el("button", "chip");
    c.type = "button";
    c.title = "remove filter";
    c.append(el("span", "muted", S.DIMS[f.dim].one), el("b", null, f.value));
    c.insertAdjacentHTML("beforeend", icon("x"));
    c.onclick = () => { state.filters = state.filters.filter((x) => x !== f); renderStatsView(); };
    chips.appendChild(c);
  }

  const body = $("statsBody");
  // while older clicks load, keep the old charts up (dimmed) instead of blanking
  body.classList.toggle("loading", !hitsReady);
  if (!hitsReady) { if (!body.firstChild) body.textContent = "loading clicks…"; return; }
  lastShown = S.renderStats(body, {
    rows: state.hits,
    range: state.range,
    first: state.first,
    filters: state.filters,
    onFilter: addFilter,
    onOpenLink: openLink
  });

  const since = hitsSince ? "since " + S.shortDate(hitsSince) : "all time";
  $("statsFoot").textContent = S.fmt(state.hits.length) + " clicks loaded (" + since + ")" +
    (state.bots ? ", " + S.fmt(state.bots) + " bot hits hidden" : "") +
    ". cities come from the visitors timezone, no ip lookups.";
}

function exportLinks() {
  const esc = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = ["code,short,url,clicks,created,last_click,note,expires,paused"];
  for (const l of state.links.values()) {
    const iso = (ms) => (ms ? new Date(ms).toISOString() : "");
    lines.push([l.code, SHORT + "/" + l.code, l.url, l.clicks, iso(l.created), iso(l.lastHit), l.note, iso(l.expires), l.disabled]
      .map(esc).join(","));
  }
  S.download("liinkr-links.csv", lines.join("\n"), "text/csv");
}

// ----- views + keys -----

function go(view) {
  if (location.hash !== "#" + view) history.replaceState(null, "", "#" + view);
  route();
}

function route() {
  state.view = location.hash === "#stats" ? "stats" : "links";
  $("view-links").hidden = state.view !== "links";
  $("view-stats").hidden = state.view !== "stats";
  document.querySelectorAll(".tabs a").forEach((a) => {
    if (a.dataset.view === state.view) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  S.hideTip();
  if (state.view === "stats" && linksReady) renderStatsView();
}
addEventListener("hashchange", route);

function typing() {
  const a = document.activeElement;
  return a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable);
}

document.addEventListener("keydown", (e) => {
  if ($("main").hidden || e.metaKey || e.ctrlKey || e.altKey) return;
  if ($("qrDialog").open) return;
  if (e.key === "Escape") {
    if (typing()) { document.activeElement.blur(); return; }
    if (state.filters.length && state.view === "stats") { state.filters = []; renderStatsView(); return; }
    [...state.open].forEach((c) => toggleDetail(c, false));
    return;
  }
  if (typing()) return;
  if (e.key === "/") { e.preventDefault(); go("links"); $("search").focus(); }
  else if (e.key === "n") { e.preventDefault(); go("links"); urlIn.focus(); }
  else if (e.key === "s") go("stats");
  else if (e.key === "l") go("links");
});

// ----- theme -----

function themeIcon() {
  const dark = document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;
  const b = $("themeBtn");
  b.innerHTML = icon(dark ? "sun" : "moon");
  b.title = dark ? "light mode" : "dark mode";
  return dark;
}
$("themeBtn").onclick = () => {
  const next = themeIcon() ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  store("theme", next);
  themeIcon();
};
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", themeIcon);
themeIcon();

// ----- housekeeping -----

// redraw charts when the window changes size
let resizeT;
addEventListener("resize", () => {
  clearTimeout(resizeT);
  resizeT = setTimeout(() => {
    if (state.view === "stats") S.redrawCharts($("statsBody"));
    for (const code of state.open) {
      const b = rows.get(code)?._r.detail.querySelector(".stats-body");
      if (b) S.redrawCharts(b);
    }
  }, 120);
});

// keep the "5m ago" bits fresh
setInterval(() => { if (!document.hidden && linksReady) renderList(); }, 60000);
