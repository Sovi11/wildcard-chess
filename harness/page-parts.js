// The menu and footer every reading page carries, in one place. The page
// builders import them; the hand-written pages get them by running this file:
//
//   node harness/page-parts.js
//
// Every page links the daily puzzle page and the about page, which had almost
// no links of their own before v132.
'use strict';
const fs = require('fs');
const path = require('path');

const NAV = '<nav><a class="brand" href="/">Hollow Chess</a><a href="/how-to-play.html">How to play</a><a href="/strategy.html">Strategy</a>' +
  '<a href="/puzzles.html">Puzzles</a><a href="/daily-chess-puzzle.html">Daily puzzle</a><a href="/">Play</a></nav>';
const FOOTER = '<footer>Hollow Chess is a chess variant that runs in your browser. <a href="/">Play it now</a> · ' +
  '<a href="/daily-chess-puzzle.html">Daily chess puzzle</a> · <a href="/puzzles.html">All puzzles</a> · <a href="/how-to-play.html">How to play</a> · ' +
  '<a href="/strategy.html">Strategy</a> · <a href="/chess-variants.html">Chess variants compared</a> · <a href="/notation.html">Notation</a> · ' +
  '<a href="/about.html">About</a> · <a href="/privacy.html">Privacy</a></footer>';
const HAND = ['how-to-play.html', 'strategy.html', 'notation.html', 'chess-variants.html'];

function sync() {
  for (const f of HAND) {
    const file = path.join(__dirname, '..', f), was = fs.readFileSync(file, 'utf8');
    if (!/<nav>.*<\/nav>/.test(was) || !/<footer>.*<\/footer>/.test(was)) throw new Error(f + ' has no menu or footer to replace');
    const now = was.replace(/<nav>.*<\/nav>/, () => NAV).replace(/<footer>.*<\/footer>/, () => FOOTER);
    if (now !== was) fs.writeFileSync(file, now);
    console.log(f + (now !== was ? ' updated' : ' already right'));
  }
}

module.exports = { NAV, FOOTER, sync };
if (require.main === module) sync();
