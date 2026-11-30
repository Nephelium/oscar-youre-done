// Regression tests for the 2026-11-01 code audit (H1, H2, L1, L11, M1).
const test=require('node:test'),assert=require('node:assert/strict'),S=require('../review/core.js');
const {Chess}=require('../vendor/chess.min.js');

test('claimable draws preserve recorded results and tail warnings; forced draws settle them',()=>{
  const cycle=['g1f3','g8f6','f3g1','f6g8'];
  const moves=n=>Array.from({length:n},()=>cycle).flat();
  const record=(n,result)=>S.validate({moves:moves(n),result,issues:[{kind:'unconfirmed-tail',at:4*n,resolved:false}]});
  for(const result of ['*','1-0','0-1','1/2-1/2']) {
    const r=record(2,result);
    assert.equal(r.result,result);
    assert.equal(r.issues[0].resolved,false);
    const pgn=S.toPgn(r);
    assert.ok(pgn.includes('[Result "'+result+'"]'));
    assert.ok(pgn.replace(/\{[^}]*\}/g,'').trimEnd().endsWith(result));
  }
  const legacy=record(2,'1/2-1/2');
  Object.assign(legacy.issues[0],{resolved:true,resolution:'terminal-mainline'});
  assert.equal(S.validate(legacy).issues[0].resolved,false);
  for(const n of [3,4]) {
    const r=record(n,'*');
    assert.equal(r.result,n===4?'1/2-1/2':'*');
    assert.equal(r.issues[0].resolved,n===4);
    assert.equal(S.terminalResult(S.position(r)),n===4?'1/2-1/2':null);
  }
  for(const n of [99,100,149,150]) {
    const fen='4k3/8/8/8/8/8/R7/4K3 w - - '+n+' 80';
    assert.equal(S.validate({initialFen:fen,moves:[],result:'1-0'}).result,n===150?'1/2-1/2':'1-0');
  }
  assert.equal(S.terminalResult(new Chess('7k/6Q1/5K2/8/8/8/8/8 b - - 150 80')),'1-0');
});

test('repetition identity includes only a legally available en-passant capture',()=>{
  const moves=['g1f3','g8f6','f3g1','f6g8'];
  for(const [placement,count] of [
    ['4k1n1/8/8/3p4/8/8/8/4K1N1',2],
    ['4k1n1/8/8/3pP3/8/8/8/4K1N1',1],
    ['k3r1n1/8/8/3pP3/8/8/8/4K1N1',2]
  ]) {
    const r=S.validate({initialFen:placement+' w - d6 0 2',moves});
    assert.equal(S.timeline(r).at(-1).repetitions,count);
  }
});

test('own backups round-trip above 500 games; standalone bulk import retains its limit',()=>{
  for(const size of [500,501,1000]) {
    const games=Array.from({length:size},(_,i)=>({id:'audit-'+i,moves:[]}));
    assert.equal(S.importText(JSON.stringify({schema:1,games})).length,size);
    if(size>500)assert.throws(()=>S.importText(JSON.stringify(games)),/500/);
  }
});

test('illegal positions are named before they reach an engine',()=>{
 assert.equal(S.positionProblem(S.START),null);
 assert.equal(S.positionProblem('4k3/8/8/8/8/8/4Q3/4K3 b - - 0 1'),null);
 assert.match(S.positionProblem('4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1'),/黑方的王正被将军/);
 assert.match(S.positionProblem('P3k3/8/8/8/8/8/8/4K3 w - - 0 1'),/不能有兵/);
 assert.match(S.positionProblem('4k3/8/8/8/8/8/8/4K3 w KQ - 0 1'),/易位权/);
 assert.match(S.positionProblem('4k3/8/8/4P3/8/8/8/4K3 w - d6 0 1'),/吃过路兵/);
 assert.equal(S.positionProblem('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1'),null);
 assert.match(S.positionProblem('8/8/8/8/8/8/8/4K3 w - - 0 1'),/各一枚/);
 // The engine gate ignores en passant, which Stockfish validates itself.
 assert.equal(S.engineProblem('4k3/8/8/4P3/8/8/8/4K3 w - d6 0 1'),null);
 assert.throws(()=>S.fromPlacement('4k3/8/8/8/8/8/4Q3/4K3','w'),/被将军/);
 assert.equal(S.fromPlacement('4k3/8/8/8/8/8/4Q3/4K3','b'),'4k3/8/8/8/8/8/4Q3/4K3 b - - 0 1');
 assert.throws(()=>S.importText('4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1'),/被将军/);
});

