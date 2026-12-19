const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Game}=require('../js/engine.js');
const AI=require('../js/ai.js');

// 1.Nf3 then Black on its board turn
const afterNf3=()=>{const g=new Game();assert.ok(g.makeMove(6,0,5,2));return g;};

test('a square may be put one beyond the original edge',()=>{
  const g=afterNf3();
  assert.ok(g.canWildcard());
  assert.ok(g.wildcardMoveCell(0,4,4,8),'a5>e9 is legal');
  assert.ok(g.hasCell(4,8)&&!g.hasCell(0,4));
});

test('a square may not be put two beyond the edge, so no bridge can be built outward',()=>{
  const g=afterNf3();
  assert.ok(g.wildcardMoveCell(0,4,4,8));                 // e9 exists now
  // play on to Black's next board turn: 2.Nc3 Nc6 3.d4 d5 4.Bf4 and Black to move
  for(const m of [[1,0,2,2],[1,7,2,5],[3,1,3,3],[3,6,3,4],[2,0,5,3]]) assert.ok(g.makeMove(...m),JSON.stringify(m));
  assert.ok(g.canWildcard()&&g.turn==='black');
  assert.equal(g.wildcardMoveCell(4,4,4,9),false,'e5>e10 is refused');
  assert.ok(!g.hasCell(4,9));
  for(const k of g._attachTargetsExcluding('4,4')){const [c,r]=k.split(',').map(Number);assert.ok(c>=-1&&c<=8&&r>=-1&&r<=8,k);}
});

test('the frame is a rule of the position: a replay board may lift it',()=>{
  const g=afterNf3();g.rules=Object.assign({},g.rules,{frame:99});
  assert.ok(g.wildcardMoveCell(0,4,4,8));
  for(const m of [[1,0,2,2],[1,7,2,5],[3,1,3,3],[3,6,3,4],[2,0,5,3]]) assert.ok(g.makeMove(...m));
  assert.ok(g.wildcardMoveCell(4,4,4,9),'an old game with a far square still plays back');
});

test('the bots never propose a square outside the frame',()=>{
  for(let seed=1;seed<=25;seed++){
    const g=afterNf3();assert.ok(g.wildcardMoveCell(0,4,4,8));
    for(const m of [[1,0,2,2],[1,7,2,5],[3,1,3,3],[3,6,3,4],[2,0,5,3]]) g.makeMove(...m);
    const w=Object.assign({},AI.DEFAULT_WEIGHTS,{kindBias:{mc:600}});
    const res=AI.Pos.fromGame(g,w).search({depth:2,K:10,movetime:300,jitter:60,seed});
    const gm=AI.moveToGame(res.move);
    if(gm.kind==='mc'){assert.ok(gm.to.c>=-1&&gm.to.c<=8&&gm.to.r>=-1&&gm.to.r<=8,JSON.stringify(gm));assert.ok(AI.applyToGame(g,gm),'and the engine accepts it');}
  }
});

// ---- one board: a lift may not split it ----
const island=(cells)=>{const g=new Game();g.cells.clear();g.board.clear();for(const k of cells)g.cells.add(k);
  g.board.set('0,0',{type:'king',color:'white',hasMoved:true});g.board.set(cells[cells.length-1],{type:'king',color:'black',hasMoved:true});
  g.turn='white';g.moveCount={white:2,black:2};g._evaluate();return g;};

test('the only square joining two parts cannot be lifted away',()=>{
  // a corridor a1..e1, kings at the ends: c1 is the only thing joining b1 to d1
  const g=island(['0,0','1,0','2,0','3,0','4,0']);
  assert.ok(g.canWildcard());
  assert.equal(g.splitsBoard('2,0'),true);
  assert.equal(g.wildcardMoveCell(2,0,2,-1),false,'c1 to c0 leaves b1 and d1 apart');
  for(const t of g._attachTargetsExcluding('2,0')) assert.equal(g.splitsBoard('2,0',t),false,t);
  assert.equal(g._attachTargetsExcluding('2,0').size,0,'in a one-wide corridor nothing it could be put on closes the gap');
});

test('a corner counts as joined',()=>{
  // a1, b1, b2: lifting b1 leaves a1 and b2 touching at a corner
  const g=island(['0,0','0,1','1,0','1,1','2,2']);
  assert.equal(g.splitsBoard('1,1'),true,'b2 is all that joins c3 to the rest');
  assert.equal(g.splitsBoard('1,0'),false,'b1 can go: a1 and b2 still touch');
});

test('a lift that opens a gap is legal when the square closes it again',()=>{
  // a1 b1 c1 with b1 lifted and put down on b2: a1-b2 and b2-c1 touch at corners
  const g=island(['0,0','1,0','2,0','3,0','4,0']);
  assert.equal(g.splitsBoard('2,0','2,1'),false);
  assert.equal(g.splitsBoard('2,0','0,1'),true);
});

test('a position that starts in two parts is playable; a move may not make three',()=>{
  const g=island(['0,0','1,0','5,5','6,5','7,5']);
  assert.equal(g._pieces(null,null),2);
  assert.equal(g.splitsBoard('1,0'),false,'a leaf comes off cleanly');
  assert.equal(g.splitsBoard('6,5'),true,'the middle of the far part would make three');
});

test('the escape from the Brutal game is refused at the step that cut the bridge',()=>{
  const g=new Game();g.rules=Object.assign({},g.rules,{frame:99});     // frame off: this tests the split rule alone
  const P=[['m',6,0,5,2],['s',0,4,4,8],['m',1,0,2,2],['m',1,7,2,5],['m',3,1,3,3],['m',3,6,3,4],['m',2,0,5,3],['s',4,4,4,9],['m',3,0,3,2],['m',4,7,4,8],['m',5,2,6,4],['m',6,7,7,5],['m',0,1,0,2],['s',4,3,4,10],['m',6,4,5,2],['m',4,8,4,9],['m',3,2,1,4],['m',4,6,4,5],['m',5,3,6,4],['m',5,6,5,5],['m',6,4,7,5],['m',6,6,7,5],['s',5,4,4,-1],['m',4,9,4,10],['m',4,0,3,1]];
  for(const [k,a,b,c,d] of P) assert.ok(k==='m'?g.makeMove(a,b,c,d):g.wildcardMoveCell(a,b,c,d),JSON.stringify([k,a,b,c,d]));
  // Black's move 13: lift e10 (the bridge under the king's feet behind it) to e12
  assert.ok(g.canWildcard()&&g.turn==='black');
  assert.equal(g.wildcardMoveCell(4,9,4,11),false);
});
