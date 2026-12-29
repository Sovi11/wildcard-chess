// Wildcard Chess — SVG rendering, interaction, bot, and tutor wiring.
const game = new Game();
const boardEl = document.getElementById('board');
const ui = {
  turn: document.getElementById('turn'),
  badge: document.getElementById('wildBadge'),
  state: document.getElementById('state'),
  hint: document.getElementById('hint'),
  log: document.getElementById('log'),
  banner: document.getElementById('banner'),
  bannerText: document.getElementById('bannerText'),
  evalFill: document.getElementById('evalFill'),
  evalNum: document.getElementById('evalNum'),
  anaLine: document.getElementById('anaLine'),
  anaWhy: document.getElementById('anaWhy'),
  lastQuality: document.getElementById('lastQuality'),
  accuracy: document.getElementById('accuracy'),
};

let mode = 'normal';        // normal | addcell | removecell | movecell
let selected = null;
let legal = [];
let premove = null;         // {from, to}: a move queued for when the other side has moved
let preSel = null;          // the piece picked up for a premove, before its target is chosen
let hintMove = null;        // best-action overlay, cleared on the next move
let flipped = false;        // true when the board is drawn from Black's side
let gameActs = [];          // every action this game, so it can be replayed later
// A reload must not cost you your game. Phones reload a backgrounded tab all
// the time; until v72 that silently dropped you on a fresh board. The live game
// (its actions, opponent and clocks) is saved after every move and restored on
// load. Read once, here, before anything can overwrite it.
const LIVEKEY = 'hollowchess.live.v1';
const liveAtBoot = (function () {
  try {
    const s = JSON.parse(localStorage.getItem(LIVEKEY) || 'null');
    if (s && s.v === 1 && Array.isArray(s.acts) && s.acts.length && Date.now() - s.at < 3 * 864e5) return s;
  } catch (e) {}
  return null;
})();
let resumedGame = false;
// play-first front door (see startFirstGame): declared up here because sync() paints the coach on first load
const FIRSTKEY = 'hollowchess.first.v1';
let firstGame = false;
const coachEl = document.getElementById('coach');

// Piece symbols are namespaced by the active set: pc-classic-pawn, pc-gnome-rook…
WCTHEME.load();
WCTHEME.apply();
WCTHEME.applyMode();          // dark/light before first paint, no flash
const symFor = (type) => 'pc-' + WCTHEME.get().pieces + '-' + type;
const mod2 = (n) => ((n % 2) + 2) % 2;

// ---- view: fit the board tightly; open a ring of expandable space only
// while a square is lifted (or a board-action hint points off-board), so the
// squares get the whole canvas the rest of the time.
// The position being LOOKED AT. Normally the live game; while browsing the
// move history it is a replay of the game up to that ply. Only drawing reads
// this — the rules, the clock and the opponent all still run off `game`.
let browsePly = null;               // null = live; otherwise plies replayed
let browseGame = null;
// A board for replaying moves that were already played. The frame (engine.js
// inFrame) arrived in v130; a game from before it may carry a square further
// out, and it must still play back to the end.
function replayBoard() { const g = new Game(); g.rules = Object.assign({}, g.rules, { frame: 99 }); return g; }
const shown = () => browseGame || game;

// The frame margin, in squares. Drawing and click-reading MUST share it: v67
// widened the frame in render() but left the click handler on the old 0.09,
// so clicks at the edge of a square landed on its neighbour.
const BOARD_M = 0.16;

function view() {
  const b = shown().bounds();
  let pad = 0;
  if (mode === 'movecell' && selected) pad = 1;
  if (hintMove && hintMove.kind && hintMove.kind !== 'm' && !hintMove.fromOnly) pad = 1;
  const minC = b.minC - pad, maxC = b.maxC + pad, minR = b.minR - pad, maxR = b.maxR + pad;
  return { minC, maxC, minR, maxR, cols: maxC - minC + 1, rows: maxR - minR + 1 };
}

