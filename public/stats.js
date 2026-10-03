// all the click-stats stuff: turning raw hit docs into numbers, and drawing the
// little svg charts. no chart library, its all just svg elements.

const DAY = 86400000;
const HOUR = 3600000;

// ----- small helpers -----

export const fmt = (n) => Number(n || 0).toLocaleString();

export function compact(n) {
  if (n < 10000) return fmt(n);
  return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

export function relTime(ms) {
  if (!ms) return "never";
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return Math.round(s / 60) + "m ago";
  if (s < 86400) return Math.round(s / 3600) + "h ago";
  if (s < 86400 * 7) return Math.round(s / 86400) + "d ago";
  return shortDate(ms);
}

export function shortDate(ms) {
  const d = new Date(ms);
  const opts = { month: "short", day: "numeric" };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString(undefined, opts);
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

const SVGNS = "http://www.w3.org/2000/svg";
function svg(tag, attrs) {
  const e = document.createElementNS(SVGNS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}

// ----- making sense of a hit -----

// rough user-agent sniffing. not perfect but good enough to eyeball traffic.
// in-app browsers go first since they also claim to be safari/chrome
export function browserOf(ua) {
  if (!ua) return "unknown";
  if (/FBAN|FBAV|FB_IAB/.test(ua)) return "Facebook app";
  if (/Instagram/.test(ua)) return "Instagram app";
  if (/LinkedInApp/.test(ua)) return "LinkedIn app";
  if (/Snapchat/.test(ua)) return "Snapchat app";
  if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) return "TikTok app";
  if (/Twitter/.test(ua)) return "X app";
  if (/Discord/.test(ua)) return "Discord";
  if (/GSA\//.test(ua)) return "Google app";
  if (/SamsungBrowser/.test(ua)) return "Samsung Internet";
  if (/Edg(A|iOS)?\//.test(ua)) return "Edge";
  if (/OPR\/|Opera|OPT\//.test(ua)) return "Opera";
  if (/DuckDuckGo/.test(ua)) return "DuckDuckGo";
  if (/Firefox\/|FxiOS/.test(ua)) return "Firefox";
  if (/CriOS|Chrome\//.test(ua)) return "Chrome";
  if (/Safari\//.test(ua)) return "Safari";
  if (/iPhone|iPad/.test(ua)) return "iOS webview";
  return "other";
}

export function osOf(ua) {
  if (!ua) return "unknown";
  if (/iPhone|iPod/.test(ua)) return "iOS";
  if (/iPad/.test(ua)) return "iPadOS";
  if (/Android/.test(ua)) return "Android";
  if (/CrOS/.test(ua)) return "ChromeOS";
  if (/Mac OS X|Macintosh/.test(ua)) return "macOS";
  if (/Windows/.test(ua)) return "Windows";
  if (/Linux/.test(ua)) return "Linux";
  return "other";
}

// device bucket, prefer what the redirect page recorded and fall back to ua
// sniffing for older hits that predate the field
export function deviceOf(r) {
  if (r.dev) return r.dev;
  const ua = r.ua || "";
  if (/iPad|Tablet/.test(ua)) return "tablet";
  if (/Mobi|iPhone|Android/.test(ua)) return "mobile";
  return "desktop";
}

// a bunch of sites bounce clicks through their own redirectors, fold those back
const SOURCE_ALIAS = {
  "t.co": "x.com", "twitter.com": "x.com", "mobile.twitter.com": "x.com",
  "l.facebook.com": "facebook.com", "lm.facebook.com": "facebook.com",
  "l.instagram.com": "instagram.com",
  "lnkd.in": "linkedin.com",
  "out.reddit.com": "reddit.com", "old.reddit.com": "reddit.com",
  "mail.google.com": "gmail", "com.google.android.gm": "gmail",
  "com.google.android.googlequicksearchbox": "google",
  "news.ycombinator.com": "hacker news",
  "com.slack": "slack", "app.slack.com": "slack"
};

export function sourceOf(ref) {
  if (!ref) return "direct";
  let host;
  try { host = new URL(ref).hostname.toLowerCase(); } catch (e) { return "other"; }
  host = host.replace(/^(www|m)\./, "");
  if (SOURCE_ALIAS[host]) return SOURCE_ALIAS[host];
  if (/^google\.[a-z.]+$/.test(host)) return "google";
  return host || "other";
}

// the timezone is the only location signal we keep (no geo-ip, its free and
// private). the city part of "America/New_York" is a surprisingly decent proxy
export function cityOf(tz) {
  if (!tz || !tz.includes("/")) return "unknown";
  return tz.split("/").pop().replace(/_/g, " ");
}

export function regionOf(tz) {
  if (!tz) return "unknown";
  const head = tz.split("/")[0];
  const map = {
    America: "Americas", Europe: "Europe", Asia: "Asia", Africa: "Africa",
    Australia: "Oceania", Pacific: "Oceania", Atlantic: "Atlantic",
    Indian: "Indian Ocean", Antarctica: "Antarctica"
  };
  return map[head] || "unknown";
}

let langNames;
export function langOf(l) {
  if (!l) return "unknown";
  const base = l.split("-")[0].toLowerCase();
  try {
    langNames = langNames || new Intl.DisplayNames(["en"], { type: "language" });
    return langNames.of(base) || base;
  } catch (e) {
    return base;
  }
}

// ?s=ig / ?utm_source=newsletter on the short link itself. lets one link get
// split by where it was posted without making separate links
export function tagOf(qs) {
  if (!qs) return "";
  try {
    const p = new URLSearchParams(qs);
    return (p.get("utm_source") || p.get("s") || p.get("src") || p.get("ref") || "").toLowerCase();
  } catch (e) {
    return "";
  }
}

// every way you can slice the stats. key() pulls the value off a hit
export const DIMS = {
  link:    { label: "links",      one: "link",     key: (r) => "/" + r.code },
  source:  { label: "sources",    one: "source",   key: (r) => sourceOf(r.ref) },
  tag:     { label: "tags (?s=)", one: "tag",      key: (r) => tagOf(r.qs) },
  city:    { label: "cities",     one: "city",     key: (r) => cityOf(r.tz) },
  region:  { label: "regions",    one: "region",   key: (r) => regionOf(r.tz) },
  device:  { label: "devices",    one: "device",   key: (r) => deviceOf(r) },
  browser: { label: "browsers",   one: "browser",  key: (r) => browserOf(r.ua) },
  os:      { label: "os",         one: "os",       key: (r) => osOf(r.ua) },
  lang:    { label: "languages",  one: "language", key: (r) => langOf(r.lang) }
};

// ----- time ranges -----

export const RANGES = {
  "24h": { label: "24 hours", short: "24h" },
  "7d":  { label: "7 days",   short: "7d",  days: 7 },
  "30d": { label: "30 days",  short: "30d", days: 30 },
  "90d": { label: "90 days",  short: "90d", days: 90 },
  "all": { label: "all time", short: "all" }
};

function startOfDay(ms) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

// n calendar days before a midnight (not n*24h, dst would knock that off by an hour)
function daysBefore(ms, n) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n).getTime();
}

// works out the window + bucket size for a range. "first" is the oldest hit we
// know about, only matters for all-time.
export function bounds(key, first) {
  const now = Date.now();
  if (key === "24h") {
    const end = Math.floor(now / HOUR) * HOUR + HOUR;
    return { start: end - 24 * HOUR, end, step: HOUR, unit: "hour" };
  }
  const end = daysBefore(startOfDay(now), -1);
  if (key === "all") {
    const start = startOfDay(first || now);
    const days = Math.max(1, Math.round((end - start) / DAY));
    if (days <= 120) return { start, end, step: DAY, unit: "day" };
    // past ~4 months daily bars get silly thin, so go weekly
    const weeks = Math.ceil(days / 7);
    return { start: daysBefore(end, weeks * 7), end, step: 7 * DAY, unit: "week" };
  }
  return { start: daysBefore(end, RANGES[key].days), end, step: DAY, unit: "day" };
}

// how far back we need hits for a range (twice the window so we can compare
// against the period before it). 0 = everything
export function needSince(key) {
  if (key === "all") return 0;
  const b = bounds(key);
  return b.start - (b.end - b.start);
}

// buckets with daylight savings in mind. day steps are counted in calendar
// days, not 24h chunks, so a dst switch doesnt shove hits into the wrong bar
function bucketIndex(t, b) {
  if (b.unit === "hour") return Math.floor((t - b.start) / HOUR);
  const days = Math.round((startOfDay(t) - b.start) / DAY);
  return b.unit === "week" ? Math.floor(days / 7) : days;
}

function bucketStart(i, b) {
  if (b.unit === "hour") return b.start + i * HOUR;
  const d = new Date(b.start);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + i * (b.unit === "week" ? 7 : 1)).getTime();
}

function series(rows, b) {
  const n = Math.max(1, b.unit === "hour" ? Math.round((b.end - b.start) / HOUR) : bucketIndex(b.end - 1, b) + 1);
  const clicks = new Array(n).fill(0);
  const people = Array.from({ length: n }, () => new Set());
  for (const r of rows) {
    if (r.t < b.start || r.t >= b.end) continue;
    const i = bucketIndex(r.t, b);
    if (i < 0 || i >= n) continue;
    clicks[i]++;
    if (r.vid) people[i].add(r.vid);
  }
  return clicks.map((c, i) => ({ t: bucketStart(i, b), clicks: c, people: people[i].size }));
}

// last N days of clicks for one link, for the sparkline in the list
export function dailyCounts(rows, days) {
  const end = daysBefore(startOfDay(Date.now()), -1);
  const b = { start: daysBefore(end, days), end, step: DAY, unit: "day" };
  return series(rows, b).map((s) => s.clicks);
}

export function tally(rows, keyFn) {
  const m = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (!k) continue;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function distinct(rows, key) {
  const s = new Set();
  for (const r of rows) if (r[key]) s.add(r[key]);
  return s.size;
}

// ----- tooltip -----
// one floating tooltip shared by every chart

let tipEl;
function tip(e, title, lines) {
  if (!tipEl) {
    tipEl = el("div", "tip");
    tipEl.setAttribute("role", "tooltip");
    document.body.appendChild(tipEl);
  }
  tipEl.textContent = "";
  for (const [val, label] of lines) {
    const row = el("div", "tip-row");
    row.append(el("b", null, val), el("span", null, label));
    tipEl.appendChild(row);
  }
  tipEl.appendChild(el("div", "tip-title", title));
  tipEl.hidden = false;

  const pad = 14;
  const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
  let x, y;
  if (e.clientX != null && e.type !== "focus") {
    x = e.clientX + pad;
    y = e.clientY - h - pad;
  } else {
    const r = e.target.getBoundingClientRect();
    x = r.left + r.width / 2;
    y = r.top - h - 8;
  }
  if (x + w > innerWidth - 8) x = (e.clientX != null ? e.clientX : x) - w - pad;
  if (y < 8) y = (e.clientY != null ? e.clientY : 0) + pad;
  tipEl.style.transform = "translate(" + Math.max(8, x) + "px," + y + "px)";
}
export function hideTip() { if (tipEl) tipEl.hidden = true; }

// ----- charts -----

// pick a tidy max + step for the y axis (1, 2, 5 x 10^n)
function niceScale(max, ticks = 3) {
  if (max <= 0) return { max: 1, step: 1 };
  const raw = max / ticks;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const s = Math.max(1, step);
  return { max: Math.ceil(max / s) * s, step: s };
}

// column with a rounded top and a square bottom
function colPath(x, y, w, h) {
  if (h <= 0) return "";
  const r = Math.min(4, w / 2, h);
  return "M" + x + "," + (y + h) + "V" + (y + r) + "Q" + x + "," + y + " " + (x + r) + "," + y +
    "H" + (x + w - r) + "Q" + (x + w) + "," + y + " " + (x + w) + "," + (y + r) + "V" + (y + h) + "Z";
}

function bucketLabel(t, unit, long) {
  const d = new Date(t);
  if (unit === "hour") {
    const h = d.toLocaleTimeString(undefined, { hour: "numeric" });
    return long ? d.toLocaleDateString(undefined, { weekday: "short" }) + " " + h : h;
  }
  if (unit === "week") return (long ? "week of " : "") + shortDate(t);
  return long ? d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : shortDate(t);
}

function columnChart(data, unit, height) {
  const wrap = el("div", "chart");
  const draw = () => {
    wrap.textContent = "";
    const W = Math.max(240, wrap.clientWidth || 600);
    const H = height;
    const padL = 34, padR = 4, padT = 8, padB = 22;
    const pw = W - padL - padR, ph = H - padT - padB;
    const peak = Math.max(0, ...data.map((d) => d.clicks));
    const sc = niceScale(peak);
    const band = pw / data.length;
    const bw = Math.max(1, Math.min(24, band - 2));

    const s = svg("svg", { width: W, height: H, viewBox: "0 0 " + W + " " + H, role: "img" });
    const total = data.reduce((a, d) => a + d.clicks, 0);
    s.setAttribute("aria-label", "clicks over time, " + fmt(total) + " total, peak " + fmt(peak));

    // gridlines + y labels
    for (let v = 0; v <= sc.max; v += sc.step) {
      const y = padT + ph - (v / sc.max) * ph;
      s.appendChild(svg("line", { x1: padL, x2: W - padR, y1: y, y2: y, class: v === 0 ? "axis" : "grid" }));
      const lab = svg("text", { x: padL - 8, y: y + 4, class: "tick", "text-anchor": "end" });
      lab.textContent = compact(v);
      s.appendChild(lab);
    }

    // x labels, only a handful so they dont collide
    const every = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(pw / 70))));
    data.forEach((d, i) => {
      if (i % every !== 0 && i !== data.length - 1) return;
      if (i !== data.length - 1 && data.length - 1 - i < every * 0.6) return;
      const x = padL + band * i + band / 2;
      const lab = svg("text", { x, y: H - 5, class: "tick", "text-anchor": "middle" });
      lab.textContent = bucketLabel(d.t, unit, false);
      s.appendChild(lab);
    });

    const hover = svg("rect", { class: "hover-band", y: padT, height: ph, width: band, x: -999, rx: 3 });
    s.appendChild(hover);

    data.forEach((d, i) => {
      const h = (d.clicks / sc.max) * ph;
      const x = padL + band * i + (band - bw) / 2;
      if (d.clicks) s.appendChild(svg("path", { d: colPath(x, padT + ph - h, bw, h), class: "col" }));
    });

    // hit targets: the whole band, not just the bar
    data.forEach((d, i) => {
      const hit = svg("rect", { x: padL + band * i, y: padT, width: band, height: ph, class: "hit" });
      const show = (e) => {
        hover.setAttribute("x", padL + band * i);
        tip(e, bucketLabel(d.t, unit, true), [
          [fmt(d.clicks), d.clicks === 1 ? "click" : "clicks"],
          [fmt(d.people), d.people === 1 ? "visitor" : "visitors"]
        ]);
      };
      hit.addEventListener("pointermove", show);
      hit.addEventListener("pointerleave", () => { hover.setAttribute("x", -999); hideTip(); });
      s.appendChild(hit);
    });
    wrap.appendChild(s);
  };
  wrap._draw = draw;
  return wrap;
}

// 7 x 24 grid of when clicks happen (in the visitors own local time)
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function heatmap(rows) {
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
  let any = 0;
  for (const r of rows) {
    if (typeof r.hr === "number" && typeof r.dow === "number" && r.hr >= 0 && r.hr < 24 && r.dow >= 0 && r.dow < 7) {
      grid[r.dow][r.hr]++;
      any++;
    }
  }
  const wrap = el("div", "chart");
  if (!any) { wrap.appendChild(el("p", "none", "not enough data yet")); return wrap; }
  const peak = Math.max(...grid.flat());

  const draw = () => {
    wrap.textContent = "";
    const W = Math.max(240, wrap.clientWidth || 600);
    const padL = 34, padB = 18, gap = 2;
    const cw = (W - padL) / 24;
    const ch = Math.min(22, Math.max(12, cw));
    const H = ch * 7 + padB;
    const s = svg("svg", { width: W, height: H, viewBox: "0 0 " + W + " " + H, role: "img" });
    s.setAttribute("aria-label", "clicks by weekday and hour, visitor local time");

    DOW.forEach((d, row) => {
      const lab = svg("text", { x: padL - 8, y: row * ch + ch / 2 + 4, class: "tick", "text-anchor": "end" });
      lab.textContent = d;
      s.appendChild(lab);
    });
    [0, 6, 12, 18].forEach((h) => {
      const lab = svg("text", { x: padL + h * cw, y: H - 4, class: "tick" });
      lab.textContent = h === 0 ? "12am" : h === 12 ? "12pm" : (h % 12) + (h < 12 ? "am" : "pm");
      s.appendChild(lab);
    });

    grid.forEach((cols, row) => cols.forEach((n, h) => {
      // 5 steps of the one blue ramp, empty cells sit just off the surface
      const lvl = n ? Math.min(5, Math.ceil((n / peak) * 5)) : 0;
      const cell = svg("rect", {
        x: padL + h * cw + gap / 2, y: row * ch + gap / 2,
        width: Math.max(1, cw - gap), height: ch - gap, rx: 2, class: "heat l" + lvl
      });
      cell.addEventListener("pointermove", (e) => {
        const hh = (x) => x === 0 ? "12am" : x === 12 ? "12pm" : (x % 12) + (x < 12 ? "am" : "pm");
        tip(e, DOW[row] + " " + hh(h) + " to " + hh((h + 1) % 24), [[fmt(n), n === 1 ? "click" : "clicks"]]);
      });
      cell.addEventListener("pointerleave", hideTip);
      s.appendChild(cell);
    }));
    wrap.appendChild(s);
  };
  wrap._draw = draw;
  return wrap;
}

// tiny line for the links list. no axes, its just a shape
export function sparkline(values, w = 84, h = 24) {
  const s = svg("svg", { width: w, height: h, viewBox: "0 0 " + w + " " + h, class: "spark", "aria-hidden": "true" });
  const max = Math.max(1, ...values);
  const step = w / Math.max(1, values.length - 1);
  const pts = values.map((v, i) => [i * step, h - 3 - (v / max) * (h - 6)]);
  const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1)).join("");
  s.appendChild(svg("path", { d: line + "L" + w + "," + h + "L0," + h + "Z", class: "spark-area" }));
  s.appendChild(svg("path", { d: line, class: "spark-line" }));
  const last = pts[pts.length - 1];
  if (values[values.length - 1] > 0) s.appendChild(svg("circle", { cx: last[0] - 2, cy: last[1], r: 2.5, class: "spark-dot" }));
  return s;
}

