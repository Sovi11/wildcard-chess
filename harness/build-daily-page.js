// Writes daily-chess-puzzle.html: a static, crawlable page for the daily puzzle,
// with TODAY'S position drawn on it (never the answer) and the last week's
// dailies linked. /daily stays what it was, a one-step redirect into the app,
// because shorts, shares and ads send people there to play, not to read.
//
// The page names a day, so it has to be rebuilt every day: the deploy workflow
// runs this before publishing, on every push and once a day just after 00:00 UTC.
//
//   node harness/build-daily-page.js
'use strict';
const fs = require('fs');
const path = require('path');
const { svg } = require('./puzzle-svg.js');
const { describe, CSS, num, cap, shown } = require('./build-puzzle-pages.js');
const data = require('../js/puzzle-data.json');

const SITE = 'https://hollowchess.com';
const EPOCH = Date.UTC(2026, 10, 21), DAY = 86400000;     // the same clock js/main.js uses
const today = Math.floor((Date.now() - EPOCH) / DAY) + 1;
const order = (data.dailyOrder || []).filter((id) => data.puzzles.some((p) => p.id === id));
const idFor = (n) => order.length ? order[(((n - 1) % order.length) + order.length) % order.length] : null;
const byId = (id) => data.puzzles.find((p) => p.id === id);
const hasPage = new Set(shown.map((p) => p.id));
const dateOf = (n) => new Date(EPOCH + (n - 1) * DAY);
const fmt = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const iso = (d) => d.toISOString().slice(0, 10);

const p = byId(idFor(today));
if (!p) { console.error('no daily puzzle for day ' + today); process.exit(1); }
const d = describe(p);
const when = fmt(dateOf(today));
const TITLE = 'Daily chess puzzle: a new Hollow Chess puzzle every day';
const DESC = 'Today’s daily chess puzzle, ' + when + ': ' + d.me + ' to play and mate in ' + p.mateIn +
  ' on a board with ' + d.holes + ' squares missing. The same puzzle for everyone, with a clock and a streak.';

// everything on the page that belongs to one day
function dayHtml(n) {
  const p = byId(idFor(n)), d = describe(p);
  return `<figure>${svg(p.id, 50).svg}<figcaption>Daily #${n}: ${cap(d.me)} to move, mate in ${p.mateIn}.</figcaption></figure>
<ul class="facts"><li>Mate in <b>${p.mateIn}</b></li><li><b>${cap(d.me)}</b> to move</li><li>Puzzle rating <b>${p.rating}</b></li><li><b>${d.pieces}</b> pieces</li><li><b>${d.holes}</b> ${d.holes === 1 ? 'square' : 'squares'} missing</li></ul>
<a class="cta" href="/#daily">Solve today&rsquo;s puzzle</a>

<h2 id="dp">Today&rsquo;s position</h2>
<p>White has a ${d.men('white')}. Black has a ${d.men('black')}.</p>
<p>The board is ${d.shape}. ${d.holeText} Rooks, bishops and queens cannot cross a missing square, a king cannot step into one, and a knight jumps over.</p>
<p>${d.when}</p>`;
}
const label = (n) => { const q = byId(idFor(n)); return 'Daily #' + n + ', ' + fmt(dateOf(n)) + ': ' + q.turn + ' to play, mate in ' + q.mateIn; };
const dayLi = (n) => { const q = byId(idFor(n)); return '<li>' + (hasPage.has(q.id) ? '<a href="/puzzle/' + q.id + '.html">' + label(n) + '</a>' : label(n)) + '</li>'; };
// The rebuild that should happen every day is started late by GitHub and is
// sometimes skipped, so the page carries the next week too and shows the right
// day by itself. (The whole order is already public in js/puzzle-data.json.)
const AHEAD = 7, ahead = {};
for (let n = today; n <= today + AHEAD; n++) if (byId(idFor(n))) ahead[n] = { when: fmt(dateOf(n)), li: dayLi(n), html: n === today ? '' : dayHtml(n) };

const earlier = [];
for (let n = today - 1; n >= Math.max(1, today - 7); n--) {
  if (byId(idFor(n))) earlier.push(dayLi(n));
}

const ld = { '@context': 'https://schema.org', '@graph': [
  { '@type': 'WebPage', name: TITLE, description: DESC, url: SITE + '/daily-chess-puzzle.html', dateModified: iso(dateOf(today)),
    isPartOf: { '@type': 'WebSite', name: 'Hollow Chess', url: SITE + '/' } },
  { '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Hollow Chess', item: SITE + '/' },
    { '@type': 'ListItem', position: 2, name: 'Daily puzzle', item: SITE + '/daily-chess-puzzle.html' }] },
  { '@type': 'FAQPage', mainEntity: [
    ['When does the daily chess puzzle change?', 'At midnight UTC, which is 5:30am in India. Everyone in the world gets the same position on the same day.'],
    ['Is the daily puzzle free?', 'Yes. Today’s puzzle is open to everyone with no account. An account keeps your streak and lets you go back to earlier days.'],
    ['How is it different from a normal chess puzzle?', 'The board has squares missing, and on some turns you may move an empty square instead of a piece. Often the winning move is a square.'],
  ].map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }] };

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${TITLE}</title>
<meta name="description" content="${DESC}" />
<link rel="canonical" href="${SITE}/daily-chess-puzzle.html" />
<meta property="og:type" content="article" />
<meta property="og:site_name" content="Hollow Chess" />
<meta property="og:title" content="${TITLE}" />
<meta property="og:description" content="${DESC}" />
<meta property="og:url" content="${SITE}/daily-chess-puzzle.html" />
<meta property="og:image" content="${SITE}/icons/og-card.png" />
<meta name="twitter:card" content="summary_large_image" />
<link rel="icon" href="/favicon.ico" sizes="48x48" /><link rel="icon" type="image/png" sizes="96x96" href="/icons/favicon-96.png" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@500&display=swap" />
<style>${CSS}  ul.days { padding-left: 20px; margin: 0 0 14px; } ul.days li { margin: 3px 0; }
  dl dt { font-weight: 600; margin-top: 12px; } dl dd { margin: 2px 0 0; color: var(--muted); }