function render() {
  const B = shown();
  const v = view();
  const M = BOARD_M;                    // the frame: wide enough to read as a bezel
  boardEl.setAttribute('viewBox', `${-M} ${-M} ${v.cols + 2 * M} ${v.rows + 2 * M}`);
  // Flipping swaps both axes so the side you play always sits at the bottom.
  const X = flipped ? (c) => v.maxC - c : (c) => c - v.minC;
  const Y = flipped ? (r) => r - v.minR : (r) => v.maxR - r;
  let svg = pieceDefs(WCTHEME.get().pieces);
  svg += `<defs><marker id="hintHead" viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="3.6" markerHeight="3.6" orient="auto-start-reverse"><path d="M1 1L9 5L1 9Z" fill="#e7c14a"/></marker>` +
    `<pattern id="holeHatch" width="0.2" height="0.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0.1" y1="0" x2="0.1" y2="0.2" class="hole-hatch-line"/></pattern></defs>`;

  // Holes are DRAWN, not left as bare background. Off-board space and a hole in
  // the middle of the board used to be the same pixel — the SVG's background —
  // so one colour had to serve both, and on a light page the colour that keeps
  // the frame from reading as a heavy border made holes vanish into the light
  // squares (1.01:1 contrast). Drawing the hole separates the two: the frame
  // stays quiet, the hole gets to look like a pit on every theme.
  const hb = B.bounds();
  // Only a gap the board closes around is a hole. Empty space that reaches the
  // edge of the picture is just outside: when one square was carried to a new
  // rank, the rest of that rank used to be drawn as seven hatched "holes".
  const outside = new Set(), queue = [];
  const seed = function (c, r) { const k = c + ',' + r; if (!B.hasCell(c, r) && !outside.has(k)) { outside.add(k); queue.push([c, r]); } };
  for (let c = hb.minC; c <= hb.maxC; c++) { seed(c, hb.minR); seed(c, hb.maxR); }
  for (let r = hb.minR; r <= hb.maxR; r++) { seed(hb.minC, r); seed(hb.maxC, r); }
  while (queue.length) {
    const q = queue.pop();
    for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const c = q[0] + d[0], r = q[1] + d[1];
      if (c >= hb.minC && c <= hb.maxC && r >= hb.minR && r <= hb.maxR) seed(c, r);
    }
  }
  for (let c = hb.minC; c <= hb.maxC; c++) {
    for (let r = hb.minR; r <= hb.maxR; r++) {
      if (B.hasCell(c, r) || outside.has(c + ',' + r)) continue;
      svg += `<rect x="${X(c)}" y="${Y(r)}" width="1" height="1" class="hole"/>`;
      // Hatching is the one mark no square carries: a flat dark fill was being
      // read as a dark square (players said so), whatever its exact tone.
      svg += `<rect x="${X(c)}" y="${Y(r)}" width="1" height="1" fill="url(#holeHatch)" class="hole-hatch"/>`;
      // The rim is what actually reads when fill and square are close in tone,
      // so it is not decoration — inset so it never bleeds onto a neighbour.
      svg += `<rect x="${X(c) + 0.045}" y="${Y(r) + 0.045}" width="0.91" height="0.91" rx="0.06" class="hole-rim"/>`;
    }
  }

  for (const k of B.cells) {
    const { c, r } = parseKeyJS(k);
    const light = mod2(c + r) === 1;
    svg += `<rect x="${X(c)}" y="${Y(r)}" width="1" height="1" class="sq ${light ? 'lt' : 'dk'}" data-k="${c},${r}"/>`;
  }
  // Flat, printed squares: no vignette, no grain. The tile is the material.
  if (B.lastAction) for (const s of [B.lastAction.from, B.lastAction.to]) {
    // gold over slate-blue mixes to olive, so the dark squares get a stronger,
    // warmer tint than the light ones to land on the same gold
    if (s && B.hasCell(s.c, s.r)) svg += `<rect x="${X(s.c)}" y="${Y(s.r)}" width="1" height="1" class="last ${mod2(s.c + s.r) === 1 ? 'lt' : 'dk'}"/>`;
  }

  if (mode === 'addcell' || (mode === 'movecell' && selected)) {
    const targets = mode === 'addcell'
      ? B.addTargets()
      : [...cellTargets(B, selected.c, selected.r)].map(parseKeyJS);
    for (const t of targets)
      svg += `<rect x="${X(t.c) + 0.07}" y="${Y(t.r) + 0.07}" width="0.86" height="0.86" rx="0.08" class="guide"/>`;
  }
  if (mode === 'removecell' || (mode === 'movecell' && !selected)) {
    for (const k of B.cells) {
      if (B.board.has(k)) continue;
      const { c, r } = parseKeyJS(k);
      // in check, only the squares that can actually answer it are on offer
      if (mode === 'movecell' && B.status === 'check' && !cellTargets(B, c, r).size) continue;
      svg += `<rect x="${X(c) + 0.05}" y="${Y(r) + 0.05}" width="0.9" height="0.9" rx="0.09" class="target ${mode === 'removecell' ? 'remove' : 'movecell'}"/>`;
    }
  }

  if (selected) {
    svg += `<rect x="${X(selected.c)}" y="${Y(selected.r)}" width="1" height="1" class="${mode === 'movecell' ? 'selcell' : 'sel'}"/>`;
  }
  // the piece in hand cannot move: mark the ones that can
  if (B === game && mode === 'normal' && selected && !legal.length && game.get(selected.c, selected.r)) {
    for (const [k, pc] of game.board) {
      if (pc.color !== game.turn) continue;
      const q = parseKeyJS(k);
      if (game.legalMoves(q.c, q.r).length) svg += `<rect x="${X(q.c) + 0.05}" y="${Y(q.r) + 0.05}" width="0.9" height="0.9" rx="0.1" class="mover"/>`;
    }
  }

  if (B === game) {
    if (preSel) svg += `<rect x="${X(preSel.c)}" y="${Y(preSel.r)}" width="1" height="1" class="presel"/>`;
    if (premove) for (const s of [premove.from, premove.to]) {
      if (B.hasCell(s.c, s.r)) svg += `<rect x="${X(s.c)}" y="${Y(s.r)}" width="1" height="1" class="premove"/>`;
    }
  }

  if (wrongCell) {
    svg += `<rect x="${X(wrongCell.c)}" y="${Y(wrongCell.r)}" width="1" height="1" class="wrongcell"/>`;
    svg += `<rect x="${X(wrongCell.c) + 0.04}" y="${Y(wrongCell.r) + 0.04}" width="0.92" height="0.92" rx="0.1" class="wrongcell-rim"/>`;
  }

  const dangerColors = B.status === 'checkmate' && !B.endReason ? [B.winner === 'white' ? 'black' : 'white']
    : (B.status === 'check' ? [B.turn] : []);
  for (const col of dangerColors) {
    const kp = B.findKing(col);
    if (kp) svg += `<rect x="${X(kp.c) + 0.04}" y="${Y(kp.r) + 0.04}" width="0.92" height="0.92" rx="0.1" class="danger"/>`;
  }

  for (const [k, p] of B.board) {
    const { c, r } = parseKeyJS(k);
    svg += `<use href="#${symFor(p.type)}" x="${X(c)}" y="${Y(r)}" width="1" height="1" class="pc ${p.color === 'white' ? 'w' : 'b'}" data-k="${c},${r}"/>`;
  }

  for (const m of legal) {
    if (m.capture) svg += `<rect x="${X(m.c) + 0.06}" y="${Y(m.r) + 0.06}" width="0.88" height="0.88" rx="0.12" class="capdot"/>`;
    else svg += `<circle cx="${X(m.c) + 0.5}" cy="${Y(m.r) + 0.5}" r="0.15" class="movedot"/>`;
  }

  // tutor: best-action overlay
  if (hintMove) {
    const gm = hintMove.game ? hintMove : WCAI.moveToGame(hintMove);
    if (gm.fromOnly) {
      const at = gm.cell || gm.from;
      svg += `<rect x="${X(at.c) + 0.04}" y="${Y(at.r) + 0.04}" width="0.92" height="0.92" rx="0.1" class="hintcell pulse"/>`;
    } else if (gm.kind === 'm' || gm.kind === 'mc') {
      const fx = X(gm.from.c) + 0.5, fy = Y(gm.from.r) + 0.5;
      const tx = X(gm.to.c) + 0.5, ty = Y(gm.to.r) + 0.5;
      const dx = tx - fx, dy = ty - fy, len = Math.hypot(dx, dy) || 1;
      const x1 = fx + (dx / len) * 0.30, y1 = fy + (dy / len) * 0.30;
      const x2 = tx - (dx / len) * 0.30, y2 = ty - (dy / len) * 0.30;
      svg += `<rect x="${X(gm.from.c) + 0.04}" y="${Y(gm.from.r) + 0.04}" width="0.92" height="0.92" rx="0.1" class="hintcell"/>`;
      svg += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="hintarrow" marker-end="url(#hintHead)"/>`;
    } else {
      const cc = gm.cell;
      svg += `<rect x="${X(cc.c) + 0.04}" y="${Y(cc.r) + 0.04}" width="0.92" height="0.92" rx="0.1" class="hintcell"/>`;
      svg += `<text x="${X(cc.c) + 0.5}" y="${Y(cc.r) + 0.66}" class="hintmark">${gm.kind === 'ac' ? '+' : '×'}</text>`;
    }
  }

  // labels live inside the edge squares so no canvas is spent on a gutter;
  // colour is the opposite square shade for contrast on any theme
  const b = B.bounds();
  const parity = (c, r) => (((c + r) % 2) + 2) % 2 === 1 ? 'on-lt' : 'on-dk';
  const fileRow = flipped ? b.maxR : b.minR;
  const rankCol = flipped ? b.maxC : b.minC;
  // An edge square that is a hole still carries its label, in light ink on the
  // dark pit; skipping it lost most of the letters whenever an edge row was dug
  // out (common in puzzles), and the board had no coordinates at all.
  const tone = (c, r) => (B.hasCell(c, r) ? parity(c, r) : 'on-hole');
  for (let c = b.minC; c <= b.maxC; c++) {
    if (c < 0) continue;                       // "(-1)" belongs in notation, not on a tile
    svg += `<text x="${X(c) + 0.92}" y="${Y(fileRow) + 0.94}" class="lbl insq ${tone(c, fileRow)}" text-anchor="end">${fileLabel(c)}</text>`;
  }
  for (let r = b.minR; r <= b.maxR; r++) {
    svg += `<text x="${X(rankCol) + 0.07}" y="${Y(r) + 0.27}" class="lbl insq ${tone(rankCol, r)}">${rankLabel(r)}</text>`;
  }

  boardEl.innerHTML = svg;
  if (B === game) animateLast(X, Y);
}

// Pieces used to teleport. Now the piece that just moved (or the square, on a
// board move) is drawn at its destination and slid in from where it came from:
// same final DOM, so nothing about rules or rendering changes, it just arrives.
// Keyed on the lastAction object so each move animates exactly once, whoever
// made it (you, the bot, the opponent online, a puzzle reply).
let animatedAction = null;
let skipNextAnim = false;          // a drag already carried the piece there
// Puzzle sign-in gate state. Declared up here because canActNow() reads it and
// can run during the first render, long before the puzzle section is evaluated.
let pzGated = false;          // a guest past their free puzzle: the board is locked until they sign in
let pzRun = false;            // the puzzle on the board came from the run (not the daily, the intro or a link)
const reduceMotion = (function () {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
})();
function animateLast(X, Y) {
  const la = game.lastAction;
  if (la === animatedAction) return;
  animatedAction = la;
  const skip = skipNextAnim; skipNextAnim = false;
  if (!la || !la.from || !la.to || skip || reduceMotion) return;
  const sel = la.kind === 'move' ? `.pc[data-k="${la.to.c},${la.to.r}"]`
            : la.kind === 'movecell' ? `.sq[data-k="${la.to.c},${la.to.r}"]` : null;
  const el = sel && boardEl.querySelector(sel);
  if (!el || !el.animate) return;
  const dx = X(la.from.c) - X(la.to.c), dy = Y(la.from.r) - Y(la.to.r);
  if (la.kind === 'move') el.parentNode.appendChild(el);      // travel above the others
  el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0px, 0px)' }],
    { duration: la.kind === 'move' ? 180 : 320, easing: 'cubic-bezier(.2,.75,.25,1)' });
}

// Anything that reaches innerHTML goes through this. Player names come from a
// text box and, online, from the other machine — neither is trustworthy markup.
function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function keyJS(c, r) { return c + ',' + r; }
function parseKeyJS(k) { const [c, r] = k.split(',').map(Number); return { c, r }; }

// The soft menu tune plays whenever no game demands attention: any full-screen
// overlay (welcome, lobby, profile, tutorial) or a finished game. It stops the
// moment live play resumes.
function updateAmbient() {
  const overlayOpen = ['welcome', 'lobby', 'profile', 'tutorial'].some(function (id) {
    const el = document.getElementById(id);
    return !!el && el.classList.contains('show');
  });
  WCSOUND.setAmbient(overlayOpen || gameOver());
}

// ---- interaction ----------------------------------------------------------
// Which board square is under a screen point (inverts render()'s viewBox).
function squareFromPoint(clientX, clientY) {
  const v = view();
  const rect = boardEl.getBoundingClientRect();
  const M = BOARD_M;
  const bx = ((clientX - rect.left) / rect.width) * (v.cols + 2 * M) - M;
  const by = ((clientY - rect.top) / rect.height) * (v.rows + 2 * M) - M;
  const fx = Math.floor(bx), fy = Math.floor(by);
  return { c: flipped ? v.maxC - fx : v.minC + fx, r: flipped ? v.minR + fy : v.maxR - fy };
}

// Is it the person at this screen's turn to act on the board?
function canActNow() {
  if (gameOver() || aiThinking) return false;
  if (puzzleMode && pzReplyPending) return false;   // the scripted reply is on its way
  if (puzzleMode && pzGated) return false;          // past the free puzzle: sign in first
  if (botEnabled() && game.turn === botSide()) return false;
  if (linkMode() && linkPending) return false;      // their turn — waiting on their link
  if (onlineActive && game.turn !== myColor) return false;   // their move, over the wire
  if (clockFlagged()) return false;
  return true;
}

// ---- premoves ---------------------------------------------------------------
// While the other side is thinking you may queue one piece move. It is played
// the instant it becomes legal and dropped if it is not. Bots and live online
// games only: a puzzle, a correspondence link and two people at one screen
// have nobody to wait for. Board moves cannot be premoved (the squares you
// could carry depend on the move you have not seen yet), and a premoved pawn
// reaching the edge queens.
function premoveSide() {
  if (puzzleMode || gameOver() || browsePly !== null || clockFlagged()) return null;
  if (onlineActive) return myColor;
  if (botEnabled() && !linkMode()) return botSide() === 'white' ? 'black' : 'white';
  return null;
}
function canPremove() { const s = premoveSide(); return !!s && game.turn !== s && !promoOpen(); }
function clearPremove() { const had = !!(premove || preSel); premove = null; preSel = null; return had; }
// a tap on the board while it is the other side's move
function preSquare(c, r) {
  const me = premoveSide();
  const p = game.hasCell(c, r) ? game.get(c, r) : null;
  const mine = !!p && p.color === me;
  if (premove) {                       // any tap drops the queued move; on your own piece it starts a new one
    premove = null; preSel = mine ? { c: c, r: r } : null;
    setMode('normal'); render(); return;
  }
  if (preSel) {
    if (preSel.c === c && preSel.r === r) { preSel = null; render(); return; }
    if (mine) { preSel = { c: c, r: r }; render(); return; }
    if (!game.hasCell(c, r)) { preSel = null; render(); return; }
    premove = { from: preSel, to: { c: c, r: r } }; preSel = null;
    ui.hint.textContent = 'Premove set. It plays as soon as they move; tap the board to cancel.';
    render(); return;
  }
  if (mine) { preSel = { c: c, r: r }; render(); }
}
function tryPremove() {
  if (!premove) return;
  const pm = premove;
  premove = null; preSel = null;
  if (canActNow() && game.turn === premoveSide()) {
    const p = game.hasCell(pm.from.c, pm.from.r) ? game.get(pm.from.c, pm.from.r) : null;
    if (p && p.color === game.turn && game.makeMove(pm.from.c, pm.from.r, pm.to.c, pm.to.r)) {
      done({ kind: 'm', from: pm.from, to: pm.to });
      return;
    }
  }
  render();                            // not legal after all: it is simply dropped
}

// One tap on the board, wherever it came from (a click, or a finger that never moved).
function boardTap(clientX, clientY) {
  if (puzzleMode && pzGated) { askSignIn('puzzles'); return; }
  if (promoOpen()) { closePromo(); return; }
  if (browsePly !== null) { browseTo(null); return; }   // looking at history: first click returns
  const sq = squareFromPoint(clientX, clientY);
  if (!canActNow()) {
    if (canPremove()) { preSquare(sq.c, sq.r); return; }
    if (gt && !gameOver()) gt.waitTaps++;
    return;
  }
  if (premove || preSel) clearPremove();                // your move now: play it by hand
  const before = game.history.length, hadSel = !!selected, hadMode = mode;
  onSquare(sq.c, sq.r);
  // a tap that changed nothing (no move, no selection, no lift) = confusion
  if (gt && game.history.length === before && !selected && !hadSel && mode === hadMode) gt.deadTaps++;
}
boardEl.addEventListener('click', (e) => {
  if (dragSuppressClick) { dragSuppressClick = false; return; }   // a drag already handled it
  boardTap(e.clientX, e.clientY);
});
boardEl.addEventListener('contextmenu', (e) => {       // right-click cancels a premove
  if (clearPremove()) { e.preventDefault(); render(); }
});

// Everything a click (or a drop) on a square means.
// Where a lifted square may legally land: touching the rest of the board, and
// not leaving your own king in check. The engine refuses the rest anyway, and
// drawing them as dashed spots made a check look like it had exits it did not.
function cellTargets(B, c, r) {
  const k = keyJS(c, r), out = new Set();
  if (!B.cells.has(k) || B.board.has(k)) return out;
  for (const t of B._attachTargetsExcluding(k)) {
    if (B._trial(B.turn, function () { B.cells.delete(k); B.cells.add(t); })) out.add(t);
  }
  return out;
}

// Pick up one of your pieces. If it has nowhere to go, say why and show which
// pieces can move: a selected piece with no dots under it just looked frozen
// ("the pieces randomly freeze and I lose"), most often while in check.
function pickPiece(c, r) {
  selected = { c, r }; legal = game.legalMoves(c, r);
  if (!legal.length && ui.hint) {
    let movers = 0;
    for (const [k, pc] of game.board) if (pc.color === game.turn) { const q = parseKeyJS(k); if (game.legalMoves(q.c, q.r).length) movers++; }
    const chk = game.status === 'check', sq = game.canWildcard();
    ui.hint.textContent = !movers
      ? (chk ? 'You are in check and no piece can stop it. ' : 'None of your pieces can move. ') + (sq ? 'Move a square of the board instead: tap an empty square.' : '')
      : (chk ? 'You are in check, and that piece cannot stop it. The highlighted pieces can.'
             : 'That piece has no legal move: it is blocked, or moving it would leave your king in check. The highlighted pieces can move.') +
        (sq ? ' Or move a square of the board.' : '');
  }
  render();
}

function onSquare(c, r) {
  const p = game.hasCell(c, r) ? game.get(c, r) : null;

  if (mode === 'addcell') { if (game.wildcardAddCell(c, r)) done({ kind: 'ac', cell: { c: c, r: r } }); return; }
  if (mode === 'removecell') { if (game.wildcardRemoveCell(c, r)) done({ kind: 'rc', cell: { c: c, r: r } }); return; }

  if (mode === 'movecell') {
    if (!selected) {
      if (game.hasCell(c, r) && !game.get(c, r)) { selected = { c, r }; render(); }
      return;
    }
    if (selected.c === c && selected.r === r) {          // tap it again: put it down
      setMode('normal'); render(); return;
    }
    if (game.wildcardMoveCell(selected.c, selected.r, c, r)) {
      done({ kind: 'mc', from: { c: selected.c, r: selected.r }, to: { c: c, r: r } }); return;
    }
    if (game.hasCell(c, r) && !game.get(c, r)) { selected = { c, r }; render(); return; }
    // Tapping one of your pieces means you wanted to move a piece after all:
    // put the square down and pick the piece up, instead of ignoring the tap.
    if (p && p.color === game.turn) {
      setMode('normal');
      pickPiece(c, r); return;
    }
    return;
  }

  if (selected) {
    // A pawn reaching the edge of the world: ask what it becomes. (Puzzles
    // keep the proven line, which always queens.)
    const sp = game.get(selected.c, selected.r);
    if (sp && sp.type === 'pawn' && !puzzleMode && legal.some(function (m) { return m.c === c && m.r === r; }) &&
        game._atWorldEdge(c, r, sp.color)) {
      openPromo({ c: selected.c, r: selected.r }, { c: c, r: r }, sp.color);
      return;
    }
    if (game.makeMove(selected.c, selected.r, c, r)) {
      done({ kind: 'm', from: { c: selected.c, r: selected.r }, to: { c: c, r: r } }); return;
    }
    if (p && p.color === game.turn) { pickPiece(c, r); return; }
    selected = null; legal = []; render(); return;
  }
  if (p && p.color === game.turn) { pickPiece(c, r); return; }

  // Board turn, nothing selected, empty square: ONE click lifts it. A second
  // click on a dashed spot places it; clicking it again puts it back down.
  if (game.canWildcard() && game.hasCell(c, r) && !p) {
    const inCheck = game.status === 'check';
    if (!cellTargets(game, c, r).size) {
      // nothing legal to do with this one: say so instead of lifting it into a dead end
      ui.hint.textContent = inCheck
        ? 'You are in check, and moving that square does not stop it. Move a piece, or try a square on the line of the check.'
        : game.splitsBoard(keyJS(c, r)) ? 'That square holds the board together. Lifting it would split the board in two, and that is not allowed.'
        : 'That square cannot move right now: every spot for it would leave your king in check.';
      render();
      return;
    }
    setMode('movecell');
    selected = { c, r };
    WCSOUND.play('lift');
    ui.hint.textContent = inCheck
      ? 'Check: only the dashed spots stop it. Click one, or click the square again to cancel.'
      : 'Square lifted — click a dashed spot to place it, or click it again to cancel.';
    render();
  }
}

// ---- promotion ------------------------------------------------------------
// Four pieces over the destination square; Esc or a click elsewhere cancels and
// leaves the pawn selected.
const promoEl = document.getElementById('promoPick');
function promoOpen() { return !!(promoEl && promoEl.classList.contains('show')); }
function closePromo() { if (promoEl) promoEl.classList.remove('show'); }
function openPromo(from, to, color) {
  if (!promoEl) return;
  const set = WCTHEME.get().pieces;
  const sym = function (t) { return 'pc-' + (PIECE_SETS[set] ? set : 'cburnett') + '-' + t; };
  promoEl.innerHTML = ['queen', 'rook', 'bishop', 'knight'].map(function (t) {
    return '<button class="promo-opt" data-t="' + t + '" title="' + t + '" aria-label="Promote to ' + t + '">' +
      '<svg viewBox="0 0 45 45"><use href="#' + sym(t) + '" class="pc ' + (color === 'white' ? 'w' : 'b') + '"/></svg></button>';
  }).join('');
  // sit it over the destination square, kept inside the board
  const v = view(), rect = boardEl.getBoundingClientRect(), wrap = promoEl.parentNode.getBoundingClientRect();
  const sqW = rect.width / (v.cols + 2 * BOARD_M);
  const col = flipped ? v.maxC - to.c : to.c - v.minC, row = flipped ? to.r - v.minR : v.maxR - to.r;
  const left = rect.left - wrap.left + (BOARD_M + col) * sqW;
  const top = rect.top - wrap.top + (BOARD_M + row) * sqW;
  promoEl.style.setProperty('--sq', sqW + 'px');
  promoEl.style.left = Math.max(0, Math.min(left, rect.right - wrap.left - sqW)) + 'px';
  promoEl.style.top = Math.max(0, Math.min(top, rect.bottom - wrap.top - sqW * 4)) + 'px';
  promoEl.classList.add('show');
  promoEl.onclick = function (e) {
    const b = e.target.closest('.promo-opt');
    if (!b) return;
    e.stopPropagation();
    closePromo();
    if (game.makeMove(from.c, from.r, to.c, to.r, b.dataset.t)) {
      done({ kind: 'm', from: from, to: to, promo: b.dataset.t });
    }
  };
}
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  if (promoOpen()) { closePromo(); return; }
  if (clearPremove()) { render(); return; }
  // Esc closes the topmost panel. Welcome, tutorial and onboarding are steps
  // you are taken through, so they are left alone.
  for (const id of ['authModal', 'feedback', 'profile', 'lobby']) {
    const el = document.getElementById(id);
    if (!el || !el.classList.contains('show')) continue;
    if (id === 'lobby') closeLobby(); else el.classList.remove('show');
    if (typeof updateAmbient === 'function') updateAmbient();
    e.stopImmediatePropagation();
    return;
  }
});

// ---- drag to move -----------------------------------------------------------
// Mouse, pen and finger. Three things can be carried: one of your pieces, an
// empty square on your board turn, and a piece for a premove while the other
// side thinks. A press that never moves is a tap and goes to boardTap.
//
// On a touch screen a drag across the board is normally the page scrolling, so
// touchstart is cancelled, but ONLY when the finger lands on something that can
// be carried. Everywhere else the board still scrolls the page. Cancelling
// touchstart also cancels the browser's click, which is why the tap is
// delivered by hand in pointerup.
let drag = null, dragSuppressClick = false;
function dragKind(sq) {
  if (browsePly !== null || promoOpen()) return null;
  const on = game.hasCell(sq.c, sq.r);
  const p = on ? game.get(sq.c, sq.r) : null;
  if (canActNow()) {
    if (mode === 'normal' && p && p.color === game.turn) return 'piece';
    if ((mode === 'normal' || mode === 'movecell') && on && !p && game.canWildcard()) {
      // a selected piece that can move here means the press is that move, not a lift
      if (mode === 'normal' && selected && legal.some(function (m) { return m.c === sq.c && m.r === sq.r; })) return null;
      return 'cell';
    }
    return null;
  }
  if (canPremove() && p && p.color === premoveSide()) return 'pre';
  return null;
}
function dragEnd() {
  drag = null;
  boardEl.classList.remove('dragging', 'dragging-touch');
}
// where a board square sits in the SVG right now (the inverse of squareFromPoint)
function squareXY(c, r) {
  const v = view();
  return { x: flipped ? v.maxC - c : c - v.minC, y: flipped ? r - v.minR : v.maxR - r };
}
function dragPaint(clientX, clientY) {
  const NS = 'http://www.w3.org/2000/svg';
  const pt = boardEl.createSVGPoint(); pt.x = clientX; pt.y = clientY;
  const u = pt.matrixTransform(boardEl.getScreenCTM().inverse());
  const lift = drag.touch ? 0.85 : 0;              // a finger hides what it carries: hold it above
  // the square under the pointer
  const t = squareFromPoint(clientX, clientY);
  let over = boardEl.querySelector('#dragOver');
  if (!over) {
    over = document.createElementNS(NS, 'rect');
    over.id = 'dragOver'; over.setAttribute('class', 'dragover');
    over.setAttribute('width', 1); over.setAttribute('height', 1);
    boardEl.appendChild(over);
  }
  const ok = drag.kind === 'cell'
    ? cellTargets(game, drag.c, drag.r).has(keyJS(t.c, t.r))
    : game.hasCell(t.c, t.r) && !(t.c === drag.c && t.r === drag.r);
  const xy = squareXY(t.c, t.r);
  over.setAttribute('x', xy.x); over.setAttribute('y', xy.y);
  over.style.display = ok ? '' : 'none';

  if (drag.kind === 'cell') {
    let g = boardEl.querySelector('#dragGhost');
    if (!g) {
      g = document.createElementNS(NS, 'rect');
      g.id = 'dragGhost'; g.setAttribute('class', 'dragghost');
      g.setAttribute('width', 1); g.setAttribute('height', 1);
      boardEl.appendChild(g);
    }
    g.setAttribute('x', u.x - 0.5); g.setAttribute('y', u.y - 0.5 - lift);
    return;
  }
  const el = boardEl.querySelector('.pc[data-k="' + drag.c + ',' + drag.r + '"]');
  if (!el) return;
  if (el.parentNode.lastChild !== el) el.parentNode.appendChild(el);   // on top of everything
  el.style.transform = 'translate(' + (u.x - (+el.getAttribute('x') + 0.5)) + 'px, ' +
                                      (u.y - lift - (+el.getAttribute('y') + 0.5)) + 'px)';
  el.style.pointerEvents = 'none';
}
boardEl.addEventListener('pointerdown', function (e) {
  if (e.pointerType !== 'touch' && e.button !== 0) return;
  if (drag) return;                                // a second finger does not steal the first one's piece
  const sq = squareFromPoint(e.clientX, e.clientY);
  const kind = dragKind(sq);
  if (!kind) return;
  drag = { kind: kind, c: sq.c, r: sq.r, x0: e.clientX, y0: e.clientY, id: e.pointerId, active: false,
           touch: e.pointerType === 'touch' };
});
boardEl.addEventListener('touchstart', function (e) {
  if (e.touches.length !== 1) { if (drag) { dragEnd(); render(); } return; }   // two fingers: that is a pinch
  const t = e.touches[0];
  if (dragKind(squareFromPoint(t.clientX, t.clientY))) e.preventDefault();
}, { passive: false });
window.addEventListener('pointermove', function (e) {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.active) {
    if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < (drag.touch ? 8 : 5)) return;
    drag.active = true;
    if (drag.kind === 'piece') {
      selected = { c: drag.c, r: drag.r }; legal = game.legalMoves(drag.c, drag.r); hintMove = null;
    } else if (drag.kind === 'pre') {
      premove = null; preSel = { c: drag.c, r: drag.r };
    } else {
      // lift the square exactly as a tap would, unless it is the one already in hand
      if (!(mode === 'movecell' && selected && selected.c === drag.c && selected.r === drag.r)) {
        if (mode !== 'normal') setMode('normal');
        selected = null; legal = [];
        onSquare(drag.c, drag.r);
      }
      if (mode !== 'movecell' || !selected) { dragEnd(); render(); return; }
    }
    render();
    boardEl.classList.add('dragging');
    if (drag.touch) boardEl.classList.add('dragging-touch');
  }
  dragPaint(e.clientX, e.clientY);
});
window.addEventListener('pointerup', function (e) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; dragEnd();
  if (!d.active) {                               // never moved: it is a tap
    if (d.touch) {                               // ...whose click we cancelled in touchstart
      dragSuppressClick = true;
      setTimeout(function () { dragSuppressClick = false; }, 80);
      boardTap(e.clientX, e.clientY);
    }
    return;
  }
  dragSuppressClick = true;
  setTimeout(function () { dragSuppressClick = false; }, d.touch ? 80 : 0);   // if the click never comes
  const t = squareFromPoint(e.clientX, e.clientY);
  const same = t.c === d.c && t.r === d.r;
  if (d.kind === 'pre') {
    if (same || !canPremove()) { if (!canPremove()) clearPremove(); render(); return; }   // put back: stays picked up
    preSquare(t.c, t.r);
    return;
  }
  if (d.kind === 'cell') {
    // only a dashed spot takes it; anywhere else it stays in hand for a tap
    if (same || !cellTargets(game, d.c, d.r).has(keyJS(t.c, t.r))) { render(); return; }
    const was = game.lastAction;
    skipNextAnim = true;
    onSquare(t.c, t.r);
    if (game.lastAction === was) { skipNextAnim = false; render(); }
    return;
  }
  if (same) { render(); return; }                // put back: stays selected
  const before = game.lastAction;
  skipNextAnim = true;                           // the hand already carried it there
  onSquare(t.c, t.r);
  if (game.lastAction === before) skipNextAnim = false;      // no move happened (or a picker opened)
  if (game.lastAction === before) render();                  // illegal drop: snap home
});
window.addEventListener('pointercancel', function (e) {       // the browser took the gesture (a scroll, a system swipe)
  if (!drag || e.pointerId !== drag.id) return;
  const was = drag.active;
  dragEnd();
  if (was) render();
});

// ---- browsing the game so far ----------------------------------------------
// Arrow keys step through the moves already played, without disturbing the
// game: it is a view, so the position you can actually move in is always the
// live one and any attempt to move snaps back to it.
function browseTo(n) {
  const total = gameActs.length;
  if (n === null || n >= total) {
    browsePly = null; browseGame = null;
  } else {
    browsePly = Math.max(0, Math.min(total, n));
    const g = replayBoard();
    for (let i = 0; i < browsePly; i++) if (!WCAI.applyToGame(g, gameActs[i])) break;
    browseGame = g;
  }
  selected = null; legal = []; hintMove = null;
  paintBrowse();
  render();
  renderLog();
}

function paintBrowse() {
  const el = document.getElementById('browseBar');
  if (!el) return;
  document.body.classList.toggle('browsing', browsePly !== null);
  if (browsePly === null) { el.classList.remove('show'); return; }
  const h = game.history[browsePly - 1];
  el.innerHTML = '<span class="bb-pos">' +
    (browsePly === 0 ? 'Start position' : plyLabel(browsePly - 1) + ' ' + esc(h ? h.text : '')) +
    '</span><span class="bb-of">' + browsePly + ' / ' + gameActs.length + '</span>' +
    '<button class="bb-live">Back to live ✕</button>';
  el.classList.add('show');
}

document.addEventListener('keydown', function (e) {
  // only when a board is actually in front of you
  if (document.querySelector('.lobby.show, .tut.show')) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  if (!gameActs.length) return;
  const at = browsePly === null ? gameActs.length : browsePly;
  if (e.key === 'ArrowLeft') { browseTo(at - 1); e.preventDefault(); }
  else if (e.key === 'ArrowRight') { browseTo(at + 1); e.preventDefault(); }
  else if (e.key === 'Home') { browseTo(0); e.preventDefault(); }
  else if (e.key === 'End' || e.key === 'Escape') { browseTo(null); e.preventDefault(); }
});

document.addEventListener('click', function (e) {
  if (e.target.classList && e.target.classList.contains('bb-live')) browseTo(null);
});

// ---- clocks -----------------------------------------------------------------
// Untimed online games let a losing player simply stop moving. Every game but
// puzzles and link-correspondence can now be timed. White's first move is
// free; after that the side to move runs, and the increment lands after each
// of your moves. Online, the mover reports both clocks with the move and the
// other side takes them as truth; a remote flag waits 1.5s in case their move
// is in flight.
const TC_KEY = 'hollowchess.tc.v1';
const TIME_CONTROLS = { none: null, '1+0': [1, 0], '3+2': [3, 2], '5+3': [5, 3], '10+5': [10, 5], '15+10': [15, 10] };
function tcPref() {
  try { const v = localStorage.getItem(TC_KEY); if (v && Object.prototype.hasOwnProperty.call(TIME_CONTROLS, v)) return v; } catch (e) {}
  return '10+5';
}
const clock = { key: 'none', inc: 0, white: 0, black: 0, running: null, last: 0, flagged: null };
function clockActive() { return clock.key !== 'none' && !puzzleMode && !linkMode(); }
function clockFlagged() { return clockActive() && !!clock.flagged; }
function clockReset(key) {
  const k = (key && Object.prototype.hasOwnProperty.call(TIME_CONTROLS, key)) ? key : tcPref();
  const tc = TIME_CONTROLS[k];
  clock.key = tc ? k : 'none';
  clock.inc = tc ? tc[1] * 1000 : 0;
  clock.white = clock.black = tc ? tc[0] * 60000 : 0;
  clock.running = null; clock.flagged = null; clock.last = 0;
  paintClocks();
}
function clockLeft(side) {
  return clock.running === side ? clock[side] - (performance.now() - clock.last) : clock[side];
}
function clockOnMove(mover) {
  if (!clockActive() || clock.flagged || !mover) return;
  const now = performance.now();
  if (clock.running === mover) clock[mover] = Math.max(0, clock[mover] - (now - clock.last)) + clock.inc;
  clock.running = gameOver() ? null : game.turn;
  clock.last = now;
  paintClocks();
}
function clockSync(c) {
  if (!clockActive() || !c) return;
  if (typeof c.white === 'number') clock.white = c.white;
  if (typeof c.black === 'number') clock.black = c.black;
  clock.running = gameOver() ? null : game.turn;
  clock.last = performance.now();
  paintClocks();
}
function clockFlag(side, fromWire) {
  if (clock.flagged || gameOver()) return;
  clock.flagged = side; clock[side] = 0; clock.running = null;
  if (onlineActive && !fromWire) { try { WCNET.send({ t: 'flag', side: side }); } catch (e) {} }
  endGame(side === 'white' ? 'black' : 'white', 'time');
  paintClocks();
}
function fmtClock(ms) {
  ms = Math.max(0, ms);
  if (ms < 20000) return (ms / 1000).toFixed(1);
  const t = Math.ceil(ms / 1000);
  return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
}
function clockLabel(side) {
  if (onlineActive) return side === myColor ? 'You' : (oppLabel || 'Opponent');
  if (botEnabled()) return side === botSide() ? (activeBot ? activeBot.name : 'Bot') : 'You';
  return side === 'white' ? 'White' : 'Black';
}
function paintClocks() {
  const on = clockActive();
  document.body.classList.toggle('has-clock', on);
  if (!on) return;
  const bottom = flipped ? 'black' : 'white', top = bottom === 'white' ? 'black' : 'white';
  [['clockTop', top], ['clockBottom', bottom]].forEach(function (pair) {
    const el = document.getElementById(pair[0]), side = pair[1];
    if (!el) return;
    const left = clockLeft(side);
    el.className = 'clock-bar' + (clock.running === side ? ' running' : '') +
      (left < 20000 ? ' low' : '') + (clock.flagged === side ? ' flagged' : '');
    el.innerHTML = '<span class="clk-who"><i class="clk-dot ' + side + '"></i>' + esc(clockLabel(side)) +
      '</span><span class="clk-time">' + fmtClock(left) + '</span>';
  });
}
setInterval(function () {
  if (!clockActive() || !clock.running) return;
  if (gameOver()) { clock.running = null; paintClocks(); return; }
  const side = clock.running;
  const remote = onlineActive && side !== myColor;
  if (clockLeft(side) <= (remote ? -1500 : 0)) clockFlag(side);
  else paintClocks();
}, 100);

function done(gm) {
  // In puzzle mode the action has landed on the board but is not yet accepted:
  // the puzzle grades it, and a miss rewinds the position. Nothing else in the
  // game loop applies — there is no opponent to broadcast to and no bot to wake.
  if (gm && gm.kind !== 'm') badgeBump('board');        // a square of the board, moved by hand
  if (puzzleMode) { puzzleSubmit(gm); return; }
  if (gm) gameActs.push(gm);
  afterMove(); updateShare(); netBroadcast(gm); paintNetCard(); maybeAI();
}

// Sound + screen-shake for the action that just landed, read off the game
// state so it covers you, the bot, and the opponent over the wire alike.
// A board move is meant to FEEL different from a piece move: it gets a low
// stone-grind rumble and a little quake instead of a wooden thock.
function actionFX() {
  const last = game.history[game.history.length - 1];
  if (!last) return;
  if (game.lastAction && game.lastAction.kind !== 'move') {
    WCSOUND.play('terrain');
    const wrap = document.querySelector('.board-wrap');
    if (wrap) {
      wrap.classList.remove('quake');
      void wrap.offsetWidth;                    // restart the animation
      wrap.classList.add('quake');
    }
  } else if (last.text.indexOf('O-O') === 0) {
    WCSOUND.play('castle');
  } else if (last.text.indexOf('x') >= 0) {
    WCSOUND.play('capture');
  } else {
    WCSOUND.play('move');
  }
  if (!gameOver() && game.status === 'check') setTimeout(function () { WCSOUND.play('check'); }, 130);
}

// ---- where do games die? -------------------------------------------------
// 87% of games started on a phone never finish, and until now nothing was
// logged between "game_start" and silence. This answers it: when someone
// leaves a live game (tab hidden, page closed, restarted, went to puzzles) we
// log how far in they were, what was on screen and whose turn it was.
// Anonymous, like the rest of WCSTATS.
let gt = null;            // the live game's tracker, or null
let puzzleStarting = false;
function gameMode() {
  if (onlineActive) return 'online';
  if (activeBot) return 'ranked';
  if (botEnabled()) return 'bot';
  if (linkMode()) return 'link';
  return 'hotseat';
}
function gameStarted(props) {
  if (gt && !gt.fresh) gtLeave('restart');
  WCSTATS.track('game_start', props);
  gt = { mode: props.mode, t0: Date.now(), fresh: true, firstMove: false,
         hiddenSent: false, mine: 0, deadTaps: 0, waitTaps: 0 };
}
function gtScreen() {
  const vis = function (id) { const el = document.getElementById(id); return !!(el && el.classList.contains('show')); };
  if (vis('lobby')) return 'lobby';
  if (vis('profile')) return 'profile';
  if (promoOpen()) return 'promo';
  if (document.querySelector('.tut.show, #tutorial.show')) return 'tutorial';
  if (window.scrollY > (boardEl.getBoundingClientRect().height * 0.6)) return 'scrolled';
  return 'board';
}
function gtActs() { try { return onlineActive ? undefined : (encodeActs(gameActs.slice(0, 120)) || undefined); } catch (e) { return undefined; } }
function gtSnapshot(how) {
  const me = localColor();
  return {
    how: how, mode: gt.mode,
    plies: game.history.length, mine: gt.mine,
    boardMoves: gameActs.filter(function (a) { return a && a.kind !== 'm'; }).length,
    secs: Math.round((Date.now() - gt.t0) / 1000),
    // the moves themselves (first 120 plies), so an abandoned game can be replayed
    // to see what the player was looking at; anonymous, like the rest of this
    acts: gtActs(),
    myTurn: game.turn === me && !aiThinking,
    botThinking: !!aiThinking,
    boardTurn: !!(game.canWildcard && game.canWildcard()),
    check: game.status === 'check',
    selected: !!selected,
    deadTaps: gt.deadTaps, waitTaps: gt.waitTaps,
    clock: clock.key,
    myClock: clockActive() ? Math.round(clockLeft(me) / 1000) : null,
    screen: gtScreen(),
    mobile: window.innerWidth < 760,
    w: window.innerWidth, h: window.innerHeight,
  };
}
// how: 'hidden' (tab/app switched away — may come back), 'close', 'restart', 'puzzle'
function gtLeave(how) {
  if (!gt) return;
  if (gameOver() || puzzleMode) { gt = null; return; }
  if (how === 'hidden') {
    if (gt.hiddenSent) return;
    gt.hiddenSent = true; gt.hiddenAt = Date.now();
    WCSTATS.track('game_leave', gtSnapshot(how));
    return;
  }
  if (how === 'close' && gt.hiddenSent) return;      // already told on the way out
  WCSTATS.track('game_leave', gtSnapshot(how));
  gt = null;
}
document.addEventListener('visibilitychange', function () {
  if (!gt) return;
  if (document.visibilityState === 'hidden') gtLeave('hidden');
  else if (gt.hiddenSent && !gt.returned && !gameOver()) {
    gt.returned = true;
    WCSTATS.track('game_return', { mode: gt.mode, plies: game.history.length,
      away: Math.round((Date.now() - (gt.hiddenAt || Date.now())) / 1000) });
  }
});
window.addEventListener('pagehide', function () { gtLeave('close'); });
function gtOnMove(color) {
  if (!gt || color !== localColor()) return;
  gt.mine++;
  if (!gt.firstMove) {
    gt.firstMove = true;
    WCSTATS.track('first_move', { mode: gt.mode, secs: Math.round((Date.now() - gt.t0) / 1000),
      deadTaps: gt.deadTaps, mobile: window.innerWidth < 760 });
  }
}
function gtFinished() { gt = null; }

// ---- resume after reload ------------------------------------------------------
function liveSave() {
  try {
    if (puzzleMode || onlineActive || linkMode() || gameOver() || !gameActs.length) {
      localStorage.removeItem(LIVEKEY); return;
    }
    localStorage.setItem(LIVEKEY, JSON.stringify({
      v: 1, at: Date.now(), acts: gameActs,
      mode: gameMode(), bot: activeBot ? activeBot.id : null, rated: !!ratedGame,
      opp: oppModeEl ? oppModeEl.value : 'bot', side: botSideEl ? botSideEl.value : 'black',
      level: botLevelEl ? botLevelEl.value : '3', flipped: flipped,
      clock: { key: clock.key, white: Math.round(clockLeft('white')), black: Math.round(clockLeft('black')) },
    }));
  } catch (e) {}
}
function liveRestore(s) {
  try {
    activeBot = s.bot ? WCLADDER.liveBot(s.bot) : null;
    if (s.bot && !activeBot) return false;
    ratedGame = !!(s.rated && activeBot);
    resultRecorded = false;
    if (oppModeEl) oppModeEl.value = s.opp || 'bot';
    if (botSideEl) botSideEl.value = s.side || 'black';
    if (botLevelEl && s.level) botLevelEl.value = s.level;
    resetGameState();
    for (const a of s.acts) {
      if (!WCAI.applyToGame(game, a)) throw new Error('replay failed');
      gameActs.push(a);
    }
    if (gameOver()) throw new Error('already over');
    // Clocks come back as they were; the side to move resumes from now, so a
    // reload never costs you time you were not actually there for.
    clockReset(s.clock && s.clock.key ? s.clock.key : 'none');
    if (clock.key !== 'none') {
      clock.white = s.clock.white; clock.black = s.clock.black;
      clock.running = game.turn; clock.last = performance.now();
    }
    gt = { mode: s.mode, t0: Date.now(), fresh: false, firstMove: true, hiddenSent: false, mine: 0, deadTaps: 0, waitTaps: 0 };
    WCSTATS.track('game_resume', { mode: s.mode, plies: game.history.length, away: Math.round((Date.now() - s.at) / 1000) });
    if (activeBot) orientFor(botSide() === 'white' ? 'black' : 'white'); else flipped = !!s.flipped;
    paintOppCard(); applyTutorVisibility(); refreshBotUI(); refreshShareUI();
    runAnalysis(); sync(); render(); liveSave();
    return true;
  } catch (e) {
    console.warn('[resume] could not restore the saved game:', e && e.message);
    try { localStorage.removeItem(LIVEKEY); } catch (e2) {}
    resetGameState();
    return false;
  }
}
document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') liveSave(); });
window.addEventListener('pagehide', liveSave);

function afterMove() {
  const lastH = game.history[game.history.length - 1];
  clockOnMove(lastH ? lastH.color : null);            // before broadcasting: the move carries the clocks
  gtOnMove(lastH ? lastH.color : null);
  browsePly = null; browseGame = null; paintBrowse();   // a move snaps back to live
  selected = null; legal = []; hintMove = null;
  setMode('normal');
  actionFX();
  runAnalysis();
  if (gameOver()) clearPremove();
  sync(); render();
  liveSave();
  // a queued premove answers at once; the short beat lets their move be seen land
  if (premove) { const g = aiGen; setTimeout(function () { if (g === aiGen) tryPremove(); }, 140); }
}

// ---- bot opponent ---------------------------------------------------------
const oppModeEl = document.getElementById('oppMode');
const botSideEl = document.getElementById('botSide');
const botLevelEl = document.getElementById('botLevel');
const botBlurbEl = document.getElementById('botBlurb');
let aiThinking = false;
let aiGen = 0;              // bumped on every reset; stale bot timers see it and abort
let endSounded = false;     // play the game-over jingle exactly once per game
// Sign-up nudge: a guest who just won is the person most likely to want their
// rating kept. Asked on wins only, a few times per device, never to the signed in.
const NUDGEKEY = 'hollowchess.savenudge.v1';
const NUDGE_MAX = 4;
let nudgeThisGame = false;
// Where the sign-in was started from, for the signup event. Kept in
// sessionStorage because Google sign-in leaves the page and comes back.
const VIAKEY = 'hollowchess.authvia';
function setAuthVia(v) { try { sessionStorage.setItem(VIAKEY, JSON.stringify({ v: v, t: Date.now() })); } catch (e) {} }
function takeAuthVia() {
  try {
    const o = JSON.parse(sessionStorage.getItem(VIAKEY) || 'null');
    sessionStorage.removeItem(VIAKEY);
    return (o && Date.now() - o.t < 20 * 60000) ? o.v : '';
  } catch (e) { return ''; }
}
function nudgeCount() { try { return +localStorage.getItem(NUDGEKEY) || 0; } catch (e) { return NUDGE_MAX; } }
function wantsNudge(won) {
  if (!won || puzzleMode) return false;
  if (!(WCCLOUD.enabled && WCCLOUD.enabled()) || (WCCLOUD.currentUser && WCCLOUD.currentUser())) return false;
  return nudgeCount() < NUDGE_MAX;
}

const linkMode = () => oppModeEl && oppModeEl.value === 'link';
let linkPending = false;          // true after your move: waiting on your friend
const botEnabled = () => oppModeEl && oppModeEl.value === 'bot';
const botSide = () => (botSideEl ? botSideEl.value : 'black');
function gameOver() { return game.isOver(); }

function refreshBotUI() {
  const on = botEnabled();
  if (botLevelEl) botLevelEl.disabled = !on;
  if (botSideEl) botSideEl.disabled = !on;
  document.body.classList.toggle('no-bot', !on);   // hide bot-only settings, not grey them out
  if (botBlurbEl) {
    const lv = WCAI.levelById(botLevelEl ? botLevelEl.value : 3);
    botBlurbEl.textContent = on ? `${lv.name} — ${lv.blurb}` : 'Two players, one screen.';
  }
}

// A newcomer's first game: on its first board turn (Black's first move) the bot
// moves a square. Left alone the weak bots never touch the board in the opening,
// so the game looked like ordinary chess for the first minute, which is when
// most first games were abandoned. One square, picked by a short search that is
// told to prefer a board move unless it costs real material.
function firstGameShowcase() {
  try {
    if (!firstGame || activeBot || game.history.length !== 1 || !game.canWildcard()) return null;
    const w = Object.assign({}, WCAI.DEFAULT_WEIGHTS, { kindBias: { mc: 400 } });
    const res = WCAI.Pos.fromGame(game, w).search({ depth: 2, K: 8, movetime: 400, jitter: 0, seed: 7 });
    const gm = res && res.move ? WCAI.moveToGame(res.move) : null;
    return gm && gm.kind === 'mc' ? gm : null;
  } catch (e) { return null; }
}
function maybeAI() {
  if (puzzleMode) return;              // a puzzle has a scripted opponent, not a bot
  if (!botEnabled() || aiThinking || gameOver()) return;
  if (game.turn !== botSide()) return;
  aiThinking = true;
  const myGen = aiGen;
  const lv = WCAI.levelById(botLevelEl ? botLevelEl.value : 3);
  ui.hint.textContent = `${activeBot ? activeBot.name : lv.name} is thinking…`;
  setTimeout(() => {
    // The game may have been reset or switched mode while we were queued.
    if (myGen !== aiGen || !botEnabled() || gameOver() || game.turn !== botSide()) {
      aiThinking = false;
      return;
    }
    // Search now, answer later: every bot replies on the same human-feeling
    // clock — roughly a second — whether its search took 5 ms or 1 s.
    // Instant replies read as a computer; wildly varying ones read as lag.
    const t0 = Date.now();
    let gmBot = null;
    try {
      const pos = activeBot
        ? WCAI.Pos.fromGame(game, WCLADDER.weightsFor(activeBot))
        : WCAI.Pos.fromGame(game);
      // Thinking time comes out of the bot's clock too: cap it to a slice of
      // what is left, so a fast time control speeds the bot up, not flags it.
      let persona = activeBot ? activeBot.search : null;
      if (clockActive()) {
        const cap = Math.max(60, clockLeft(botSide()) / 40);
        const base = persona || lv;
        persona = Object.assign({}, base, { movetime: Math.min(base.movetime || 1200, cap) });
      }
      const res = persona
        ? WCAI.chooseMoveFor(pos, persona)
        : WCAI.chooseMove(pos, lv.id);
      gmBot = firstGameShowcase() || WCAI.moveToGame(res.move);
    } catch (e) { gmBot = null; }
    // The pause is for feel, not strength. On a clock it must never be what
    // loses the game: it shrinks to a small slice of the time left (a 1+0 game
    // used to leave the bot flagging on a fixed ~1.1s a move).
    let feel = 900 + Math.random() * 400;
    if (clockActive()) feel = Math.min(feel, clockLeft(botSide()) / 40);
    const wait = Math.max(0, feel - (Date.now() - t0));
    setTimeout(() => {
      if (myGen !== aiGen || !botEnabled() || gameOver() || game.turn !== botSide()) {
        aiThinking = false;
        return;
      }
      try {
        if (gmBot && WCAI.applyToGame(game, gmBot)) {
          gameActs.push(gmBot);                       // keep the bot's action for replay
        } else {
          outer: for (const [k, p] of game.board) {
            if (p.color !== game.turn) continue;
            const [c, r] = k.split(',').map(Number);
            for (const m of game.legalMoves(c, r)) if (game.makeMove(c, r, m.c, m.r)) {
              gameActs.push({ kind: 'm', from: { c: c, r: r }, to: { c: m.c, r: m.r } });
              break outer;
            }
          }
        }
      } finally {
        aiThinking = false;
        afterMove();
        maybeAI();
      }
    }, wait);
  }, 30);
}

if (oppModeEl) oppModeEl.addEventListener('change', () => { refreshBotUI(); refreshShareUI(); maybeAI(); });
if (botSideEl) botSideEl.addEventListener('change', () => { refreshBotUI(); maybeAI(); });
if (botLevelEl) botLevelEl.addEventListener('change', refreshBotUI);

// ---- tutor ----------------------------------------------------------------
const anaOnEl = document.getElementById('anaOn');
const anaDepthEl = document.getElementById('anaDepth');
const hintBtn = document.getElementById('hintBtn');

let anaKey = null;          // ply count the cached analysis describes
let anaStm = 0;             // side-to-move score at that position
let anaBest = null;         // best action there
const quality = [];         // quality[i] grades history[i]

const anaOn = () => !anaOnEl || anaOnEl.checked;
const anaDepth = () => (anaDepthEl ? +anaDepthEl.value : 3);

// One search per ply: evaluates the new position AND grades the move that
// produced it, using the cached eval of the position before it.
function runAnalysis() {
  if (!anaOn()) { anaKey = null; paintEval(null); return; }
  const key = game.history.length;
  if (gameOver()) {
    // Resignation/agreement ends play, not the position. Do not invent a mate
    // score or grade the previous move as a forced win because someone quit.
    if (game.endReason) {
      const res = WCAN.analyse(game, anaDepth(), 900);
      anaKey = key; anaStm = res.stmScore; anaBest = null;
      paintEval(Object.assign({}, res, { best: null }));
      return;
    }
    // the move that ended the game was, by definition, not a mistake
    if (key - 1 >= 0 && anaKey === key - 1) quality[key - 1] = WCAN.classify(0);
    const finalWhite = game.status === 'checkmate' ? (game.winner === 'white' ? WCAN.MATE : -WCAN.MATE) : 0;
    anaKey = key; anaStm = 0; anaBest = null;
    paintEval({ whiteScore: finalWhite, best: null, depth: 0 });
    return;
  }
  const res = WCAN.analyse(game, anaDepth(), 900);
  gradePrevious(key, res.stmScore);
  anaKey = key; anaStm = res.stmScore; anaBest = res.best;
  paintEval(res);
}

// Grade history[key-1] from the side-to-move score at the position after it.
function gradePrevious(key, newStmScore) {
  const idx = key - 1;
  if (idx < 0 || anaKey !== idx) return;         // no cached "before" eval
  const before = WCAN.clamp(anaStm);             // mover POV: best available
  const after = WCAN.clamp(-newStmScore);        // mover POV: what they got
  quality[idx] = WCAN.classify(before - after);
}

function paintEval(res) {
  if (!res) {
    if (ui.evalFill) ui.evalFill.style.height = '50%';
    if (ui.evalNum) { ui.evalNum.textContent = '–'; ui.evalNum.className = 'evalbar-num'; }
    if (ui.anaLine) ui.anaLine.textContent = 'Analysis off';
    if (ui.anaWhy) ui.anaWhy.textContent = '';
    if (ui.lastQuality) ui.lastQuality.innerHTML = '';
    if (ui.accuracy) ui.accuracy.textContent = '';
    return;
  }
  const pct = WCAN.evalToPct(res.whiteScore);
  if (ui.evalFill) ui.evalFill.style.height = pct + '%';
  if (ui.evalNum) {
    ui.evalNum.textContent = WCAN.fmtScore(res.whiteScore);
    ui.evalNum.className = 'evalbar-num ' + (res.whiteScore >= 0 ? 'pos' : 'neg');
  }
  if (ui.anaLine) {
    ui.anaLine.textContent = res.best
      ? `Best: ${WCAN.describe(WCAI.moveToGame(res.best), game)}   ·   depth ${res.depth}`
      : (gameOver() ? 'Game over' : '—');
  }
  if (ui.anaWhy) ui.anaWhy.textContent = res.best ? WCAN.explain(WCAI.moveToGame(res.best), game) : '';

  const lastIdx = game.history.length - 1;
  if (ui.lastQuality) {
    const q = quality[lastIdx];
    const who = lastIdx >= 0 && game.history[lastIdx] ? (game.history[lastIdx].color === 'white' ? 'White' : 'Black') : '';
    ui.lastQuality.innerHTML = q
      ? `<span class="q q-${q.key}">${q.mark} ${q.label}</span><span class="q-meta">${who}${q.loss > 12 ? ` · −${(q.loss / 100).toFixed(2)}` : ''}</span>`
      : '';
  }
  if (ui.accuracy) {
    const lw = [], lb = [];
    game.history.forEach((h, i) => {
      const q = quality[i]; if (!q) return;
      (h.color === 'white' ? lw : lb).push(q.loss);
    });
    const aw = WCAN.accuracy(lw), ab = WCAN.accuracy(lb);
    ui.accuracy.textContent = (aw != null || ab != null)
      ? `Accuracy · White ${aw != null ? aw + '%' : '–'} · Black ${ab != null ? ab + '%' : '–'}` : '';
  }
}

if (hintBtn) hintBtn.addEventListener('click', () => {
  if (gameOver()) return;
  if (hintMove) { hintMove = null; render(); return; }          // toggle off
  let best = (anaKey === game.history.length) ? anaBest : null;
  if (!best) {
    const res = WCAN.analyse(game, anaDepth(), 900);
    best = res.best;
    anaKey = game.history.length; anaStm = res.stmScore; anaBest = best;
    paintEval(res);
  }
  hintMove = best;
  render();
});
if (anaOnEl) anaOnEl.addEventListener('change', () => { anaKey = null; runAnalysis(); });
if (anaDepthEl) anaDepthEl.addEventListener('change', () => { anaKey = null; runAnalysis(); });

// ---- orientation, resign, draw, dev mode ----------------------------------
const flipBtn = document.getElementById('flipBtn');
const drawBtn = document.getElementById('drawBtn');
const resignBtn = document.getElementById('resignBtn');
// the LIVE board's bar specifically — '.evalbar' alone would match the review
// board's bar first, since the profile overlay sits earlier in the DOM
const evalBarEl = document.querySelector('.board-row > .evalbar');

// Point the board at whoever the local player is.
function orientFor(color) {
  flipped = (color === 'black');
  render();
}

// The engine is invisible during live play, full stop — no eval, no best
// move, no grades until the game ends. ?dev=1 in the URL is the only override,
// for development. Analysis still runs each ply so the post-game report is
// complete.
const devOn = () => /[?&]dev=1/.test(location.search);
function analysisVisible() { return devOn() || gameOver(); }

function applyTutorVisibility() {
  const show = analysisVisible();
  if (evalBarEl) evalBarEl.style.display = show ? '' : 'none';
  if (hintBtn) { hintBtn.disabled = !show || gameOver(); hintBtn.style.opacity = hintBtn.disabled ? '.4' : ''; }
  if (ui.anaLine) ui.anaLine.style.display = show ? '' : 'none';
  if (ui.anaWhy) ui.anaWhy.style.display = show ? '' : 'none';
  if (ui.lastQuality) ui.lastQuality.style.display = show ? '' : 'none';
  if (ui.accuracy) ui.accuracy.style.display = show ? '' : 'none';
  if (!show && hintMove) { hintMove = null; render(); }
  const log = document.getElementById('log');
  if (log) log.classList.toggle('hide-grades', !show);
  // The move log and the whole analysis panel are POST-GAME: during live play
  // the board tells the story, and the full annotated report appears with the
  // result. (?dev=1 shows everything live.)
  const logWrap = document.querySelector('.log-wrap');
  if (logWrap) logWrap.style.display = show ? '' : 'none';
  const tutorGroup = document.querySelector('.tutor-group');
  if (tutorGroup) tutorGroup.style.display = show ? '' : 'none';
}

if (flipBtn) flipBtn.addEventListener('click', function () { flipped = !flipped; render(); });

const soundBtn = document.getElementById('soundBtn');
function paintSound() {
  if (!soundBtn) return;
  // line icons, not emoji: emoji render differently on every OS and read as clip-art
  soundBtn.innerHTML = '<svg class="ico" viewBox="0 0 24 24"><path d="M11 5.5 6.5 9H3.5v6h3l4.5 3.5z"/>' +
    (WCSOUND.isMuted() ? '<path d="m15.5 9.5 5 5m0-5-5 5"/>'
                       : '<path d="M15.2 9a4.2 4.2 0 0 1 0 6M18 6.4a8 8 0 0 1 0 11.2"/>') + '</svg>';
  soundBtn.title = WCSOUND.isMuted() ? 'Sound is off' : 'Sound is on';
}
if (soundBtn) soundBtn.addEventListener('click', function () {
  WCSOUND.toggle();
  paintSound();
  if (!WCSOUND.isMuted()) WCSOUND.play('move');    // audible confirmation
});
paintSound();

// Menu music is opt-in (off by default); the checkbox lives in Appearance.
const musicOnEl = document.getElementById('musicOn');
if (musicOnEl) {
  musicOnEl.checked = WCSOUND.musicEnabled();
  musicOnEl.addEventListener('change', function () {
    WCSOUND.setMusic(musicOnEl.checked);
    updateAmbient();                 // start/stop for the current screen right away
  });
}

// Which colour does the person at this keyboard control?
function localColor() {
  if (onlineActive) return myColor;
  if (botEnabled()) return botSide() === 'white' ? 'black' : 'white';
  return game.turn;                       // hotseat: whoever is to move
}

function endGame(winner, reason) {
  game.winner = winner;
  game.status = winner ? 'checkmate' : 'stalemate';
  game.endReason = reason || null;
  hintMove = null; anaBest = null; anaKey = null;
  runAnalysis();
  sync(); render();
}

if (resignBtn) resignBtn.addEventListener('click', function () {
  if (gameOver()) return;
  const me = localColor();
  if (!confirm('Resign this game?')) return;
  if (netOnline()) WCNET.send({ t: 'resign' });
  endGame(me === 'white' ? 'black' : 'white', 'resignation');
});

if (drawBtn) drawBtn.addEventListener('click', function () {
  if (gameOver()) return;
  if (netOnline()) {
    WCNET.send({ t: 'drawoffer' });
    ui.hint.textContent = 'Draw offered \u2014 waiting for their answer.';
    return;
  }
  if (activeBot) {
    // The bot accepts only when the position is not going its way.
    const res = WCAN.analyse(game, 3, 700);
    const botColor = botSide();
    const botScore = botColor === 'white' ? res.whiteScore : -res.whiteScore;
    if (botScore < -60) { endGame(null, 'agreement'); }
    else { ui.hint.textContent = activeBot.name + ' declines the draw.'; }
    return;
  }
  if (confirm('Both players agree to a draw?')) endGame(null, 'agreement');
});

// ---- ladder, lobby and ratings --------------------------------------------
const lobbyEl = document.getElementById('lobby');
const botListEl = document.getElementById('botList');
const oppCardEl = document.getElementById('oppCard');
const eloChipEl = document.getElementById('eloChip');

let activeBot = null;        // ladder bot currently being played, or null
let ratedGame = false;       // does this game move your Elo?
let resultRecorded = false;  // guard: score each game exactly once

const youNameEl = document.getElementById('youName');
if (youNameEl) youNameEl.addEventListener('change', function () {
  const p = WCLADDER.getProfile();
  const typed = (youNameEl.value || '').trim().slice(0, 16);
  p.name = typed || 'You';
  p.nameChosen = !!typed;               // a name the human actually picked — never auto-scrub it
  WCLADDER.saveProfile(p);
  youNameEl.value = p.name === 'You' ? '' : p.name;
  renderLeaderboard();
  syncProfileUp();
});

function myName() {
  const n = WCLADDER.getProfile().name;
  return (n && n !== 'You') ? n : 'Anonymous';
}

function paintProfile() {
  const p = WCLADDER.getProfile();
  if (youNameEl && document.activeElement !== youNameEl) youNameEl.value = p.name === 'You' ? '' : p.name;
  if (eloChipEl) eloChipEl.textContent = '\u2605 ' + p.elo;
  const youElo = document.getElementById('youElo');
  const youRec = document.getElementById('youRecord');
  if (youElo) youElo.textContent = p.elo;
  if (youRec) youRec.textContent = p.wins + 'W \u00b7 ' + p.losses + 'L \u00b7 ' + p.draws + 'D';
  // "500 · 0W 0L 0D" tells someone who has not played yet nothing; it appears with the first rated game
  const lob = document.getElementById('lobby');
  if (lob) lob.classList.toggle('fresh', !(p.wins + p.losses + p.draws) && !(WCCLOUD.currentUser && WCCLOUD.currentUser()));
}

function paintOppCard() {
  if (!oppCardEl) return;
  if (!activeBot) { oppCardEl.innerHTML = ''; oppCardEl.style.display = 'none'; return; }
  oppCardEl.style.display = 'flex';
  const st = WCLADDER.stakes(activeBot.id);
  const stakeText = ratedGame ? ('Rated \u00b7 win +' + st.win + ' / lose ' + st.loss) : 'Casual';
  oppCardEl.innerHTML =
    '<span class="oc-ico">' + activeBot.emoji + '</span>' +
    '<span class="oc-body"><span class="oc-name">' + esc(activeBot.name) +
    '<span class="oc-elo">' + activeBot.elo + '</span></span>' +
    '<span class="oc-style">' + activeBot.style + '</span>' +
    '<span class="oc-stakes">' + stakeText + '</span></span>';
}

function renderLobby() {
  paintProfile();
  if (!botListEl) return;
  const rows = WCLADDER.ranked();
  botListEl.innerHTML = rows.map(function (b) {
    const st = WCLADDER.stakes(b.id);
    const tag = Math.abs(b.gap) <= 120 ? 'even' : (b.gap > 0 ? 'harder' : 'easier');
    const tagText = tag === 'even' ? 'fair fight'
      : (b.gap > 0 ? ('+' + b.gap + ' above you') : (b.gap + ' below you'));
    return '<button type="button" class="bot-row" data-bot="' + esc(b.id) + '" title="Play ' + esc(b.name) + ' (rated)">' +
      '<span class="br-ico">' + b.emoji + '</span>' +
      '<span class="br-main">' +
        '<span class="br-top"><span class="br-name">' + esc(b.name) + '</span></span>' +
        '<span class="br-style">' + esc(b.style) + '</span>' +
      '</span>' +
      '<span class="br-right">' +
        '<span class="br-elo">' + b.elo + '</span>' +
        '<span class="br-odds">' + b.winChance + '% win</span>' +
      '</span></button>';
  }).join('');
  const count = document.getElementById('poolCount');
  if (count) count.textContent = '(' + rows.length + ')';
}

// any bot on the ladder can be challenged directly, as a rated game
if (botListEl) botListEl.addEventListener('click', function (e) {
  const row = e.target.closest('.bot-row[data-bot]');
  if (!row || !leaveLiveGame()) return;
  startMatch(row.dataset.bot);
});

function openLobby() {
  // home is the base; "back to the board" only means something when a game or puzzle is waiting there
  lobbyEl.classList.toggle('ingame', !!(puzzleMode || (gameActs.length && !gameOver())));
  lobbyEl.classList.toggle('newcomer', firstVisit());
  renderLobby(); renderLeaderboard(); resetQueueUI(); lobbyEl.classList.add('show'); updateAmbient();
  paintDailyCard(); dailyFetch(); paintArenaCard();
  if (pendingOnboard) { const r = pendingOnboard; pendingOnboard = null; maybeOnboard(r); }
}

// Everyone in the pool plus you, ranked. Bot ratings drift, so this moves.
// Signed in, the cloud's registered players are BLENDED with the resident
// pool rather than replacing it — with two humans registered, a humans-only
// board is a very lonely place.
function lbRows(el, rows) {
  el.innerHTML = rows.map(function (r, i) {
    return '<div class="lb-row' + (r.you ? ' you' : '') + '">' +
      '<span class="lb-rank">' + (i + 1) + '</span>' +
      '<span class="lb-name">' + esc(r.name) + '</span>' +
      '<span class="lb-elo">' + r.elo + '</span></div>';
  }).join('');
}

function renderLeaderboard() {
  const el = document.getElementById('leaderboard');
  if (!el) return;
  const me = WCLADDER.getProfile();
  const myName = (me.name && me.name !== 'You') ? me.name : 'You';
  if (WCCLOUD.enabled()) {
    WCCLOUD.leaderboard(100).then(function (rows) {
      if (!rows || !rows.length) return;            // fall back to what is drawn below
      const humans = rows.map(function (r) {
        // 'You' is the default name, not an identity: several accounts carry it, and none of them is this player
        return { name: r.name, elo: r.elo, you: r.name === me.name && me.name !== 'You', human: true };
      });
      const iAmListed = humans.some(function (h) { return h.you; });
      const all = humans
        .concat(iAmListed ? [] : [{ name: myName, elo: me.elo, you: true, human: true }])
        .sort(function (a, b) { return b.elo - a.elo; });
      lbRows(el, all);
    }).catch(function () {});
  }
  if (!el.children.length) lbRows(el, [{ name: myName, elo: me.elo, you: true, human: true }]);
  let note = document.getElementById('lbGuest');
  if (!note) {
    note = document.createElement('div'); note.id = 'lbGuest'; note.className = 'guest-cta';
    note.innerHTML = '<span>Only you can see your row.</span><button type="button" class="guest-cta-btn" data-gate="board">Sign in to be listed</button>';
    el.insertAdjacentElement('afterend', note);
  }
  note.hidden = !isGuest();
}

// ---- online play (real-time, peer to peer) ---------------------------------
const roomBoxEl = document.getElementById('roomBox');
const roomStateEl = document.getElementById('roomState');
const roomLinkEl = document.getElementById('roomLink');
const joinCodeEl = document.getElementById('joinCode');
const netCardEl = document.getElementById('netCard');

let netSession = null;      // { cancel } for the active host/join/search
let onlineActive = false;   // a live game is running over the wire
// Humans are STRICTLY preferred in matchmaking, but only within 250 Elo. Set
// to my rating when a matchmade search begins; null for friend rooms, where
// any rating gap is welcome. Checked on the hello handshake below.
let matchmadeEloGate = null;
let myColor = null;         // which side this browser controls
let oppLabel = null;        // what to show for the person on the other end
let oppRecord = null;       // their { w, l, d } from the hello handshake

function netOnline() { return onlineActive && WCNET.connected(); }

function paintNetCard() {
  if (!netCardEl) return;
  if (!onlineActive) { netCardEl.style.display = 'none'; netCardEl.innerHTML = ''; return; }
  const live = WCNET.connected();
  const yourTurn = game.turn === myColor;
  netCardEl.style.display = 'flex';
  netCardEl.innerHTML =
    '<span class="nc-dot ' + (live ? 'live' : 'dead') + '"></span>' +
    '<span class="nc-body">' +
      '<span class="nc-name">' + esc(oppLabel || 'Opponent') + '</span>' +
      '<span class="nc-meta">' + (live
        ? ((oppRecord ? (oppRecord.w + 'W ' + oppRecord.l + 'L ' + oppRecord.d + 'D | ') : '') + 'You are ' + myColor + ' \u00b7 ' + (yourTurn ? 'your move' : 'their move'))
        : 'disconnected') + '</span>' +
    '</span>';
}

function showRoomBox(msg, link) {
  if (!roomBoxEl) return;
  roomBoxEl.classList.add('show');
  if (roomStateEl) roomStateEl.textContent = msg;
  if (roomLinkEl && link !== undefined) roomLinkEl.value = link;
}
function hideRoomBox() { if (roomBoxEl) roomBoxEl.classList.remove('show'); }

// Begin a networked game once the two peers are connected.
function startOnlineGame(isHost, label, forcedColor) {
  if (netSession && netSession.cancel && netSession.settled !== true) netSession.settled = true;
  onlineActive = true;
  gameStarted({
    mode: 'online', opponent: 'human',
    signedIn: !!(WCCLOUD.currentUser && WCCLOUD.currentUser()),
  });
  activeBot = null;
  ratedGame = false;              // friendlies never touch your rating
  resultRecorded = false;
  myColor = forcedColor || (isHost ? 'white' : 'black');
  oppLabel = label || 'Online opponent';
  if (oppModeEl) oppModeEl.value = 'human';   // no local bot should ever move
  resetGameState();
  hideRoomBox();
  closeLobby();
  paintOppCard(); paintNetCard();
  refreshBotUI(); refreshShareUI();
  orientFor(myColor);
  applyTutorVisibility();
  runAnalysis(); sync(); render();
  WCSOUND.play('notify');
  // The host owns the opening position and tells the guest which side they got.
  const myP = WCLADDER.getProfile();
  WCNET.send({ t: 'hello', name: myName(), elo: myP.elo, w: myP.wins, l: myP.losses, d: myP.draws });
  if (isHost) {
    WCNET.send({ t: 'start', state: WCSHARE.encode(game), youAre: myColor === 'white' ? 'black' : 'white', tc: clock.key });
  }
}

// Push the move we just played to the other side.
function netBroadcast(gm) {
  if (!netOnline() || !gm) return;
  WCNET.send({ t: 'act', gm: gm, state: WCSHARE.encode(game),
    clock: clockActive() ? { white: clock.white, black: clock.black } : null });
}

// Apply what the opponent sent. Trust their action, but verify against the
// position they claim to be in; on any mismatch, take their position as truth.
function netApply(msg) {
  if (!msg || !msg.t) return;
  if (msg.t === 'hello') {
    // Matchmade pairing more than 250 Elo apart: politely bail to the bot pool.
    if (matchmadeEloGate != null && typeof msg.elo === 'number' && isFinite(msg.elo)
        && Math.abs(msg.elo - matchmadeEloGate) > 250) {
      const myElo = matchmadeEloGate;
      matchmadeEloGate = null;
      try { WCNET.send({ t: 'toofar' }); } catch (e) {}
      WCNET.destroy(); onlineActive = false; paintNetCard();
      ui.hint.textContent = 'Closest player was too far in rating - matching you from the pool.';
      searchPool(myElo);
      return;
    }
    matchmadeEloGate = null;               // pairing accepted
    const nm = String(msg.name || '').slice(0, 16).replace(/[<>&]/g, '');
    oppLabel = nm || 'Anonymous';
    if (typeof msg.elo === 'number' && isFinite(msg.elo)) oppLabel += ' (' + Math.round(msg.elo) + ')';
    oppRecord = (typeof msg.w === 'number') ? { w: msg.w | 0, l: msg.l | 0, d: msg.d | 0 } : null;
    paintNetCard();
    return;
  }
  if (msg.t === 'toofar') {
    const myElo = matchmadeEloGate != null ? matchmadeEloGate : WCLADDER.getProfile().elo;
    matchmadeEloGate = null;
    WCNET.destroy(); onlineActive = false; paintNetCard();
    ui.hint.textContent = 'Closest player was too far in rating - matching you from the pool.';
    searchPool(myElo);
    return;
  }
  if (msg.t === 'start') {
    try { WCSHARE.decode(msg.state, game); } catch (e) {}
    if (msg.youAre === 'white' || msg.youAre === 'black') myColor = msg.youAre;
    clockReset(msg.tc || 'none');            // the host's time control rules both sides
    quality.length = 0; anaKey = null;
    orientFor(myColor);
    runAnalysis(); sync(); render(); paintNetCard();
    return;
  }
  if (msg.t === 'act') {
    if (msg.gm) gameActs.push(msg.gm);
    let ok = false;
    try { ok = WCAI.applyToGame(game, msg.gm); } catch (e) { ok = false; }
    if (ok && msg.state && WCSHARE.encode(game) !== msg.state) ok = false;
    if (!ok) {
      try { WCSHARE.decode(msg.state, game); quality.length = 0; anaKey = null; }
      catch (e) { return; }
    }
    selected = null; legal = []; hintMove = null;
    setMode('normal');
    clockSync(msg.clock);
    actionFX();
    runAnalysis(); sync(); render(); paintNetCard();
    return;
  }
  if (msg.t === 'flag') {
    if (msg.side === 'white' || msg.side === 'black') clockFlag(msg.side, true);
    return;
  }
  if (msg.t === 'resign') {
    endGame(myColor, 'resignation');
    return;
  }
  if (msg.t === 'drawoffer') {
    if (confirm('Your opponent offers a draw. Accept?')) {
      WCNET.send({ t: 'drawaccept' });
      endGame(null, 'agreement');
    } else {
      WCNET.send({ t: 'drawdecline' });
    }
    return;
  }
  if (msg.t === 'drawaccept') { endGame(null, 'agreement'); return; }
  if (msg.t === 'drawdecline') { ui.hint.textContent = 'Draw declined.'; return; }
}

function netHandlers(labelWhenJoined) {
  return {
    onOpen: function (info) {
      showRoomBox('Send this link to a friend', info.link);
    },
    onPeer: function (info) {
      let color;
      if (info.host) {
        const pick = document.getElementById('roomSide');
        const want = pick ? pick.value : 'random';
        color = want === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : want;
      }
      startOnlineGame(info.host, labelWhenJoined, color);
    },
    onData: netApply,
    onClose: function () {
      onlineActive = false; paintNetCard();
      ui.hint.textContent = 'Your opponent disconnected.';
    },
    onRetry: function (n) {
      showRoomBox('Still trying to reach your friend\u2026 (' + (n + 1) + ' of 3)', roomLinkEl ? roomLinkEl.value : '');
    },
    onError: function (e) {
      const msg = e && e.message === 'room not found'
        ? 'Could not reach that room. Ask your friend to keep Hollow Chess open on their screen, then try the link again.'
        : 'Could not connect: ' + (e && e.message ? e.message : 'unknown error') + '. Check the code, or try again.';
      showRoomBox(msg, roomLinkEl ? roomLinkEl.value : '');
    },
  };
}

// Leaving a live game for something else. A rated or online game you have
// played into counts as a resignation (it used to vanish: no loss, no record,
// which was both a lost game and a free rating dodge). Before two plies it is
// an abort. Casual games just go, they come back via resume if reloaded.
function liveCounts() {
  if (gameOver() || puzzleMode) return false;
  if (onlineActive) return true;
  return !!(activeBot && ratedGame && game.history.length >= 2);
}
function leaveLiveGame() {
  if (!liveCounts()) return true;
  if (!confirm('Leave this game? It counts as a resignation.')) return false;
  const me = localColor();
  if (netOnline()) WCNET.send({ t: 'resign' });
  endGame(me === 'white' ? 'black' : 'white', 'resignation');   // scores and logs it
  return true;
}

function hostRoom() {
  matchmadeEloGate = null;                 // friend rooms welcome any rating gap
  if (!WCNET.available()) {
    showRoomBox('Online play needs the network library, which failed to load. Check your connection and reload.', '');
    return;
  }
  if (netSession && netSession.cancel) netSession.cancel();
  showRoomBox('Opening a room\u2026', '');
  netSession = WCNET.host(netHandlers('Your friend'));
}

function joinRoom(code) {
  matchmadeEloGate = null;                 // friend rooms welcome any rating gap
  if (!WCNET.available() || !code) return;
  if (netSession && netSession.cancel) netSession.cancel();
  showRoomBox('Connecting to ' + code + '\u2026', '');
  netSession = WCNET.join(code, netHandlers('Your friend'));
}

const copyRoomBtn = document.getElementById('copyRoom');
const joinRoomBtn = document.getElementById('joinRoom');
const cancelRoomBtn = document.getElementById('cancelRoom');
if (copyRoomBtn) copyRoomBtn.addEventListener('click', async function () {
  if (!roomLinkEl || !roomLinkEl.value) return;
  try { await navigator.clipboard.writeText(roomLinkEl.value); copyRoomBtn.textContent = 'Copied'; }
  catch (e) { roomLinkEl.select(); copyRoomBtn.textContent = 'Ctrl+C'; }
  setTimeout(function () { copyRoomBtn.textContent = 'Copy'; }, 1600);
});
if (joinRoomBtn) joinRoomBtn.addEventListener('click', function () {
  if (!leaveLiveGame()) return;
  joinRoom((joinCodeEl.value || '').trim().toLowerCase());
});
if (cancelRoomBtn) cancelRoomBtn.addEventListener('click', function () {
  if (netSession && netSession.cancel) netSession.cancel();
  netSession = null; hideRoomBox();
});


// ---- appearance -----------------------------------------------------------
const themeBoardEl = document.getElementById('themeBoard');
const themePiecesEl = document.getElementById('themePieces');
const themeHintEl = document.getElementById('themeHint');

// Page mode is applied before first paint below; this wires the selector.
const themeModeEl = document.getElementById('themeMode');
if (themeModeEl) {
  themeModeEl.value = WCTHEME.getMode();
  themeModeEl.addEventListener('change', function () {
    WCTHEME.applyMode(themeModeEl.value);
    render();
  });
}

function initAppearance() {
  if (!themeBoardEl || !themePiecesEl) return;
  const cur = WCTHEME.get();
  themeBoardEl.innerHTML = Object.entries(WCTHEME.BOARD_THEMES)
    .map(function (kv) { return '<option value="' + kv[0] + '"' + (kv[0] === cur.board ? ' selected' : '') + '>' + kv[1].name + '</option>'; })
    .join('');
  themePiecesEl.innerHTML = Object.entries(PIECE_SETS)
    .map(function (kv) { return '<option value="' + kv[0] + '"' + (kv[0] === cur.pieces ? ' selected' : '') + '>' + kv[1].name + '</option>'; })
    .join('');
  paintThemeHint();
  themeBoardEl.addEventListener('change', applyAppearance);
  themePiecesEl.addEventListener('change', applyAppearance);
}

function paintThemeHint() {
  if (!themeHintEl) return;
  const t = WCTHEME.BOARD_THEMES[WCTHEME.get().board];
  themeHintEl.textContent = t ? t.desc : '';
}

function applyAppearance() {
  WCTHEME.apply(themeBoardEl.value, themePiecesEl.value);
  paintThemeHint();
  render();
  if (typeof revActs !== 'undefined' && revActs.length &&
      profileEl.classList.contains('show') && profReviewEl.classList.contains('show')) {
    revSeek(revPos);                   // repaint the review board in the new skin
  }
}
initAppearance();

// ---- accounts and cloud sync ----------------------------------------------
// All optional. With no Supabase keys configured every call here is a no-op and
// the game keeps using local ratings and peer-to-peer matchmaking.
const authBtn = document.getElementById('authBtn');
const authStateEl = document.getElementById('authState');
let cloudReady = false;

function paintAuth() {
  if (!authBtn) return;
  if (!WCCLOUD.configured()) {          // no backend deployed
    authBtn.style.display = 'none';
    if (authStateEl) authStateEl.textContent = '';
    return;
  }
  authBtn.style.display = '';
  const u = WCCLOUD.currentUser();
  const delBtn = document.getElementById('deleteAccount');
  if (delBtn) delBtn.style.display = u ? '' : 'none';
  if (!u && !WCCLOUD.hasGoogle()) authBtn.textContent = 'Sign in with email';
  if (u) {
    authBtn.textContent = 'Sign out';
    if (authStateEl) {
      const who = (u.user_metadata && (u.user_metadata.full_name || u.user_metadata.name)) || u.email || 'signed in';
      authStateEl.textContent = '';
    }
  } else {
    authBtn.textContent = WCCLOUD.hasGoogle() ? 'Sign in with Google' : 'Sign in with email';
    if (authStateEl) authStateEl.textContent = '';
  }
  const pe = document.getElementById('profile');
  if (pe && pe.classList.contains('show')) renderProfile();
  if (lobbyEl && lobbyEl.classList.contains('show')) renderLeaderboard();
}

// On sign-in the cloud profile is authoritative; if the account is brand new we
// seed it from whatever was already on this device.
async function syncProfileDown() {
  if (!WCCLOUD.enabled() || !WCCLOUD.currentUser()) return;
  let remote = null;
  try {
    remote = await WCCLOUD.loadProfile();
    const local = WCLADDER.getProfile();
    if (remote) {
      WCLADDER.saveProfile({
        name: remote.name || local.name,
        elo: remote.elo,
        wins: remote.wins, losses: remote.losses, draws: remote.draws,
        dob: remote.dob || local.dob, chessLevel: remote.chess_level || local.chessLevel,
        nameChosen: local.nameChosen,
        chesscom: remote.chesscom || local.chesscom || '', lichess: remote.lichess || local.lichess || '',
        log: local.log || [],
      });
      // Puzzles merge rather than overwrite: a solve on any device is a solve.
      // If the union grew past what the cloud had, push it back up.
      const beforeN = Object.keys((remote.puzzles && remote.puzzles.solved) || {}).length;
      const merged = WCPUZZLE.mergeProgress(remote.puzzles);
      if (remote.puzzle_rating > 0) WCPUZZLE.setRating(remote.puzzle_rating);   // server's column wins
      mergeExtras(remote.puzzles); badgeCheck();
      if (Object.keys(merged.solved).length > beforeN) syncProfileUp();
    } else {
      await WCCLOUD.saveProfile(Object.assign({}, local, { puzzles: cloudExtras() }));
    }
    if (remote && (remote.chess_level || ((remote.wins | 0) + (remote.losses | 0) + (remote.draws | 0)) > 0)) {
      markTutSeen();                // an account with history knows the game
    }
  } catch (e) { console.warn('[cloud] sync down failed:', e && e.message); }
  scrubIdentityName();              // undo any old email/real-name leak first
  paintProfile(); renderLeaderboard();
  maybeOnboard(remote);
  // Past games: the cloud has everything this account ever finished; fold it
  // into the local list. Games that only exist locally (played signed out,
  // or before the table existed) are pushed up so nothing is stranded.
  try {
    const cloudGames = await WCCLOUD.loadGames(200);
    const have = new Set(cloudGames.map(function (e) { return e.at; }));
    for (const e of WCLADDER.getProfile().log || []) if (e.acts && e.acts.length && !have.has(e.at)) WCCLOUD.saveGame(e);
    if (WCLADDER.mergeLog(cloudGames)) paintProfile();
  } catch (e) { console.warn('[cloud] games sync failed:', e && e.message); }
}

// ---- post-sign-in onboarding ----------------------------------------------
// Once per account: display name, date of birth, and chess familiarity. The
// familiarity answer seeds the starting rating (the ladder is calibrated, so
// "rated player" starting at 500 would stomp the gutter bots for ten games).
const OB_SEED = { new: 350, casual: 500, club: 800, rated: 1100 };
const obEl = document.getElementById('onboard');
const OBSKIP = 'wildcardchess.onboard.v1';

// The form may only appear in the LOBBY. Auth events (token refresh, the tab
// regaining focus on a phone) re-run the profile sync at any moment, and this
// used to pop the form over a live game. Anywhere else it is remembered and
// asked the next time the lobby opens.
let pendingOnboard = null;
function maybeOnboard(remote) {
  if (!obEl || !WCCLOUD.currentUser()) return;
  const local = WCLADDER.getProfile();
  const done = (remote && remote.chess_level) || local.chessLevel;
  let skipped = false;
  try { skipped = localStorage.getItem(OBSKIP) === '1'; } catch (e) {}
  if (done || skipped) { pendingOnboard = null; return; }
  const tut = document.getElementById('tutorial');
  const tutUp = !!tut && tut.classList.contains('show');
  if (!lobbyEl.classList.contains('show') || tutUp) {
    pendingOnboard = remote || {};
    // walkthrough opened from the lobby's own button: ask once it closes
    if (tutUp) setTimeout(function () { if (pendingOnboard) maybeOnboard(pendingOnboard); }, 1200);
    return;
  }
  pendingOnboard = null;
  const dobEl = document.getElementById('obDob');
  if (dobEl && !dobEl.max) dobEl.max = new Date().toISOString().slice(0, 10);
  const nameEl = document.getElementById('obName');
  if (nameEl && !nameEl.value) {
    // NEVER derive the public name from real identity (email / Google name) —
    // the leaderboard is public. Suggest a random handle they can keep or edit.
    nameEl.value = (local.name && local.name !== 'You') ? local.name : randomHandle();
  }
  obEl.classList.add('show');
}

// A safe, public, made-up handle. No connection to the account's real name.
function randomHandle() {
  const a = ['Void', 'Hollow', 'Slate', 'Ember', 'Moss', 'Stone', 'Iron', 'Ghost', 'Rift', 'Dusk', 'Onyx', 'Ashen'];
  const b = ['Rook', 'Knight', 'Bishop', 'Gambit', 'Castle', 'King', 'Mate', 'Tempo', 'Fork', 'Pin', 'Pawn', 'Void'];
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  return pick(a) + pick(b) + (10 + Math.floor(Math.random() * 90));
}

// If a saved name matches what the OLD onboarding auto-filled from the account
// (email local-part, or the Google display name), it's an identity leak that
// was never a deliberate choice — replace it with a handle and re-sync.
function scrubIdentityName() {
  const u = WCCLOUD.currentUser && WCCLOUD.currentUser();
  if (!u) return;
  const p = WCLADDER.getProfile();
  const nm = (p.name || '').trim().toLowerCase();
  if (!nm || nm === 'you') return;
  const leaks = [];
  if (u.email) leaks.push((u.email.split('@')[0] || '').slice(0, 16).toLowerCase());
  const meta = u.user_metadata || {};
  const full = (meta.full_name || meta.name || '').slice(0, 16).toLowerCase();
  if (full) leaks.push(full);
  if (leaks.includes(nm)) {
    p.name = randomHandle();
    p.nameChosen = true;                 // handle is final now; don't re-touch
    WCLADDER.saveProfile(p);
    paintProfile(); renderLeaderboard(); syncProfileUp();
  }
}

// Offline safety net for the old email-prefilled name: it runs once, needs no
// sign-in. A name that was never explicitly chosen and is shaped like an email
// local-part (all lowercase, no spaces — e.g. "pravarkataria") could only have
// come from the old auto-fill, so replace it with a handle. Human-chosen names
// (any capital or space, or the nameChosen flag) are left untouched.
function migrateLeakedName() {
  const MIG = 'wildcardchess.namemig.v1';
  try { if (localStorage.getItem(MIG) === '1') return; } catch (e) { return; }
  const p = WCLADDER.getProfile();
  const nm = (p.name || '').trim();
  const derivedShape = /^[a-z0-9][a-z0-9._-]*$/.test(nm);       // email-localpart-like
  if (nm && nm !== 'You' && !p.nameChosen && derivedShape) {
    p.name = randomHandle();
    p.nameChosen = true;
    WCLADDER.saveProfile(p);
    if (WCCLOUD.enabled && WCCLOUD.enabled() && WCCLOUD.currentUser && WCCLOUD.currentUser()) syncProfileUp();
  }
  try { localStorage.setItem(MIG, '1'); } catch (e) {}
}

bindClick('obSkip', function () {
  try { localStorage.setItem(OBSKIP, '1'); } catch (e) {}
  obEl.classList.remove('show');
});
bindClick('obSave', function () {
  const p = WCLADDER.getProfile();
  const name = (document.getElementById('obName').value || '').trim().slice(0, 16);
  const dob = document.getElementById('obDob').value || '';
  const level = document.getElementById('obLevel').value || '';
  if (!level) { document.getElementById('obMsg').textContent = 'Pick your chess level — it sets your starting rating.'; return; }
  if (name) { p.name = name; p.nameChosen = true; }
  if (dob) p.dob = dob;
  p.chessLevel = level;
  // seed the rating only for fresh accounts — never clobber earned Elo
  if ((p.wins + p.losses + p.draws) === 0 && OB_SEED[level]) p.elo = OB_SEED[level];
  WCLADDER.saveProfile(p);
  try { localStorage.setItem(OBSKIP, '1'); } catch (e) {}
  obEl.classList.remove('show');
  paintProfile(); renderLeaderboard();
  syncProfileUp();
});
if (obEl) obEl.addEventListener('click', function (e) {
  if (e.target !== obEl) return;
  try { localStorage.setItem(OBSKIP, '1'); } catch (e2) {}    // a dismissal is a "Later", not a re-ask
  obEl.classList.remove('show');
});

function syncProfileUp() {
  if (!WCCLOUD.enabled() || !WCCLOUD.currentUser()) return;
  // puzzle progress travels with the profile so it follows the account too
  WCCLOUD.saveProfile(Object.assign({}, WCLADDER.getProfile(), { puzzles: cloudExtras() }));
}

// A proper sign-in surface: Google when the project has it, an email
// magic-link either way. No prompt() dialogs anywhere.
const authModalEl = document.getElementById('authModal');
const googleBtn = document.getElementById('googleBtn');
const emailInput = document.getElementById('emailInput');
const authMsgEl = document.getElementById('authMsg');

const AUTH_TITLE = 'Save your progress', AUTH_SUB = 'Sign in and your rating, record and past games follow you to any device.';
function openAuthModal(title, sub) {
  if (!authModalEl) return;
  const h = authModalEl.querySelector('.lobby-title'), s = authModalEl.querySelector('.lobby-sub');
  if (h) h.textContent = typeof title === 'string' ? title : AUTH_TITLE;
  if (s) s.textContent = typeof sub === 'string' ? sub : AUTH_SUB;
  if (googleBtn) googleBtn.style.display = WCCLOUD.hasGoogle() ? '' : 'none';
  if (authMsgEl) authMsgEl.textContent = 'Use a password, or get a one-tap link by email instead.';
  authBusy(false);
  authModalEl.classList.add('show');
  if (!WCCLOUD.hasGoogle() && emailInput) setTimeout(function () { emailInput.focus(); }, 60);
}
function closeAuthModal() { if (authModalEl) authModalEl.classList.remove('show'); }

// ---- what an account is for --------------------------------------------------
// Guests can play everything. The things that only mean something with an
// account (a kept history, a name on the boards, a streak on every device, and
// game review after the first one) ask for it at the moment they are wanted.
function isGuest() { return !!(WCCLOUD.enabled && WCCLOUD.enabled()) && !(WCCLOUD.currentUser && WCCLOUD.currentUser()); }
const GATE_COPY = {
  analyze: ['Game review is free with an account', 'Sign in to see where each game turned, move by move, and to keep your games and rating on any device.'],
  history: ['Keep your games', 'Right now these games live on this device only. Sign in and they are saved to your account, each with a move-by-move review.'],
  board:   ['Put your name on the board', 'Guests are not listed. Sign in and your name and rating appear on the leaderboard and in the arena standings.'],
  puzzles: function () {
    const lead = pzBoardData && pzBoardData.top && pzBoardData.top[0];
    return ['Keep solving puzzles', 'Your first five puzzles were free. Sign in (free, ten seconds) to keep going: puzzles that get harder as you get better, ' +
      'and a puzzle rating on the global leaderboard' + (lead ? ' (' + lead.name + ' leads at ' + lead.rating + ')' : '') + '.'];
  },
  dailies: function () {
    const n = Math.max(0, dailyNo() - 1);
    return ['Play the earlier dailies', 'Today\u2019s puzzle is free for everyone. Sign in (free, ten seconds) to go back and play all ' + n +
      ' earlier ' + (n === 1 ? 'one' : 'ones') + ', with your streak and puzzle rating kept on every device.'];
  },
  streak:  ['Keep your streak everywhere', 'Sign in and your daily streak and puzzle rating follow you to any phone or computer.'],
  pzrating: function () {
    const pr = WCPUZZLE.progress(), n = Object.keys(pr.solved || {}).length;
    return ['Keep your ' + pr.rating + ' puzzle rating', 'Your rating and the ' + n + ' ' + (n === 1 ? 'puzzle' : 'puzzles') +
      ' you have solved are saved in this browser only. Sign in and they follow you to any phone or computer.'];
  },
};
function askSignIn(what) {
  const c = (typeof GATE_COPY[what] === 'function' ? GATE_COPY[what]() : GATE_COPY[what]) || [];
  setAuthVia(what);
  WCSTATS.track('signup_gate', { what: what });
  openAuthModal(c[0], c[1]);
}
// Game review needs an account. Until v111 a guest's first review was free and
// the ask came on the second; in three days no guest ever reached a second
// review, so the ask was never shown. Now it is the first thing Analyze does.
function reviewAllowed(acts, what) {
  if (!isGuest()) return true;
  askSignIn(what);
  return false;
}
document.addEventListener('click', function (e) {
  const g = e.target.closest && e.target.closest('[data-gate]');
  if (g && isGuest()) { e.preventDefault(); askSignIn(g.dataset.gate); }
});
bindClick('saveRatingBtn', function () {
  setAuthVia('win_prompt');
  WCSTATS.track('signup_prompt_click', { shown: nudgeCount() });
  try { localStorage.setItem(NUDGEKEY, String(NUDGE_MAX)); } catch (e) {}   // they saw it; stop asking
  openAuthModal();
});

if (authBtn) authBtn.addEventListener('click', async function () {
  if (!WCCLOUD.enabled()) return;
  if (WCCLOUD.currentUser()) {
    await WCCLOUD.signOut();
    // Signing out hands the browser back to whoever is next. Their rating and
    // history are safe in the cloud; leaving them on the device is the leak.
    resetDeviceProfile();
    setLastUid('');
    paintProfile(); renderLeaderboard(); paintAuth();
    return;
  }
  openAuthModal();
});

// Delete account: required by the app stores, and the right thing anyway.
// Everything tied to the account (profile, games, puzzle history) goes with it.
bindClick('deleteAccount', async function () {
  const u = WCCLOUD.currentUser();
  if (!u) return;
  if (!confirm('Delete your Hollow Chess account (' + (u.email || 'this account') + ')?\n\n' +
               'Your rating, game history and puzzle progress are erased for good. This cannot be undone.')) return;
  const btn = document.getElementById('deleteAccount');
  if (btn) { btn.disabled = true; btn.textContent = 'Deleting\u2026'; }
  const r = await WCCLOUD.deleteAccount();
  if (btn) { btn.disabled = false; btn.textContent = 'Delete account'; }
  if (!r.ok) { alert('Could not delete the account: ' + r.error + '\nTry again, or email hollowchess11@gmail.com.'); return; }
  resetDeviceProfile();
  setLastUid('');
  paintProfile(); renderLeaderboard(); paintAuth();
  if (profileEl) profileEl.classList.remove('show');
  alert('Your account has been deleted.');
});

if (googleBtn) googleBtn.addEventListener('click', async function () {
  googleBtn.disabled = true;
  await WCCLOUD.signIn();               // navigates away to Google
});

const passInput = document.getElementById('passInput');
const signInBtn = document.getElementById('signInBtn');
const signUpBtn = document.getElementById('signUpBtn');
const magicBtn = document.getElementById('magicBtn');
const forgotBtn = document.getElementById('forgotBtn');

const authEmail = () => (emailInput ? (emailInput.value || '').trim() : '');
const authPass = () => (passInput ? (passInput.value || '') : '');
function authBusy(on, label) {
  [signInBtn, signUpBtn].forEach(function (b) { if (b) b.disabled = on; });
  if (on && label && authMsgEl) authMsgEl.textContent = label;
}
function badEmail() {
  if (authEmail().indexOf('@') > 0) return false;
  authMsgEl.textContent = 'That does not look like an email address.';
  emailInput.focus();
  return true;
}

// Password sign-in. Supabase does the hashing and session handling; the
// password is sent straight to it and never stored on our side.
async function doPasswordSignIn() {
  if (badEmail()) return;
  if (authPass().length < 6) {
    authMsgEl.textContent = 'Enter your password.'; passInput.focus(); return;
  }
  authBusy(true, 'Signing in\u2026');
  const r = await WCCLOUD.signInWithPassword(authEmail(), authPass());
  authBusy(false);
  if (r.ok) { if (passInput) passInput.value = ''; return; }        // onChange closes the modal
  authMsgEl.textContent = /invalid login/i.test(r.error)
    ? 'Wrong email or password. New here? Hit "Create account".'
    : 'Could not sign in: ' + r.error;
}

async function doSignUp() {
  if (badEmail()) return;
  if (authPass().length < 8) {
    authMsgEl.textContent = 'Pick a password of at least 8 characters.';
    passInput.focus(); return;
  }
  authBusy(true, 'Creating your account\u2026');
  const r = await WCCLOUD.signUpWithPassword(authEmail(), authPass());
  authBusy(false);
  if (!r.ok) {
    authMsgEl.textContent = /already registered/i.test(r.error)
      ? 'That email already has an account \u2014 sign in instead.'
      : 'Could not create the account: ' + r.error;
    return;
  }
  if (passInput) passInput.value = '';
  authMsgEl.textContent = r.needsConfirm
    ? 'Account created. Check your email to confirm it, then sign in.'
    : 'Account created \u2014 you are signed in.';
}

async function sendEmailLink() {
  if (badEmail()) return;
  authBusy(true, 'Sending\u2026');
  const r = await WCCLOUD.signInWithEmail(authEmail());
  authBusy(false);
  authMsgEl.textContent = r.ok
    ? 'Sent. Open the link in your email \u2014 it signs you in right here.'
    : 'Could not send: ' + r.error;
}

async function doForgot() {
  if (badEmail()) return;
  authBusy(true, 'Sending reset link\u2026');
  const r = await WCCLOUD.resetPassword(authEmail());
  authBusy(false);
  authMsgEl.textContent = r.ok
    ? 'Password reset sent \u2014 check your email.'
    : 'Could not send: ' + r.error;
}

if (signInBtn) signInBtn.addEventListener('click', doPasswordSignIn);
if (signUpBtn) signUpBtn.addEventListener('click', doSignUp);
if (magicBtn) magicBtn.addEventListener('click', sendEmailLink);
if (forgotBtn) forgotBtn.addEventListener('click', doForgot);
const onEnter = function (e) { if (e.key === 'Enter') doPasswordSignIn(); };
if (emailInput) emailInput.addEventListener('keydown', onEnter);
if (passInput) passInput.addEventListener('keydown', onEnter);
const closeAuthBtn = document.getElementById('closeAuth');
if (closeAuthBtn) closeAuthBtn.addEventListener('click', closeAuthModal);
if (authModalEl) authModalEl.addEventListener('click', function (e) { if (e.target === authModalEl) closeAuthModal(); });
let signedInTracked = false;
WCCLOUD.onChange(function (u) {
  if (!u) return;
  closeAuthModal();
  // A different account than the one this device last held? Clear the previous
  // player's profile BEFORE the cloud sync, or their rating and name would show
  // for a moment (or stick, if the new account has no row yet).
  const prev = lastUid();
  if (prev && prev !== u.id) resetDeviceProfile();
  setLastUid(u.id);

  let freshSignup = false;
  if (!signedInTracked) {                      // onChange can fire repeatedly
    signedInTracked = true;
    const created = u.created_at ? (Date.now() - new Date(u.created_at).getTime()) : 1e9;
    freshSignup = created < 60000;
    const via = takeAuthVia();
    WCSTATS.track(freshSignup ? 'signup' : 'signin', via ? { via: via } : {});
    const sb = document.getElementById('saveRatingBtn');
    if (sb) sb.hidden = true;                  // signed in: the nudge has done its job
  }
  // A returning account already knows the game — never re-tutorial them.
  if (!freshSignup) markTutSeen();
  // First entry through ANY door teaches you the game. enterSite() handles the
  // welcome-screen door; this covers signing in from the lobby button, where
  // the welcome overlay is not up.
  if (welcomeEl && welcomeEl.classList.contains('show')) enterSite();
  else if (!tutSeen()) {
    markTutSeen();
    WCSTATS.track('tutorial_start', {});
    WCTUT.open(function () { WCSTATS.track('tutorial_done', {}); updateAmbient(); });
    updateAmbient();
  }
});

// ---- feedback --------------------------------------------------------------
// A one-person project needs to hear from players more than it needs anything
// else, so the button is in the header and asking costs no account. Context is
// attached automatically: nobody remembers their build number.
const fbEl = document.getElementById('feedback');

function openFeedback() {
  if (!fbEl) return;
  const msg = document.getElementById('fbMsg');
  const send = document.getElementById('fbSend');
  if (msg) msg.textContent = WCCLOUD.enabled()
    ? 'Sent straight to the developer. No account needed.'
    : 'Offline right now — feedback needs a connection.';
  if (send) { send.disabled = false; send.textContent = 'Send feedback'; }
  fbEl.classList.add('show');
  setTimeout(function () { const t = document.getElementById('fbText'); if (t) t.focus(); }, 60);
}
function closeFeedback() { if (fbEl) fbEl.classList.remove('show'); }

async function submitFeedback() {
  const body = (document.getElementById('fbText').value || '').trim();
  const msg = document.getElementById('fbMsg');
  const send = document.getElementById('fbSend');
  if (body.length < 4) {
    msg.textContent = 'Write a little more and I can actually act on it.';
    document.getElementById('fbText').focus();
    return;
  }
  send.disabled = true; send.textContent = 'Sending…';
  const u = WCCLOUD.currentUser && WCCLOUD.currentUser();
  const p = WCLADDER.getProfile();
  const r = await WCCLOUD.sendFeedback({
    kind: document.getElementById('fbKind').value,
    body: body,
    contact: (document.getElementById('fbContact').value || '').trim(),
    context: {
      elo: p.elo, games: p.wins + p.losses + p.draws,
      signedIn: !!u, screen: window.innerWidth + 'x' + window.innerHeight,
      ua: (navigator.userAgent || '').slice(0, 180),
      ver: (document.querySelector('script[src*="main.js"]') || {}).src || '',
    },
  });
  if (r.ok) {
    msg.textContent = 'Thank you — genuinely. This is read.';
    send.textContent = 'Sent ✓';
    document.getElementById('fbText').value = '';
    WCSTATS.track('feedback', { kind: document.getElementById('fbKind').value });
    setTimeout(closeFeedback, 1400);
  } else {
    msg.textContent = /relation|table|schema/i.test(r.error)
      ? 'Feedback storage is not set up yet (see SUPABASE_SETUP.md).'
      : 'Could not send: ' + r.error;
    send.disabled = false; send.textContent = 'Send feedback';
  }
}

// Support link: only appears once a Ko-fi handle is configured, so the game
// never shows a dead or premature ask.
(function () {
  const el = document.getElementById('supportLink');
  const handle = (window.WCCONFIG && window.WCCONFIG.kofi) || '';
  if (el && handle) {
    el.href = 'https://ko-fi.com/' + handle;
    el.style.display = '';
    el.addEventListener('click', function () { WCSTATS.track('support_click', {}); });
  }
})();

bindClick('feedbackBtn', openFeedback);
bindClick('fbCancel', closeFeedback);
bindClick('fbSend', submitFeedback);
if (fbEl) fbEl.addEventListener('click', function (e) { if (e.target === fbEl) closeFeedback(); });

// ---- welcome screen and tutorial ------------------------------------------
// Signed-out visitors land on a welcome screen with a real sign-in button
// (one tap to skip — no login wall). First-timers then get the walkthrough.
// Never shown when arriving on a room or game link: nothing gets between a
// player and their friend's game.
const welcomeEl = document.getElementById('welcome');

// ---- device vs account state -----------------------------------------------
// localStorage belongs to the BROWSER; a profile belongs to an ACCOUNT. If two
// people sign in on the same device, or one person switches accounts, the
// device-local rating, name, history and "tutorial seen" flag are the previous
// account's and must not carry over. Nothing else in the app reconciles that.
const UIDKEY = 'wildcardchess.uid.v1';
const lastUid = function () {
  try { return localStorage.getItem(UIDKEY) || ''; } catch (e) { return ''; }
};
const setLastUid = function (v) {
  try { if (v) localStorage.setItem(UIDKEY, v); else localStorage.removeItem(UIDKEY); } catch (e) {}
};

// Wipe every piece of per-player device state. The cloud copy is untouched, so
// the departing account loses nothing — it just stops leaking onto this device.
function resetDeviceProfile() {
  try {
    WCLADDER.resetProfile();                       // rating, record, game history, bot drift
    localStorage.removeItem(TUTKEY);               // a different person gets the tour
    localStorage.removeItem(OBSKIP);               // and the onboarding questions
    localStorage.removeItem('wildcardchess.namemig.v1');
    if (window.WCPUZZLE && WCPUZZLE.resetProgress) WCPUZZLE.resetProgress();   // solves + puzzle rating
  } catch (e) {}
  signedInTracked = false;
}
const TUTKEY = 'wildcardchess.tut.v2';   // v2: re-show once after tutorial-flow fixes
const tutSeen = function () { try { return localStorage.getItem(TUTKEY) === '1'; } catch (e) { return true; } };
const markTutSeen = function () { try { localStorage.setItem(TUTKEY, '1'); } catch (e) {} };

// Once the welcome screen has been dismissed — guest entry, sign-in, a resumed
// game — it must never come back this page load. Cloud boot finishes an await
// later and used to re-show it over the lobby or a live game for anyone who
// tapped "Play now" before the connection was up (seconds, on a slow phone).
let welcomeDismissed = false;
// How long "Find a match" looks for a human before a bot takes the seat. It was
// 30s; with a handful of players online that was 30s of nothing for almost
// everyone. Humans who are already waiting are still found inside this window.
const HUMAN_WAIT_MS = 6000;
function closeWelcome() { welcomeDismissed = true; if (welcomeEl) welcomeEl.classList.remove('show'); }
// Entering the site — via guest or a completed sign-in — owes first-timers the
// walkthrough, unskippably queued before anything else. The lobby follows it.
function enterSite() {
  closeWelcome();
  if (!tutSeen()) {
    markTutSeen();
    WCSTATS.track('tutorial_start', {});
    WCTUT.open(function () { WCSTATS.track('tutorial_done', {}); openLobby(); });
  } else openLobby();
  updateAmbient();
}
function bindClick(id, fn) { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); }
bindClick('welcomeGuest', function () { WCSTATS.track('enter', { as: 'guest' }); enterSite(); });
bindClick('welcomeSignin', function () { openAuthModal(); });
bindClick('welcomeHow', function () { WCTUT.open(function () { markTutSeen(); updateAmbient(); }); updateAmbient(); });   // seen once is seen
bindClick('howBtn', function () { WCTUT.open(updateAmbient); updateAmbient(); });

WCCLOUD.onChange(function (u) {
  if (u && welcomeEl && welcomeEl.classList.contains('show')) enterSite();
  // signed in from the puzzle gate: the locked puzzle is yours to solve, right where it is
  if (u && puzzleMode) { pzGated = false; paintPuzzle(); render(); fetchPzBoard(); }
  // signed in from an earlier daily: open the day they tapped
  if (u && pastPending && Date.now() - pastPending.at < 15 * 60000) { const n = pastPending.n; pastPending = null; openPastDaily(n); }
});

// The welcome screen must be there the instant the page paints — cloud init is
// an await away, so decide synchronously from supabase-js's cached session in
// localStorage. bootCloud corrects the guess if it was wrong.
const bootOnInvite = /[#&](room|g|puzzle|replay|r|p)=/.test(location.hash || '');
function hasCachedSession() {
  try {
    return Object.keys(localStorage).some(function (k) {
      return k.indexOf('sb-') === 0 && String(localStorage.getItem(k)).indexOf('access_token') >= 0;
    });
  } catch (e) { return false; }
}
if (!bootOnInvite && welcomeEl && !hasCachedSession()) { welcomeEl.classList.add('show'); updateAmbient(); }

(async function bootCloud() {
  try {
    cloudReady = await WCCLOUD.init();
  } catch (e) { cloudReady = false; }
  // supabase-js fires an auth event on every token refresh and tab refocus;
  // the profile only needs pulling once per account per page load
  let syncedUid = null;
  const syncOnce = function () {
    const u = WCCLOUD.currentUser();
    if (!u) { syncedUid = null; return; }
    if (u.id === syncedUid) return;
    syncedUid = u.id;
    syncProfileDown();
  };
  WCCLOUD.onChange(function () { paintAuth(); syncOnce(); });
  paintAuth();
  if (cloudReady) syncOnce();

  if (bootOnInvite) { closeWelcome(); return; }
  if (WCCLOUD.currentUser()) {
    // already signed in: skip the welcome, but first-timers still get the tour
    closeWelcome();
    if (!tutSeen()) { markTutSeen(); WCTUT.open(openLobby); }
  } else if (welcomeEl && !resumedGame && !welcomeDismissed) {
    const sb = document.getElementById('welcomeSignin');
    if (sb) sb.style.display = cloudReady ? '' : 'none';   // cloud down: guest only
    welcomeEl.classList.add('show');                       // cached-session guess was wrong
  }
})();

// ---- queue ----------------------------------------------------------------
const findBtn = document.getElementById('findMatch');
const searchStateEl = document.getElementById('searchState');
const searchLineEl = document.getElementById('searchLine');
const searchBandEl = document.getElementById('searchBand');
const cancelSearchBtn = document.getElementById('cancelSearch');
const matchFoundEl = document.getElementById('matchFound');
let cancelSearch = null;

function resetQueueUI() {
  if (findBtn) findBtn.style.display = '';
  if (searchStateEl) searchStateEl.classList.remove('show');
  if (matchFoundEl) matchFoundEl.classList.remove('show');
  if (cancelSearch) { cancelSearch(); cancelSearch = null; }
}

function beginSearch() {
  if (cancelSearch) return;
  if (!leaveLiveGame()) return;
  const elo = WCLADDER.getProfile().elo;
  if (findBtn) findBtn.style.display = 'none';
  if (matchFoundEl) matchFoundEl.classList.remove('show');
  if (searchStateEl) searchStateEl.classList.add('show');
  if (searchLineEl) searchLineEl.textContent = 'Searching for an opponent\u2026';
  if (searchBandEl) searchBandEl.textContent = 'Looking near ' + elo;

  // Phase 0: if there is a backend and we are signed in, use the real queue.
  // It persists, so an opponent who queued minutes ago is still reachable.
  if (WCCLOUD.enabled() && WCCLOUD.currentUser() && WCNET.available()) {
    if (searchLineEl) searchLineEl.textContent = 'Searching the queue\u2026';
    matchmadeEloGate = elo;
    cloudQueueSearch(elo);
    return;
  }

  // Phase 1: no backend, so look for a peer directly for 10 seconds.
  if (WCNET.available()) {
    if (searchLineEl) searchLineEl.textContent = 'Searching for a player\u2026';
    let handedOff = false;
    matchmadeEloGate = elo;
    netSession = WCNET.findHuman(elo, HUMAN_WAIT_MS, {
      onTick: function (st) {
        if (!searchBandEl) return;
        searchBandEl.textContent = st.phase === 'waiting'
          ? 'Waiting in the ' + st.bucket + '+ queue\u2026'
          : 'Checking the ' + st.bucket + '+ queue\u2026';
      },
      onPeer: function (info) {
        if (handedOff) return;
        handedOff = true;
        cancelSearch = null;
        startOnlineGame(info.host, 'Online player');
      },
      onNoHuman: function () {
        if (handedOff) return;
        handedOff = true;
        netSession = null;
        if (searchLineEl) searchLineEl.textContent = 'No one online right now \u2014 finding you an opponent\u2026';
        searchPool(elo);
      },
    });
    cancelSearch = function () { if (netSession && netSession.cancel) netSession.cancel(); netSession = null; };
    return;
  }
  searchPool(elo);
}


// Look through the persistent queue for an opponent; publish ourselves if the
// queue is empty so the next person to search finds us. Falls through to the
// local pool if nothing turns up inside the budget.
async function cloudQueueSearch(elo) {
  let stopped = false;
  cancelSearch = function () { stopped = true; WCCLOUD.leaveQueue(); WCNET.destroy(); };

  try {
    await WCNET.load();        // no library, no live game: the catch below finds a bot instead
    if (stopped) return;
    const waiting = await WCCLOUD.findWaiting(elo, 250);
    if (stopped) return;

    // closeLobby() runs cancelSearch, and this one tears the peer down — so it
    // must be gone before the game starts, exactly as the direct-P2P path does
    const handlers = netHandlers('Online player');
    const onPeer = handlers.onPeer;
    handlers.onPeer = function (info) { cancelSearch = null; onPeer(info); };

    if (waiting && waiting.peer_id) {
      // Someone is already waiting: connect straight to them. The queue holds
      // the bare room code; WCNET.join adds the prefix itself.
      netSession = WCNET.join(String(waiting.peer_id).replace(/^wcxr-/, ''), handlers);
      await WCCLOUD.leaveQueue();
      return;
    }

    // Nobody waiting. Advertise ourselves and hold the slot.
    const mySession = WCNET.host(Object.assign(handlers, {
      onOpen: async function (info) {
        if (stopped) return;
        await WCCLOUD.joinQueue(elo, info.code);
        if (searchBandEl) searchBandEl.textContent = 'Waiting in the queue\u2026';
      },
    }));
    netSession = mySession;

    setTimeout(async function () {
      if (stopped || onlineActive) return;
      await WCCLOUD.leaveQueue();
      if (mySession && mySession.cancel) mySession.cancel();
      netSession = null;
      if (searchLineEl) searchLineEl.textContent = 'No one in the queue \u2014 finding you an opponent\u2026';
      searchPool(elo);
    }, HUMAN_WAIT_MS);
  } catch (e) {
    console.warn('[cloud] queue search failed:', e && e.message);
    if (!stopped) searchPool(elo);
  }
}

// Phase 2: fall back to the resident pool.
function searchPool(elo) {
  cancelSearch = WCMATCH.find(elo, {
    onTick: function (st) {
      if (searchBandEl) {
        searchBandEl.textContent = 'Rating range ' + Math.max(100, elo - st.band) + '\u2013' + (elo + st.band);
      }
      if (searchLineEl && st.ticks >= 3) {
        searchLineEl.textContent = WCMATCH.hasHumans()
          ? 'Still searching\u2026 widening the range'
          : 'Widening the range\u2026';
      }
    },
    onFound: function (opp, isHuman) {
      cancelSearch = null;
      showFound(opp, isHuman);
    },
  });
}

function showFound(opp, isHuman) {
  if (searchStateEl) searchStateEl.classList.remove('show');
  if (matchFoundEl) {
    document.getElementById('mfIco').textContent = opp.emoji || '\u265f';
    document.getElementById('mfName').textContent = opp.name;   // textContent: safe
    document.getElementById('mfMeta').textContent = isHuman ? 'online player' : opp.style;
    document.getElementById('mfElo').textContent = opp.elo;
    matchFoundEl.classList.add('show');
  }
  WCSOUND.play('notify');
  // short beat so the match-found card is actually readable
  setTimeout(function () { startMatch(opp.id); }, 900);
}

// Waiting 30s for a human nobody can supply is the fastest way to lose a new
// player. The human search still runs its full window, but this lets anyone
// skip straight to an opponent — the wait becomes optional, not imposed.
const playBotNowBtn = document.getElementById('playBotNow');
if (playBotNowBtn) playBotNowBtn.addEventListener('click', function () {
  if (cancelSearch) { cancelSearch(); cancelSearch = null; }
  if (netSession && netSession.cancel) { netSession.cancel(); netSession = null; }
  matchmadeEloGate = null;
  WCSTATS.track('skip_wait', {});
  searchPool(WCLADDER.getProfile().elo);
});

if (findBtn) findBtn.addEventListener('click', beginSearch);
if (cancelSearchBtn) cancelSearchBtn.addEventListener('click', resetQueueUI);
function closeLobby() { if (cancelSearch) { cancelSearch(); cancelSearch = null; } lobbyEl.classList.remove('show'); updateAmbient(); }

// Start a fresh rated game against a ladder bot. You are White, the bot is Black.
function startMatch(botId) {
  matchmadeEloGate = null;
  gameStarted({
    mode: 'ranked', opponent: botId,
    signedIn: !!(WCCLOUD.currentUser && WCCLOUD.currentUser()),
  });
  if (netSession && netSession.cancel) { netSession.cancel(); netSession = null; }
  WCNET.destroy(); onlineActive = false; myColor = null;
  activeBot = WCLADDER.liveBot(botId);
  ratedGame = !!activeBot;
  resultRecorded = false;
  if (oppModeEl) oppModeEl.value = 'bot';
  // Ranked games assign colours like a real pairing would, so you play both sides.
  if (botSideEl) botSideEl.value = Math.random() < 0.5 ? 'black' : 'white';
  resetGameState();
  closeLobby();
  paintOppCard();
  orientFor(botSide() === 'white' ? 'black' : 'white');
  applyTutorVisibility();
  refreshBotUI(); refreshShareUI();
  runAnalysis(); sync(); render();
  maybeAI();
}

// Start an unrated mode: 'hotseat' (same screen) or 'link' (send a link).
function startCasual(kind) {
  gameStarted({
    mode: kind, opponent: 'human',
    signedIn: !!(WCCLOUD.currentUser && WCCLOUD.currentUser()),
  });
  if (netSession && netSession.cancel) { netSession.cancel(); netSession = null; }
  WCNET.destroy(); onlineActive = false; myColor = null;
  activeBot = null; ratedGame = false; resultRecorded = false;
  if (oppModeEl) oppModeEl.value = (kind === 'hotseat') ? 'human' : 'link';
  resetGameState();
  closeLobby();
  paintOppCard();
  flipped = false;
  applyTutorVisibility();
  refreshBotUI(); refreshShareUI();
  runAnalysis(); sync(); render();
}

// Leave puzzle mode without starting anything. Every game start funnels
// through resetGameState(), so a match, a hotseat game, an online game or a
// pasted link can never inherit puzzle grading (moves went to the puzzle
// checker and a miss rewound the live board).
function leavePuzzleMode() {
  if (!puzzleMode) return;
  puzzleMode = false;
  if (pzReplyTimer) { clearTimeout(pzReplyTimer); pzReplyTimer = null; }
  pzReplyPending = false;
  WCPUZZLE.exit();
  dailyStop();
  document.body.classList.remove('puzzle-mode', 'puzzle-solved', 'pz-gated');
  pzGated = false; pzRun = false;
  const lock = document.getElementById('pzLock');
  if (lock) lock.hidden = true;
  hintMove = null;
}

function resetGameState() {
  if (gt) { if (gt.fresh) gt.fresh = false; else gtLeave(puzzleStarting ? 'puzzle' : 'restart'); }
  if (window.WCPOSTGAME) WCPOSTGAME.hide();
  leavePuzzleMode();
  aiGen++;                   // invalidate any bot move still sitting on a timer
  aiThinking = false;
  clearPremove();
  endSounded = false;
  firstGame = false;         // the coach belongs to the first game only
  nudgeThisGame = false;
  resultRecorded = false;    // the next finished game must be scored
  WCSOUND.setAmbient(false); // a game is starting: the menu tune stops NOW
  game.reset();
  game.endReason = null;
  paintNetCard();
  selected = null; legal = []; hintMove = null;
  quality.length = 0; anaKey = null; linkPending = false; gameActs = [];
  if (shareLinkEl) shareLinkEl.value = '';
  history.replaceState(null, '', location.pathname + location.search);
  ui.banner.classList.remove('show');
  setMode('normal');
  closePromo();
  clockReset();
  liveSave();                // no actions yet: this clears any saved game
}

// Score a finished rated game exactly once and return the rating change.
function settleResult() {
  if (resultRecorded || !gameOver()) return null;
  if (!ratedGame || !activeBot) {
    // Friendly: no rating change, but still worth keeping for review.
    if (gameActs.length) {
      resultRecorded = true;
      const me = onlineActive ? myColor : (botEnabled() ? (botSide() === 'white' ? 'black' : 'white') : 'white');
      const p = WCLADDER.recordCasual({
        botName: onlineActive ? (oppLabel || 'Online player') : 'Friendly game',
        score: game.winner === me ? 1 : (game.winner ? 0 : 0.5),
        acts: gameActs.slice(), youColor: me,
        reason: game.endReason || game.status, plies: game.history.length,
      });
      if (WCCLOUD.enabled() && WCCLOUD.currentUser()) WCCLOUD.saveGame(p.log[0]);
      if (onlineActive) arenaReport(game.winner === me ? 1 : (game.winner ? 0 : 0.5));
    }
    return null;
  }
  resultRecorded = true;
  const botColor = botSide();
  const youColor = botColor === 'white' ? 'black' : 'white';
  const score = game.winner === youColor ? 1 : (game.winner === botColor ? 0 : 0.5);
  const r = WCLADDER.recordResult(activeBot.id, score, {
    acts: gameActs.slice(),
    youColor: youColor,
    reason: game.endReason || game.status,
    plies: game.history.length,
  });
  paintProfile(); paintOppCard(); renderLeaderboard();
  syncProfileUp();
  if (WCCLOUD.enabled() && WCCLOUD.currentUser()) WCCLOUD.saveGame(WCLADDER.getProfile().log[0]);
  arenaReport(score);
  return r;
}

const openLobbyBtn = document.getElementById('openLobby');
const closeLobbyBtn = document.getElementById('closeLobby');

if (openLobbyBtn) openLobbyBtn.addEventListener('click', openLobby);
if (closeLobbyBtn) closeLobbyBtn.addEventListener('click', closeLobby);
document.querySelectorAll('.mode-card').forEach(function (el) {
  el.addEventListener('click', function () {
    const kind = el.dataset.lobbymode;
    if (kind === 'arena') { openArena(); return; }
    if (kind === 'online' && roomBoxEl && roomBoxEl.classList.contains('show')) {
      if (cancelRoomBtn) cancelRoomBtn.click(); else hideRoomBox();
      return;
    }
    if (!leaveLiveGame()) return;
    if (kind === 'online') { hostRoom(); return; }
    if (kind === 'puzzles') { startPuzzles(); return; }
    if (kind === 'daily') { openDaily(); return; }
    startCasual(kind);
  });
});
if (lobbyEl) lobbyEl.addEventListener('click', function (e) { if (e.target === lobbyEl) closeLobby(); });


// ---- profile and game review ----------------------------------------------
const profileEl = document.getElementById('profile');
const matchListEl = document.getElementById('matchList');
const profListEl = document.getElementById('profList');
const profReviewEl = document.getElementById('profReview');

function openProfile() { setProfTab(profTab); renderProfile(); showMatchList(); profileEl.classList.add('show'); updateAmbient(); }
function closeProfile() { revToken++; profileEl.classList.remove('show'); updateAmbient(); }
function showMatchList() { revToken++; profListEl.style.display = ''; profReviewEl.classList.remove('show'); }
function showReview() { profListEl.style.display = 'none'; profReviewEl.classList.add('show'); }

// Rating over time: one point per rated game, the line in ink and the area
// under it faint, peak marked. Fewer than two points is not a chart, so it
// says so instead of drawing a lonely dot.
function drawSeries(elId, noteId, pts, noteText, emptyText) {
  const el = document.getElementById(elId), note = document.getElementById(noteId);
  if (!el) return;
  if (pts.length < 2) {
    el.innerHTML = '<text x="300" y="74" text-anchor="middle" class="pc-empty">' + emptyText + '</text>';
    if (note) note.textContent = '';
    return;
  }
  const W = 600, H = 140, pad = 10;
  let lo = Math.min.apply(null, pts), hi = Math.max.apply(null, pts);
  if (hi - lo < 40) { const m = (hi + lo) / 2; lo = m - 20; hi = m + 20; }
  const x = function (i) { return pad + (i / (pts.length - 1)) * (W - 2 * pad); };
  const y = function (v) { return pad + (1 - (v - lo) / (hi - lo)) * (H - 2 * pad); };
  let line = '';
  pts.forEach(function (v, i) { line += (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(v).toFixed(1); });
  const area = line + 'L' + x(pts.length - 1).toFixed(1) + ',' + H + 'L' + x(0).toFixed(1) + ',' + H + 'Z';
  const pi = pts.indexOf(Math.max.apply(null, pts));
  el.innerHTML =
    '<defs><linearGradient id="ar-' + elId + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".18"/>' +
    '<stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>' +
    '<path d="' + area + '" fill="url(#ar-' + elId + ')"/>' +
    '<path d="' + line + '" class="pc-line"/>' +
    '<circle cx="' + x(pi).toFixed(1) + '" cy="' + y(pts[pi]).toFixed(1) + '" r="4" class="pc-peak"/>' +
    '<circle cx="' + x(pts.length - 1).toFixed(1) + '" cy="' + y(pts[pts.length - 1]).toFixed(1) + '" r="4.5" class="pc-now"/>';
  if (note) note.textContent = noteText;
}
function drawRatingChart(rated, current) {
  const pts = rated.length ? [rated[0].before].concat(rated.map(function (e) { return e.after; })) : [];
  const d = pts.length ? current - pts[0] : 0;
  drawSeries('profChart', 'profChartNote', pts,
    (d >= 0 ? '+' : '') + d + ' over ' + rated.length + ' rated game' + (rated.length === 1 ? '' : 's'),
    'Play a rated game and your rating history starts here');
}

// ---- profile: the Puzzles tab --------------------------------------------------
// Everything here is read from the same local progress blob the puzzle screen
// writes (and the account syncs): rating after each rated attempt, the solved
// set with first-try flags, and the streaks.
let profTab = 'games', pzLoadAsked = false;
function renderPuzzleStats() {
  const box = document.getElementById('profPuzzles');
  if (!box || !window.WCPUZZLE) return;
  const pr = WCPUZZLE.progress(), list = WCPUZZLE.list() || [];
  if (!list.length && !pzLoadAsked) {
    pzLoadAsked = true;
    WCPUZZLE.load().then(function () { if (profTab === 'puzzles') renderPuzzleStats(); }, function () {});
  }
  const ids = Object.keys(pr.solved || {});
  const solved = ids.length, total = list.length;
  const clean = ids.filter(function (id) { return pr.solved[id] && pr.solved[id].clean; }).length;
  const hist = (Array.isArray(pr.hist) ? pr.hist : []).filter(function (h) { return Array.isArray(h) && h[1] > 0; });
  const peak = hist.reduce(function (m, h) { return Math.max(m, h[1]); }, pr.rating);
  const tile = function (label, value, sub) {
    return '<div class="prof-tile"><div class="prof-tile-v">' + value + '</div>' +
      '<div class="prof-tile-l">' + label + '</div>' + (sub ? '<div class="prof-tile-s">' + sub + '</div>' : '') + '</div>';
  };
  document.getElementById('pzStats').innerHTML =
    tile('Puzzle rating', pr.rating, 'peak ' + peak) +
    tile('Solved', solved + (total ? '<small> / ' + total + '</small>' : ''), total ? Math.round(solved / total * 100) + '% of the set' : '') +
    tile('First try', solved ? Math.round(clean / solved * 100) + '%' : '–', clean + ' of ' + solved + ' clean') +
    tile('Streak', pr.streak || 0, 'best ' + (pr.best || 0));

  const pts = hist.map(function (h) { return h[1]; });
  const card = document.getElementById('pzChartCard');
  if (card) card.hidden = pts.length < 2;
  const d = pts.length ? pr.rating - pts[0] : 0;
  drawSeries('pzChart', 'pzChartNote', pts, (d >= 0 ? '+' : '') + d + ' over ' + Math.max(0, pts.length - 1) + ' rated puzzles', '');

  // progress through the set, one bar per depth
  const by = {};
  list.forEach(function (p) { const k = p.mateIn; by[k] = by[k] || { n: 0, done: 0 }; by[k].n++; if (pr.solved[p.id]) by[k].done++; });
  const prog = document.getElementById('pzProg');
  prog.innerHTML = Object.keys(by).sort().map(function (k) {
    const g = by[k], pct = g.n ? Math.round(g.done / g.n * 100) : 0;
    return '<div class="pzp-row"><span class="pzp-l">Mate in ' + k + '</span>' +
      '<span class="pzp-bar"><i style="width:' + pct + '%"></i></span>' +
      '<span class="pzp-n">' + g.done + ' / ' + g.n + '</span></div>';
  }).join('') || '<div class="match-empty">Loading the puzzle set…</div>';
  document.getElementById('pzProgNote').textContent = total ? (total - solved) + ' left' : '';

  // first attempts are the rated ones: how many landed
  const rated = Object.keys(pr.rated || {}).map(function (id) { return pr.rated[id]; });
  const hit = rated.filter(function (r) { return r && r.score === 1; }).length, miss = rated.length - hit;
  const wld = document.getElementById('pzWld');
  wld.innerHTML = !rated.length ? '' :
    '<div class="wld-bar">' + (hit ? '<span class="wld-seg w" style="flex:' + hit + '"></span>' : '') +
      (miss ? '<span class="wld-seg l" style="flex:' + miss + '"></span>' : '') + '</div>' +
    '<div class="wld-legend"><span><i class="w"></i>' + hit + ' solved on the rated attempt</span><span><i class="l"></i>' + miss + ' missed</span></div>';

  // activity: puzzles solved per day
  const DAY = 86400000, today = new Date(); today.setHours(0, 0, 0, 0);
  const days = []; for (let i = 13; i >= 0; i--) days.push({ t: today.getTime() - i * DAY, n: 0 });
  ids.forEach(function (id) {
    const at = Number(pr.solved[id] && pr.solved[id].at) || 0;
    const k = Math.floor((at - days[0].t) / DAY);
    if (k >= 0 && k < 14) days[k].n++;
  });
  const top = days.reduce(function (m, x) { return Math.max(m, x.n); }, 0);
  document.getElementById('pzDays').innerHTML = days.map(function (x) {
    const lbl = new Date(x.t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    return '<span class="pzd" title="' + lbl + ': ' + x.n + '"><i style="height:' + (top ? Math.max(x.n ? 10 : 0, Math.round(x.n / top * 100)) : 0) + '%"></i></span>';
  }).join('');
  const sum = days.reduce(function (m, x) { return m + x.n; }, 0);
  document.getElementById('pzDaysNote').textContent = sum ? sum + ' solved' : 'nothing yet';
}
function setProfTab(t) {
  profTab = t === 'puzzles' ? 'puzzles' : 'games';
  const g = document.getElementById('profGames'), z = document.getElementById('profPuzzles'), tabs = document.getElementById('profTabs');
  if (g) g.hidden = profTab !== 'games';
  if (z) z.hidden = profTab !== 'puzzles';
  if (tabs) tabs.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.t === profTab)); });
  if (profTab === 'puzzles') renderPuzzleStats();
}

// ---- profile: linked chess.com / Lichess accounts ----------------------------
// A username per site, shown as a link with that site's live rating beside it.
// The rating comes from each site's public API, straight from the browser.
const EXT_SITES = {
  chesscom: { label: 'chess.com', url: function (u) { return 'https://www.chess.com/member/' + encodeURIComponent(u); },
              api: function (u) { return 'https://api.chess.com/pub/player/' + encodeURIComponent(u.toLowerCase()) + '/stats'; } },
  lichess:  { label: 'Lichess', url: function (u) { return 'https://lichess.org/@/' + encodeURIComponent(u); },
              api: function (u) { return 'https://lichess.org/api/user/' + encodeURIComponent(u); } },
};
const EXT_KEY = 'hollowchess.ext.v1', EXT_TTL = 6 * 3600 * 1000;
function extCache() { try { return JSON.parse(localStorage.getItem(EXT_KEY)) || {}; } catch (e) { return {}; } }
function extBest(site, j) {
  let best = null;
  const take = function (kind, rating, games) { if (rating > 0 && (!best || games > best.games)) best = { kind: kind, rating: Math.round(rating), games: games }; };
  if (site === 'chesscom') {
    ['rapid', 'blitz', 'bullet', 'daily'].forEach(function (k) {
      const s = j && j['chess_' + k]; if (!s || !s.last) return;
      const r = s.record || {}; take(k, s.last.rating, (r.win | 0) + (r.loss | 0) + (r.draw | 0));
    });
  } else {
    ['rapid', 'blitz', 'bullet', 'classical'].forEach(function (k) {
      const s = j && j.perfs && j.perfs[k]; if (s) take(k, s.rating, s.games | 0);
    });
  }
  return best;
}
// -> { ok, rating, kind } | { ok:false, missing:true } (no such player) | { ok:false } (could not reach the site)
async function extFetch(site, user) {
  try {
    const res = await fetch(EXT_SITES[site].api(user), { headers: { Accept: 'application/json' } });
    if (res.status === 404) return { ok: false, missing: true };
    if (!res.ok) return { ok: false };
    const best = extBest(site, await res.json());
    const out = { ok: true, rating: best ? best.rating : 0, kind: best ? best.kind : '', at: Date.now(), user: user };
    const c = extCache(); c[site] = out; try { localStorage.setItem(EXT_KEY, JSON.stringify(c)); } catch (e) {}
    return out;
  } catch (e) { return { ok: false }; }
}
function paintExtLinks() {
  const el = document.getElementById('profLinks');
  if (!el) return;
  const p = WCLADDER.getProfile(), cache = extCache();
  el.innerHTML = Object.keys(EXT_SITES).map(function (site) {
    const u = p[site];
    if (!u) return '<button class="ext-add" data-site="' + site + '" type="button">+ ' + EXT_SITES[site].label + '</button>';
    const cz = cache[site] && cache[site].user === u ? cache[site] : null;
    return '<span class="ext-chip"><a href="' + EXT_SITES[site].url(u) + '" target="_blank" rel="noopener">' +
      '<span class="ext-site">' + EXT_SITES[site].label + '</span> ' + esc(u) +
      '<b class="ext-r" data-r="' + site + '">' + (cz && cz.rating ? ' ' + cz.rating + ' ' + cz.kind : '') + '</b></a>' +
      '<button class="ext-x" data-unlink="' + site + '" type="button" aria-label="Unlink ' + EXT_SITES[site].label + '">×</button></span>';
  }).join('');
  Object.keys(EXT_SITES).forEach(function (site) {
    const u = p[site]; if (!u) return;
    const cz = cache[site];
    if (cz && cz.user === u && Date.now() - cz.at < EXT_TTL) return;
    extFetch(site, u).then(function (r) {
      const b = el.querySelector('[data-r="' + site + '"]');
      if (b && r.ok && r.rating) b.textContent = ' ' + r.rating + ' ' + r.kind;
    });
  });
}
(function () {
  const el = document.getElementById('profLinks');
  if (!el) return;
  const setLink = function (site, user) {
    const p = WCLADDER.getProfile();
    p[site] = user || '';
    WCLADDER.saveProfile(p); syncProfileUp(); paintExtLinks();
  };
  const commit = async function (inp) {
    if (inp.dataset.busy) return;
    const site = inp.dataset.site;
    // a pasted profile link works too: keep its last path segment
    let v = (inp.value || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '');
    if (/[\/@]/.test(v)) v = v.split(/[\/@]/).pop();
    if (!v) { paintExtLinks(); return; }
    if (!/^[A-Za-z0-9_-]{2,30}$/.test(v)) { inp.classList.add('bad'); return; }
    inp.dataset.busy = '1'; inp.disabled = true;
    const r = await extFetch(site, v);
    if (r.missing) { delete inp.dataset.busy; inp.disabled = false; inp.value = ''; inp.placeholder = 'no such player'; inp.classList.add('bad'); inp.focus(); return; }
    setLink(site, v);
  };
  el.addEventListener('click', function (e) {
    const add = e.target.closest('.ext-add'), un = e.target.closest('.ext-x');
    if (un) { setLink(un.dataset.unlink, ''); return; }
    if (!add) return;
    if (add.dataset.site === 'lichess' && lichessConnect()) return;
    manual(add);
  });
  // Lichess can simply be asked who you are (OAuth with no scope: it only says
  // your username). The player approves on lichess.org and link.html finishes
  // the job. chess.com offers nothing like it, so that one is typed.
  const lichessConnect = function () {
    try {
      if (document.documentElement.classList.contains('native') || !window.crypto || !crypto.subtle || !/^https?:$/.test(location.protocol)) return false;
      const enc = function (a) { return btoa(String.fromCharCode.apply(null, a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
      const rnd = function (n) { const a = new Uint8Array(n); crypto.getRandomValues(a); return enc(a); };
      const v = rnd(48), s = rnd(16);
      sessionStorage.setItem('hollowchess.lichess.pkce', JSON.stringify({ v: v, s: s }));
      crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)).then(function (h) {
        location.href = 'https://lichess.org/oauth?response_type=code&client_id=hollowchess.com&code_challenge_method=S256' +
          '&redirect_uri=' + encodeURIComponent(location.origin + '/link.html') +
          '&code_challenge=' + enc(new Uint8Array(h)) + '&state=' + s;
      });
      return true;
    } catch (e) { return false; }
  };
  // back from Lichess: link.html left the answer here
  try {
    const raw = localStorage.getItem('hollowchess.extlink.v1');
    if (raw) {
      localStorage.removeItem('hollowchess.extlink.v1');
      const o = JSON.parse(raw);
      if (o && Date.now() - o.at < 120000) setTimeout(function () {
        const ok = !!o.user && /^[A-Za-z0-9_-]{2,30}$/.test(o.user);
        if (ok) setLink('lichess', o.user);
        openProfile();
        if (!ok) { const b = el.querySelector('.ext-add[data-site="lichess"]'); if (b) manual(b); }
      }, 700);
    }
  } catch (e) {}
  function manual(add) {
    const site = add.dataset.site, inp = document.createElement('input');
    inp.className = 'ext-input'; inp.dataset.site = site; inp.maxLength = 60; inp.spellcheck = false;
    inp.autocapitalize = 'off'; inp.autocomplete = 'off';
    inp.placeholder = EXT_SITES[site].label + ' username'; inp.setAttribute('aria-label', EXT_SITES[site].label + ' username');
    add.replaceWith(inp); inp.focus();
    inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') commit(inp); if (ev.key === 'Escape') paintExtLinks(); inp.classList.remove('bad'); });
    inp.addEventListener('blur', function () { if ((inp.value || '').trim()) commit(inp); else setTimeout(paintExtLinks, 0); });
  }
})();

let profFilter = 'all';
(function () {
  const tabsEl = document.getElementById('profTabs');
  if (tabsEl) tabsEl.addEventListener('click', function (ev) { const b = ev.target.closest('button[data-t]'); if (b) setProfTab(b.dataset.t); });
  const pzGo = document.getElementById('pzGo');
  if (pzGo) pzGo.addEventListener('click', function () { closeProfile(); const b = document.querySelector('[data-lobbymode="puzzles"]'); if (b) b.click(); });
  const filt = document.getElementById('profFilter');
  if (filt) filt.addEventListener('click', function (ev) {
    const b = ev.target.closest('button[data-f]'); if (!b) return;
    profFilter = b.dataset.f;
    filt.querySelectorAll('button').forEach(function (o) { o.setAttribute('aria-pressed', String(o === b)); });
    renderProfile();
  });
  // rename in place: the public handle, same rules as the lobby field
  const nameEl = document.getElementById('profName'), inp = document.getElementById('profNameInput'), edit = document.getElementById('profEdit');
  if (!nameEl || !inp || !edit) return;
  const commit = function () {
    if (inp.hidden) return;
    const p = WCLADDER.getProfile();
    const typed = (inp.value || '').trim().slice(0, 16);
    p.name = typed || 'You'; p.nameChosen = !!typed;
    WCLADDER.saveProfile(p);
    inp.hidden = true; nameEl.hidden = false; edit.hidden = false;
    paintProfile(); renderLeaderboard(); syncProfileUp(); renderProfile();
  };
  edit.addEventListener('click', function () {
    const p = WCLADDER.getProfile();
    inp.value = p.name === 'You' ? '' : p.name; inp.placeholder = 'public name';
    nameEl.hidden = true; edit.hidden = true; inp.hidden = false; inp.focus(); inp.select();
  });
  inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { inp.hidden = true; nameEl.hidden = false; edit.hidden = false; } });
  inp.addEventListener('blur', commit);
  const authB = document.getElementById('profAuth');
  if (authB) authB.addEventListener('click', function () {
    if (WCCLOUD.currentUser && WCCLOUD.currentUser()) { if (authBtn) authBtn.click(); closeProfile(); }
    else { closeProfile(); openAuthModal(); }
  });
})();
function renderProfile() {
  const p = WCLADDER.getProfile();
  const named = p.name && p.name !== 'You';
  document.getElementById('profName').textContent = named ? p.name : 'Your profile';
  document.getElementById('profAvatar').textContent = (named ? p.name : 'You').trim().charAt(0).toUpperCase();
  const total = p.wins + p.losses + p.draws;
  const pct = total ? Math.round((p.wins / total) * 100) : 0;
  const signedIn = !!(WCCLOUD.currentUser && WCCLOUD.currentUser());
  // where you stand among everyone on the ladder, bots included
  const above = WCLADDER.livePool().filter(function (b) { return b.elo > p.elo; }).length;
  const field = WCLADDER.livePool().length + 1;
  document.getElementById('profSummary').textContent =
    signedIn ? 'Saved to your account' : 'Saved on this device only';
  const authB = document.getElementById('profAuth');
  if (authB) {
    authB.hidden = !WCCLOUD.enabled();
    authB.textContent = signedIn ? 'Sign out' : 'Sign in to keep it';
    authB.classList.toggle('primary', !signedIn);
  }

  const log = p.log || [];
  const rated = log.filter(function (e) { return e.rated !== false && typeof e.after === 'number'; })
                   .sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
  const peak = rated.reduce(function (m, e) { return Math.max(m, e.after); }, p.elo);

  // the numbers worth knowing at a glance, in one row
  const tile = function (label, value, sub) {
    return '<div class="prof-tile"><div class="prof-tile-v">' + value + '</div>' +
      '<div class="prof-tile-l">' + label + '</div>' + (sub ? '<div class="prof-tile-s">' + sub + '</div>' : '') + '</div>';
  };
  document.getElementById('profStats').innerHTML =
    tile('Rating', p.elo, 'peak ' + peak) +
    tile('Games', total, total ? pct + '% won' : 'none yet') +
    tile('Ladder', '#' + (above + 1), 'of ' + field) +
    (function () {
      const wk = rated.filter(function (e) { return (e.at || 0) > Date.now() - 7 * 86400000; });
      const dw = wk.length ? wk[wk.length - 1].after - wk[0].before : 0;
      return tile('This week', (dw >= 0 ? '+' : '') + dw, wk.length + ' rated game' + (wk.length === 1 ? '' : 's'));
    })();
  paintExtLinks();
  badgeCheck();
  const bg = document.getElementById('profBadges'); if (bg) bg.innerHTML = badgeGrid();
  if (profTab === 'puzzles') renderPuzzleStats();

  // form and records: the things a rating alone does not say
  const byTime = log.slice().sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
  const resOf = function (e) { return e.score === 1 ? 'win' : (e.score === 0 ? 'loss' : 'draw'); };
  let streak = 0;
  for (const e of byTime) { if (resOf(e) === 'win') streak++; else break; }
  const beaten = byTime.filter(function (e) { return e.score === 1 && e.botElo; })
                       .sort(function (a, b) { return b.botElo - a.botElo; })[0];
  const side = function (c) {
    const g = byTime.filter(function (e) { return e.youColor === c; });
    return g.length ? Math.round(g.filter(function (e) { return e.score === 1; }).length / g.length * 100) + '%' : '\u2013';
  };
  const formEl = document.getElementById('profForm');
  if (formEl) {
    formEl.innerHTML = !byTime.length ? '' :
      '<div class="pf-item"><div class="pf-l">Last ' + Math.min(8, byTime.length) + '</div><div class="pf-chips">' +
        byTime.slice(0, 8).reverse().map(function (e) { const r = resOf(e); return '<i class="pf-chip ' + r + '" title="' + r + ' vs ' + esc(e.botName || 'opponent') + '">' + r.charAt(0).toUpperCase() + '</i>'; }).join('') + '</div></div>' +
      '<div class="pf-item"><div class="pf-l">Win streak</div><div class="pf-v">' + streak + '</div></div>' +
      '<div class="pf-item"><div class="pf-l">Best win</div><div class="pf-v">' + (beaten ? esc(beaten.botName) + ' <small>' + beaten.botElo + '</small>' : '\u2013') + '</div></div>' +
      '<div class="pf-item"><div class="pf-l">White / Black</div><div class="pf-v">' + side('white') + ' <small>/</small> ' + side('black') + '</div></div>';
  }
  const chartCard = document.querySelector('.prof-chartcard');
  if (chartCard) chartCard.hidden = rated.length < 2;       // one point is not a chart

  drawRatingChart(rated, p.elo);

  // win / draw / loss as one proportional bar — the shape of your record
  const wld = document.getElementById('profWld');
  if (!total) wld.innerHTML = '';
  else {
    const seg = function (n, cls, lbl) {
      return n ? '<span class="wld-seg ' + cls + '" style="flex:' + n + '" title="' + n + ' ' + lbl + '"></span>' : '';
    };
    wld.innerHTML = '<div class="wld-bar">' + seg(p.wins, 'w', 'wins') + seg(p.draws, 'd', 'draws') + seg(p.losses, 'l', 'losses') + '</div>' +
      '<div class="wld-legend"><span><i class="w"></i>' + p.wins + ' won</span><span><i class="d"></i>' + p.draws +
      ' drawn</span><span><i class="l"></i>' + p.losses + ' lost</span></div>';
  }

  if (!matchListEl) return;
  const filt = document.getElementById('profFilter');
  if (filt) filt.hidden = !log.length;
  profListEl.classList.toggle('prof-new', !log.length);
  if (!log.length) {
    matchListEl.innerHTML = '<div class="match-empty prof-empty"><b>No games yet.</b><br>Play one and it shows up here, with a move-by-move review.' +
      '<br><button id="profPlay" class="find-btn prof-play" type="button"><span class="find-title">Find a match</span></button></div>';
    const pb = document.getElementById('profPlay');
    if (pb) pb.addEventListener('click', function () { closeProfile(); openLobby(); });
    return;
  }
  const shown = log.map(function (e, i) { return { e: e, i: i }; })
                   .filter(function (x) { return profFilter === 'all' || resOf(x.e) === profFilter; });
  if (!shown.length) { matchListEl.innerHTML = '<div class="match-empty">No ' + profFilter + 's yet.</div>'; return; }
  const lockNote = isGuest()
    ? '<div class="guest-cta"><span>These games are saved on this device only.</span><button type="button" class="guest-cta-btn" data-gate="history">Sign in to keep them</button></div>' : '';
  matchListEl.classList.toggle('guest-locked', isGuest());
  matchListEl.innerHTML = lockNote + shown.map(function (x) {
    const e = x.e, i = x.i;
    const res = e.score === 1 ? 'win' : (e.score === 0 ? 'loss' : 'draw');
    const delta = (typeof e.after === 'number' && typeof e.before === 'number')
      ? (e.after - e.before) : null;
    const when = new Date(e.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    const canReview = !!(e.acts && e.acts.length);
    return '<button class="match-row ' + res + '" data-idx="' + i + '"' + (canReview ? '' : ' disabled') + '>' +
      '<span class="mr-res ' + res + '">' + res.toUpperCase() + '</span>' +
      '<span class="mr-main">' +
        '<span class="mr-opp">' + esc(e.botName || 'Opponent') +
          (e.botElo ? ' <span class="mr-oelo">' + e.botElo + '</span>' : '') + '</span>' +
        '<span class="mr-meta">' + (e.youColor ? 'as ' + e.youColor + ' \u00b7 ' : '') + (e.reason || '') + (e.plies ? ' \u00b7 ' + Math.ceil(e.plies / 2) + ' moves' : '') +
          (e.rated === false ? ' \u00b7 friendly' : '') + '</span>' +
      '</span>' +
      '<span class="mr-right">' +
        (delta !== null ? '<span class="mr-delta ' + (delta >= 0 ? 'up' : 'down') + '">' +
          (delta >= 0 ? '+' : '') + delta + '</span>' : '<span class="mr-delta">\u2014</span>') +
        '<span class="mr-when">' + when + '</span>' +
      '</span></button>';
  }).join('');
}

// ---- replay -----------------------------------------------------------------
let revGame = null, revActs = [], revPos = 0, revEvals = [], revQuality = [], revMoves = [];

function reviewMatch(idx) {
  const p = WCLADDER.getProfile();
  const entry = (p.log || [])[idx];
  if (!entry || !entry.acts || !entry.acts.length) return;
  openReview(entry.acts,
    'vs ' + (entry.botName || 'Opponent') + ' · ' +
    (entry.score === 1 ? 'you won' : entry.score === 0 ? 'you lost' : 'draw') +
    (entry.reason ? ' by ' + entry.reason : ''),
    entry.plies);
}

// Lichess-style review: the board is steppable IMMEDIATELY (arrow keys, click
// the move list), while the engine works through the game behind it at its
// highest depth, streaming eval + grades into the view as each ply lands.
let revToken = 0;                 // bumping this cancels any in-flight analysis
const REV_DEPTH = 7;              // analysis-grade: far deeper than any bot plays
const REV_MOVETIME = 2500;   // ~depth 6-7 per ply; it streams, so nothing blocks

function openReview(acts, title, expectedPlies) {
  reviewFromBoard = false;
  { const rb = document.getElementById('reviewBack'); if (rb) rb.textContent = '\u2190 Back to games'; }
  const token = ++revToken;
  revActs = acts;
  revPos = 0;
  revEvals = [];
  revQuality = [];
  revBest = [];                       // revBest[i]: the engine's choice instead of ply i
  document.getElementById('reviewTitle').textContent = title;

  // Instant walkthrough: replay without analysis to get the move list. If an
  // action refuses to apply the replay stops — but it says so, rather than
  // presenting a two-move review as though that were the whole game.
  const g0 = replayBoard();
  let replayed = 0;
  for (let i = 0; i < revActs.length; i++) {
    if (!WCAI.applyToGame(g0, revActs[i])) break;
    replayed++;
  }
  const short = replayed < revActs.length || (expectedPlies && replayed < expectedPlies);
  if (short) {
    document.getElementById('reviewTitle').textContent = title +
      ' · record replays ' + replayed + ' of ' + (expectedPlies || revActs.length) + ' plies';
    revActs = revActs.slice(0, replayed);
  }
  revMoves = g0.history.map(function (h) { return { text: h.text, color: h.color }; });
  document.getElementById('revAccuracy').textContent =
    'Deep analysis (depth ' + REV_DEPTH + ') … 0/' + revActs.length;
  revSeek(0);
  showReview();

  // Stream the deep pass one ply at a time so the page never freezes.
  const g = replayBoard();
  let prevStm = null, prevBest = null, i = 0;
  // the engine's pick for the position on the board, in words, before the game moves on
  const noteBest = function (best) {
    const gm = best ? WCAI.moveToGame(best) : null;
    return gm ? { text: WCAN.describe(gm, g), why: WCAN.explain(gm, g) } : null;
  };
  const step = function () {
    if (token !== revToken) return;                 // review closed or replaced
    if (prevStm === null) {
      const first = WCAN.analyse(g, 2, 200);
      revEvals.push(first.whiteScore);
      prevStm = first.stmScore; prevBest = noteBest(first.best);
      setTimeout(step, 15);
      return;
    }
    if (i < revActs.length) revBest[i] = prevBest;
    if (i >= revActs.length || !WCAI.applyToGame(g, revActs[i])) { finish(); return; }
    const res = WCAN.analyse(g, REV_DEPTH, REV_MOVETIME);
    if (token !== revToken) return;
    prevBest = noteBest(res.best);
    revEvals.push(res.whiteScore);
    revQuality[i] = WCAN.classify(WCAN.clamp(prevStm) - WCAN.clamp(-res.stmScore));
    prevStm = res.stmScore;
    i++;
    document.getElementById('revAccuracy').textContent =
      'Deep analysis (depth ' + REV_DEPTH + ') … ' + i + '/' + revActs.length;
    revSeek(revPos);                                // refresh grades/eval in view
    setTimeout(step, 15);
  };
  const finish = function () {
    if (token !== revToken) return;
    const lw = [], lb = [];
    revMoves.forEach(function (h, k) {
      const q = revQuality[k]; if (!q) return;
      (h.color === 'white' ? lw : lb).push(q.loss);
    });
    const aw = WCAN.accuracy(lw), ab = WCAN.accuracy(lb);
    document.getElementById('revAccuracy').textContent =
      'Accuracy · White ' + (aw != null ? aw + '%' : '–') +
      ' · Black ' + (ab != null ? ab + '%' : '–') +
      ' · depth ' + REV_DEPTH;
    // the coach's tally: how many slips each side made, by size
    const tally = function (color) {
      const n = { blunder: 0, mistake: 0, inaccuracy: 0 };
      revMoves.forEach(function (h, k) { const q = revQuality[k]; if (q && h.color === color && n[q.key] != null) n[q.key]++; });
      return n.blunder + ' blunder' + (n.blunder === 1 ? '' : 's') + ', ' + n.mistake + ' mistake' + (n.mistake === 1 ? '' : 's') + ', ' + n.inaccuracy + ' inaccurac' + (n.inaccuracy === 1 ? 'y' : 'ies');
    };
    const sumEl = document.getElementById('revSummary');
    if (sumEl) sumEl.textContent = 'White: ' + tally('white') + '. Black: ' + tally('black') + '.';
    revSeek(revPos);
  };
  setTimeout(step, 30);
}

// Analyze the game that JUST ended, straight from the game-over banner.
function analyzeCurrentGame() {
  if (!gameActs.length || !gameOver()) return;
  if (!reviewAllowed(gameActs, 'analyze')) return;
  const opp = onlineActive ? (oppLabel || 'Online player')
    : (activeBot ? activeBot.name : 'Friendly game');
  const me = onlineActive ? myColor : (botEnabled() ? (botSide() === 'white' ? 'black' : 'white') : 'white');
  const outcome = game.winner ? (game.winner === me ? 'you won' : 'you lost') : 'draw';
  openReview(gameActs.slice(), 'vs ' + opp + ' · ' + outcome);
  reviewFromBoard = true;
  const rb = document.getElementById('reviewBack'); if (rb) rb.textContent = '\u2190 Back to the board';
  renderProfile();
  profileEl.classList.add('show');
  updateAmbient();
}

// Rebuild the position at ply n and draw it.
// The whole game as one line: eval per ply, White's advantage above the
// midline in the same mustard as the eval bar. Blunders and mistakes are
// marked where they happened, which is usually the only thing you want from a
// game summary — "where did it go wrong". Click anywhere to seek there.
function drawEvalGraph() {
  const el = document.getElementById('revGraph');
  if (!el) return;
  const n = revEvals.length;
  const W = 300, H = 72, mid = H / 2;
  if (n < 2) { el.innerHTML = '<line class="rg-mid" x1="0" y1="' + mid + '" x2="' + W + '" y2="' + mid + '"/>'; return; }

  // evalToPct gives White's share 0..100 with mate pinned to the ends, which
  // is exactly the clamping a graph wants — no runaway spikes off a +M3.
  const x = (i) => (i / (n - 1)) * W;
  const y = (i) => H - (WCAN.evalToPct(revEvals[i]) / 100) * H;

  let top = `M0,${mid}`, line = '';
  for (let i = 0; i < n; i++) {
    line += (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(i).toFixed(1);
    top += 'L' + x(i).toFixed(1) + ',' + y(i).toFixed(1);
  }
  // two areas: above the midline is White's, below is Black's
  const areaW = top + `L${W},${mid}Z`;
  let svg = `<clipPath id="rgTop"><rect x="0" y="0" width="${W}" height="${mid}"/></clipPath>`
          + `<clipPath id="rgBot"><rect x="0" y="${mid}" width="${W}" height="${mid}"/></clipPath>`
          + `<path d="${areaW}" class="rg-fill-w" clip-path="url(#rgTop)"/>`
          + `<path d="${areaW}" class="rg-fill-b" clip-path="url(#rgBot)"/>`
          + `<line class="rg-mid" x1="0" y1="${mid}" x2="${W}" y2="${mid}"/>`
          + `<path d="${line}" class="rg-line"/>`;

  // where it went wrong
  for (let i = 0; i < revQuality.length; i++) {
    const q = revQuality[i];
    if (!q || !/blunder|mistake/.test(q.key)) continue;
    const at = i + 1;
    if (at >= n) continue;
    svg += `<circle cx="${x(at).toFixed(1)}" cy="${y(at).toFixed(1)}" r="2.6" class="rg-${q.key}"/>`;
  }
  svg += `<line class="rg-cursor" x1="${x(revPos).toFixed(1)}" y1="0" x2="${x(revPos).toFixed(1)}" y2="${H}"/>`;
  el.innerHTML = svg;
}

const revGraphEl = document.getElementById('revGraph');
if (revGraphEl) revGraphEl.addEventListener('click', function (e) {
  const n = revEvals.length;
  if (n < 2) return;
  const r = revGraphEl.getBoundingClientRect();
  revSeek(Math.round(((e.clientX - r.left) / r.width) * (n - 1)));
});

let revBest = [];
// Jump to the next slip after the current position (wraps round) — the way a
// coach walks you through a game: only the moments that mattered.
function revNextMistake() {
  const n = revActs.length;
  for (let k = 1; k <= n; k++) {
    const i = (revPos - 1 + k) % n;                 // ply index
    const q = revQuality[i];
    if (q && /mistake|blunder/.test(q.key)) { revSeek(i + 1); return; }
  }
}
function revSeek(n) {
  revPos = Math.max(0, Math.min(revActs.length, n));
  const g = replayBoard();
  for (let i = 0; i < revPos; i++) {
    if (!WCAI.applyToGame(g, revActs[i])) break;
  }
  revGame = g;
  drawReviewBoard(g);

  const ev = revEvals[revPos];
  if (typeof ev === 'number') {
    document.getElementById('revEvalFill').style.height = WCAN.evalToPct(ev) + '%';
    const numEl = document.getElementById('revEvalNum');
    numEl.textContent = WCAN.fmtScore(ev);
    numEl.className = 'evalbar-num ' + (ev >= 0 ? 'pos' : 'neg');
  }

  const info = document.getElementById('revMoveInfo');
  if (revPos === 0) {
    info.innerHTML = 'Start position';
  } else {
    const h = revMoves[revPos - 1];
    const q = revQuality[revPos - 1];
    info.innerHTML = '<b>' + plyLabel(revPos - 1) + '</b> ' + esc(h ? h.text : '') +
      (q ? ' <span class="q q-' + q.key + '">' + q.mark + ' ' + q.label + '</span>' : '');
    // the coach: on a slip, say what the engine would have played instead
    const b = revBest[revPos - 1];
    const played = h ? h.text.replace(/[+#]+$/, '') : '';
    if (q && /inaccuracy|mistake|blunder/.test(q.key) && b && b.text && b.text !== played) {
      info.innerHTML += '<div class="rev-coach">Better was <b>' + esc(b.text) + '</b>.' + (b.why ? ' ' + esc(b.why) : '') + '</div>';
    }
  }

  drawEvalGraph();

  const logEl = document.getElementById('revLog');
  logEl.innerHTML = revMoves.map(function (h, i) {
    const q = revQuality[i];
    return '<div class="logline ' + h.color + (i === revPos - 1 ? ' cur' : '') +
      (i >= revPos ? ' ahead' : '') + '" data-ply="' + (i + 1) + '">' +
      '<span class="ln">' + plyLabel(i) + '</span> <span class="mv">' + esc(h.text) + '</span>' +
      (q ? ' <span class="q q-' + q.key + '">' + q.mark + '</span>' : '') + '</div>';
  }).join('');
  const cur = logEl.querySelector('.cur');
  if (cur) cur.scrollIntoView({ block: 'nearest' });
}

// Minimal read-only renderer for the review board.
function drawReviewBoard(g) {
  const el = document.getElementById('revBoard');
  const b = g.bounds();
  const minC = b.minC, maxC = b.maxC, minR = b.minR, maxR = b.maxR;
  const cols = maxC - minC + 1, rows = maxR - minR + 1;
  el.setAttribute('viewBox', '-0.09 -0.09 ' + (cols + 0.18) + ' ' + (rows + 0.18));
  const X = function (c) { return c - minC; }, Y = function (r) { return maxR - r; };
  let svg = pieceDefs(WCTHEME.get().pieces);
  for (const k of g.cells) {
    const q = k.split(',').map(Number);
    const light = (((q[0] + q[1]) % 2) + 2) % 2 === 1;
    svg += '<rect x="' + X(q[0]) + '" y="' + Y(q[1]) + '" width="1" height="1" class="sq ' + (light ? 'lt' : 'dk') + '"/>';
  }
  for (const [k, pc] of g.board) {
    const q = k.split(',').map(Number);
    svg += '<use href="#' + symFor(pc.type) + '" x="' + X(q[0]) + '" y="' + Y(q[1]) +
           '" width="1" height="1" class="pc ' + (pc.color === 'white' ? 'w' : 'b') + '"/>';
  }
  el.innerHTML = svg;
}

if (matchListEl) matchListEl.addEventListener('click', function (e) {
  const row = e.target.closest('.match-row');
  if (!row || row.disabled) return;
  const en = (WCLADDER.getProfile().log || [])[+row.dataset.idx];
  if (en && en.acts && !reviewAllowed(en.acts, 'history')) return;
  reviewMatch(+row.dataset.idx);
});
const bind = function (id, fn) { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
bind('openProfile', function () { closeLobby(); openProfile(); });
bind('openProfileTop', openProfile);
bind('closeProfile', closeProfile);
// Back goes where you came from: the board if you opened it from the game
// that just ended, the game list if you picked it from your history.
let reviewFromBoard = false;
bind('reviewBack', function () {
  if (reviewFromBoard) { reviewFromBoard = false; if (profileEl) profileEl.classList.remove('show'); showMatchList(); updateAmbient(); return; }
  showMatchList();
});
bind('analyzeBtn', analyzeCurrentGame);
bind('reviewShare', function () { if (revActs && revActs.length) shareGame(revActs.slice(), 'A game of Hollow Chess, the chess where the board itself moves. Replay it move by move:'); });
const revLogEl = document.getElementById('revLog');
if (revLogEl) revLogEl.addEventListener('click', function (e) {
  const row = e.target.closest('.logline');
  if (row && row.dataset.ply) revSeek(+row.dataset.ply);
});
bind('revFirst', function () { revSeek(0); });
bind('revPrev', function () { revSeek(revPos - 1); });
bind('revNext', function () { revSeek(revPos + 1); });
bind('revLast', function () { revSeek(revActs.length); });
bind('revMistake', revNextMistake);
if (profileEl) profileEl.addEventListener('click', function (e) { if (e.target === profileEl) closeProfile(); });
document.addEventListener('keydown', function (e) {
  if (!profileEl.classList.contains('show') || !profReviewEl.classList.contains('show')) return;
  if (e.key === 'ArrowLeft') { revSeek(revPos - 1); e.preventDefault(); }
  if (e.key === 'ArrowRight') { revSeek(revPos + 1); e.preventDefault(); }
});

// ---- play by link ---------------------------------------------------------
const sharePanelEl = document.getElementById('sharePanel');
const shareLinkEl = document.getElementById('shareLink');
const shareMsgEl = document.getElementById('shareMsg');
const copyLinkBtn = document.getElementById('copyLink');

function refreshShareUI() {
  if (!sharePanelEl) return;
  sharePanelEl.style.display = linkMode() ? 'block' : 'none';
  if (!linkMode()) { linkPending = false; return; }
  if (!linkPending) {
    shareMsgEl.textContent = gameOver() ? 'Game over — send the final position.' : 'Your turn. Move, then send the link.';
    if (!shareLinkEl.value) shareLinkEl.placeholder = 'link appears after your move';
  }
}

// Called after a move: in link mode, mint the link and hand the turn over.
function updateShare() {
  if (!linkMode()) return;
  try {
    const url = WCSHARE.linkFor(game);
    shareLinkEl.value = url;
    history.replaceState(null, '', '#g=' + WCSHARE.encode(game));
    linkPending = true;
    shareMsgEl.textContent = gameOver()
      ? 'Game over — send this link so they can see it.'
      : "Sent? Now it's their move. Paste their reply link in the address bar.";
  } catch (e) {
    shareMsgEl.textContent = 'Could not build a link: ' + e.message;
  }
}

if (copyLinkBtn) copyLinkBtn.addEventListener('click', async () => {
  if (!shareLinkEl.value) { shareLinkEl.value = WCSHARE.linkFor(game); }
  try {
    await navigator.clipboard.writeText(shareLinkEl.value);
    copyLinkBtn.textContent = 'Copied';
  } catch (e) {
    shareLinkEl.select();                       // clipboard blocked: let them Ctrl+C
    copyLinkBtn.textContent = 'Press Ctrl+C';
  }
  setTimeout(() => { copyLinkBtn.textContent = 'Copy link'; }, 1800);
});

// Pasting a friend's link into the address bar changes only the hash — no reload
// fires, so pick it up here.
window.addEventListener('hashchange', () => {
  // A room link pasted into an already-open tab only changes the hash, so the
  // boot-time join never runs. Pick it up here.
  try {
    const room = WCNET.roomFromLocation();
    if (room) { openLobby(); joinRoom(room); return; }
  } catch (e) {}
  { const pid = puzzleIdFromHash(); if (pid) { if (leaveLiveGame()) openPuzzleById(pid); return; } }
  { const sn = shortPuzzleFromHash(); if (sn) { if (leaveLiveGame()) openShortPuzzle(sn); return; } }
  if (dailyFromHash()) { if (leaveLiveGame()) openDaily(); return; }
  if (arenaFromHash()) { openArena(); return; }
  { const ra = replayFromHash(); if (ra) { openSharedGame(ra); return; } }
  { const sid = shortIdFromHash(); if (sid) { openShortGame(sid); return; } }
  try {
    if (!WCSHARE.fromLocation(game)) return;
    leavePuzzleMode();
    selected = null; legal = []; hintMove = null;
    quality.length = 0; anaKey = null; linkPending = false; gameActs = [];
    if (oppModeEl) oppModeEl.value = 'link';
    ui.banner.classList.remove('show');
    runAnalysis(); sync(); render(); refreshBotUI(); refreshShareUI();
    if (shareMsgEl) shareMsgEl.textContent = "Your friend's move is loaded. Your turn.";
    if (shareLinkEl) shareLinkEl.value = '';
  } catch (e) {
    alert('That game link could not be read: ' + e.message);
  }
});

// ---- modes ----------------------------------------------------------------
const HINTS = {
  movecell: 'Click an empty square to lift it, then a dashed spot to place it.',
};
function setMode(m) {
  mode = m; selected = null; legal = [];
  for (const b of document.querySelectorAll('.wild-btn')) b.classList.toggle('active', b.dataset.mode === m);
  if (m === 'normal') ui.hint.textContent = gameOver() ? 'Game over — play again or review the game.' : game.canWildcard()
    ? '✦ Board turn — move a piece, or click an empty square to lift it.'
    : (game.status === 'check' ? 'You are in check — get out of it.' : 'Make your move.');
  else ui.hint.textContent = HINTS[m];
}

document.querySelectorAll('.wild-btn').forEach(b => b.addEventListener('click', () => {
  if (!game.canWildcard()) return;
  setMode(mode === b.dataset.mode ? 'normal' : b.dataset.mode);
  render();
}));

// The banner's second action. Same opponent, same settings, straight back in —
// the point is not having to go via the lobby to play another one.
function playAgain() {
  if (!gameOver()) return;           // only ever from a finished game: never wipe a live one
  ui.banner.classList.remove('show');
  browsePly = null; browseGame = null; paintBrowse();
  gameStarted({ mode: gameMode(), again: true, signedIn: !!(WCCLOUD.currentUser && WCCLOUD.currentUser()) });
  resetGameState();
  runAnalysis(); sync(); render();
  refreshBotUI(); refreshShareUI(); maybeAI();
}
bind('playAgainBtn', playAgain);
bind('bannerDailyBtn', function () { WCSTATS.track('daily_cta', { from: 'banner' }); openDaily(); });
bind('bannerHarderBtn', function () {
  if (!gameOver() || !botLevelEl) return;
  botLevelEl.value = String(Math.min(5, +botLevelEl.value + 1));
  playAgain();
});
// The way out of a finished game: home (the lobby) or your profile, one tap each.
bind('bannerHomeBtn', function () { if (!gameOver()) return; ui.banner.classList.remove('show'); openLobby(); });
bind('bannerProfileBtn', function () { if (!gameOver()) return; ui.banner.classList.remove('show'); openProfile(); });

document.getElementById('newGame').addEventListener('click', () => {
  if (!leaveLiveGame()) return;
  // the full reset: bot timers, end reason, replay log and the scoring flag
  // included — a partial one left the next rated game unscored and let a bot
  // move queued for the old game land on the new board
  gameStarted({ mode: gameMode(), again: true, signedIn: !!(WCCLOUD.currentUser && WCCLOUD.currentUser()) });
  resetGameState();
  runAnalysis(); sync(); render();
  refreshBotUI(); refreshShareUI(); maybeAI();
});

// ---- ui sync --------------------------------------------------------------
// Chess-style pair numbering for the notation log: "1." for White's ply,
// "1…" for Black's. History strictly alternates W/B, so parity is enough.
const plyLabel = (i) => (i % 2 === 0 ? (i / 2 + 1) + '.' : Math.floor(i / 2) + 1 + '…');

function renderLog() {
  ui.log.innerHTML = '';
  game.history.forEach((h, i) => {
    const d = document.createElement('div');
    d.className = 'logline ' + h.color;
    const q = quality[i];
    d.innerHTML = `<span class="ln">${plyLabel(i)}</span> <span class="mv">${h.text}</span>` +
      (q ? ` <span class="q q-${q.key}" title="${q.label} (−${(q.loss / 100).toFixed(2)})">${q.mark}</span>` : '');
    if (browsePly !== null && i === browsePly - 1) d.classList.add('cur');
    d.title = 'Jump to this move';
    d.addEventListener('click', function () { browseTo(i + 1); });
    ui.log.appendChild(d);
  });
  ui.log.scrollTop = ui.log.scrollHeight;
}

// The full game in Hollow Chess Notation, one line, chess-style: piece moves
// in long algebraic (Nb1-c3, Qd4xh8, e7-e8=Q), square-moves as from>to.
function gameNotation() {
  const out = [];
  game.history.forEach((h, i) => {
    if (i % 2 === 0) out.push((i / 2 + 1) + '.');
    out.push(h.text);
  });
  let result = '*';
  if (game.winner === 'white') result = '1-0';
  else if (game.winner === 'black') result = '0-1';
  else if (gameOver()) result = '½-½';
  out.push(result);
  return out.join(' ');
}

const copyNotationBtn = document.getElementById('copyNotation');
if (copyNotationBtn) copyNotationBtn.addEventListener('click', async function () {
  try {
    await navigator.clipboard.writeText(gameNotation());
    copyNotationBtn.textContent = 'Copied';
  } catch (e) { copyNotationBtn.textContent = 'Blocked'; }
  setTimeout(function () { copyNotationBtn.textContent = 'Copy'; }, 1600);
});

// ---- puzzle mode ----------------------------------------------------------
// The board, the ✦ cue and the sounds are the game's, unchanged — a puzzle
// should feel like the position it came from. Only the panel and the move
// loop differ: your action is graded against a proven-unique solution instead
// of being sent to an opponent.
let puzzleMode = false;
let pzHintLevel = 0;
// What you attempted this session, in order, so a puzzle can be revisited
// without hunting for it — and so a run reads as a run.
let pzSession = [];
function pzLog(id, solved, clean) {
  if (!id) return;
  const row = pzSession.find(function (r) { return r.id === id; });
  if (row) { row.solved = row.solved || solved; row.clean = row.clean && clean; }
  else pzSession.push({ id: id, solved: solved, clean: clean });
}

const pzEl = {
  panel: document.getElementById('puzzlePanel'),
  count: document.getElementById('pzCount'),
  goal: document.getElementById('pzGoal'),
  tags: document.getElementById('pzTags'),
  msg: document.getElementById('pzMsg'),
  hint: document.getElementById('pzHint'),
  retry: document.getElementById('pzRetry'),
  next: document.getElementById('pzNext'),
  exit: document.getElementById('pzExit'),
  progress: document.getElementById('pzProgress'),
  phase: document.getElementById('pzPhase'),
  session: document.getElementById('pzSession'),
};
let wrongCell = null, wrongTimer = null, pzAdvance = null;
// Help that arrives by itself. Two puzzle attempts in three were ending on a
// miss and almost nobody pressed Hint, so the hint now comes to the player:
// after one miss the button says it is free (the rating game is already lost),
// after two the square or piece the move starts from glows, after three the
// move is drawn. The first-visit puzzle runs one step ahead and also glows if
// nothing is touched for a few seconds: nobody should fail the introduction.
let pzMisses = 0, starterIdle = null;
let pzAutoTimer = null, pzAuto = false;
// Play the expected move on the board, then grade it like any other: the usual
// reply, sound and "solved" follow. It was missed first, so it is never a clean solve.
function pzPlayAnswer() {
  pzAutoTimer = null; pzReplyPending = false;
  const a = puzzleMode ? WCPUZZLE.expected() : null, st = WCPUZZLE.state();
  if (!a || !st || st.finished) return;
  selected = null; legal = []; setMode('normal');
  const ok = a.kind === 'm' ? game.makeMove(a.from.c, a.from.r, a.to.c, a.to.r)
    : a.kind === 'mc' ? game.wildcardMoveCell(a.from.c, a.from.r, a.to.c, a.to.r) : false;
  if (!ok) { render(); return; }
  const shown = WCPUZZLE.actionText(a), wasStarter = starterOn;
  pzAuto = true;
  try { puzzleSubmit(a); } finally { pzAuto = false; }
  const after = WCPUZZLE.state();
  if (after && after.finished) pzSay(wasStarter ? 'Checkmate. That was a board move: a square moved, not a piece.' : 'The move was ' + shown + '.', 'done');
}
function pzNudgeReset() {
  pzMisses = 0;
  if (pzAutoTimer) { clearTimeout(pzAutoTimer); pzAutoTimer = null; pzReplyPending = false; }
  clearTimeout(starterIdle); starterIdle = null;
  if (pzEl.hint) { pzEl.hint.classList.remove('nudge'); pzEl.hint.textContent = 'Hint'; }
}
function pzGlow(want) { hintMove = Object.assign({ game: true, fromOnly: true }, want); }
function pzNudge() {
  const want = WCPUZZLE.expected();
  if (!want) return '';
  const lvl = starterOn ? pzMisses + 1 : pzMisses;
  WCSTATS.track('puzzle_nudge', { lvl: Math.min(lvl, 3), starter: !!starterOn });
  if (lvl <= 1) {
    if (pzEl.hint) { pzEl.hint.classList.add('nudge'); pzEl.hint.textContent = 'Hint (free now)'; }
    return 'Stuck? The hint is free now.';
  }
  if (lvl === 2) {
    pzGlow(want);
    return want.kind === 'm' ? 'It starts with the glowing piece.' : 'It starts with the glowing square. Tap it to lift it.';
  }
  hintMove = gameToHint(want);
  return want.kind === 'm' ? 'Follow the arrow.' : 'Follow the arrow: lift the glowing square and drop it where the arrow points.';
}

function pzSay(text, cls) {
  if (!pzEl.msg) return;
  pzEl.msg.textContent = text || '\u00a0';
  pzEl.msg.className = 'pz-msg' + (cls ? ' ' + cls : '');
}

const TAG_LABEL = {
  'both-wildcards': 'both players reshape the board',
  'wildcard-key': 'the key move is a board move',
  'wildcard-defence': 'the defence uses the board',
  'board-move-first': 'starts with a board move',
  'island-king': 'the king is on an island',
  'peninsula-king': 'the king is on a peninsula',
  'knight-mate': 'a knight jumps the water',
  'slide-in': 'a carried square opens the line',
};

// ---- puzzle rating, front and centre ------------------------------------------
// The rating is the reason to come back, so it is the biggest thing in the
// panel: the number, a level named after a piece, how far to the next level,
// and the climb (how far above you the run is aiming). Levels are 150 apart:
// close enough that a good session crosses one, far enough that it means something.
const PZ_TIERS = [
  { name: 'Pawn', at: 0 }, { name: 'Knight', at: 900 }, { name: 'Bishop', at: 1050 },
  { name: 'Rook', at: 1200 }, { name: 'Queen', at: 1350 }, { name: 'King', at: 1500 },
];
function pzTierOf(r) { let t = 0; for (let i = 0; i < PZ_TIERS.length; i++) if (r >= PZ_TIERS[i].at) t = i; return t; }
function pzDiff(puzzleRating, rating) {
  const d = puzzleRating - rating;
  return d < -150 ? ['Warm-up', 'easy'] : d < -50 ? ['Easy', 'easy'] : d <= 50 ? ['Even', 'even']
    : d <= 150 ? ['Hard', 'hard'] : ['Stretch', 'stretch'];
}
let pzShown = null, pzAnimTo = null, pzAnimRaf = 0;   // the number on screen, and where it is counting to
let pzAtLoad = null;                                  // rating + peak when this puzzle was put up
let pzNewBest = false, pzDeltaKey = '';
let pzBoardData = null, pzBoardOpen = false, pzRankUp = null;
const PZFREE = 'hollowchess.pzfree.v1';

function pzAnimate(from, to) {
  const el = document.getElementById('pzRating');
  if (!el) return;
  if (pzAnimTo === to) return;                       // already counting there
  cancelAnimationFrame(pzAnimRaf);
  pzAnimTo = to;
  el.classList.remove('up', 'down'); void el.offsetWidth;
  el.classList.add(to >= from ? 'up' : 'down');
  if (reduceMotion) { el.textContent = to; pzShown = to; pzAnimTo = null; return; }
  const t0 = performance.now(), dur = 750;
  (function tick(now) {
    const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    const v = Math.round(from + (to - from) * e);
    el.textContent = v;
    if (k < 1) pzAnimRaf = requestAnimationFrame(tick);
    else { pzShown = to; pzAnimTo = null; }
  })(t0);
}

function paintHero(st) {
  const $ = function (id) { return document.getElementById(id); };
  if (!$('pzHero')) return;
  const r = st.rating, peak = Math.max(st.peak || r, r);
  if (pzShown == null) pzShown = r;
  if (pzShown !== r) pzAnimate(pzShown, r);
  else if (pzAnimTo == null) $('pzRating').textContent = r;
  const t = pzTierOf(r), tier = PZ_TIERS[t], nxt = PZ_TIERS[t + 1];
  const tierEl = $('pzTier');
  tierEl.textContent = tier.name;
  tierEl.className = 'pzh-tier-name t' + t;
  $('pzTierNext').textContent = nxt ? (nxt.at - r) + ' to ' + nxt.name : 'the top level';
  const lo = tier.at || 600, hi = nxt ? nxt.at : lo + 150;
  $('pzTierBar').style.width = Math.max(3, Math.min(100, ((r - lo) / (hi - lo)) * 100)) + '%';
  // the change from this attempt; a replay says plainly that it does not count
  const dEl = $('pzDelta'), d = st.settle ? st.settle.delta : null;
  const key = st.id + ':' + (d == null ? (st.alreadyRated ? 'r' : '') : d);
  if (d != null) {
    dEl.textContent = (d >= 0 ? '+' : '−') + Math.abs(d);
    dEl.className = 'pzh-delta ' + (d >= 0 ? 'up' : 'down');
  } else if (st.alreadyRated && !dailyOn) {
    dEl.textContent = 'replay · not rated'; dEl.className = 'pzh-delta note';
  } else { dEl.textContent = ''; dEl.className = 'pzh-delta'; }
  if (key !== pzDeltaKey) { pzDeltaKey = key; if (d != null) { dEl.classList.remove('pop'); void dEl.offsetWidth; dEl.classList.add('pop'); } }
  const pk = $('pzPeak');
  pk.textContent = pzNewBest ? 'new best' : (peak > r ? 'best ' + peak : '');
  pk.className = 'pzh-peak' + (pzNewBest ? ' best' : '');
  // the climb: six steps of 50 above your rating; below zero the run is easing off
  const c = st.climb || 0, steps = Math.max(0, Math.round(c / 50));
  let pips = '';
  for (let i = 1; i <= 6; i++) pips += '<i class="' + (i <= steps ? 'on' : '') + '"></i>';
  const why = c > 0 ? 'next puzzle aims ' + c + ' above you'
    : c < 0 ? 'easing off after a miss' : 'solve first try to climb';
  $('pzClimb').innerHTML = '<span class="pzc-l">Climb</span><span class="pzc-pips' + (c < 0 ? ' low' : '') + '">' + pips + '</span><span class="pzc-t">' + why + '</span>';
  // rank: yours when you are on the board, the reason to get on it when not
  const rk = $('pzRank'), bd = pzBoardData;
  let rankTxt = '';
  if (bd && bd.me) rankTxt = '#' + bd.me.rank + ' of ' + bd.total;
  else if (bd && !isGuest()) rankTxt = 'not ranked yet';
  else if (bd) rankTxt = 'not on the board';
  const up = pzRankUp && Date.now() - pzRankUp.at < 8000
    ? ' <b class="pzh-rankup">▲ ' + (pzRankUp.from - pzRankUp.to) + '</b>' : '';
  rk.innerHTML = esc(rankTxt) + up;
  rk.hidden = !rankTxt;
  // the phone strip above the board: the same numbers in one line
  const strip = $('pzStrip');
  if (strip) strip.innerHTML = '<b>' + r + '</b><span class="pzs-tier t' + t + '">' + tier.name + '</span>' +
    (d != null ? '<span class="pzs-d ' + (d >= 0 ? 'up' : 'down') + '">' + (d >= 0 ? '+' : '−') + Math.abs(d) + '</span>' : '') +
    (bd && bd.me ? '<span class="pzs-rank">#' + bd.me.rank + '</span>' : '') +
    '<span class="pzs-climb">' + pips + '</span>';
}

// A clean solve should feel like one. Squares fly off the board (it is a game
// about squares), harder for a new level; a new level also gets its own card.
function pzBurst(big) {
  if (reduceMotion) return;
  const wrap = document.querySelector('.board-wrap'), board = document.getElementById('board');
  if (!wrap || !board) return;
  const wr = wrap.getBoundingClientRect(), br = board.getBoundingClientRect();
  const b = document.createElement('div');
  b.className = 'pz-burst';
  b.style.left = (br.left - wr.left + br.width / 2) + 'px';
  b.style.top = (br.top - wr.top + br.height / 2) + 'px';
  const n = big ? 30 : 16, reach = br.width * (big ? 0.55 : 0.36);
  for (let i = 0; i < n; i++) {
    const s = document.createElement('i');
    const a = (i / n) * Math.PI * 2 + Math.random() * 0.5, dist = reach * (0.55 + Math.random() * 0.45);
    s.style.setProperty('--x', Math.round(Math.cos(a) * dist) + 'px');
    s.style.setProperty('--y', Math.round(Math.sin(a) * dist) + 'px');
    s.style.setProperty('--r', Math.round(Math.random() * 540 - 270) + 'deg');
    s.style.setProperty('--s', (big ? 10 : 7) + Math.round(Math.random() * 8) + 'px');
    s.style.animationDelay = Math.round(Math.random() * 90) + 'ms';
    if (i % 3 === 0) s.className = 'alt';
    b.appendChild(s);
  }
  wrap.appendChild(b);
  setTimeout(function () { b.remove(); }, 1500);
}
function pzLevelUp(tier, rating) {
  const wrap = document.querySelector('.board-wrap');
  if (!wrap) return;
  const c = document.createElement('div');
  c.className = 'pz-levelup';
  c.innerHTML = '<span class="plu-k">New level</span><span class="plu-n">' + esc(tier.name) + '</span>' +
    '<span class="plu-r">Puzzle rating ' + rating + '</span>';
  wrap.appendChild(c);
  setTimeout(function () { c.classList.add('out'); }, 2300);
  setTimeout(function () { c.remove(); }, 2800);
}
// After a clean solve: the burst, and a level-up or a new best if there is one.
// Returns how much longer the board should stay up before the next puzzle.
function pzReward(rated) {
  const st = WCPUZZLE.state();
  if (!st) return 0;
  let big = false, hold = 0;
  if (rated && rated.delta > 0 && pzAtLoad) {
    if (pzTierOf(st.rating) > pzTierOf(pzAtLoad.rating)) {
      big = true; hold = 1300;
      pzLevelUp(PZ_TIERS[pzTierOf(st.rating)], st.rating);
    }
    if (st.rating > pzAtLoad.peak) pzNewBest = true;
  }
  pzBurst(big);
  return hold;
}

// ---- the global puzzle leaderboard ----------------------------------------------
function fetchPzBoard() {
  if (!(WCCLOUD.enabled && WCCLOUD.enabled()) || !WCCLOUD.puzzleBoard) return;
  WCCLOUD.puzzleBoard(pzBoardOpen ? 50 : 5).then(function (d) {
    if (!d) return;
    const prev = pzBoardData && pzBoardData.me ? pzBoardData.me.rank : null;
    if (prev && d.me && d.me.rank < prev) pzRankUp = { from: prev, to: d.me.rank, at: Date.now() };
    pzBoardData = d;
    if (puzzleMode) paintPuzzle();
  });
}
function paintPzBoard(st) {
  const el = document.getElementById('pzBoard');
  if (!el) return;
  const d = pzBoardData;
  if (!d || !d.top) { el.innerHTML = ''; return; }
  const row = function (rk, name, solved, rating, cls, extra) {
    return '<li class="pzb-row' + (cls ? ' ' + cls : '') + '"><span class="pzb-rk">' + rk + '</span>' +
      '<span class="pzb-name">' + name + (extra || '') + '</span><span class="pzb-n">' + solved + '</span>' +
      '<span class="pzb-r">' + rating + '</span></li>';
  };
  let rows = d.top.map(function (x) {
    return row(x.rank, esc(x.name), x.solved, x.rating, x.me ? 'me' : '', x.me ? ' <i>you</i>' : '');
  }).join('');
  const meListed = d.top.some(function (x) { return x.me; });
  let cta = '';
  if (d.me && !meListed) {
    rows += '<li class="pzb-gap">⋯</li>' + row(d.me.rank, 'You', d.me.solved, d.me.rating, 'me');
  } else if (!d.me && !isGuest()) {
    const left = Math.max(1, (d.need || 3) - (d.me_rated || 0));
    rows += row('–', 'You', '', st.rating, 'me ghost', ' <i>solve ' + left + ' more to be ranked</i>');
  } else if (isGuest()) {
    const above = d.top.filter(function (x) { return x.rating > st.rating; }).length;
    const would = (above < d.top.length || d.total <= d.top.length) ? above + 1 : null;
    rows += row('?', 'You', '', st.rating, 'me ghost', ' <i>guest</i>');
    cta = '<button type="button" class="pzb-cta" data-gate="puzzles">' +
      (would ? 'Sign in and you’d be #' + would : 'Sign in to get on the board') + '</button>';
  }
  el.innerHTML = '<div class="pzb-head"><span class="pzb-label">Global leaderboard</span>' +
    (d.total > 5 ? '<button type="button" class="pzb-more" id="pzBoardMore">' + (pzBoardOpen ? 'Top 5' : 'Top 50') + '</button>' : '') + '</div>' +
    '<ol class="pzb-list"><li class="pzb-row pzb-cols"><span class="pzb-rk">#</span><span class="pzb-name">Player</span>' +
    '<span class="pzb-n">Solved</span><span class="pzb-r">Rating</span></li>' + rows + '</ol>' + cta;
}
document.addEventListener('click', function (e) {
  if (e.target.closest('#pzBoardMore')) { pzBoardOpen = !pzBoardOpen; fetchPzBoard(); }
  else if (e.target.closest('#pzRank') || e.target.closest('#pzStrip')) {
    const t = document.getElementById(e.target.closest('#pzStrip') ? 'pzHero' : 'pzBoard');
    if (t) t.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  }
});

// ---- five free puzzles, then an account ---------------------------------------------
// A guest gets the first-visit puzzle, the daily, links from friends and shorts,
// and ONE puzzle from the run. The next one goes up on the board, locked: you can
// see what you would be solving, and its rating, but moving needs an account.
// Five, not one (v122): with a single free puzzle the lock went up before anyone
// had a rating worth keeping, and in its first three days nobody signed in at it.
const PZ_FREE_N = 5;
function pzFreeIds() { try { return (localStorage.getItem(PZFREE) || '').split(',').filter(Boolean); } catch (e) { return []; } }
function pzFreeLeft() { return Math.max(0, PZ_FREE_N - pzFreeIds().length); }
function pzFreeUse(id) {
  const ids = pzFreeIds();
  if (!id || ids.indexOf(id) >= 0 || ids.length >= PZ_FREE_N) return;
  ids.push(id);
  try { localStorage.setItem(PZFREE, ids.join(',')); } catch (e) {}
}
function pzGuestBlocked(p) {
  if (!p || !isGuest()) return false;
  const ids = pzFreeIds();
  return ids.indexOf(p.id) < 0 && ids.length >= PZ_FREE_N;
}
// Every puzzle that comes from the run goes through here (the lobby, Next, the
// automatic advance, "More puzzles", the session list).
function loadNextPuzzle(pick) {
  loadPuzzle(pick || function () { return WCPUZZLE.nextClimb(); });
  pzRun = true;
  pzGated = pzGuestBlocked(WCPUZZLE.current());
  if (pzGated) {
    // counted only if the lock is still up a moment later: the daily, a link and
    // the starter all open the run first and then swap in their own puzzle
    const held = WCPUZZLE.current();
    setTimeout(function () {
      if (pzGated && puzzleMode && WCPUZZLE.current() === held) WCSTATS.track('signup_prompt', { where: 'puzzle_gate', rating: WCPUZZLE.rating() });
    }, 1200);
  }
  render(); paintPuzzle();
}
function paintGate(st) {
  document.body.classList.toggle('pz-gated', !!pzGated);
  const lock = document.getElementById('pzLock'), card = document.getElementById('pzGate');
  if (lock) {
    lock.hidden = !pzGated;
    if (pzGated) {
      const df = pzDiff(st.puzzleRating, st.rating);
      lock.innerHTML = '<div class="pzl-card"><span class="pzl-k">Next puzzle · rated ' + st.puzzleRating +
        ' · <span class="pz-diff ' + df[1] + '">' + df[0] + '</span></span>' +
        '<b class="pzl-h">Sign in to solve it</b>' +
        '<span class="pzl-s">Your five free puzzles are done. With an account the puzzles climb with you and your rating goes on the global leaderboard.</span>' +
        '<button type="button" class="act-btn primary pzl-btn" data-gate="puzzles">Sign in · free</button></div>';
    }
  }
  if (card) {
    card.hidden = !pzGated;
    if (pzGated) card.innerHTML = '<b>Those were your five free puzzles.</b> Sign in to keep going. It takes ten seconds and costs nothing.' +
      '<button type="button" class="act-btn primary" data-gate="puzzles">Sign in to keep solving</button>';
  }
}

function paintPuzzle() {
  const st = WCPUZZLE.state();
  if (!st) return;
  const p = WCPUZZLE.current();
  const df = pzDiff(st.puzzleRating, st.rating);
  pzEl.count.innerHTML = esc(dailyOn ? 'Daily #' + dailyDay + ' · rated ' + st.puzzleRating
    : pastDay ? 'Daily #' + pastDay + ' · ' + dailyDate(pastDay) + ' · rated ' + st.puzzleRating
    : p.unrated && p.n ? 'Puzzle #' + p.n + ' · from the video'
    : 'Puzzle #' + (st.index + 1) + ' · rated ' + st.puzzleRating) +
    (p.unrated || starterOn ? '' : ' <span class="pz-diff ' + df[1] + '">' + df[0] + '</span>');
  const side = p.turn === 'white' ? 'White' : 'Black';
  pzEl.goal.textContent = side + ' to play. Mate in ' + st.mateIn + '.';
  // Themes are shown AFTER the solve. Before it, "the key move is a board
  // move" is not a tag, it is the answer — the same thing the first hint
  // level charges you for. The mate-in-N chip is dropped outright: the goal
  // line already says it.
  pzEl.tags.innerHTML = !st.finished ? '' : (st.tags || [])
    .filter(function (t) { return TAG_LABEL[t]; })
    .map(function (t) { return '<span class="pz-tag terrain">' + esc(TAG_LABEL[t]) + '</span>'; })
    .join('');
  const pr = WCPUZZLE.progress();
  const solved = Object.keys(pr.solved || {}).length;
  // your rating, with this attempt's result if it produced one; a puzzle you
  // already rated says so instead of pretending a replay counts
  pzEl.progress.innerHTML =
    '<b>' + solved + '</b> of <b>' + st.total + '</b> solved' +
    (pr.streak ? ' · streak <b>' + pr.streak + '</b>' : '') +
    (pr.best ? ' · best <b>' + pr.best + '</b>' : '');
  // A guest's rating lives in this browser only. Once it means something (three
  // rated puzzles) say so, with the number: that is the reason to sign in.
  const ratedN = Object.keys(pr.rated || {}).length;
  if (isGuest() && ratedN >= 3 && !starterOn && !pzGated) {
    pzEl.progress.innerHTML += '<button type="button" class="pzd-gate" data-gate="pzrating">Sign in to keep your ' + st.rating + ' puzzle rating</button>';
    if (!pzGateSeen) { pzGateSeen = true; WCSTATS.track('signup_prompt', { where: 'puzzle', rating: st.rating, n: ratedN }); }
  }
  document.body.classList.toggle('puzzle-solved', !!st.finished);
  document.body.classList.toggle('pz-intro', !!(starterOn || shortOn));   // a newcomer's puzzle: no rating furniture, see styles.css
  pzEl.hint.disabled = !!st.finished;
  paintHero(st);
  paintGate(st);
  paintPzBoard(st);
  paintPhase();
  paintSession();
  paintDaily();
}

let pzReplyTimer = null, pzReplyPending = false, pzGateSeen = false;
// Board turns land every 3rd ply, so "can I move a square right now" depends
// on a counter you cannot see. In a mode built entirely around the wildcard
// that belongs on screen: a dot per ply of the cadence, the current one
// filled, the eligible one ringed in gold.
function paintPhase() {
  if (!pzEl.phase) return;
  const cad = game.rules.cadence || 3;
  const total = game.moveCount.white + game.moveCount.black;
  const pos = ((total % cad) + cad) % cad;
  const wildAt = ((cad - 2) % cad + cad) % cad;
  let dots = '';
  for (let i = 0; i < cad; i++) {
    dots += '<i class="' + (i === wildAt ? 'wild' : '') + (i === pos ? ' now' : '') + '"></i>';
  }
  const away = ((wildAt - pos) % cad + cad) % cad;
  pzEl.phase.innerHTML = '<span class="pz-dots">' + dots + '</span>' +
    (game.canWildcard() ? '<b>\u2726 board turn \u2014 you may move a square</b>'
                        : 'piece move only \u00b7 board turn in ' + away + (away === 1 ? ' ply' : ' plies'));
}

function paintSession() {
  if (!pzEl.session) return;
  if (!pzSession.length) { pzEl.session.innerHTML = ''; return; }
  const cur = WCPUZZLE.current();
  pzEl.session.innerHTML = '<div class="pz-sess-label">This session</div>' +
    pzSession.map(function (r) {
      const p = WCPUZZLE.list().find(function (x) { return x.id === r.id; }) || {};
      return '<button class="pz-sess-row ' + (r.solved && r.clean ? 'ok' : 'miss') +
        (cur && cur.id === r.id ? ' cur' : '') + '" data-pz="' + esc(r.id) + '">' +
        '<span class="pz-sess-mark">' + (r.solved ? '\u2713' : '\u2715') + '</span>' +
        '<span class="pz-sess-name">Mate in ' + (p.mateIn || '?') +
        (r.solved && !r.clean ? ' \u00b7 missed first' : '') + '</span>' +
        '<span class="pz-sess-d">' + esc(r.id.replace('hc-', '#')) + '</span></button>';
    }).join('');
}

function loadPuzzle(starter) {
  if (pzReplyTimer) { clearTimeout(pzReplyTimer); pzReplyTimer = null; }
  pzReplyPending = false;
  clearTimeout(pzAdvance); clearTimeout(wrongTimer);
  dailyStop();                             // any other puzzle is not the daily; openDaily() turns it back on
  starterOn = false;                       // nor the starter; openStarter() turns that back on
  shortOn = false;                         // nor the one from a short; openShortPuzzle() turns that back on
  pastDay = 0;                             // nor an earlier daily; openPastDaily() turns that back on
  WCPUZZLE.setPractice(false);
  pzNudgeReset();
  document.body.classList.remove('pz-wrong');
  wrongCell = null;
  pzHintLevel = 0;
  hintMove = null;
  pzRun = false; pzGated = false; pzNewBest = false; pzRankUp = null;
  const p = starter();
  if (!p) { pzSay('No puzzles available.', 'bad'); return; }
  const st0 = WCPUZZLE.state();
  pzAtLoad = st0 ? { rating: st0.rating, peak: Math.max(st0.peak || 0, st0.rating) } : null;
  orientFor(p.turn);                      // you always play from your own side
  pzSay(p.mateIn === 1 ? 'Find the mate.' : 'Find the forced mate. There is exactly one.');
  sync(); render(); paintPuzzle();
}

async function startPuzzles() {
  try { await WCPUZZLE.load(); }
  catch (e) { alert('Could not load the puzzle set: ' + e.message); return; }
  WCPUZZLE.attach({ game: game });
  if (netSession && netSession.cancel) { netSession.cancel(); netSession = null; }
  WCNET.destroy(); onlineActive = false; myColor = null;
  activeBot = null; ratedGame = false;
  if (oppModeEl) oppModeEl.value = 'human';    // no bot may ever move in a puzzle
  puzzleStarting = true;
  resetGameState();                            // no stale end reason / replay log / scoring flag
  puzzleStarting = false;
  puzzleMode = true;
  document.body.classList.add('puzzle-mode');
  closeLobby();
  ui.banner.classList.remove('show');
  WCSTATS.track('puzzle_start', { total: WCPUZZLE.count() });
  loadNextPuzzle();
  fetchPzBoard();
  // live ratings arrive after first paint; seeds cover the gap
  if (WCCLOUD.enabled()) WCCLOUD.puzzleRatings().then(function (m) { WCPUZZLE.setPuzzleRatings(m); if (puzzleMode) paintPuzzle(); });
}

// ---- the daily puzzle --------------------------------------------------------
// One puzzle a day, the same for everyone, rolling over at 00:00 UTC. It has
// its own address (hollowchess.com/#daily), a clock, and a count of everyone
// who solved it today. Your first solve of the day is the one that counts.
const DAILY_KEY = 'hollowchess.daily.v1', DAILY_EPOCH = Date.UTC(2026, 10, 21), DAY_MS = 86400000;
let dailyOn = false, dailyDay = 0, dailyStats = null, dailyTick = null, dailyFetched = 0;
let starterOn = false;                    // the first-visit puzzle: it stays up when solved and offers a game
let shortOn = false;                      // the puzzle from a short (hollowchess.com/p/N): it stays up when solved too
let pastDay = 0;                          // an earlier day's daily, played from the archive (accounts only)
let pastPending = null;                   // { n, at }: a guest tapped an earlier day and went to sign in
const pzDailyEl = document.getElementById('pzDaily');
setTimeout(function () { try { badgeCheck(); } catch (e) {} }, 1500);
function dailyNo() { return Math.floor((Date.now() - DAILY_EPOCH) / DAY_MS) + 1; }

// ---- streaks and badges ----------------------------------------------------
// A badge is a threshold on a number the game already knows: days in a row on
// the daily, games finished, squares of the board moved, puzzles solved. The
// two counters nothing else keeps (games, board moves) live here, with the
// date each badge was earned. Signed in, the lot rides up with the profile.
const BADGE_KEY = 'hollowchess.badges.v1';
const BADGES = [
  { id: 's3', kind: 'streak', n: 3, name: '3-day streak', ico: '\ud83d\udd25' },
  { id: 's7', kind: 'streak', n: 7, name: '7-day streak', ico: '\ud83d\udd25' },
  { id: 's10', kind: 'streak', n: 10, name: '10-day streak', ico: '\ud83d\udd25' },
  { id: 's30', kind: 'streak', n: 30, name: '30-day streak', ico: '\ud83d\udd25' },
  { id: 's50', kind: 'streak', n: 50, name: '50-day streak', ico: '\ud83d\udd25' },
  { id: 's100', kind: 'streak', n: 100, name: '100-day streak', ico: '\ud83d\udd25' },
  { id: 'g1', kind: 'games', n: 1, name: 'First game', ico: '\u265f\ufe0f' },
  { id: 'g10', kind: 'games', n: 10, name: '10 games', ico: '\u265f\ufe0f' },
  { id: 'g50', kind: 'games', n: 50, name: '50 games', ico: '\u265f\ufe0f' },
  { id: 'g100', kind: 'games', n: 100, name: '100 games', ico: '\u265f\ufe0f' },
  { id: 'b10', kind: 'board', n: 10, name: '10 squares moved', ico: '\u2b1b' },
  { id: 'b100', kind: 'board', n: 100, name: '100 squares moved', ico: '\u2b1b' },
  { id: 'b500', kind: 'board', n: 500, name: '500 squares moved', ico: '\u2b1b' },
  { id: 'p10', kind: 'puzzles', n: 10, name: '10 puzzles', ico: '\ud83e\udde9' },
  { id: 'p50', kind: 'puzzles', n: 50, name: '50 puzzles', ico: '\ud83e\udde9' },
  { id: 'p100', kind: 'puzzles', n: 100, name: '100 puzzles', ico: '\ud83e\udde9' },
];
const BADGE_UNIT = { streak: 'days in a row on the daily', games: 'games finished', board: 'squares of the board moved', puzzles: 'puzzles solved' };
function badgeState() {
  try { const b = JSON.parse(localStorage.getItem(BADGE_KEY)); if (b && b.earned) return b; } catch (e) {}
  return { board: 0, games: 0, best: 0, earned: {} };
}
function badgeWrite(b) { try { localStorage.setItem(BADGE_KEY, JSON.stringify(b)); } catch (e) {} }
function badgeBump(kind) { const b = badgeState(); b[kind] = (b[kind] | 0) + 1; badgeWrite(b); badgeCheck(); }
function badgeValues(b) {
  const p = WCLADDER.getProfile();
  let solved = 0; try { solved = Object.keys(WCPUZZLE.progress().solved || {}).length; } catch (e) {}
  return {
    streak: Math.max(b.best | 0, dailyStreak(dailyRead())),
    games: Math.max(b.games | 0, (p.wins | 0) + (p.losses | 0) + (p.draws | 0)),
    board: b.board | 0, puzzles: solved,
  };
}
let badgeQueue = [], badgeShowing = false;
function badgeToast() {
  if (badgeShowing || !badgeQueue.length) return;
  badgeShowing = true;
  const x = badgeQueue.shift();
  let el = document.getElementById('badgeToast');
  if (!el) { el = document.createElement('div'); el.id = 'badgeToast'; el.className = 'badge-toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.innerHTML = '<span class="bt-ico">' + x.ico + '</span><span><span class="bt-k">Badge earned</span><span class="bt-n">' + esc(x.name) + '</span></span>';
  el.classList.add('show');
  setTimeout(function () { el.classList.remove('show'); setTimeout(function () { badgeShowing = false; badgeToast(); }, 350); }, 3600);
}
// Award whatever the numbers now justify. The first pass on a device is silent:
// an old hand should not be met by ten pop-ups for things done weeks ago.
function badgeCheck() {
  const b = badgeState(), v = badgeValues(b), quiet = !b.init;
  let fresh = false;
  if (v.streak > (b.best | 0)) { b.best = v.streak; fresh = true; }
  BADGES.forEach(function (x) {
    if (b.earned[x.id] || v[x.kind] < x.n) return;
    b.earned[x.id] = Date.now(); fresh = true;
    if (!quiet) { badgeQueue.push(x); WCSTATS.track('badge', { id: x.id }); }
  });
  if (!b.init) { b.init = 1; fresh = true; }
  if (fresh) { badgeWrite(b); syncProfileUp(); }
  badgeToast();
  return v;
}
// what goes up with the profile, and how what comes down is folded in
function cloudExtras() {
  const days = {}, d = dailyRead().days;
  Object.keys(d).forEach(function (k) { if (d[k] && d[k].ms) days[k] = { ms: d[k].ms, clean: !!d[k].clean }; });
  return Object.assign({}, WCPUZZLE.progress(), { daily: days, badges: badgeState() });
}
function mergeExtras(remote) {
  if (!remote) return;
  if (remote.daily) {
    const d = dailyRead(); let grew = false;
    Object.keys(remote.daily).forEach(function (k) { const r = remote.daily[k]; if (r && r.ms && !(d.days[k] && d.days[k].ms)) { d.days[k] = { ms: +r.ms, clean: !!r.clean, start: 0 }; grew = true; } });
    if (grew) dailyWrite(d);
  }
  if (remote.badges && remote.badges.earned) {
    const b = badgeState(), r = remote.badges;
    b.board = Math.max(b.board | 0, r.board | 0); b.games = Math.max(b.games | 0, r.games | 0); b.best = Math.max(b.best | 0, r.best | 0);
    Object.keys(r.earned).forEach(function (id) { if (!b.earned[id] || r.earned[id] < b.earned[id]) b.earned[id] = r.earned[id]; });
    b.init = 1;
    badgeWrite(b);
  }
}
function badgeGrid() {
  const b = badgeState(), v = badgeValues(b);
  const got = BADGES.filter(function (x) { return b.earned[x.id]; }).length;
  return '<div class="badge-head"><span class="lobby-label">Badges</span><span class="badge-count">' + got + ' of ' + BADGES.length + '</span></div><div class="badge-grid">' +
    BADGES.map(function (x) {
      const on = !!b.earned[x.id], have = Math.min(v[x.kind], x.n);
      return '<div class="hbadge' + (on ? ' on' : '') + '" title="' + esc(x.n + ' ' + BADGE_UNIT[x.kind]) + '">' +
        '<span class="badge-ico">' + x.ico + '</span><span class="badge-name">' + esc(x.name) + '</span>' +
        '<span class="badge-sub">' + (on ? new Date(b.earned[x.id]).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : have + ' / ' + x.n) + '</span>' +
        (on ? '' : '<span class="badge-bar"><i style="width:' + Math.round(100 * have / x.n) + '%"></i></span>') + '</div>';
    }).join('') + '</div>';
}
// ---- streak reminders ---------------------------------------------------------
// Opt in from a solved daily. A browser notification goes out the evening a
// streak is about to end; an email too for a signed-in player, once outgoing
// mail is switched on (STREAK_MAIL). The server keeps the email wish either way.
const SR_KEY = 'hollowchess.streakremind.v1', STREAK_MAIL = false;
let srBusy = false, srMsg = '';
function srState() { try { return JSON.parse(localStorage.getItem(SR_KEY)) || null; } catch (e) { return null; } }
function streakRemindOn() {
  if (srBusy) return;
  if (arenaDev()) { srMsg = 'Reminders are not registered from a developer machine.'; paintDaily(); return; }
  srBusy = true; srMsg = ''; paintDaily();
  arenaPushSub().then(function (sub) { return WCCLOUD.streakRemind(WCSTATS.device(), sub, !isGuest()); }).then(function (r) {
    srBusy = false;
    const works = r && r.on && (r.push || (r.email && STREAK_MAIL));
    if (works) { try { localStorage.setItem(SR_KEY, JSON.stringify({ push: !!r.push, email: !!r.email })); } catch (e) {} WCSTATS.track('streak_remind', { push: !!r.push, email: !!r.email }); }
    else srMsg = r === null ? 'Could not turn it on. Check your connection and try again.'
      : (pushOK() ? 'Allow notifications for this site, then try again.' : 'This browser cannot show notifications' + (/iPhone|iPad/.test(navigator.userAgent) ? '. On iPhone, add Hollow Chess to your Home Screen first.' : '.'));
    paintDaily();
  });
}
function streakRemindOff() {
  try { localStorage.removeItem(SR_KEY); } catch (e) {}
  if (!arenaDev()) WCCLOUD.streakUnremind(WCSTATS.device());
  srMsg = ''; paintDaily();
}
// the next streak badge still ahead, for "2 more days to ..."
function nextStreakBadge(n) { return BADGES.filter(function (x) { return x.kind === 'streak' && x.n > n; })[0] || null; }
function dailyFromHash() { return /[#&]daily(?:&|$)/.test(location.hash || ''); }
function dailyRead() {
  try { const d = JSON.parse(localStorage.getItem(DAILY_KEY)); return d && d.days ? d : { days: {} }; } catch (e) { return { days: {} }; }
}
function dailyWrite(d) { try { localStorage.setItem(DAILY_KEY, JSON.stringify(d)); } catch (e) {} }
function dailyStreak(d) {                 // solved days in a row, ending today or yesterday
  let n = 0, day = dailyNo();
  if (!(d.days[day] && d.days[day].ms)) day--;
  while (d.days[day] && d.days[day].ms) { n++; day--; }
  return n;
}
function fmtDur(ms) { const t = Math.max(0, Math.round(ms / 1000)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); }
function dailyNextIn() {
  const left = DAY_MS - ((Date.now() - DAILY_EPOCH) % DAY_MS), h = Math.floor(left / 3600000), m = Math.floor((left % 3600000) / 60000);
  return h ? h + 'h ' + m + 'm' : Math.max(1, m) + 'm';
}
function dailyStop() { dailyOn = false; if (dailyTick) { clearInterval(dailyTick); dailyTick = null; } if (pzDailyEl) pzDailyEl.hidden = true; }
function dailyCtaText() {                   // '' once today's is solved
  const dd = dailyRead(), today = dd.days[dailyNo()], run = dailyStreak(dd);
  if (today && today.ms) return '';
  return run > 0 ? '\ud83d\udd25 Keep your ' + run + '-day streak: today\u2019s puzzle' : 'Try today\u2019s daily puzzle';
}
function dailyToday() { return dailyStats && dailyStats.day === dailyNo() ? dailyStats : null; }
function dailyFetch(force) {
  if (!WCCLOUD.dailyStats || (!force && Date.now() - dailyFetched < 60000)) return;
  dailyFetched = Date.now();
  WCCLOUD.dailyStats(WCSTATS.device()).then(function (st) {
    if (!st) return;
    dailyStats = st; paintDailyCard(); paintDaily();
  });
}
const people = function (n) { return n === 1 ? '1 person' : n + ' people'; };
function paintDailyThumb() {
  const el = document.getElementById('dailyThumb'), line = document.getElementById('dailyLine');
  if (!el) return;
  WCPUZZLE.load().then(function () {
    const p = WCPUZZLE.list().find(function (x) { return x.id === WCPUZZLE.dailyId(dailyNo()); });
    if (!p) return;
    const cs = p.cells.map(function (k) { return k.split(',').map(Number); });
    const minC = Math.min.apply(null, cs.map(function (q) { return q[0]; })), maxC = Math.max.apply(null, cs.map(function (q) { return q[0]; }));
    const minR = Math.min.apply(null, cs.map(function (q) { return q[1]; })), maxR = Math.max.apply(null, cs.map(function (q) { return q[1]; }));
    const flip = p.turn === 'black';                      // seen from the side that is to move
    const X = function (c) { return flip ? maxC - c : c - minC; }, Y = function (r) { return flip ? r - minR : maxR - r; };
    el.setAttribute('viewBox', '0 0 ' + (maxC - minC + 1) + ' ' + (maxR - minR + 1));
    let svg = pieceDefs(WCTHEME.get().pieces);
    cs.forEach(function (q) {
      const light = (((q[0] + q[1]) % 2) + 2) % 2 === 1;
      svg += '<rect x="' + X(q[0]) + '" y="' + Y(q[1]) + '" width="1" height="1" class="sq ' + (light ? 'lt' : 'dk') + '"/>';
    });
    Object.keys(p.pieces).forEach(function (k) {
      const q = k.split(',').map(Number), pc = p.pieces[k];
      svg += '<use href="#' + symFor(pc[0]) + '" x="' + X(q[0]) + '" y="' + Y(q[1]) + '" width="1" height="1" class="pc ' + (pc[1] === 'white' ? 'w' : 'b') + '"/>';
    });
    el.innerHTML = svg;
    if (line) {
      const tg = p.tags || [];
      line.textContent = (tg.indexOf('island-king') >= 0 ? 'A king alone on an island. ' : tg.indexOf('peninsula-king') >= 0 ? 'A king out on a peninsula. ' : '') +
        (p.turn === 'white' ? 'White' : 'Black') + ' to play, mate in ' + p.mateIn + '.';
    }
  }).catch(function () {});
}
function paintDailyCard() {
  const tag = document.getElementById('dailyTag'), desc = document.getElementById('dailyDesc');
  if (!tag || !desc) return;
  paintDailyThumb();
  const no = dailyNo(), rec = dailyRead().days[no], st = dailyToday();
  // the lobby shows only the name and this tag, so the tag carries the news
  tag.textContent = rec && rec.ms ? 'solved in ' + fmtDur(rec.ms) : (st && st.solved ? st.solved + ' solved today' : 'new today');
  const sk = document.getElementById('dailyStreak');
  if (sk) {
    const n = dailyStreak(dailyRead()), doneToday = !!(rec && rec.ms);
    sk.hidden = n < 1;
    sk.textContent = n < 1 ? '' : '\ud83d\udd25 ' + n + '-day streak' + (doneToday ? '' : ' \u00b7 solve today to keep it');
    sk.classList.toggle('risk', n >= 1 && !doneToday);
  }
  const crowd = st && st.solved ? people(st.solved) + ' solved it today' : '';
  desc.textContent = rec && rec.ms ? 'Solved in ' + fmtDur(rec.ms) + (crowd ? ' · ' + crowd : '') + ' · next in ' + dailyNextIn()
    : 'Same puzzle for everyone' + (crowd ? ' · ' + crowd : '. Be the first today.');
}
// What a solved daily shows: your time, the streak, how everyone did, what next.
// Drawn in the puzzle panel right after the solve, and in the "solved" sheet
// that opens from then on in place of the puzzle.
function dailyDoneHtml(d, rec, st) {
    const streak = dailyStreak(d);
    let h = '<div class="pzd-clock done">' + fmtDur(rec.ms) + '</div>' +
        '<div class="pzd-line"><b>' + (rec.clean ? 'Solved first try' : 'Solved') + '</b></div>';
    const nb = nextStreakBadge(streak);
    h += '<div class="pzd-streak"><span class="pzd-flame">\ud83d\udd25</span><span class="pzd-sn">' + streak + '</span>' +
         '<span class="pzd-st">day streak' + (nb ? '<small>' + (nb.n - streak) + ' more ' + (nb.n - streak === 1 ? 'day' : 'days') + ' to the ' + nb.n + '-day badge</small>' : '') + '</span></div>';
    const sr = srState();
    h += sr
      ? '<div class="pzd-line pzd-sr">Reminder on: ' + (sr.push && sr.email && STREAK_MAIL ? 'a notification and an email' : sr.push ? 'a notification' : 'an email') +
        ' the evening your streak is about to end. <button type="button" class="arena-off" id="pzdSrOff">Turn off reminders</button></div>'
      : '<button type="button" class="act-btn pzd-remind" id="pzdSr"' + (srBusy ? ' disabled' : '') + '>' + (srBusy ? 'Turning on…' : 'Remind me before my streak ends') + '</button>' +
        (srMsg ? '<div class="pzd-line">' + esc(srMsg) + '</div>' : '');
    if (st && st.solved) {
      const bits = [people(st.solved) + ' solved it today'];
      if (st.solved > 1) bits.push(Math.round(100 * st.clean / st.solved) + '% first try');
      if (st.solved > 2 && st.median_ms) bits.push('typical time ' + fmtDur(st.median_ms));
      h += '<div class="pzd-line">' + bits.join(' · ') + '</div>';
      if (st.you && st.solved > 1) h += '<div class="pzd-line">You were <b>' + ordinal(st.you.rank) + '</b> fastest of ' + st.solved + '.</div>';
      h += dailyDistHtml(st, rec);
    }
    h += '<div class="pzd-btns"><button class="act-btn primary" id="pzdShare" type="button">Share result</button>' +
         '<button class="act-btn" id="pzdMore" type="button">More puzzles</button></div>' +
         '<div class="pzd-line pzd-next">Next daily in ' + dailyNextIn() + '</div>' +
         // sister site: tracks this daily next to Wordle, Connections and others with friends (counted there by utm_source)
         '<a class="pzd-mc" href="https://mindclub.in/hollowchess/?utm_source=hollowchess" target="_blank" rel="noopener">' +
         'Play Wordle or Connections too? Compare all your daily puzzles with friends on Mindclub \u2192</a>' + archiveHtml();
    if (isGuest()) h += '<button type="button" class="pzd-gate" data-gate="streak">' +
      (streak > 1 ? 'Sign in to keep your ' + streak + '-day streak on every device' : 'Sign in to keep your streak on every device') + '</button>';
    // the moment someone has just enjoyed a puzzle is the moment to ask
    const ack = arenaClock(), awhen = ack.live ? 'is live now.' : 'is in ' + arenaLeft(ack.starts - Date.now()) + '.';
    h += '<div class="pzd-line pzd-arena">Sunday Arena ' + awhen + (arenaReg() ? ' Your reminder is on.' : '') + '</div>' +
      (arenaReg() ? '' : '<button type="button" class="act-btn pzd-remind" id="pzdRemind">Remind me 1 hour before</button>');
    return h;
}
// How today went for everyone: solve times and number of tries, as two small bar
// charts with your own bar marked. No names: most solvers are guests, and a list
// of "Guest, Guest, Guest" said nothing.
function dailyDistHtml(st, rec) {
  if (!st || !st.times || !st.tries || !st.solved) return '';
  const TIME = ['under 15s', '15\u201330s', '30\u201360s', '1\u20132 min', '2\u20135 min', 'over 5 min'], EDGE = [15000, 30000, 60000, 120000, 300000];
  const TRY = ['1st try', '2 tries', '3 tries', '4 or more'];
  let mineT = -1, mineY = -1;
  if (rec && rec.ms) { mineT = EDGE.findIndex(function (e) { return rec.ms < e; }); if (mineT < 0) mineT = 5; mineY = Math.min(4, rec.tries || (rec.clean ? 1 : 2)) - 1; }
  const chart = function (title, labels, counts, mine) {
    const max = Math.max.apply(null, counts.concat([1]));
    return '<div class="pzd-dist"><div class="pz-sess-label">' + title + '</div>' + labels.map(function (l, i) {
      const n = counts[i] || 0;
      return '<div class="pzd-bar' + (i === mine ? ' you' : '') + '"><span class="pzd-bl">' + l + '</span>' +
        '<span class="pzd-bt"><i style="width:' + Math.max(n ? 4 : 0, Math.round(100 * n / max)) + '%"></i></span>' +
        '<span class="pzd-bn">' + n + (i === mine ? ' \u00b7 you' : '') + '</span></div>';
    }).join('') + '</div>';
  };
  return chart('Time to solve', TIME, st.times, mineT) + chart('Tries', TRY, st.tries, mineY);
}
// ---- the solved sheet ---------------------------------------------------------
// Once today's puzzle is solved it is not opened again: the card, the link and
// every button that led to it lead here instead.
const dailySheetEl = document.getElementById('dailySheet');
function dailyDoneToday() { const r = dailyRead().days[dailyNo()]; return !!(r && r.ms); }
function paintDailySheet() {
  if (!dailySheetEl || !dailySheetEl.classList.contains('show')) return;
  const d = dailyRead(), no = dailyNo(), rec = d.days[no] || {};
  document.getElementById('dailySheetTitle').textContent = 'Daily #' + no + ' \u00b7 solved';
  document.getElementById('dailySheetBody').innerHTML = rec.ms ? dailyDoneHtml(d, rec, dailyToday()) : '';
}
function openDailyDone() {
  if (!dailySheetEl) return;
  dailyDay = dailyNo();
  if (!puzzleMode && !(gameActs.length && !gameOver()) && !lobbyEl.classList.contains('show')) openLobby();
  dailySheetEl.classList.add('show');
  WCSTATS.track('daily_cta', { from: 'solved' });
  paintDailySheet(); dailyFetch(true);
}
function closeDailySheet() { if (dailySheetEl) dailySheetEl.classList.remove('show'); }
if (dailySheetEl) {
  dailySheetEl.addEventListener('click', function (e) { if (e.target === dailySheetEl) closeDailySheet(); });
  bindClick('dailySheetClose', closeDailySheet);
}
function paintDaily() {
  paintDailySheet();
  if (!pzDailyEl) return;
  if (starterOn) {
    const sst = WCPUZZLE.state();
    if (!sst || !sst.finished) { pzDailyEl.hidden = true; return; }
    pzDailyEl.innerHTML = '<div class="pzd-line"><b>That is the whole idea.</b> The board is a piece too, and every third turn it is yours to move.</div>' +
      '<div class="pzd-btns"><button class="act-btn primary" id="pzsPlay" type="button">Play a game</button>' +
      '<button class="act-btn" id="pzsDaily" type="button">Today\u2019s puzzle</button></div>';
    pzDailyEl.hidden = false;
    return;
  }
  if (shortOn) {
    const sst = WCPUZZLE.state();
    if (!sst || !sst.finished) { pzDailyEl.hidden = true; return; }
    pzDailyEl.innerHTML = '<div class="pzd-line"><b>That is the one from the video.</b> There are ' + WCPUZZLE.count() +
      ' more here, and a new one for everyone each day.</div>' +
      '<div class="pzd-btns"><button class="act-btn primary" id="pzsDaily" type="button">Today\u2019s puzzle</button>' +
      '<button class="act-btn" id="pzsPlay" type="button">Play a game</button></div>';
    pzDailyEl.hidden = false;
    return;
  }
  if (!dailyOn) {
    // an ordinary puzzle run: the daily is the thing worth coming back for, so
    // while today's is unsolved it is one tap away, with the streak it protects
    const h = (pastDay ? pastPanel() : todayButton()) + archiveHtml();
    pzDailyEl.innerHTML = h;
    pzDailyEl.hidden = !h;
    return;
  }
  const d = dailyRead(), rec = d.days[dailyDay] || {}, st = dailyToday();
  let h = '';
  if (!rec.ms) {
    h = '<div class="pzd-clock" id="pzdClock">' + fmtDur(Date.now() - (rec.start || Date.now())) + '</div>' +
        '<div class="pzd-line">' + (st && st.solved ? people(st.solved) + ' solved it today.' : 'Nobody has solved it yet today.') + '</div>';
  } else {
    h = dailyDoneHtml(d, rec, st);
  }
  pzDailyEl.innerHTML = h;
  pzDailyEl.hidden = false;
}
function ordinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
function dailyPanelClick(e) {
  if (e.target.closest('#pzsPlay')) { WCSTATS.track('intro', { a: 'game' }); startFirstGame(true); }
  else if (e.target.closest('#pzsDaily')) openDaily();
  else if (e.target.closest('#pzdToday')) { WCSTATS.track('daily_cta', { from: 'puzzles' }); openDaily(); }
  else if (e.target.closest('#pzdRemind')) arenaRegister();
  else if (e.target.closest('#pzdSrOff')) streakRemindOff();
  else if (e.target.closest('#pzdSr')) streakRemindOn();
  else if (e.target.closest('#pzdShare')) shareDaily();
  else if (e.target.closest('#pzdMore')) loadNextPuzzle();
  else if (e.target.closest('#pzdNextPast')) openPastDaily(nextPastDay());
  else if (e.target.closest('[data-past]')) openPastDaily(+e.target.closest('[data-past]').dataset.past);
}
if (pzDailyEl) pzDailyEl.addEventListener('click', dailyPanelClick);
{ const b = document.getElementById('dailySheetBody'); if (b) b.addEventListener('click', function (e) { if (e.target.closest('#pzdMore')) { closeDailySheet(); if (!puzzleMode) { if (leaveLiveGame()) startPuzzles(); return; } } if (e.target.closest('#pzdNextPast, [data-past]') && !isGuest()) closeDailySheet(); dailyPanelClick(e); }); }
// ---- earlier dailies ----------------------------------------------------------
// Today's puzzle is free for everyone. Every day before it is kept, and playing
// those is what an account is for: a guest who taps one is asked to sign in, and
// lands on that very day once they have. Solving one is a puzzle like any other
// (rated on the first try); it never touches today's count or the streak.
function dailyDate(no) {
  return new Date(DAILY_EPOCH + (no - 1) * DAY_MS).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
function pastDone(rec) { return !!(rec && (rec.ms || rec.late)); }
function nextPastDay() {                  // the latest earlier day not yet solved
  const d = dailyRead();
  for (let n = dailyNo() - 1; n >= 1; n--) if (n !== pastDay && !pastDone(d.days[n])) return n;
  return 0;
}
function todayButton() {
  const dd = dailyRead(), today = dd.days[dailyNo()], run = dailyStreak(dd);
  if (today && today.ms) return '';
  return '<button type="button" class="pzd-today" id="pzdToday">' +
    (run > 0 ? '\ud83d\udd25 Today\u2019s puzzle keeps your ' + run + '-day streak' : 'Today\u2019s puzzle: the same one for everyone') +
    '<small>new in ' + dailyNextIn() + '</small></button>';
}
function pastPanel() {
  const st = WCPUZZLE.state();
  if (!st || !st.finished) return todayButton();
  const nx = nextPastDay();
  return '<div class="pzd-line"><b>Daily #' + pastDay + ' solved.</b> ' +
    (nx ? 'Daily #' + nx + ' is next, or go back to the climb.' : 'That is every earlier daily. Back to the climb?') + '</div>' +
    '<div class="pzd-btns">' + (nx ? '<button class="act-btn primary" id="pzdNextPast" type="button">Daily #' + nx + ' \u2192</button>' : '') +
    '<button class="act-btn' + (nx ? '' : ' primary') + '" id="pzdMore" type="button">More puzzles</button></div>' + todayButton();
}
function archiveHtml() {
  const today = dailyNo(), total = today - 1;
  if (total < 1) return '';
  const d = dailyRead(), guest = isGuest();
  let chips = '', done = 0;
  for (let n = total; n >= 1; n--) {
    const ok = pastDone(d.days[n]);
    if (ok) done++;
    chips += '<button type="button" class="pza-day' + (ok ? ' done' : '') + (n === pastDay ? ' on' : '') + (guest ? ' locked' : '') +
      '" data-past="' + n + '" aria-label="Daily ' + n + ', ' + dailyDate(n) + (ok ? ', solved' : '') + (guest ? ', sign in to play' : '') + '">' +
      '<b>#' + n + '</b><small>' + dailyDate(n) + '</small><i aria-hidden="true">' + (guest ? '\ud83d\udd12' : ok ? '\u2713' : '') + '</i></button>';
  }
  return '<div class="pz-arch"><div class="pza-head"><span class="pza-label">Earlier dailies</span><span class="pza-n">' +
    (guest ? total + ' to play \u00b7 sign in' : done + ' of ' + total + ' solved') + '</span></div>' +
    '<div class="pza-row">' + chips + '</div></div>';
}
async function openPastDaily(no) {
  if (!(no >= 1 && no < dailyNo())) return;
  if (isGuest()) { pastPending = { n: no, at: Date.now() }; askSignIn('dailies'); return; }
  pastPending = null;
  if (!puzzleMode) await startPuzzles();
  if (!puzzleMode) return;
  const id = WCPUZZLE.dailyId(no);
  if (!id || !WCPUZZLE.list().some(function (p) { return p.id === id; })) return;
  loadPuzzle(function () { return WCPUZZLE.startById(id); });
  pastDay = no;
  const p = WCPUZZLE.current();
  pzSay('Daily #' + no + ', from ' + dailyDate(no) + '. ' + (p && p.mateIn === 1 ? 'Find the mate.' : 'Find the forced mate.') +
    (game.canWildcard() ? ' You may move a square of the board this turn.' : ''));
  WCSTATS.track('daily_past', { day: no, behind: dailyNo() - no });
  paintPuzzle();
}
function pastSolved(clean) {
  const d = dailyRead(), rec = d.days[pastDay] || (d.days[pastDay] = {});
  if (pastDone(rec)) return;
  rec.late = Date.now(); rec.clean = !!clean;
  dailyWrite(d);
  WCSTATS.track('daily_past_solved', { day: pastDay, clean: !!clean });
}
async function openDaily() {
  closeWelcome();
  try { localStorage.setItem(FIRSTKEY, '1'); } catch (e) {}     // arriving for the daily is not a "first game" visit
  if (dailyDoneToday()) {                                        // solved: say so, do not put it back on the board
    if (dailyFromHash()) history.replaceState(null, '', location.pathname + location.search);
    openDailyDone();
    return;
  }
  await startPuzzles();
  if (dailyFromHash()) history.replaceState(null, '', location.pathname + location.search);
  if (!puzzleMode) return;
  const no = dailyNo(), id = WCPUZZLE.dailyId(no);
  if (!id) return;
  loadPuzzle(function () { return WCPUZZLE.startById(id); });
  dailyOn = true; dailyDay = no;
  const d = dailyRead(), rec = d.days[no] || (d.days[no] = {});
  if (!rec.start) { rec.start = Date.now(); dailyWrite(d); }
  const p = WCPUZZLE.current();
  pzSay('Today’s puzzle, the same for everyone. ' + (p && p.mateIn === 1 ? 'Find the mate.' : 'Find the forced mate.') +
      (game.canWildcard() ? ' You may move a square of the board this turn.' : ''));
  if (!rec.ms) {
    WCSTATS.track('daily_start', { day: no });
    dailyTick = setInterval(function () {
      dailyClockTick();
      const el = document.getElementById('pzdClock'), r = dailyRead().days[dailyDay] || {};
      if (el && !r.ms) el.textContent = fmtDur(Date.now() - (r.start || Date.now()));
    }, 1000);
    dailyClockTick();
  }
  paintPuzzle();
  dailyFetch(true);
}
// The daily clock counts only the time the puzzle is on screen. Each second the
// puzzle is open and the tab is visible stamps `seen`; a gap since the last stamp
// (tab in the background, phone locked, the puzzle closed and reopened later)
// moves the start forward by the gap, so it is not counted.
function dailyClockTick() {
  if (!dailyOn || document.hidden) return;
  const d = dailyRead(), r = d.days[dailyDay];
  if (!r || r.ms || !r.start) return;
  const now = Date.now();
  if (r.seen && now - r.seen > 2500) r.start += now - r.seen - 1000;
  r.seen = now;
  dailyWrite(d);
}
function dailySolved(clean) {
  const d = dailyRead(), rec = d.days[dailyDay] || (d.days[dailyDay] = { start: Date.now() });
  if (rec.ms) return;                               // a replay; the first solve stands
  dailyClockTick();
  { const r2 = dailyRead().days[dailyDay]; if (r2 && r2.start) rec.start = r2.start; }
  rec.ms = Math.max(1000, Date.now() - rec.start); rec.clean = !!clean; rec.tries = (rec.miss | 0) + 1;
  Object.keys(d.days).forEach(function (k) { if (+k < dailyDay - 400) delete d.days[k]; });
  dailyWrite(d);
  badgeCheck();
  if (dailyTick) { clearInterval(dailyTick); dailyTick = null; }
  WCSTATS.track('daily_solved', { day: dailyDay, clean: !!clean, s: Math.round(rec.ms / 1000) });
  // a solve on a developer's machine must not land in the real count
  const dev = !(window.HC && HC.native) && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  if (WCCLOUD.dailySolve && !dev) WCCLOUD.dailySolve(WCSTATS.device(), rec.ms, clean, rec.tries).then(function (st) {
    if (st) { dailyStats = st; dailyFetched = Date.now(); paintDaily(); paintDailyCard(); }
  });
}
function shareDaily() {
  const no = dailyOn ? dailyDay : dailyNo(), rec = dailyRead().days[no] || {}, p = WCPUZZLE.current();
  // the island is in plain sight on the board, so naming it gives nothing away
  const tg = (p && p.tags) || [];
  const what = (tg.indexOf('island-king') >= 0 ? 'a king alone on an island, mate in ' + p.mateIn + '.'
    : tg.indexOf('peninsula-king') >= 0 ? 'a king out on a peninsula, mate in ' + p.mateIn + '.'
    : 'mate in ' + (p ? p.mateIn : 2) + ', and the board itself can move.');
  openShare('daily', 'Share the daily puzzle',
    rec.ms ? 'Hollow Chess Daily #' + no + ': solved ' + (rec.clean ? 'first try ' : '') + 'in ' + fmtDur(rec.ms) + '. It is ' + what + ' Beat my time:'
           : 'Hollow Chess Daily #' + no + ': ' + what + ' Everyone gets the same puzzle today:',
    SITE_URL() + '#daily');
}

// ---- the Sunday Arena ------------------------------------------------------------
// One hour a week (Sundays 14:30 UTC, 8pm IST). Every ranked or online game you
// finish inside the hour scores: 2 for a win, 1 for a draw. The server's clock
// decides whether the arena is open; this copy of the schedule only draws the
// countdown. hollowchess.com/#arena opens the standings.
const ARENA_T0 = Date.UTC(2026, 10, 22, 14, 30), ARENA_LEN = 3600000, WEEK_MS = 7 * DAY_MS;
let arenaData = null, arenaFetched = 0, arenaTimer = null;
const arenaEl = document.getElementById('arenaSheet');
function arenaClock() {
  const now = Date.now(), k = Math.floor((now - ARENA_T0) / WEEK_MS);
  if (k >= 0 && now < ARENA_T0 + k * WEEK_MS + ARENA_LEN) return { live: true, week: k + 1, ends: ARENA_T0 + k * WEEK_MS + ARENA_LEN };
  return { live: false, week: k + 2, starts: ARENA_T0 + (k + 1) * WEEK_MS };
}
function arenaFromHash() { return /[#&]arena(?:&|$)/.test(location.hash || ''); }
function arenaLeft(ms) {
  const m = Math.max(1, Math.ceil(ms / 60000));
  if (m < 60) return m + ' min';
  if (m < 1440) return Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
  return Math.floor(m / 1440) + 'd ' + Math.floor((m % 1440) / 60) + 'h';
}
function arenaWhen(ms) {
  try { return new Date(ms).toLocaleString([], { weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); }
  catch (e) { return new Date(ms).toString().slice(0, 21); }
}
function arenaFetch(force) {
  if (!WCCLOUD.arenaBoard || (!force && Date.now() - arenaFetched < 30000)) return;
  arenaFetched = Date.now();
  WCCLOUD.arenaBoard(WCSTATS.device()).then(function (b) { if (b) { arenaData = b; paintArena(); } });
}
function paintArenaCard() {
  const tag = document.getElementById('arenaTag');
  if (!tag) return;
  const ck = arenaClock();
  tag.textContent = ck.live ? 'live · ' + arenaLeft(ck.ends - Date.now()) + ' left' : 'in ' + arenaLeft(ck.starts - Date.now());
  tag.classList.toggle('live', ck.live);
}
function paintArena() {
  if (!arenaEl) return;
  const ck = arenaClock(), b = arenaData, $ = function (id) { return document.getElementById(id); };
  $('arenaStatus').innerHTML = ck.live
    ? '<b>Arena #' + ck.week + ' is live.</b> ' + arenaLeft(ck.ends - Date.now()) + ' left.'
    : '<b>Arena #' + ck.week + '</b> starts ' + esc(arenaWhen(ck.starts)) + ', your time. That is in ' + arenaLeft(ck.starts - Date.now()) + '.';
  // the board on the server is the open arena, or the last one played
  const rows = b && b.rows ? b.rows : [], showing = b && ((ck.live && b.live) || (!ck.live && !b.live && b.week >= 1));
  $('arenaLabel').textContent = ck.live ? 'Standings' : (showing && rows.length ? 'Last arena (#' + b.week + ')' : 'Standings');
  $('arenaRows').innerHTML = showing && rows.length ? rows.map(function (r, i) {
    return '<div class="lb-row' + (r.you ? ' you' : '') + '"><span class="lb-rank">' + (i + 1) + '</span>' +
      '<span class="lb-name">' + esc(r.you && r.name === 'Guest' ? 'You' : r.name) + '</span>' +
      '<span class="arena-g">' + r.games + (r.games === 1 ? ' game' : ' games') + '</span><span class="lb-elo">' + r.pts + '</span></div>';
  }).join('') : '<div class="arena-empty">' + (ck.live ? 'No games finished yet. The first result takes the lead.' : 'Nobody has played an arena yet. The first one sets the record.') + '</div>';
  const you = showing && b.you ? b.you : null;
  $('arenaYou').textContent = you ? (ck.live ? 'You: ' : 'You finished ') + ordinal(you.rank) + (ck.live ? ' of ' + b.players : '') + ' with ' + you.pts + (you.pts === 1 ? ' point' : ' points') + '.'
    : (isGuest() ? 'Guests show as Guest. Sign in to put your name on the board.' : '');
  if (isGuest() && !you) $('arenaYou').dataset.gate = 'board'; else delete $('arenaYou').dataset.gate;
  $('arenaGo').querySelector('.find-title').textContent = ck.live ? 'Play now' : 'Invite players';
  paintArenaPrize(ck, b, you);
  paintArenaReg();
}
// A prize arena (sql/arena-prizes.sql): the terms before and during, your count
// toward the draw while it runs, and the names once it has been drawn.
function arenaTerms(ev) {
  const rs = function (n) { return '₹' + Number(n).toLocaleString('en-IN'); }, bits = [];
  if (ev.top_prize > 0) bits.push(rs(ev.top_prize) + ' to the winner');
  if (ev.draw_prizes > 0) bits.push(ev.draw_prizes + ' × ' + rs(ev.draw_amount) + ' drawn at random from everyone who finishes ' +
    ev.min_games + (ev.min_games === 1 ? ' game' : ' games'));
  return bits.join(', and ') + '.';
}
function paintArenaPrize(ck, b, you) {
  const el = document.getElementById('arenaPrize');
  if (!el) return;
  const rs = function (n) { return '₹' + Number(n).toLocaleString('en-IN'); };
  const next = b && !ck.live && b.next_event, cur = b && b.event && ((ck.live && b.live) || (!ck.live && !b.live)) ? b.event : null;
  let h = '';
  if (ck.live && cur) {
    const g = you ? you.games : 0, left = Math.max(0, cur.min_games - g);
    h = '<b>' + esc(cur.title) + '</b><span>' + arenaTerms(cur) + '</span>' +
      (cur.draw_prizes > 0 ? '<span class="ap-you">' + (isGuest() ? 'Sign in to be in the draw: prizes go to accounts.'
        : left ? 'You: ' + g + ' of ' + cur.min_games + ' games for the draw.' : 'You are in the draw.') + '</span>' : '');
  } else if (next) {
    h = '<b>Prize arena: ' + esc(next.title) + '</b><span>' + arenaTerms(next) + ' Free to enter.</span>' +
      (isGuest() ? '<span class="ap-you">Sign in before it starts: prizes go to accounts.</span>' : '');
  } else if (cur) {
    const win = cur.prizes.filter(function (p) { return p.kind === 'winner'; }), dr = cur.prizes.filter(function (p) { return p.kind === 'draw'; });
    h = '<b>' + esc(cur.title) + ': prizes</b>' + (cur.drawn
      ? (win.length ? '<span>Winner: ' + esc(win[0].name) + ', ' + rs(win[0].amount) + '.</span>' : '') +
        (dr.length ? '<span>Draw (' + rs(dr[0].amount) + ' each): ' + dr.map(function (p) { return esc(p.name); }).join(', ') + '.</span>' : '') +
        '<span class="ap-you">Winners are contacted on the email of their account.</span>'
      : '<span>' + cur.eligible + (cur.eligible === 1 ? ' player' : ' players') + ' qualified for the draw. The names go up here once it is drawn.</span>');
  }
  el.hidden = !h; el.innerHTML = h;
}
function openArena() {
  if (!arenaEl) return;
  if (arenaFromHash()) history.replaceState(null, '', location.pathname + location.search);
  WCSTATS.track('arena_open', { live: arenaClock().live });
  paintArena(); arenaFetch(true);
  arenaEl.classList.add('show');
  clearInterval(arenaTimer);
  arenaTimer = setInterval(function () { paintArena(); paintArenaCard(); if (arenaClock().live) arenaFetch(); }, 20000);
}
function closeArena() { if (arenaEl) arenaEl.classList.remove('show'); clearInterval(arenaTimer); arenaTimer = null; }
if (arenaEl) {
  arenaEl.addEventListener('click', function (e) { if (e.target === arenaEl) closeArena(); });
  bind('arenaClose', closeArena);
  bind('arenaGo', function () {
    const ck = arenaClock();
    if (ck.live) { closeArena(); if (!leaveLiveGame()) return; openLobby(); beginSearch(); return; }
    openShare('arena', 'Invite players', 'Hollow Chess Sunday Arena #' + ck.week + ': one hour of ranked games on a board that moves, most points wins. Starts ' + arenaWhen(ck.starts) + ' my time.', SITE_URL() + '#arena');
  });
}
// a finished game, 1 / 0.5 / 0. Counts only while the arena is open (the server checks too).
function arenaReport(score) {
  const note = document.getElementById('arenaNote');
  if (note) note.hidden = true;
  if (!arenaClock().live || !WCCLOUD.arenaReport) return;
  if (!(window.HC && HC.native) && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return;   // never from a developer's machine
  WCSTATS.track('arena_game', { score: score });
  WCCLOUD.arenaReport(WCSTATS.device(), score).then(function (b) {
    if (!b) return;
    arenaData = b; arenaFetched = Date.now(); paintArena();
    if (note && b.live && b.you && gameOver()) {
      note.textContent = 'Arena: ' + (score >= 1 ? '+2' : score > 0 ? '+1' : '+0') + ' · ' + b.you.pts + (b.you.pts === 1 ? ' point' : ' points') + ' · ' + ordinal(b.you.rank) + ' of ' + b.players;
      note.hidden = false;
    }
  });
}

// ---- arena registration: a notification one hour before ---------------------------
// Register once; the server sends a browser notification an hour before every
// arena (sql/arena-remind.sql, supabase/functions/arena-remind). Where the
// browser cannot show notifications the player still counts as registered and
// is pointed at the calendar links, which carry their own one-hour alarm.
const ARENA_VAPID = 'BHmJDopzqInonCuEKDZ6Zwws0wetRzXTSjh8QLuC-j_eAfuGA8oipu-S_MA6rbN2OBvqfAMw960BtVNHdXigSW0';
const ARENA_REG_KEY = 'hollowchess.arena.reg.v1';      // '' | 'push' | 'cal'
let arenaRegBusy = false, arenaRegErr = '';
function arenaReg() { try { return localStorage.getItem(ARENA_REG_KEY) || ''; } catch (e) { return ''; } }
function arenaRegSet(v) { try { if (v) localStorage.setItem(ARENA_REG_KEY, v); else localStorage.removeItem(ARENA_REG_KEY); } catch (e) {} }
function arenaDev() { return !(window.HC && HC.native) && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname); }
function pushOK() { return !(window.HC && HC.native) && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
function b64uBytes(s) {
  const raw = atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
function swReady() { return Promise.race([navigator.serviceWorker.ready, new Promise(function (res) { setTimeout(function () { res(null); }, 4000); })]); }
// asks for permission and subscribes; resolves to the subscription as JSON, or null
function arenaPushSub() {
  if (!pushOK()) return Promise.resolve(null);
  return Promise.resolve(Notification.requestPermission()).then(function (perm) {
    if (perm !== 'granted') return null;
    return swReady().then(function (reg) {
      if (!reg) return null;
      return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(ARENA_VAPID) }).then(function (s) { return s.toJSON(); });
    });
  }).catch(function () { return null; });
}
function arenaCalLinks() {
  const ck = arenaClock(), s = ck.live ? ck.ends - ARENA_LEN + WEEK_MS : ck.starts;
  const z = function (ms) { return new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, ''); };
  const url = SITE_URL() + '#arena', text = 'Hollow Chess Sunday Arena', details = 'One hour of ranked games. Win 2, draw 1, most points wins. ' + url;
  const g = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(text) + '&dates=' + z(s) + '/' + z(s + ARENA_LEN) +
    '&details=' + encodeURIComponent(details) + '&recur=' + encodeURIComponent('RRULE:FREQ=WEEKLY');
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hollow Chess//Arena//EN', 'BEGIN:VEVENT', 'UID:arena@hollowchess.com', 'DTSTAMP:' + z(Date.now()),
    'DTSTART:' + z(s), 'DTEND:' + z(s + ARENA_LEN), 'RRULE:FREQ=WEEKLY', 'SUMMARY:' + text, 'DESCRIPTION:' + details.replace(/,/g, '\\,'), 'URL:' + url,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Hollow Chess Arena starts in 1 hour', 'TRIGGER:-PT1H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  return '<a href="' + esc(g) + '" target="_blank" rel="noopener">Google Calendar</a> or <a href="data:text/calendar;charset=utf-8,' + encodeURIComponent(ics) +
    '" download="hollow-chess-arena.ics">Apple / Outlook</a>';
}
function paintArenaReg() {
  const btn = document.getElementById('arenaReg'), note = document.getElementById('arenaRegNote');
  if (!btn || !note) return;
  const b = arenaData;
  if (b && 'registered' in b && !arenaDev() && !arenaRegBusy) arenaRegSet(b.reg ? (b.reg.push ? 'push' : 'cal') : '');   // the server knows best
  const st = arenaReg(), n = b && b.registered ? b.registered : 0;
  btn.hidden = !!st; btn.disabled = arenaRegBusy;
  btn.textContent = arenaRegBusy ? 'Registering…' : 'Register: remind me 1 hour before';
  const others = n > 1 ? ' ' + n + ' players are registered.' : '';
  const off = ' <button type="button" class="arena-off" data-arenaoff="1">Turn off</button>';
  if (st === 'push') note.innerHTML = '<b>You are registered.</b> A notification arrives 1 hour before each arena.' + others + ' Also add it to ' + arenaCalLinks() + '.' + off;
  else if (st === 'cal') note.innerHTML = '<b>You are registered.</b> ' +
    (pushOK() ? 'Notifications are off for this site' : 'This browser cannot show notifications' + (/iPhone|iPad/.test(navigator.userAgent) ? ' (on iPhone, add Hollow Chess to your Home Screen first)' : '')) +
    ', so add the arena to ' + arenaCalLinks() + '. It reminds you 1 hour before.' + others + off;
  else note.innerHTML = esc(arenaRegErr) || (n ? n + (n === 1 ? ' player is' : ' players are') + ' registered.' : 'Free. No account needed.');
}
function arenaRegister() {
  if (arenaRegBusy) return;
  arenaRegBusy = true; arenaRegErr = ''; paintArenaReg();
  arenaPushSub().then(function (sub) {
    const done = function (r) {
      arenaRegBusy = false;
      if (r === false || (r && !r.registered)) arenaRegErr = 'Could not register. Check your connection and try again.';
      else {
        arenaRegSet(sub && (!r || r.push) ? 'push' : 'cal');
        if (r && arenaData) { arenaData.registered = r.count; arenaData.reg = { push: !!r.push }; }
        WCSTATS.track('arena_register', { push: !!sub });
      }
      paintArenaReg();
      if (puzzleMode) paintDaily();
    };
    if (arenaDev() || !WCCLOUD.arenaRegister) return done(null);          // never from a developer's machine
    return WCCLOUD.arenaRegister(WCSTATS.device(), sub).then(function (r) { done(r || false); });
  });
}
function arenaUnregister() {
  arenaRegSet(''); arenaRegErr = '';
  if (arenaData) { arenaData.reg = null; arenaData.registered = Math.max(0, (arenaData.registered || 1) - 1); }
  paintArenaReg();
  if (pushOK()) swReady().then(function (reg) { return reg && reg.pushManager.getSubscription(); }).then(function (s) { if (s) s.unsubscribe(); }).catch(function () {});
  if (!arenaDev() && WCCLOUD.arenaUnregister) WCCLOUD.arenaUnregister(WCSTATS.device());
}
if (arenaEl) {
  bind('arenaReg', arenaRegister);
  arenaEl.addEventListener('click', function (e) { if (e.target && e.target.getAttribute && e.target.getAttribute('data-arenaoff')) arenaUnregister(); });
}

// ---- puzzle challenges -------------------------------------------------------
// A puzzle has an address: hollowchess.com/#puzzle=hc-012 opens straight onto
// it. "Challenge a friend" hands that link to the share sheet (or the
// clipboard), which is how a puzzle gets from one person to the next.
function puzzleIdFromHash() {
  const m = /[#&]puzzle=([\w-]+)/.exec(location.hash || '');
  return m ? m[1] : null;
}
async function openPuzzleById(id) {
  closeWelcome();
  try { localStorage.setItem(FIRSTKEY, '1'); } catch (e) {}     // an invite is not a "first game" visit
  await startPuzzles();
  if (!puzzleMode) return;
  if (WCPUZZLE.list().some(function (p) { return p.id === id; })) {
    loadPuzzle(function () { return WCPUZZLE.startById(id); });
    pzSay('A friend sent you this one. ' + (WCPUZZLE.current().mateIn === 1 ? 'Find the mate.' : 'Find the forced mate.'));
  }
  history.replaceState(null, '', location.pathname + location.search);
}
// ---- the puzzle from a short --------------------------------------------------
// A short ends on "solve it yourself: hollowchess.com/p/12". 404.html turns that
// into #p=12, which opens the very position from the video on the real board
// (js/short-puzzles.json, built by harness/shorts-to-site.js). A number that
// has no playable puzzle lands on the daily instead of a dead end.
function shortPuzzleFromHash() {
  const m = /[#&]p=(\d{1,4})(?:&|$)/.exec(location.hash || '');
  return m ? +m[1] : 0;
}
async function openShortPuzzle(n) {
  closeWelcome();
  try { localStorage.setItem(FIRSTKEY, '1'); } catch (e) {}     // they came for a puzzle, not a first game
  const p = await WCPUZZLE.loadShort(n);
  history.replaceState(null, '', location.pathname + location.search);
  WCSTATS.track('short_open', { n: n, found: !!p });
  if (!p) { openDaily(); return; }
  await startPuzzles();
  if (!puzzleMode) return;
  loadPuzzle(function () { return WCPUZZLE.startById(p.id); });
  shortOn = true;
  pzSay('Puzzle #' + n + ' from the video. ' + (p.turn === 'white' ? 'White' : 'Black') + ' to play, mate in ' + p.mateIn + '.' +
    (game.canWildcard() ? ' You may move a square of the board this turn.' : ' No board move on this turn: it comes on your second move.'));
  paintPuzzle(); updateAmbient();
}
// ---- game links ------------------------------------------------------------------
// A game has an address too: hollowchess.com/#replay=... carries every action of
// the game (five characters a ply), and opens on the review board with the coach.
// Coordinates are one character each, so a board may reach from -24 to 39.
const RP_ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const RP_PROMO = { queen: 'Q', rook: 'R', bishop: 'B', knight: 'N' };
function encodeActs(acts) {
  let out = '';
  const n = function (v) { const ch = RP_ABC[v + 24]; if (ch === undefined) throw new Error('range'); return ch; };
  try {
    for (const a of acts) {
      if (a.kind === 'm') out += (a.promo ? (RP_PROMO[a.promo] || 'Q') : 'm') + n(a.from.c) + n(a.from.r) + n(a.to.c) + n(a.to.r);
      else if (a.kind === 'mc') out += 's' + n(a.from.c) + n(a.from.r) + n(a.to.c) + n(a.to.r);
      else if (a.kind === 'ac') out += 'a' + n(a.cell.c) + n(a.cell.r);
      else if (a.kind === 'rc') out += 'x' + n(a.cell.c) + n(a.cell.r);
      else return null;
    }
  } catch (e) { return null; }
  return out;
}
function decodeActs(str) {
  const acts = [], v = function (i) { const k = RP_ABC.indexOf(str[i]); if (k < 0) throw new Error('bad'); return k - 24; };
  const promo = { Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };
  try {
    for (let i = 0; i < str.length;) {
      const k = str[i];
      if (k === 'm' || promo[k] || k === 's') {
        const a = { kind: k === 's' ? 'mc' : 'm', from: { c: v(i + 1), r: v(i + 2) }, to: { c: v(i + 3), r: v(i + 4) } };
        if (promo[k]) a.promo = promo[k];
        acts.push(a); i += 5;
      } else if (k === 'a' || k === 'x') { acts.push({ kind: k === 'a' ? 'ac' : 'rc', cell: { c: v(i + 1), r: v(i + 2) } }); i += 3; }
      else return null;
    }
  } catch (e) { return null; }
  return acts.length ? acts : null;
}
function replayUrl(acts) {
  if (!acts || !acts.length || acts.length > 600) return null;
  const code = encodeActs(acts);
  return code ? SITE_URL() + '#replay=' + code : null;
}
function replayFromHash() {
  const m = /[#&]replay=([\w-]+)/.exec(location.hash || '');
  return m && m[1].length <= 3200 ? decodeActs(m[1]) : null;
}
// the short form: #r=<id>, the game itself is looked up on the server
function shortIdFromHash() {
  const m = /[#&]r=([\w-]{6,12})(?:&|$)/.exec(location.hash || '');
  return m ? m[1] : null;
}
async function openShortGame(id) {
  closeWelcome();
  try { localStorage.setItem(FIRSTKEY, '1'); } catch (e) {}
  const code = WCCLOUD.sharedGame ? await WCCLOUD.sharedGame(id) : null;
  const acts = code ? decodeActs(code) : null;
  if (acts) { openSharedGame(acts); return; }
  history.replaceState(null, '', location.pathname + location.search);
  openLobby();                       // link not found (or offline): land on the menu, not a blank page
}
function openSharedGame(acts) {
  closeWelcome();
  try { localStorage.setItem(FIRSTKEY, '1'); } catch (e) {}     // a shared game is not a "first game" visit
  closeLobby();
  openReview(acts, 'Shared game · ' + Math.ceil(acts.length / 2) + ' moves');
  reviewFromBoard = true;
  const rb = document.getElementById('reviewBack'); if (rb) rb.textContent = '← Play';
  renderProfile();
  profileEl.classList.add('show');
  updateAmbient();
  history.replaceState(null, '', location.pathname + location.search);
}
function shareGame(acts, text) {
  const url = replayUrl(acts);
  openShare(url ? 'game' : 'site', 'Share this game', text, url || SITE_URL());
}
// ---- share sheet -----------------------------------------------------------------
// One panel for every "send this to someone": the site, a result, a puzzle.
// Each network gets its own compose link (no SDKs, no trackers); "More" hands
// over to the phone's own share sheet where there is one; the link is always
// there to copy.
const shareEl = document.getElementById('shareSheet');
let shareCtx = { what: 'site', text: '', url: '' };
function shareLinks(text, url) {
  const t = encodeURIComponent(text), u = encodeURIComponent(url);
  return {
    x: 'https://twitter.com/intent/tweet?text=' + t + '&url=' + u,
    whatsapp: 'https://wa.me/?text=' + encodeURIComponent(text + ' ' + url),
    telegram: 'https://t.me/share/url?url=' + u + '&text=' + t,
    reddit: 'https://www.reddit.com/submit?url=' + u + '&title=' + t,
    facebook: 'https://www.facebook.com/sharer/sharer.php?u=' + u,
  };
}
function openShare(what, title, text, url, webOnly) {
  if (!shareEl) return;
  if (!webOnly && window.WCNATIVE && WCNATIVE.share) { nativeShare(what, title, text, url); return; }
  shareCtx = { what: what, text: text, url: url };
  document.getElementById('shareTitle').textContent = title;
  document.getElementById('shareText').textContent = text;
  document.getElementById('shareUrl').value = url;
  const links = shareLinks(text, url);
  shareEl.querySelectorAll('a.share-opt').forEach(function (a) { a.href = links[a.dataset.net]; });
  const more = document.getElementById('shareMore');
  if (more) more.hidden = !navigator.share;
  const cp = document.getElementById('shareCopy'); if (cp) cp.textContent = 'Copy';
  shareEl.classList.add('show');
  // a game link is long; swap in the short one as soon as the server hands it back
  const at = url.indexOf('#replay=');
  if (at >= 0 && WCCLOUD.shareGame) WCCLOUD.shareGame(url.slice(at + 8)).then(function (id) {
    if (!id || shareCtx.url !== url) return;
    const short = url.slice(0, at) + '#r=' + id;
    shareCtx.url = short;
    document.getElementById('shareUrl').value = short;
    const l2 = shareLinks(text, short);
    shareEl.querySelectorAll('a.share-opt').forEach(function (a) { a.href = l2[a.dataset.net]; });
  });
}
// The phone app: straight to Android's share sheet (see native.js). A game link
// waits a moment for its short form, and goes out long if the server is slow.
function nativeShare(what, title, text, url) {
  WCSTATS.track('share', { what: what, via: 'native' });
  let sent = false;
  const go = function (u) {
    if (sent) return; sent = true;
    WCNATIVE.share(title, text, u).then(function (ok) { if (!ok) openShare(what, title, text, url, true); });
  };
  const at = url.indexOf('#replay=');
  if (at < 0 || !WCCLOUD.shareGame) { go(url); return; }
  setTimeout(function () { go(url); }, 2500);
  WCCLOUD.shareGame(url.slice(at + 8)).then(function (id) { go(id ? url.slice(0, at) + '#r=' + id : url); },
    function () { go(url); });
}
function closeShare() { if (shareEl) shareEl.classList.remove('show'); }
if (shareEl) {
  shareEl.addEventListener('click', function (e) {
    if (e.target === shareEl) { closeShare(); return; }
    const opt = e.target.closest('.share-opt');
    if (opt) WCSTATS.track('share', { what: shareCtx.what, via: opt.dataset.net });
  });
  bind('shareClose', closeShare);
  bind('shareMore', function () {
    if (navigator.share) navigator.share({ title: 'Hollow Chess', text: shareCtx.text, url: shareCtx.url }).catch(function () {});
  });
  bind('shareCopy', function () {
    // the message and the link together, so a paste carries the result (the daily's
    // time, a puzzle's challenge) and not just a bare URL
    const btn = document.getElementById('shareCopy');
    const msg = shareCtx.text ? shareCtx.text + ' ' + shareCtx.url : shareCtx.url;
    const done = function () { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy'; }, 1800); };
    const fallback = function () {
      const ta = document.createElement('textarea');
      ta.value = msg; ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.top = '0'; ta.style.left = '0'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      if (ok) done(); else document.getElementById('shareUrl').select();
    };
    WCSTATS.track('share', { what: shareCtx.what, via: 'copy' });
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(msg).then(done, fallback);
    else fallback();
  });
}
const SITE_URL = function () { return (window.HC ? HC.publicBase : location.origin + location.pathname); };
bind('shareBtn', function () {
  // what is on the board is what gets shared: the puzzle, the game, or else the site
  if (puzzleMode && WCPUZZLE.current()) { sharePuzzle(); return; }
  if (gameActs.length >= 2 && replayUrl(gameActs)) {
    shareGame(gameActs.slice(), gameOver() ? 'A game of Hollow Chess, the chess where the board itself moves. Replay it move by move:'
      : 'My Hollow Chess game so far, ' + Math.ceil(gameActs.length / 2) + ' moves in. The board itself moves:');
    return;
  }
  openShare('site', 'Share Hollow Chess', 'Chess, except every third turn you can move a square of the board. Free in the browser:', SITE_URL());
});
bind('bannerShareBtn', function () {
  if (!gameOver()) return;
  const me = localColor(), moves = Math.ceil(game.history.length / 2);
  const text = !game.winner ? 'I just drew a game of Hollow Chess, the chess where the board itself moves. Try it:'
    : (game.winner === me || (!botEnabled() && !onlineActive))
      ? 'I just won a game of Hollow Chess in ' + moves + ' moves. It is chess, except you can move the board. Can you?'
      : 'I just lost a game of Hollow Chess, the chess where the board itself moves. Avenge me:';
  const url = replayUrl(gameActs);
  openShare(url ? 'game' : 'result', 'Share your game', url ? text.replace(/(Can you\?|Try it:|Avenge me:)$/, 'Replay it:') : text, url || SITE_URL());
});
function sharePuzzle() {
  const p = WCPUZZLE.current();
  if (!p) return;
  if (dailyOn) { shareDaily(); return; }
  const st = WCPUZZLE.state ? WCPUZZLE.state() : null;
  const solved = !!(st && st.finished && !st.failed);
  openShare('puzzle', 'Challenge a friend',
    (solved ? 'I solved this Hollow Chess puzzle first try. ' : 'Can you solve this Hollow Chess puzzle? ') + 'Mate in ' + p.mateIn + ', and the board itself can move.',
    SITE_URL() + '#puzzle=' + p.id);
}
bind('pzShare', sharePuzzle);
// game-over card: straight to a live room link for a friend
bind('bannerFriendBtn', function () {
  if (!gameOver()) return;
  ui.banner.classList.remove('show');
  openLobby();
  const b = document.querySelector('[data-lobbymode="online"]');
  if (b) b.click();
});

// Out of puzzles: back to the lobby to pick what's next, not onto an empty
// same-screen board (which also logged a fake "hotseat game_start").
function exitPuzzles() {
  leavePuzzleMode();
  activeBot = null; ratedGame = false;
  if (oppModeEl) oppModeEl.value = 'bot';
  resetGameState();
  flipped = (botSide() === 'white');      // the board behind the menu faces the side you will play
  paintOppCard(); applyTutorVisibility(); refreshBotUI(); refreshShareUI();
  runAnalysis(); sync(); render();
  openLobby();
}

// A rating game just settled locally. Signed in, the server is the authority:
// it re-runs the maths against the live puzzle rating and rates only the first
// attempt, and its answer overwrites the local one. Signed out, local stands.
function afterRated(r) {
  if (!r) return;
  WCSTATS.track('puzzle_rated', { id: r.puzzleId, score: r.score, delta: r.delta, hinted: r.hinted });
  if (!WCCLOUD.enabled() || !WCCLOUD.currentUser()) return;
  WCCLOUD.recordPuzzleAttempt(r).then(function (srv) {
    if (!srv) return;
    if (srv.player_rating > 0) WCPUZZLE.setRating(srv.player_rating);
    if (srv.puzzle_rating > 0) WCPUZZLE.setPuzzleRating(r.puzzleId, srv.puzzle_rating);
    if (srv.rated && r.delta !== srv.delta) r.delta = srv.delta;   // show the server's number
    paintPuzzle();
    syncProfileUp();
    fetchPzBoard();
  });
}

// Grade the action that just landed. A miss rewinds to the position as it was
// before it, so you can try again from the same picture rather than restarting.
function puzzleSubmit(gm) {
  const before = WCPUZZLE.state();
  if (pzRun && isGuest() && before) pzFreeUse(before.id);
  const res = WCPUZZLE.submit(gm);
  selected = null; legal = []; hintMove = null; setMode('normal');
  if (!res.ok && res.state === 'wrong') {
    WCSOUND.play('wrong');
    pzMisses++;
    if (dailyOn) { const dd = dailyRead(), dr = dd.days[dailyDay]; if (dr && !dr.ms) { dr.miss = (dr.miss | 0) + 1; dailyWrite(dd); } }   // tries, for the day's chart
    // Past the arrow there is nothing left to hint: people were still missing a
    // dozen times with the answer drawn on the board. So the board plays it.
    const auto = pzMisses >= (starterOn ? 3 : 4);
    let tip = '';
    if (auto) {
      WCSTATS.track('puzzle_nudge', { lvl: 4, starter: !!starterOn });
      hintMove = gameToHint(WCPUZZLE.expected());
      pzReplyPending = true;                      // no input while the answer is on its way
      clearTimeout(pzAutoTimer);
      pzAutoTimer = setTimeout(pzPlayAnswer, 1100);
    } else tip = pzNudge();
    pzSay(auto ? 'Not that one. Watch: this is the move.'
      : starterOn ? 'Not that one. ' + tip : res.message + (tip ? ' ' + tip : ''), 'bad');
    afterRated(res.rated);
    pzLog(before && before.id, false, false);
    // Say it ON the board. A line of text in the side panel is easy to miss
    // when your eyes are on the pieces, which is exactly where they are: the
    // square you played flashes red and the board shakes.
    wrongCell = gm ? (gm.cell || gm.to) : null;
    const bd = document.body;
    bd.classList.remove('pz-wrong'); void bd.offsetWidth; bd.classList.add('pz-wrong');
    clearTimeout(wrongTimer);
    wrongTimer = setTimeout(function () {
      bd.classList.remove('pz-wrong'); wrongCell = null; render();
    }, 750);
    const glow = hintMove;                      // sync() drops the tutor's overlay; this one is ours
    sync(); hintMove = glow; render(); paintPuzzle();
    return;
  }
  actionFX();                                   // your move gets the game's own sound
  if (res.state === 'continue') {
    sync(); render();                             // your move, on its own, first
    pzSay(res.message + ' Mate in ' + res.moves + '.', 'good');
    pzReplyPending = true;                        // no input until the reply lands
    pzReplyTimer = setTimeout(function () {
      pzReplyTimer = null; pzReplyPending = false;
      WCPUZZLE.playReply(res.pendingReply);
      actionFX();
      pzHintLevel = 0; pzNudgeReset();
      sync(); render(); paintPuzzle();
    }, 420);
    return;
  }
  if (res.state === 'solved') {
    pzNudgeReset();
    badgeCheck();
    WCSOUND.play('win');
    pzLog(before && before.id, true, !(before && before.failed));
    // straight on to the next one — a run should not stall waiting on a button
    clearTimeout(pzAdvance);
    const hold = (!starterOn && !shortOn) ? pzReward(res.rated) : 0;
    if (dailyOn) dailySolved(!(before && (before.failed || before.hinted)));   // the daily stays up: its result is the point
    else if (pastDay) pastSolved(!(before && (before.failed || before.hinted)));   // so does an earlier one: the next day is a tap away
    else if (!starterOn && !shortOn) pzAdvance = setTimeout(function () {
      if (puzzleMode) loadNextPuzzle();
    }, 1700 + hold);
    pzSay(before && before.failed ? 'Solved.' : 'Solved, first try.', 'done');
    if (starterOn) { pzSay('Checkmate. You moved the board, not a piece.', 'done'); WCSTATS.track('intro', { a: pzAuto ? 'auto' : 'solved' }); }
    if (shortOn) WCSTATS.track('short_solved', { n: (WCPUZZLE.current() || {}).n, clean: !(before && before.failed) });
    WCSTATS.track('puzzle_solved', { id: before && before.id, mateIn: before && before.mateIn, clean: !(before && before.failed), auto: pzAuto || undefined });
    afterRated(res.rated);
    syncProfileUp();                            // a solve follows the account, like a rating change
  }
  sync(); render(); paintPuzzle();
}

// Re-open an attempted puzzle to look at it again.
if (pzEl.session) pzEl.session.addEventListener('click', function (e) {
  const btn = e.target.closest('[data-pz]');
  if (!btn) return;
  loadNextPuzzle(function () { return WCPUZZLE.startById(btn.dataset.pz); });
});

if (pzEl.next) pzEl.next.addEventListener('click', function () {
  clearTimeout(pzAdvance);
  loadNextPuzzle();
});
if (pzEl.retry) pzEl.retry.addEventListener('click', function () {
  if (pzReplyTimer) { clearTimeout(pzReplyTimer); pzReplyTimer = null; }
  pzReplyPending = false;
  WCPUZZLE.retry(); pzHintLevel = 0; hintMove = null; pzNudgeReset();
  pzSay('From the top.');
  sync(); render(); paintPuzzle();
});
if (pzEl.exit) pzEl.exit.addEventListener('click', exitPuzzles);
if (pzEl.hint) pzEl.hint.addEventListener('click', function () {
  // after a miss the first press already says where the move starts: "it is a
  // board move" is not much of an answer to someone who has just got it wrong
  pzHintLevel = Math.max(pzHintLevel + 1, pzMisses ? 2 : 1);
  const h = WCPUZZLE.hint(pzHintLevel);
  if (!h) return;
  pzEl.hint.classList.remove('nudge');
  afterRated(h.rated);                          // the first hint costs the rating game
  if (h.text) {
    if (pzHintLevel === 2) { pzGlow(WCPUZZLE.expected()); render(); }   // and show it, not only name it
    pzSay(h.text); paintPuzzle(); return;
  }
  // level 3: draw it on the board, using the tutor's own arrow overlay
  hintMove = gameToHint(h.reveal);
  pzSay('The move is ' + WCPUZZLE.actionText(h.reveal) + '.');
  render(); paintPuzzle();
});

// The hint overlay in render() speaks the AI's move shape; puzzles speak the
// game's. One small adaptor rather than two overlays.
function gameToHint(a) {
  // `game: true` marks it as already in board coordinates — render() otherwise
  // pushes hintMove through WCAI.moveToGame, which unpacks integer coords.
  return Object.assign({ game: true }, a);
}

// Edge-triggered ✦ cue. Tracks the previous state so the burst fires once per
// board turn rather than on every re-render.
let wildCueOn = false;
let wildCueTimer = null;
function wildOnset(on) {
  if (on === wildCueOn) return;
  wildCueOn = on;
  if (!on) return;
  WCSOUND.play('wildready');
  const b = document.body;
  b.classList.remove('wild-onset');
  void b.offsetWidth;                       // restart the animation
  b.classList.add('wild-onset');
  clearTimeout(wildCueTimer);
  // dropped once the burst is done so the ambient .wild-turn glow resumes
  wildCueTimer = setTimeout(function () { b.classList.remove('wild-onset'); }, 1150);
}

function sync() {
  paintCoach();
  // A ranked or online game has its opponent fixed: hide the free-play setup.
  document.body.classList.toggle('fixed-opp', !!((activeBot && ratedGame) || onlineActive));
  paintClocks();
  const over = gameOver();
  const side = game.turn === 'white' ? 'White' : 'Black';
  ui.turn.textContent = over ? 'Game over' : `${side} to move`;
  ui.turn.className = 'turn ' + game.turn;

  const eligible = game.canWildcard();
  ui.badge.style.display = eligible ? 'inline-flex' : 'none';
  for (const b of document.querySelectorAll('.wild-btn')) b.disabled = !eligible;
  // board turns look different from across the room: the whole board glows
  document.body.classList.toggle('wild-turn', eligible && !gameOver());
  // ...but a sustained glow only answers "is this a board turn", and the thing
  // that actually gets missed is the moment one ARRIVES. Fire a one-shot burst
  // plus a bell the instant it becomes the local player's board turn. Only on
  // the transition (sync runs on every render) and only for a human sitting
  // here — the bot's own board turns are not an invitation to act.
  wildOnset(eligible && !gameOver() && game.turn === localColor());

  ui.state.textContent = game.status === 'check' ? 'Check!' : '';
  ui.state.style.display = game.status === 'check' ? 'inline-flex' : 'none';

  setMode('normal');
  renderLog();
  if (resignBtn) resignBtn.disabled = over;
  if (drawBtn) drawBtn.disabled = over;

  // Replay/new-game paths also pass here: never leave post-game engine help
  // exposed on a fresh live board.
  applyTutorVisibility();
  if (over) {
    liveSave();                          // a finished game is never resumed (resign/flag skip afterMove)
    if (!endSounded && !puzzleMode) {          // a solved puzzle is not a game result
      endSounded = true;
      // One game_end per game (endSounded is the existing once-only guard).
      // boardMoves answers the design question: do people use the mechanic?
      const me = localColor();
      gtFinished();
      const personalGame = !!(activeBot || onlineActive || botEnabled());
      if (personalGame) badgeBump('games');
      if (wantsNudge(personalGame && game.winner && game.winner === me)) {
        nudgeThisGame = true;
        const shown = nudgeCount() + 1;
        try { localStorage.setItem(NUDGEKEY, String(shown)); } catch (e) {}
        WCSTATS.track('signup_prompt', { shown: shown, rated: !!ratedGame });
      }
      WCSTATS.track('game_end', {
        result: game.winner ? (game.winner === me ? 'win' : 'loss') : 'draw',
        reason: game.endReason || game.status,
        plies: game.history.length,
        boardMoves: gameActs.filter(function (a) { return a && a.kind !== 'm'; }).length,
        acts: gtActs(),
        vsBot: !!activeBot,
        opponent: activeBot ? activeBot.id : 'human',
        rated: !!ratedGame,
        signedIn: !!(WCCLOUD.currentUser && WCCLOUD.currentUser()),
      });
      if (window.WCPOSTGAME) WCPOSTGAME.show({
        result: game.winner ? (game.winner === me ? 'win' : 'loss') : 'draw',
        reason: game.endReason || game.status,
        plies: game.history.length,
        boardMoves: gameActs.filter(function (a) { return a && a.kind !== 'm'; }).length,
        vsBot: !!activeBot, rated: !!ratedGame,
        version: '65',
      });
      if (!game.winner) WCSOUND.play('draw');
      else if (botEnabled() || onlineActive) WCSOUND.play(game.winner === localColor() ? 'win' : 'lose');
      else WCSOUND.play('win');            // hotseat: somebody at this screen won
    }
    const r = puzzleMode ? null : settleResult();
    const reason = game.endReason;
    // Headline says what happened to YOU; the line under it says how.
    const side = (c) => (c === 'white' ? 'White' : 'Black');
    const personal = !!(activeBot || onlineActive || botEnabled());
    const me = localColor();
    let head, how;
    if (!game.winner) head = 'Draw';
    else if (personal) head = game.winner === me ? 'You won' : 'You lost';
    else head = side(game.winner) + ' wins';
    if (reason === 'time') how = 'on time';
    else if (reason === 'resignation') how = 'by resignation';
    else if (reason === 'agreement') how = 'by agreement';
    else how = game.status === 'checkmate' ? 'by checkmate'
      : game.status === 'repetition' ? 'by repetition'
      : game.status === 'fifty' ? '50-move rule' : 'stalemate';
    if (r) {
      const sign = r.delta >= 0 ? '+' : '';
      // non-breaking spaces: the rating change never splits across lines
      how += '  \u00b7  ' + r.before + '\u00a0\u2192\u00a0' + r.after + '\u00a0(' + sign + r.delta + ')';
    }
    ui.bannerText.textContent = '';
    const hEl = document.createElement('span'); hEl.className = 'bn-head'; hEl.textContent = head;
    const sEl = document.createElement('span'); sEl.className = 'bn-sub'; sEl.textContent = how;
    ui.bannerText.append(hEl, sEl);
    const ab = document.getElementById('analyzeBtn');
    if (ab) {
      ab.style.display = gameActs.length ? '' : 'none';
      ab.textContent = isGuest() ? '\u2726 Analyze \u00b7 free account' : '\u2726 Analyze game';
    }
    const hb = document.getElementById('bannerHarderBtn');
    if (hb) {
      const lvl = botLevelEl ? +botLevelEl.value : 3;
      const up = botEnabled() && !activeBot && !onlineActive && !puzzleMode && game.winner === me && lvl < 5;
      hb.hidden = !up;
      if (up) hb.textContent = '\u25b2 Harder bot: ' + WCAI.levelById(lvl + 1).name;
    }
    const db = document.getElementById('bannerDailyBtn');
    if (db) {
      const txt = (onlineActive || puzzleMode) ? '' : dailyCtaText();
      db.hidden = !txt; db.textContent = txt;
    }
    const sb = document.getElementById('saveRatingBtn');
    if (sb) {
      const guest = !(WCCLOUD.currentUser && WCCLOUD.currentUser());
      sb.hidden = !(nudgeThisGame && guest);
      sb.textContent = (r && r.after)
        ? 'Save this win and your ' + r.after + ' rating'
        : 'Save this win to your profile';
    }
    ui.banner.classList.add('show');
  }
  if ((!over || puzzleMode) && window.WCPOSTGAME) WCPOSTGAME.hide();
  updateAmbient();
}

// Boot: a #g=… link means a friend just sent us a position — load it and play.
let bootedFromLink = false;
try {
  if (WCSHARE.fromLocation(game)) {
    bootedFromLink = true;
    if (oppModeEl) oppModeEl.value = 'link';
    flipped = (game.turn === 'black');   // whoever opens the link is the side to move
  }
} catch (e) {
  console.warn('bad game link:', e.message);
  alert('That game link could not be read — starting a new game instead.');
}

migrateLeakedName();          // clear any old email-derived name before first paint
paintProfile();
paintOppCard();
applyTutorVisibility();
runAnalysis();
sync();
render();
refreshBotUI();
refreshShareUI();
// ---- play-first front door ---------------------------------------------------
// More than half of first-time visitors left at the welcome screen without
// tapping anything, and the ones who did tap still had a tour, a lobby and a
// search between them and a board. A first visit now lands ON a board, White
// to move against the gentlest bot, no clock, with a one-line coach above it.
// The tour, the lobby and sign-in are one tap away; nothing is forced.
function firstVisit() {
  try { return !localStorage.getItem(FIRSTKEY) && !tutSeen(); } catch (e) { return false; }
}
function startFirstGame(again) {
  try { localStorage.setItem(FIRSTKEY, '1'); } catch (e) {}
  markTutSeen();                       // learning by playing counts; the tour stays on offer
  closeWelcome();
  if (!again) WCSTATS.track('enter', { as: 'guest', door: 'play_first' });
  if (oppModeEl) oppModeEl.value = 'bot';
  if (botSideEl) botSideEl.value = 'black';
  // Beginner again (v129). It was raised to Casual because players who FINISHED
  // were winning five games in six, but most first games were never finished:
  // replayed, the abandoned ones are newcomers losing a piece or a queen to the
  // Casual bot inside ten moves and leaving. The first game should be winnable;
  // "Harder bot" on the result banner goes up from here.
  if (botLevelEl) botLevelEl.value = '1';
  activeBot = null; ratedGame = false; onlineActive = false; myColor = null;
  gameStarted({ mode: 'first', opponent: 'bot', signedIn: false });
  resetGameState();
  clockReset('none');                  // nobody should lose their first game on time
  firstGame = true;
  orientFor('white'); paintOppCard(); applyTutorVisibility();
  refreshBotUI(); refreshShareUI();
  runAnalysis(); sync(); render(); updateAmbient();
}
function paintCoach() {
  if (!coachEl) return;
  if (!firstGame || gameOver() || puzzleMode) { coachEl.hidden = true; return; }
  coachEl.hidden = false;
  const t = document.getElementById('coachText');
  if (game.canWildcard() && game.turn === 'white') {
    t.innerHTML = '<b>Board turn.</b> Tap an empty square, then a dashed spot. Or just move a piece.';
  } else if (!game.history.length) {
    t.innerHTML = '<b>You are White.</b> Every third turn you can move a square instead of a piece.';
  } else if (game.history.length === 2 && game.lastAction && game.lastAction.kind === 'movecell') {
    t.innerHTML = '<b>Black just moved a square.</b> It left a hole: rooks, bishops, queens and pawns cannot cross it. You can do the same on move 3.';
  } else {
    // White's board turns are moves 3, 6, 9, ...
    const upcoming = Math.ceil(game.history.length / 2) + 1;
    const next = Math.ceil(upcoming / 3) * 3;
    t.innerHTML = next === 3 ? 'Your first board turn is on move 3.'
      : 'Your next board turn is on move ' + next + '.';
  }
}
bind('coachTour', function () { WCTUT.open(updateAmbient); updateAmbient(); });
bind('coachMenu', function () { openLobby(); });

// ---- the intro card and the starter puzzle -----------------------------------
// Most first visits ended within seconds, on a board that looks like ordinary
// chess: the board move is not available until turn three, so the one thing
// that is different was never seen. A first visit now opens on a card that
// plays the board move on a loop, over the board that is ready underneath.
// "Try it" is a mate in 1 whose answer is a board move.
const STARTER_ID = 'hc-001';
function showIntro() {
  if (!window.WCTUT || !WCTUT.intro) return;
  WCSTATS.track('intro', { a: 'shown' });
  WCTUT.intro({
    try: function () { WCSTATS.track('intro', { a: 'try' }); openStarter(); },
    play: function () { WCSTATS.track('intro', { a: 'play' }); updateAmbient(); },
    close: function () { WCSTATS.track('intro', { a: 'close' }); updateAmbient(); },
    tour: function () { WCSTATS.track('intro', { a: 'tour' }); },
  });
  updateAmbient();
}
// the "new here?" card on the home screen: the same three ways in the intro card offered
bind('hnTry', function () { WCSTATS.track('intro', { a: 'try', home: true }); openStarter(); });
bind('hnPlay', function () { WCSTATS.track('intro', { a: 'play', home: true }); closeLobby(); startFirstGame(); });
bind('hnTour', function () { WCSTATS.track('intro', { a: 'tour', home: true }); WCTUT.open(updateAmbient); updateAmbient(); });
async function openStarter() {
  await startPuzzles();
  if (!puzzleMode || !WCPUZZLE.list().some(function (p) { return p.id === STARTER_ID; })) return;
  loadPuzzle(function () { return WCPUZZLE.startById(STARTER_ID); });
  starterOn = true;
  WCPUZZLE.setPractice(true);            // the introduction is not a rating game
  pzSay('Mate in 1, and the move is a board move. Tap an empty square to lift it, then tap the gap between your queen and the king.');
  clearTimeout(starterIdle);
  starterIdle = setTimeout(function () {
    const st = WCPUZZLE.state();
    if (!starterOn || !puzzleMode || !st || st.finished || pzMisses || hintMove || selected) return;
    pzGlow(WCPUZZLE.expected());
    pzSay('Tap the glowing square to lift it, then tap the gap between your queen and the king.');
    WCSTATS.track('puzzle_nudge', { lvl: 0, starter: true });
    render();
  }, 6000);
  paintPuzzle(); updateAmbient();
}

const bootRoom = (typeof WCNET !== 'undefined' && WCNET.roomFromLocation) ? WCNET.roomFromLocation() : null;
const bootPuzzle = puzzleIdFromHash();
const bootReplay = replayFromHash();
const bootShort = shortIdFromHash();
const bootDaily = dailyFromHash();
const bootShortPz = shortPuzzleFromHash();
if (!bootRoom && !bootedFromLink && !bootPuzzle && !bootShortPz && !bootReplay && !bootShort && !bootDaily && liveAtBoot) resumedGame = liveRestore(liveAtBoot);
if (resumedGame) {
  closeWelcome();            // straight back to the board you were on
  updateAmbient();
} else if (bootRoom) {
  openLobby();
  joinRoom(bootRoom);
} else if (bootPuzzle) {
  openPuzzleById(bootPuzzle);
} else if (bootShortPz) {
  openShortPuzzle(bootShortPz);
} else if (bootReplay) {
  openSharedGame(bootReplay);
} else if (bootShort) {
  openShortGame(bootShort);
} else if (bootDaily) {
  openDaily();
}
if (arenaFromHash()) { try { localStorage.setItem(FIRSTKEY, '1'); } catch (e) {} closeWelcome(); if (!resumedGame) openLobby(); openArena(); } else if (!bootedFromLink && !bootPuzzle && !bootShortPz) {
  // the welcome screen owns the first paint; enterSite() opens the lobby after
  const w = document.getElementById('welcome');
  // a first visit lands on the home screen, with the "new here?" card on top of it
  if (w && w.classList.contains('show') && firstVisit()) { closeWelcome(); openLobby(); WCSTATS.track('intro', { a: 'shown', home: true }); }
  else if (!w || !w.classList.contains('show')) openLobby();
}
if (bootedFromLink && shareMsgEl) shareMsgEl.textContent = "Your friend's move is loaded. Your turn.";
if (!bootedFromLink) maybeAI();

// ---- clock picker ------------------------------------------------------------
// The choice is remembered. It applies at once if the current game has not
// started, otherwise from the next one, and online the host's choice wins.
(function () {
  const sel = document.getElementById('timeCtl');
  if (sel) {
    sel.value = tcPref();
    sel.addEventListener('change', function () {
      try { localStorage.setItem(TC_KEY, sel.value); } catch (e) {}
      if (!gameActs.length && !onlineActive) clockReset(sel.value);
      else ui.hint.textContent = 'New clock setting starts with your next game.';
    });
  }
  if (!gameActs.length && !firstGame) clockReset();   // the first game stays untimed
})();