// "top N" list with a faint bar behind each row. rows can be clicked to filter
function barList(title, pairs, total, opts = {}) {
  const box = el("div", "card bd");
  const head = el("div", "bd-head");
  head.append(el("h3", null, title), el("span", "muted", opts.unit || "clicks"));
  box.appendChild(head);
  if (!pairs.length) { box.appendChild(el("p", "none", "nothing yet")); return box; }

  const limit = opts.limit || 7;
  const max = pairs[0][1];
  const list = el("ol", "bars");
  const addRow = (label, n) => {
    const li = el("li");
    const btn = el(opts.onPick ? "button" : "div", "bar");
    if (opts.onPick) {
      btn.type = "button";
      btn.title = "filter to " + label;
      btn.onclick = () => opts.onPick(label);
    } else {
      btn.title = label;
    }
    const fill = el("span", "fill");
    fill.style.width = Math.max(2, (n / max) * 100) + "%";
    const lab = el("span", "lab", label);
    const num = el("span", "n", fmt(n));
    const pct = el("span", "pct", total ? Math.round((n / total) * 100) + "%" : "");
    btn.append(fill, lab, num, pct);
    li.appendChild(btn);
    list.appendChild(li);
  };
  pairs.slice(0, limit).forEach(([l, n]) => addRow(l, n));
  box.appendChild(list);

  if (pairs.length > limit) {
    const more = el("button", "linkish show-more", "+ " + (pairs.length - limit) + " more");
    more.type = "button";
    more.onclick = () => {
      pairs.slice(limit).forEach(([l, n]) => addRow(l, n));
      more.remove();
    };
    box.appendChild(more);
  }
  return box;
}

