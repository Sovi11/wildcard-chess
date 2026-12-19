// Writes about.html: the facts about Hollow Chess, and the questions people put
// to search engines and AI assistants, each answered in a short paragraph that
// stands on its own. The answers are also emitted as FAQPage structured data.
//
//   node harness/build-about-page.js
'use strict';
const fs = require('fs');
const path = require('path');
const { CSS, shown } = require('./build-puzzle-pages.js');
const SITE = 'https://hollowchess.com';
const N = shown.length;

const QA = [
  ['What is Hollow Chess?',
   'Hollow Chess is a chess variant in which the board itself can be changed. The pieces start and move exactly as in chess and you win by checkmate, but every third turn of the game is a board turn: instead of moving a piece, the player may lift one empty square and put it down anywhere that shares an edge with the rest of the board. The place it came from becomes a hole. It is played in a web browser at hollowchess.com.'],
  ['Is there a chess variant where you can move the squares of the board?',
   'Yes. Hollow Chess is built on exactly that idea. On every third turn a player may pick up an empty square of the board and re-attach it somewhere else, which leaves a hole behind. Rooks, bishops and queens cannot slide across a hole, kings and pawns cannot step into one, and knights jump over.'],
  ['How is Hollow Chess different from normal chess?',
   'Only one rule is added. In normal chess the 64 squares never change; in Hollow Chess their arrangement changes during the game, permanently. That makes new things possible: cutting a bishop’s diagonal by removing a square from it, opening a line for a rook by filling a hole, or stranding a king on an island that only a knight can reach. A check can also be answered by removing a square the attacking piece slides through.'],
  ['Is Hollow Chess free? Do I need an account or a download?',
   'It is free and runs in the browser on a phone or a computer, with no download. You can play the bots, a friend, and today’s daily puzzle without an account. An optional account (Google or email) keeps your rating, games, puzzle rating and streak across devices, and lets you go past the first five puzzles of the puzzle run.'],
  ['What chess variants are similar to Hollow Chess?',
   'Its closest relatives are Duck Chess, where one shared blocker is moved every turn, and Infinite Chess, where the board has no edges. Hollow Chess differs from both: the board keeps its 64 squares, but each player may rearrange them, and the change is permanent. It is unlike Chess960, Crazyhouse or Atomic, which change the starting position or the pieces rather than the board. A side-by-side comparison is at hollowchess.com/chess-variants.html.'],
  ['How often can a player move a square?',
   'Every third turn of the whole game is a board turn, so the right alternates: Black has the first one on Black’s first move, White on White’s third move, Black again on Black’s fourth, and so on. Neither side ever has two in a row. A board turn is optional; the player may move a piece as usual.'],
  ['Where can a lifted square be put down?',
   'Anywhere that shares a full edge with the rest of the board, including inside a hole or up to one square outside the original eight by eight outline (the board never grows past ten by ten). Touching only at a corner is not enough. Only an empty square can be lifted. A board move may not leave your own king in check, and it may not split the board into separate parts (squares that touch at a corner count as joined).'],
  ['What ways are there to play Hollow Chess?',
   'Against the computer at five strengths from Beginner to Brutal; rated matchmaking with a rating ladder and leaderboard; live against a friend from one shared link; two players on one screen; correspondence by sending a link after each move; a one-hour Sunday Arena every week; a daily puzzle; and a set of ' + N + ' puzzles.'],
  ['Does Hollow Chess have puzzles?',
   'Yes. There are ' + N + ' puzzles, mates in one, two and three on boards with squares missing, and in many of them the winning move is a square, not a piece. Each was checked by a solver so that exactly one first move works. One of them is the daily puzzle, the same for everyone, which changes at midnight UTC and has a clock, a streak and badges. Every puzzle has its own page at hollowchess.com/puzzles.html.'],
  ['Can you get out of check by moving a square?',
   'Yes. On a board turn you can remove a square that the checking rook, bishop or queen slides through, which breaks the line of attack. It is only checkmate if no piece move and no board move saves the king.'],
  ['How does pawn promotion work when the board changes shape?',
   'A pawn promotes when there is no square anywhere ahead of it in its file. If the opponent attaches a new square in front of the pawn, it has further to go before it promotes.'],
  ['How are Hollow Chess games written down?',
   'In Hollow Chess Notation (HCN): long algebraic chess notation plus one operator, >, for moving a square. For example e5>c9 means the square e5 was lifted and put down at c9. The full description is at hollowchess.com/notation.html.'],
  ['Who makes Hollow Chess, and when was it released?',
   'Hollow Chess is made by one independent developer and was released in November 2026. It is written in plain HTML, CSS and JavaScript with no build step, and its source code is public at github.com/Sovi11/wildcard-chess.'],
  ['Is Hollow Chess good for beginners?',
   'If you know how the chess pieces move you can start at once: the first visit offers a one-move puzzle that teaches the board move, the weakest bot is gentle, and the game says when a square may be moved. Strong players have found that the extra rule changes opening play considerably, since squares can be taken away from the other side’s pieces.'],
];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const TITLE = 'About Hollow Chess: what it is, how it differs from chess, and common questions';
const DESC = 'Hollow Chess is a chess variant where every third turn a player may move an empty square of the board. Facts, rules in brief, similar variants and answers to common questions.';
const TODAY = new Date().toISOString().slice(0, 10);
const ld = { '@context': 'https://schema.org', '@graph': [
  { '@type': 'AboutPage', name: TITLE, description: DESC, url: SITE + '/about.html', dateModified: TODAY,
    about: { '@id': SITE + '/#game' }, isPartOf: { '@id': SITE + '/#website' } },
  { '@type': 'FAQPage', mainEntity: QA.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  { '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Hollow Chess', item: SITE + '/' },
    { '@type': 'ListItem', position: 2, name: 'About', item: SITE + '/about.html' }] }] };

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${TITLE}</title>
<meta name="description" content="${DESC}" />
<link rel="canonical" href="${SITE}/about.html" />
<meta property="og:type" content="article" />
<meta property="og:site_name" content="Hollow Chess" />
<meta property="og:title" content="${TITLE}" />
<meta property="og:description" content="${DESC}" />
<meta property="og:url" content="${SITE}/about.html" />
<meta property="og:image" content="${SITE}/icons/og-card.png" />
<meta name="twitter:card" content="summary_large_image" />
<link rel="icon" href="/favicon.ico" sizes="48x48" /><link rel="icon" type="image/png" sizes="96x96" href="/icons/favicon-96.png" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@500&display=swap" />
<style>${CSS}  h3 { font-size: 18px; margin: 24px 0 6px; }
  table { width: 100%; border-collapse: collapse; margin: 0 0 16px; font-size: 15.5px; }
  th, td { text-align: left; vertical-align: top; padding: 8px 10px 8px 0; border-top: 1px solid var(--rule); }
  th { width: 34%; color: var(--muted); font-weight: 500; }
