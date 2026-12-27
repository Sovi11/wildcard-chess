// Writes one static, crawlable page per puzzle: puzzle/hc-NNN.html, the position
// drawn as inline SVG with a plain description of it and a link that opens it on
// the real board. Never the solution. Also rewrites the puzzle part of
// sitemap.xml and returns the index that puzzles.html links from.
//
//   node harness/build-puzzle-pages.js
'use strict';
const fs = require('fs');
const path = require('path');
const { svg } = require('./puzzle-svg.js');
const { NAV, FOOTER } = require('./page-parts.js');
const data = require('../js/puzzle-data.json');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'puzzle');
const SITE = 'https://hollowchess.com';
// the date the puzzle set was last built, not today's: a page that has not changed must not look changed
const TODAY = String(data.generated || '2026-12-09').slice(0, 10);

// the same filter js/puzzles.js applies: full-size boards, no pawn on a back rank
const skip = (p) => {
  const cs = p.cells.map((k) => +k.split(',')[0]), rs = p.cells.map((k) => +k.split(',')[1]);
  const lo = Math.min(...rs), hi = Math.max(...rs);
  const odd = Object.keys(p.pieces).some((k) => p.pieces[k][0] === 'pawn' && (+k.split(',')[1] === lo || +k.split(',')[1] === hi));
  return odd || !!p.retired || Math.max(...cs) - Math.min(...cs) < 7 || hi - lo < 7;
};
const shown = data.puzzles.filter((p) => !skip(p)).sort((a, b) => a.id.localeCompare(b.id));
const num = (p) => +p.id.replace(/\D/g, '');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const plain = (c, r) => c >= 0 && c < 26 && r >= 0;
const sq = (c, r) => String.fromCharCode(97 + c) + (r + 1);
const list = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const ORDER = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];

function describe(p) {
  const cells = p.cells.map((k) => k.split(',').map(Number));
  const cs = cells.map((c) => c[0]), rs = cells.map((c) => c[1]);
  const c0 = Math.min(...cs), c1 = Math.max(...cs), r0 = Math.min(...rs), r1 = Math.max(...rs);
  const have = new Set(p.cells);
  const holes = [];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (!have.has(c + ',' + r)) holes.push([c, r]);
  const named = cells.every(([c, r]) => plain(c, r));
  const side = (col) => Object.keys(p.pieces).filter((k) => p.pieces[k][1] === col)
    .map((k) => { const [c, r] = k.split(',').map(Number); return { t: p.pieces[k][0], c, r }; })
    .sort((a, b) => ORDER.indexOf(a.t) - ORDER.indexOf(b.t) || a.c - b.c || a.r - b.r);
  const men = (col) => list(side(col).map((m) => m.t + (named ? ' on ' + sq(m.c, m.r) : '')));
  const me = p.turn, them = me === 'white' ? 'black' : 'white';
  // "queen, 2 knights and 3 pawns", without the king both sides always have
  const force = (col) => {
    const n = {}; for (const m of side(col)) if (m.t !== 'king') n[m.t] = (n[m.t] || 0) + 1;
    return list(ORDER.filter((t) => n[t]).map((t) => (n[t] === 1 ? t : n[t] + ' ' + t + 's'))) || 'a lone king';
  };
  // the board turn is every third ply of the game: which of the solver's moves land on one?
  const boardMoves = [];
  for (let i = 0; i < p.mateIn; i++) if ((p.ply + 2 * i) % 3 === 1) boardMoves.push(i + 1);
  const nth = ['', 'first', 'second', 'third'];
  const when = !boardMoves.length ? cap(me) + ' has no board turn in this puzzle, so every move is a piece move; the missing squares still decide which lines are open.'
    : boardMoves[0] === 1 ? 'It is a board turn, so ' + cap(me) + ' may lift an empty square and put it down elsewhere instead of moving a piece.'
    : cap(me) + ' must start with a piece move. The board turn, when a square may be moved instead, comes on the ' + nth[boardMoves[0]] + ' move.';
  const shape = (c1 - c0 + 1) + ' by ' + (r1 - r0 + 1);
  const holeText = !holes.length ? 'No squares are missing inside its outline.'
    : holes.length + (holes.length === 1 ? ' square is' : ' squares are') + ' missing' +
      (named && holes.length <= 14 ? ': ' + list(holes.map(([c, r]) => sq(c, r))) + '.' : '.');
  return { me, them, men, force, when, shape, holeText, holes: holes.length, pieces: Object.keys(p.pieces).length };
}