function kpi(label, value, delta, sub) {
  const t = el("div", "kpi");
  t.append(el("span", "kpi-label", label), el("b", "kpi-val", value));
  if (delta === "new") {
    t.appendChild(el("span", "delta up", "new"));
    if (sub) t.appendChild(el("span", "kpi-sub", sub));
  } else if (delta != null && isFinite(delta)) {
    const up = delta >= 0;
    const d = el("span", "delta " + (delta === 0 ? "flat" : up ? "up" : "down"));
    d.textContent = (up ? "+" : "−") + Math.abs(Math.round(delta)) + "%";
    t.appendChild(d);
    if (sub) t.appendChild(el("span", "kpi-sub", sub));
  } else if (sub) {
    t.appendChild(el("span", "kpi-sub", sub));
  }
  return t;
}

function pctChange(now, before) {
  if (!before) return now ? "new" : 0;
  return ((now - before) / before) * 100;
}

// latest clicks as a little feed
function feed(rows, opts) {
  const box = el("div", "card feed");
  const head = el("div", "bd-head");
  head.append(el("h3", null, opts.title || "recent clicks"), el("span", "muted", "newest first"));
  box.appendChild(head);
  const list = el("ul", "feed-list");
  const latest = rows.slice().sort((a, b) => b.t - a.t).slice(0, opts.limit || 12);
  if (!latest.length) box.appendChild(el("p", "none", "no clicks in this range"));
  for (const r of latest) {
    const li = el("li");
    if (!opts.scoped) {
      const code = el(opts.onOpenLink ? "button" : "span", "code linkish", "/" + r.code);
      if (opts.onOpenLink) { code.type = "button"; code.onclick = () => opts.onOpenLink(r.code); }
      li.appendChild(code);
    }
    const what = [sourceOf(r.ref), cityOf(r.tz), deviceOf(r) + " " + browserOf(r.ua)]
      .filter((x) => x && x !== "unknown").join(" · ");
    li.appendChild(el("span", "feed-what", what));
    const when = el("time", "muted", relTime(r.t));
    when.dateTime = new Date(r.t).toISOString();
    when.title = new Date(r.t).toLocaleString();
    li.appendChild(when);
    list.appendChild(li);
  }
  box.appendChild(list);
  return box;
}