test('the side in check is inferred as the side to move',()=>{
 assert.equal(S.inferTurn('4k3/8/8/8/8/8/4Q3/4K3'),'b');
 assert.equal(S.inferTurn('4K3/8/8/8/8/8/4q3/4k3 w - - 0 1'),'w');
 assert.equal(S.inferTurn(S.START),null);
});

test('a king can never be captured, even from an illegal legacy start',()=>{
 const g=new Chess('4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1');
 assert.equal(S.move(g,'e2e8'),null);assert.equal(g.fen(),'4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1');
 assert.equal(S.move(g,'Qxe8'),null);
 assert.throws(()=>S.validate({initialFen:'4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1',moves:['e2e8']}),/第 1 步/);
 // The legacy record itself still opens, so nothing disappears from the list.
 assert.doesNotThrow(()=>S.validate({initialFen:'4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1',moves:[]}));
});

test('legacy castling rights that contradict the pieces are dropped on load',()=>{
 const r=S.validate({initialFen:'4k3/8/8/8/8/8/8/4K2R w KQkq - 0 1',moves:['e1g1']});
 assert.equal(r.initialFen,'4k3/8/8/8/8/8/8/4K2R w K - 0 1');assert.deepEqual(r.moves,['e1g1']);
 assert.equal(S.sanitizeRights(S.START),S.START);
 // A mainline that depends on the stored value keeps it rather than disappearing.
 assert.equal(S.validate({initialFen:S.START,moves:['e2e4']}).initialFen,S.START);
});

test('cached replays still reflect analysis and move changes',()=>{
 const r=S.importText('1. e4 e5 2. Nf3 Nc6 *')[0];
 const a=S.timeline(r),b=S.timeline(r);
 assert.notEqual(a,b);assert.notEqual(a[1],b[1]);assert.deepEqual(a.map(x=>x.fen),b.map(x=>x.fen));
 a[1].extra=true;assert.equal(S.timeline(r)[1].extra,undefined);
 r.analysis[a[0].fen]={engine:'t',budget:600,lines:[{cp:20,depth:12,pv:['e2e4']}]};
 r.analysis[a[1].fen]={engine:'t',budget:600,lines:[{cp:25,depth:12,pv:['e7e5']}]};
 const rows=S.timeline(r);
 assert.equal(rows[1].evaluation.lines[0].cp,25);assert.equal(rows[1].review.best,true);
 r.moves.push('f1b5');assert.equal(S.timeline(r).length,6);assert.equal(S.timeline(r).at(-1).san,'Bb5');
 assert.deepEqual(S.variationRows(r,2,['f1c4']).map(x=>x.variation),[false,false,false,true]);
 const validated=S.validate(r);assert.deepEqual(validated.moves,r.moves);
});

test('analysis beyond the limit keeps positions still on the board, newest first',()=>{
 const r=S.importText('1. e4 e5 *')[0],rows=S.timeline(r),analysis={};
 const value=depth=>({engine:'t',budget:600,lines:[{cp:1,depth,pv:[]}]});
 analysis[rows[1].fen]=value(18);
 for(let i=0;i<7100;i++)analysis[S.START.replace(/ 0 1$/,' '+(i+2)+' 1')]=value(1);
 analysis[rows[2].fen]=value(20);
 const kept=S.validate({...r,analysis}).analysis;
 assert.equal(Object.keys(kept).length,7000);
 assert.equal(kept[rows[1].fen].lines[0].depth,18);assert.equal(kept[rows[2].fen].lines[0].depth,20);
 assert.ok(kept[S.START.replace(/ 0 1$/,' 7101 1')]);assert.equal(kept[S.START.replace(/ 0 1$/,' 2 1')],undefined);
});

test('correction history keeps the most recent 50 revisions',()=>{
 const revisions=Array.from({length:60},(_,i)=>({at:i,moves:[]}));
 const r=S.validate({moves:[],revisions});
 assert.equal(r.revisions.length,50);assert.equal(r.revisions[0].at,10);
});

test('backups share one 32 MB byte limit',()=>{
 assert.equal(S.BACKUP_LIMIT,32*1024*1024);assert.equal(S.utf8Length('奥斯卡'),9);
 assert.throws(()=>S.importText(JSON.stringify({games:[],pad:'x'.repeat(S.BACKUP_LIMIT)})),/32 MB/);
 // Above the old 12 MB ceiling and below the shared limit: accepted.
 const games=[S.importText('1. e4 *')[0]];
 assert.equal(S.importText(JSON.stringify({games,pad:'x'.repeat(13*1024*1024)})).length,1);
});
