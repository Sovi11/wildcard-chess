#!/usr/bin/env node
// Re-prove the whole shipped set after a rules change, and repair it in place.
//
// Each puzzle is proved again from its position alone. Three outcomes:
//   same     the stored line is still the unique solution: untouched
//   reline   still exactly one way to mate, but the line differs (usually the
//            defender's best reply changed): the line is replaced, and tags
//            that describe the old line are dropped if no longer true
//   retired  no forced mate, or more than one: marked `retired`. The puzzle
//            keeps its id (solved lists and server ratings key on it) and a
//            direct link still opens it, but it leaves the run and future dailies.
//
//   node harness/reprove-puzzles.js              all, one process
//   node harness/reprove-puzzles.js --part=2/6   every 6th puzzle, offset 2 -> pzout/reprove-2.json
//   node harness/reprove-puzzles.js --merge=6    fold the six part files into js/puzzle-data.json
const fs = require('fs');
const path = require('path');
const S = require('../js/solver.js');
const FILE = path.join(__dirname, '..', 'js', 'puzzle-data.json');
const OUTDIR = path.join(__dirname, 'pzout');
const arg = (k) => { const h = process.argv.find((a) => a.startsWith('--' + k + '=')); return h ? h.split('=')[1] : null; };
const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const CAP = 4000000;

function check(p) {
  let g;
  try { g = S.fromSpec({ cells: p.cells, pieces: p.pieces, turn: p.turn, ply: p.ply }); } catch (e) { return { verdict: 'retired', why: e.message }; }
  const res = S.tryWithin(CAP, () => S.provePuzzle(g, p.mateIn));
  if (res === null) return { verdict: 'retired', why: 'too slow to prove' };
  if (!res.ok) return { verdict: 'retired', why: res.reason };
  const same = res.line.length === p.line.length && res.line.every((x, i) => x.by === p.line[i].by && S.sameAction(x.action, p.line[i].action));
  return same ? { verdict: 'same' } : { verdict: 'reline', line: res.line };
}
const LINE_TAGS = {
  'wildcard-key': (l) => l.some((x) => x.by === 'solver' && S.isBoardAction(x.action)),
  'board-move-first': (l) => S.isBoardAction(l[0].action),
  'wildcard-defence': (l) => l.some((x) => x.by === 'defender' && S.isBoardAction(x.action)),
  'both-wildcards': (l) => l.some((x) => x.by === 'solver' && S.isBoardAction(x.action)) && l.some((x) => x.by === 'defender' && S.isBoardAction(x.action)),
};

if (arg('merge')) {
  const n = +arg('merge'), by = {}, count = { same: 0, reline: 0, retired: 0 }, why = {};
  for (let k = 0; k < n; k++) Object.assign(by, JSON.parse(fs.readFileSync(path.join(OUTDIR, 'reprove-' + k + '.json'), 'utf8')));
  for (const p of data.puzzles) {
    const r = by[p.id];
    if (!r) throw new Error('no result for ' + p.id);
    count[r.verdict]++;
    delete p.retired;
    if (r.verdict === 'retired') { p.retired = r.why; why[r.why] = (why[r.why] || 0) + 1; }
    if (r.verdict === 'reline') {
      p.line = r.line;
      p.tags = (p.tags || []).filter((t) => !LINE_TAGS[t]).filter((t) => t !== 'knight-mate' && t !== 'slide-in');
      for (const t of Object.keys(LINE_TAGS)) if (LINE_TAGS[t](r.line)) p.tags.push(t);
    }
  }
  data.generated = new Date().toISOString();
  fs.writeFileSync(FILE, JSON.stringify(data, null, 1));
  console.log(JSON.stringify(count), JSON.stringify(why));
  console.log('retired:', data.puzzles.filter((p) => p.retired).map((p) => p.id).join(' '));
} else {
  const part = arg('part'), k = part ? +part.split('/')[0] : 0, n = part ? +part.split('/')[1] : 1, out = {};
  data.puzzles.forEach((p, i) => { if (i % n !== k) return; const t0 = Date.now(); out[p.id] = check(p); if (!part) console.log(p.id, out[p.id].verdict, out[p.id].why || '', ((Date.now() - t0) / 1000).toFixed(1) + 's'); });
  fs.writeFileSync(path.join(OUTDIR, 'reprove-' + k + '.json'), JSON.stringify(out));
  console.log('part ' + k + ' done: ' + Object.keys(out).length);
}