// the whole stats layout. used for the big stats tab and (with scoped) for one link
//   rows:     every hit we have loaded (already minus bots)
//   range:    key into RANGES
//   filters:  [{dim, value}]
export function renderStats(root, o) {
  const b = bounds(o.range, o.first);
  const span = b.end - b.start;
  let rows = o.rows;
  for (const f of o.filters || []) rows = rows.filter((r) => DIMS[f.dim].key(r) === f.value);
  const cur = rows.filter((r) => r.t >= b.start && r.t < b.end);
  const prev = o.range === "all" ? [] : rows.filter((r) => r.t >= b.start - span && r.t < b.start);

  root.textContent = "";
  const days = Math.max(1, span / DAY);
  const people = distinct(cur, "vid");
  const back = cur.filter((r) => r.fresh === false).length;
  const vs = o.range === "all" ? null : "vs prev " + RANGES[o.range].short;

  const kpis = el("div", "kpis");
  kpis.append(
    kpi("clicks", fmt(cur.length), o.range === "all" ? null : pctChange(cur.length, prev.length), vs),
    kpi("visitors", fmt(people), o.range === "all" ? null : pctChange(people, distinct(prev, "vid")), vs)
  );
  if (o.scoped) {
    kpis.append(
      kpi("all-time clicks", fmt(o.scoped.clicks || 0), null, "since " + shortDate(o.scoped.created || Date.now())),
      kpi("last click", o.scoped.lastHit ? relTime(o.scoped.lastHit) : "never", null,
        o.scoped.lastHit ? new Date(o.scoped.lastHit).toLocaleDateString() : "")
    );
  } else {
    kpis.append(
      kpi(o.range === "24h" ? "per hour" : "per day",
        (o.range === "24h" ? cur.length / 24 : cur.length / days).toFixed(1), null, "average"),
      kpi("returning", cur.length ? Math.round((back / cur.length) * 100) + "%" : "-", null, "of clicks")
    );
  }
  root.appendChild(kpis);

  const charts = [];
  const timeCard = el("div", "card");
  const th = el("div", "bd-head");
  th.append(el("h3", null, "clicks over time"), el("span", "muted", b.unit === "hour" ? "per hour" : "per " + b.unit));
  timeCard.appendChild(th);
  const col = columnChart(series(cur, b), b.unit, o.scoped ? 150 : 200);
  timeCard.appendChild(col);
  charts.push(col);
  root.appendChild(timeCard);

  const heatCard = el("div", "card");
  const hh = el("div", "bd-head");
  hh.append(el("h3", null, "when people click"), el("span", "muted", "their local time"));
  heatCard.appendChild(hh);
  const hm = heatmap(cur);
  heatCard.appendChild(hm);
  charts.push(hm);
  root.appendChild(heatCard);

  const grid = el("div", "bd-grid");
  const pick = o.onFilter ? (dim) => (v) => o.onFilter(dim, v) : () => null;
  const dims = o.scoped ? ["source", "tag", "city", "device", "browser", "os"]
    : ["link", "source", "tag", "city", "region", "device", "browser", "os", "lang"];
  for (const d of dims) {
    if ((o.filters || []).some((f) => f.dim === d)) continue;
    const pairs = tally(cur, DIMS[d].key);
    if (d === "tag" && !pairs.length) continue; // only show tags if any links use them
    const box = barList(DIMS[d].label, pairs, cur.length, {
      onPick: d === "link" && o.onOpenLink ? (v) => o.onOpenLink(v.slice(1)) : pick(d)
    });
    grid.appendChild(box);
  }
  const f = feed(cur, { scoped: !!o.scoped, onOpenLink: o.onOpenLink, limit: o.scoped ? 8 : 12 });
  // feed fills the last row, full width if it would otherwise sit alone
  if (grid.children.length % 2 === 0) f.classList.add("span");
  grid.appendChild(f);
  root.appendChild(grid);

  // charts need real widths, so draw once theyre in the dom
  requestAnimationFrame(() => charts.forEach((c) => c._draw && c._draw()));
  root._charts = charts;
  return cur;
}

// redraw charts at the new width without rebuilding everything
export function redrawCharts(root) {
  (root._charts || []).forEach((c) => c._draw && c._draw());
}

// dump hits to a csv file the browser downloads. handy for digging in a sheet.
export function exportCsv(name, rows) {
  const cols = ["ts", "code", "ref", "source", "ua", "browser", "os", "dev", "lang", "tz", "vid", "fresh", "hr", "dow", "net", "dark", "qs"];
  const esc = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [cols.join(",")];
  for (const r of rows) {
    const extra = { ts: new Date(r.t).toISOString(), source: sourceOf(r.ref), browser: browserOf(r.ua), os: osOf(r.ua) };
    lines.push(cols.map((c) => esc(c in extra ? extra[c] : r[c])).join(","));
  }
  download(name, lines.join("\n"), "text/csv");
}

export function download(name, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
