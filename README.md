# liinkr

my own little url shortener. runs on firebase, all on the free plan. lives at
link.spencerhedges.com

## how it works

- the root page is the admin thing where i make short links. its locked behind
  google sign in and only my account gets in.
- visiting link.spencerhedges.com/somecode serves a tiny page that looks the code
  up in firestore and bounces you to wherever it points.
- if the code doesnt exist (or its paused / expired) you get sent to spencerhedges.com/fwd/

no cloud functions so it stays free, the redirect just happens in the browser. the
redirect page doesnt load the firebase sdk at all anymore, it does one plain GET
against the firestore REST api, so its like 4kb total instead of ~130kb of sdk.
it also only ever sends you to http(s) urls, never javascript: or whatever.

each redirect also logs a little click event (timestamp, referrer, browser, language,
timezone) straight to firestore from the visitors browser via sendBeacon, so it goes
out even while the page is bouncing away. still no server, just the browser writing to firestore.

## the admin page

- paste a url anywhere on the page to start a link. custom slug or a random one,
  optional note + expiry date. it tells you if the slug is taken or if youve already
  shortened that url
- every link has a 14 day sparkline, click it to edit it (change where it goes,
  pause it, set it to expire), grab a qr code, or see its own stats
- delete has an undo
- the stats tab: clicks over time, compared to the period before, when people click
  (weekday x hour heatmap), top links / sources / cities / devices / browsers /
  languages, and a live feed. click any row to filter everything by it
- add `?s=something` to a short link when you post it somewhere (like /cv?s=ig) and
  the stats split it out as a tag, so one link can be tracked per place
- updates live as clicks come in, and keeps a local cache so it opens instantly
- dark mode, keyboard stuff (`/` search, `n` new link, `s` stats, `l` links), csv export

cities are just the timezone of the visitor (America/New_York -> New York). no ip
lookups, nothing third party.

## bits

- `public/index.html` + `app.js` - the admin page (plain html/js, no framework, no build)
- `public/stats.js` - turns raw clicks into numbers + draws the svg charts
- `public/qr.js` - tiny qr code generator so theres no library to pull in
- `public/r.html` - the redirect page everything-thats-not-the-root falls through to
- `public/config.js` - firebase web config
- `firestore.rules` - anyone can read a single code + log a click, only i can make/change links or read the click log
- `tools/seed.mjs` - fills the local emulator with fake data

## running it locally

```
firebase emulators:start
node tools/seed.mjs
```

then open http://localhost:5050. on localhost it talks to the emulators instead of
prod, and sign in just logs you straight in as the admin (only works against the
emulator). redirects work too, try http://localhost:5050/cv

## deploy

pushing to main deploys hosting through the github action. rules dont go out
automatically, for those:

```
firebase deploy --only firestore:rules
```