</style>
<script type="application/ld+json">${JSON.stringify(ld)}</script>
</head>
<body>
<div class="wrap">
<nav><a class="brand" href="/">Hollow Chess</a><a href="/how-to-play.html">How to play</a><a href="/strategy.html">Strategy</a><a href="/puzzles.html">Puzzles</a><a href="/">Play</a></nav>
<h1 id="dh">Today&rsquo;s daily chess puzzle</h1>
<p class="lede" id="dl">One new puzzle every day, the same for everyone, on a chess board with squares missing. This is daily #${today}, for ${when}.</p>
<div id="day">
${dayHtml(today)}
</div>

<h2>How the daily works</h2>
<p>The puzzle changes at midnight UTC. A clock starts when you open it and stops when you deliver mate, and you see how many people solved it today and how your time compares. Your first solve of the day is the one that counts.</p>
<p>Solve it on consecutive days and you build a streak, with badges at 3, 7, 10, 30, 50 and 100 days. You can share your result without giving the answer away, and turn on a reminder for the evening your streak is about to end.</p>
<p>The answer is never printed. You play your move on the board and it tells you at once: a solver has proved there is exactly one way to start.</p>

<h2>What makes it different</h2>
<p>Hollow Chess is chess with one extra rule. Every third turn is a board turn, when you may pick up an empty square and put it down anywhere that touches the rest of the board. The square you took leaves a hole. So a daily puzzle asks two questions a normal one does not: which square does the king need, and can I take it away? Which line is closed, and can I open it? The <a href="/how-to-play.html">rules</a> take a minute to read.</p>

${earlier.length ? '<h2>The last week</h2>\n<ul class="days">\n' + earlier.join('\n') + '\n</ul>\n<p>There are <a href="/puzzles.html#all">' + shown.length + ' puzzles</a> in all, each with its own page.</p>' : ''}

<h2>Questions</h2>
<dl>
<dt>When does the daily chess puzzle change?</dt><dd>At midnight UTC, which is 5:30am in India. Everyone in the world gets the same position on the same day.</dd>
<dt>Is it free?</dt><dd>Yes. Today&rsquo;s puzzle is open to everyone with no account. An account keeps your streak and lets you go back to earlier days.</dd>
<dt>Do I need to know the variant first?</dt><dd>No. If you know how the chess pieces move you can start; the puzzle tells you when a square may be moved.</dd>
</dl>
<p><a class="cta" href="/#daily">Open today&rsquo;s puzzle</a></p>
<footer>Hollow Chess is a chess variant that runs in your browser. <a href="/">Play it now</a> · <a href="/how-to-play.html">How to play</a> · <a href="/strategy.html">Strategy</a> · <a href="/puzzles.html">Puzzles</a> · <a href="/chess-variants.html">Chess variants compared</a> · <a href="/privacy.html">Privacy</a></footer>
</div>
<script>
// Show the day it really is, even if the daily rebuild has not run.
(function () {
  var built = ${today}, days = ${JSON.stringify(ahead).replace(/</g, '\\u003c')};
  var now = Math.floor((Date.now() - Date.UTC(2026, 10, 21)) / 86400000) + 1;
  if (now === built) return;
  var $ = function (id) { return document.getElementById(id); };
  if (days[now]) {
    $('day').innerHTML = days[now].html;
    $('dl').textContent = 'One new puzzle every day, the same for everyone, on a chess board with squares missing. This is daily #' + now + ', for ' + days[now].when + '.';
    var ul = document.querySelector('ul.days');
    for (var n = built; ul && n < now; n++) { ul.insertAdjacentHTML('afterbegin', days[n].li); if (ul.children.length > 7) ul.removeChild(ul.lastElementChild); }
    return;
  }
  $('dh').textContent = 'Daily chess puzzle #' + built;
  $('dl').textContent = 'This was the daily puzzle for ${when}. A new one is out: one puzzle every day, the same for everyone, on a chess board with squares missing.';
  $('dp').textContent = 'The position for ${when}';
})();
</script>
</body>
</html>
`;
fs.writeFileSync(path.join(__dirname, '..', 'daily-chess-puzzle.html'), html);

// the sitemap entry carries today's date, so crawlers see it change
const sm = path.join(__dirname, '..', 'sitemap.xml');
let x = fs.readFileSync(sm, 'utf8');
const line = '  <url><loc>' + SITE + '/daily-chess-puzzle.html</loc><lastmod>' + iso(dateOf(today)) + '</lastmod><changefreq>daily</changefreq></url>';
x = /daily-chess-puzzle\.html/.test(x) ? x.replace(/^.*daily-chess-puzzle\.html.*$/m, line)
  : x.replace(/^(\s*<url><loc>https:\/\/hollowchess\.com\/daily<\/loc>.*)$/m, line);
fs.writeFileSync(sm, x);
console.log('daily-chess-puzzle.html: daily #' + today + ' (' + p.id + '), ' + html.length + ' bytes');
