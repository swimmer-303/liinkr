// fills the local firestore emulator with fake links + clicks so the stats
// pages have something to show. only ever talks to the emulator.
//
//   firebase emulators:start
//   node tools/seed.mjs
//
// then open http://localhost:5050 and hit sign in

const BASE = "http://127.0.0.1:8080/v1/projects/liinkr/databases/(default)/documents";
const NAME = "projects/liinkr/databases/(default)/documents";
// "owner" skips the security rules, emulator only
const HEADERS = { Authorization: "Bearer owner", "Content-Type": "application/json" };

const DAY = 86400000;
const now = Date.now();
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
// pick from [[value, weight], ...]
const weighted = (pairs) => {
  let r = Math.random() * pairs.reduce((a, p) => a + p[1], 0);
  for (const [v, w] of pairs) { if ((r -= w) <= 0) return v; }
  return pairs[0][0];
};
const id = () => Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12);

const links = [
  { code: "cv", url: "https://spencerhedges.com/resume.pdf", note: "resume", pop: 9, age: 200 },
  { code: "gh", url: "https://github.com/swimmer-303", pop: 7, age: 190 },
  { code: "portfolio", url: "https://spencerhedges.com/", pop: 12, age: 180 },
  { code: "meet", url: "https://calendar.app.google/somebookinglink", note: "booking page", pop: 4, age: 120 },
  { code: "talk", url: "https://docs.google.com/presentation/d/1a2b3c/edit", note: "slides from the meetup", pop: 3, age: 60, spike: 40 },
  { code: "Xk3pQa", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", pop: 2, age: 90 },
  { code: "launch", url: "https://www.producthunt.com/posts/something", pop: 6, age: 25, spike: 20 },
  { code: "newsletter", url: "https://buttondown.com/spencer", pop: 5, age: 150 },
  { code: "old-promo", url: "https://example.com/promo-2026", pop: 1, age: 170, expired: true },
  { code: "wip", url: "https://example.com/not-ready", pop: 0.4, age: 15, disabled: true },
  { code: "7hNm2c", url: "https://en.wikipedia.org/wiki/URL_shortening", pop: 1, age: 40 },
  { code: "photos", url: "https://photos.app.goo.gl/abc123", note: "trip pics", pop: 2, age: 10 }
];

const refs = [["", 30], ["https://t.co/abc", 14], ["https://www.linkedin.com/feed/", 10], ["https://www.google.com/", 9],
  ["https://l.instagram.com/", 8], ["https://news.ycombinator.com/item?id=1", 4], ["https://mail.google.com/", 6],
  ["https://www.reddit.com/r/webdev/", 5], ["https://app.slack.com/", 3], ["https://discord.com/channels/1/2", 2]];
const uas = [
  ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1", 30],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36", 22],
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0", 8],
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36", 12],
  ["Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36", 10],
  ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0", 6],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:142.0) Gecko/20100101 Firefox/142.0", 5],
  ["Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1", 3],
  ["Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36", 4]
];
const tzs = [["America/New_York", 30], ["America/Los_Angeles", 16], ["America/Chicago", 12], ["Europe/London", 10],
  ["Europe/Berlin", 6], ["Asia/Tokyo", 5], ["Australia/Sydney", 3], ["America/Toronto", 6], ["Asia/Kolkata", 4],
  ["America/Sao_Paulo", 3], ["Europe/Paris", 4]];
const langs = [["en-US", 60], ["en-GB", 10], ["de-DE", 5], ["ja-JP", 4], ["fr-FR", 4], ["es-ES", 5], ["pt-BR", 3], ["hi-IN", 2]];
const tags = [["", 85], ["s=ig", 6], ["s=li", 5], ["utm_source=newsletter", 4]];

const devOf = (ua) => /iPad/.test(ua) ? "tablet" : /iPhone|Android.*Mobile|Mobile/.test(ua) ? "mobile" : "desktop";
const visitors = Array.from({ length: 900 }, () => id());
const seen = new Set();

const hits = [];
const totals = {};
for (const l of links) {
  totals[l.code] = { clicks: 0, last: 0 };
  for (let d = l.age; d >= 0; d--) {
    const dayStart = now - d * DAY;
    const dow = new Date(dayStart).getDay();
    const weekly = dow === 0 || dow === 6 ? 0.6 : 1.1;
    const grow = 0.6 + 0.8 * (1 - d / 220);
    const spike = l.spike && Math.abs(d - l.spike) < 3 ? 6 - Math.abs(d - l.spike) * 1.8 : 1;
    let n = Math.round(l.pop * weekly * grow * spike * rand(0.3, 1.5));
    if (l.expired && d < l.age - 40) n = 0;
    for (let i = 0; i < n; i++) {
      const hr = weighted([[8, 3], [9, 5], [10, 6], [11, 6], [12, 7], [13, 6], [14, 6], [15, 5], [16, 5], [17, 5],
        [18, 4], [19, 5], [20, 6], [21, 6], [22, 4], [23, 2], [0, 1], [1, 1], [2, 0.5], [6, 1], [7, 2]]);
      const t = Math.min(now - 60000, new Date(new Date(dayStart).setHours(hr, Math.floor(rand(0, 60)), 0, 0)).getTime());
      const ua = weighted(uas);
      const vid = pick(visitors);
      const fresh = !seen.has(vid);
      seen.add(vid);
      hits.push({
        code: l.code, t, ref: weighted(refs), ua, lang: weighted(langs), tz: weighted(tzs), vid, fresh,
        dev: devOf(ua), sw: 1440, sh: 900, dpr: 2, net: "4g", hr, dow: new Date(t).getDay(),
        dark: Math.random() < 0.55, bot: Math.random() < 0.02, qs: weighted(tags)
      });
      totals[l.code].clicks++;
      totals[l.code].last = Math.max(totals[l.code].last, t);
    }
  }
}

const iso = (ms) => new Date(ms).toISOString();
const fields = (o) => {
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === "string") out[k] = { stringValue: v };
    else if (typeof v === "boolean") out[k] = { booleanValue: v };
    else if (typeof v === "number") out[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    else if (v instanceof Date) out[k] = { timestampValue: v.toISOString() };
  }
  return out;
};

const writes = [];
for (const l of links) {
  const data = { url: l.url, clicks: totals[l.code].clicks, created: new Date(now - l.age * DAY - 3600000) };
  if (totals[l.code].last) data.lastHit = new Date(totals[l.code].last);
  if (l.note) data.note = l.note;
  if (l.disabled) data.disabled = true;
  if (l.expired) data.expires = new Date(now - 100 * DAY);
  writes.push({ update: { name: NAME + "/links/" + l.code, fields: fields(data) } });
}
for (const h of hits) {
  const { t, ...rest } = h;
  writes.push({ update: { name: NAME + "/hits/" + id(), fields: { ...fields(rest), ts: { timestampValue: iso(t) } } } });
}

for (let i = 0; i < writes.length; i += 400) {
  const res = await fetch(BASE + ":commit", { method: "POST", headers: HEADERS, body: JSON.stringify({ writes: writes.slice(i, i + 400) }) });
  if (!res.ok) { console.error(await res.text()); process.exit(1); }
}
console.log("seeded " + links.length + " links + " + hits.length + " clicks");