const CSS = `
  :root { color-scheme: dark; --paper:#0b0c0e; --card:#131417; --ink:#f2f1ed; --muted:#8b9097; --rule:#23262b; --peacock:#f2f1ed; --sunset:#c8f03c; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--paper); color:var(--ink); font-family:"Geist",system-ui,sans-serif; font-size:17px; line-height:1.6; }
  .wrap { max-width:760px; margin:0 auto; padding:28px 20px 70px; }
  nav { display:flex; gap:16px; flex-wrap:wrap; align-items:center; margin-bottom:26px; font-size:15px; }
  nav a { color:var(--ink); text-decoration:none; font-weight:600; } nav a:hover { text-decoration:underline; }
  nav .brand { font-size:20px; font-weight:650; letter-spacing:-.03em; margin-right:auto; }
  h1 { font-weight:650; letter-spacing:-.035em; font-size:34px; line-height:1.15; margin:0 0 10px; }
  h2 { font-weight:650; letter-spacing:-.03em; font-size:23px; margin:30px 0 8px; }
  p { margin:0 0 14px; } .lede { font-size:19px; color:var(--muted); }
  a { color:var(--sunset); }
  .cta { display:inline-block; margin:4px 0 10px; padding:13px 26px; border-radius:10px; background:var(--peacock); color:#0b0c0e; font-weight:600; text-decoration:none; }
  figure { margin:14px 0 14px; padding:16px; background:var(--card); border:1px solid var(--rule); border-radius:12px; }
  figure svg.pz { display:block; width:100%; max-width:400px; height:auto; margin:0 auto; }
  figcaption { margin-top:10px; text-align:center; font-size:15px; color:var(--muted); }
  .facts { display:flex; flex-wrap:wrap; gap:8px; margin:0 0 16px; padding:0; list-style:none; font-size:14.5px; }
  .facts li { padding:5px 11px; border:1px solid var(--rule); border-radius:999px; color:var(--muted); }
  .facts b { color:var(--ink); font-weight:600; }
  .pn { display:flex; justify-content:space-between; gap:12px; margin-top:26px; font-size:15.5px; }
  footer { margin-top:40px; padding-top:16px; border-top:1px solid var(--rule); font-size:14.5px; color:var(--muted); }
  @media (max-width:520px) { h1 { font-size:27px; } }
`;

function page(p, i) {
  const d = describe(p), n = num(p), url = SITE + '/puzzle/' + p.id + '.html';
  const prev = shown[i - 1], next = shown[i + 1];
  const title = 'Hollow Chess puzzle ' + n + ': ' + cap(d.me) + ' to play, mate in ' + p.mateIn;
  // what is on this board, so no two pages describe themselves the same way
  const lead = 'Chess puzzle ' + n + ': ' + cap(d.me) + ' mates in ' + p.mateIn;
  const tail = ', on a board with ' + d.holes + (d.holes === 1 ? ' square' : ' squares') + ' missing.';
  const full = lead + ' with ' + d.force(d.me) + ' against ' + d.force(d.them) + tail;
  // search results cut a description off at about 155 characters
  const desc = full.length <= 155 ? full : lead + ' with ' + d.force(d.me) + tail;
  const s = svg(p.id, 50).svg;
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', name: title, description: desc, url: url, dateModified: TODAY,
      isPartOf: { '@type': 'WebSite', name: 'Hollow Chess', url: SITE + '/' } },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Hollow Chess', item: SITE + '/' },
      { '@type': 'ListItem', position: 2, name: 'Puzzles', item: SITE + '/puzzles.html' },
      { '@type': 'ListItem', position: 3, name: 'Puzzle ' + n, item: url }] }] };
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<meta name="description" content="${desc}" />
<link rel="canonical" href="${url}" />
<meta property="og:type" content="article" />
<meta property="og:site_name" content="Hollow Chess" />
<meta property="og:title" content="${title}" />
<meta property="og:description" content="${desc}" />
<meta property="og:url" content="${url}" />
<meta property="og:image" content="${SITE}/icons/og-card.png" />
<meta name="twitter:card" content="summary_large_image" />
<link rel="icon" href="/favicon.ico" sizes="48x48" /><link rel="icon" type="image/png" sizes="96x96" href="/icons/favicon-96.png" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@500&display=swap" />
<style>${CSS}</style>
<script type="application/ld+json">${JSON.stringify(ld)}</script>
</head>
<body>
<div class="wrap">
${NAV}
<h1>Puzzle ${n}: ${cap(d.me)} to play, mate in ${p.mateIn}</h1>
<p class="lede">A chess puzzle on a board with squares missing. ${cap(d.me)} moves first and forces checkmate in ${p.mateIn === 1 ? 'one move' : p.mateIn + ' moves'}.</p>
<figure>${s}<figcaption>${cap(d.me)} to move, mate in ${p.mateIn}.</figcaption></figure>
<ul class="facts"><li>Mate in <b>${p.mateIn}</b></li><li><b>${cap(d.me)}</b> to move</li><li>Puzzle rating <b>${p.rating}</b></li><li><b>${d.pieces}</b> pieces</li><li><b>${d.holes}</b> ${d.holes === 1 ? 'square' : 'squares'} missing</li></ul>
<a class="cta" href="/#puzzle=${p.id}">Solve this puzzle</a>