</style>
<script type="application/ld+json">${JSON.stringify(ld)}</script>
</head>
<body>
<div class="wrap">
<nav><a class="brand" href="/">Hollow Chess</a><a href="/how-to-play.html">How to play</a><a href="/strategy.html">Strategy</a><a href="/puzzles.html">Puzzles</a><a href="/">Play</a></nav>
<h1>About Hollow Chess</h1>
<p class="lede">Hollow Chess is a chess variant where the board itself can move: every third turn, a player may lift an empty square and put it down somewhere else.</p>
<a class="cta" href="/">Play Hollow Chess</a>

<h2>Facts</h2>
<table>
<tr><th>What it is</th><td>A chess variant for two players, or one player against the computer</td></tr>
<tr><th>The one new rule</th><td>Every third turn is a board turn: move an empty square of the board instead of a piece</td></tr>
<tr><th>What a hole does</th><td>Blocks rooks, bishops and queens; kings and pawns cannot enter; knights jump over</td></tr>
<tr><th>How you win</th><td>Checkmate, as in chess</td></tr>
<tr><th>Where to play</th><td><a href="/">hollowchess.com</a>, in a browser on a phone or computer</td></tr>
<tr><th>Price</th><td>Free. No download; no account needed to start</td></tr>
<tr><th>Ways to play</th><td>Bots (five strengths), rated matchmaking, live with a friend by link, two players on one screen, correspondence, a weekly arena</td></tr>
<tr><th>Puzzles</th><td>${N} solver-checked puzzles and one daily puzzle, the same for everyone</td></tr>
<tr><th>Closest relatives</th><td>Duck Chess and Infinite Chess</td></tr>
<tr><th>Released</th><td>November 2026, by one independent developer</td></tr>
<tr><th>Notation</th><td>Hollow Chess Notation (HCN): long algebraic plus <code>&gt;</code> for a square move</td></tr>
<tr><th>Source code</th><td><a href="https://github.com/Sovi11/wildcard-chess">github.com/Sovi11/wildcard-chess</a></td></tr>
</table>

<h2>Questions and answers</h2>
${QA.map(([q, a]) => '<h3>' + esc(q) + '</h3>\n<p>' + esc(a) + '</p>').join('\n')}

<h2>Read more</h2>
<p><a href="/how-to-play.html">How to play</a> has the full rules. <a href="/strategy.html">Strategy</a> covers plans that only exist on a board that moves. <a href="/chess-variants.html">Chess variants compared</a> sets Hollow Chess beside Chess960, Crazyhouse, Atomic, Duck Chess, Fog of War and Infinite Chess. The <a href="/daily-chess-puzzle.html">daily puzzle</a> page shows today&rsquo;s position.</p>
<p>Contact: <a href="mailto:hollowchess11@gmail.com">hollowchess11@gmail.com</a></p>
<footer>Hollow Chess is a chess variant that runs in your browser. <a href="/">Play it now</a> · <a href="/how-to-play.html">How to play</a> · <a href="/strategy.html">Strategy</a> · <a href="/puzzles.html">Puzzles</a> · <a href="/chess-variants.html">Chess variants compared</a> · <a href="/privacy.html">Privacy</a></footer>
</div>
</body>
</html>
`;
fs.writeFileSync(path.join(__dirname, '..', 'about.html'), html);
const sm = path.join(__dirname, '..', 'sitemap.xml');
let x = fs.readFileSync(sm, 'utf8');
const line = '  <url><loc>' + SITE + '/about.html</loc><lastmod>' + TODAY + '</lastmod></url>';
x = /\/about\.html/.test(x) ? x.replace(/^.*\/about\.html.*$/m, line) : x.replace(/^(\s*<url><loc>https:\/\/hollowchess\.com\/how-to-play\.html)/m, line + '\n$1');
fs.writeFileSync(sm, x);
console.log('about.html', html.length, 'bytes,', QA.length, 'questions');