<h2>The position</h2>
<p>White has a ${d.men('white')}. Black has a ${d.men('black')}.</p>
<p>The board is ${d.shape}. ${d.holeText} Rooks, bishops and queens cannot cross a missing square, a king cannot step into one, and a knight jumps over.</p>
<p>${d.when}</p>

<h2>How it is checked</h2>
<p>The answer is not printed here. Open the puzzle and play your move on the board: a solver has proved that exactly one first move forces mate in ${p.mateIn}, so the board tells you at once whether you found it. Hints are there if you get stuck.</p>
<p>New to the game? In Hollow Chess every third turn is a board turn, when you may pick up an empty square and put it down anywhere that touches the rest of the board. The <a href="/how-to-play.html">rules</a> take a minute to read.</p>

<div class="pn">${prev ? '<a href="/puzzle/' + prev.id + '.html">&larr; Puzzle ' + num(prev) + '</a>' : '<span></span>'}<a href="/puzzles.html#all">All puzzles</a>${next ? '<a href="/puzzle/' + next.id + '.html">Puzzle ' + num(next) + ' &rarr;</a>' : '<span></span>'}</div>
${FOOTER}
</div>
</body>
</html>
`;
}

// the index puzzles.html carries, so every page is one link from a page that is already indexed
function indexHtml() {
  const group = (m) => shown.filter((p) => p.mateIn === m).map((p) => '<a href="/puzzle/' + p.id + '.html">' + num(p) + '</a>').join(' ');
  const ms = [...new Set(shown.map((p) => p.mateIn))].sort();
  return '<h2 id="all">All ' + shown.length + ' puzzles</h2>\n<p>Each has its own page with the position and a link to solve it.</p>\n' +
    ms.map((m) => '<p class="pzlist"><strong>Mate in ' + m + ':</strong> ' + group(m) + '</p>').join('\n');
}

function build() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (/^hc-\d+\.html$/.test(f)) fs.unlinkSync(path.join(OUT, f));
  shown.forEach((p, i) => fs.writeFileSync(path.join(OUT, p.id + '.html'), page(p, i)));
  // sitemap: keep every line that is not a puzzle page, then add the current ones
  const sm = path.join(ROOT, 'sitemap.xml');
  const keep = fs.readFileSync(sm, 'utf8').split(/\r?\n/).filter((l) => l.indexOf('/puzzle/hc-') < 0 && l.trim() !== '</urlset>' && l.trim() !== '');
  const add = shown.map((p) => '  <url><loc>' + SITE + '/puzzle/' + p.id + '.html</loc><lastmod>' + TODAY + '</lastmod></url>');
  fs.writeFileSync(sm, keep.concat(add, ['</urlset>', '']).join('\n'));
  console.log(shown.length + ' puzzle pages -> puzzle/; sitemap.xml has ' + (keep.length - 2 + add.length) + ' urls');
}

module.exports = { indexHtml, build, describe, CSS, num, cap, shown };
if (require.main === module) build();
