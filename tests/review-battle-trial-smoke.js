const assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:'msedge'});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
    await page.addInitScript(()=>{
      window.requests=[];window.analysisCount=0;
      window.SproutHost={
        listGames:()=>localStorage.getItem('fixture.games')||'[]',
        status:()=>JSON.stringify({engine:'fixture',capture:{running:false},video:{state:'idle'}}),
        saveGame:text=>{const r=JSON.parse(text),others=JSON.parse(SproutHost.listGames()).filter(x=>x.id!==r.id);localStorage.setItem('fixture.games',JSON.stringify([...others,r]));return '';},
        cancelAnalysis:()=>{},analyze:()=>analysisCount++,
        playMove:(id,data)=>requests.push({id,moves:JSON.parse(data).moves})
      };
    });
    const act=name=>page.locator('[data-act="'+name+'"]').first().click();
    const square=s=>page.locator('[data-square="'+s+'"]');
    const move=async(a,b)=>{await square(a).click();await square(b).click();};
    const fen=()=>page.locator('#chessboard').getAttribute('data-fen');
    const state=()=>page.evaluate(()=>({moves:App.state.current.moves,history:App.state.battle.clock.history,
      active:App.state.battle.clock.active,left:BattleClock.remaining(App.state.battle.clock,performance.now()),requests:requests.length}));
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(pathToFileURL(path.resolve(__dirname,'../review/index.html')).href);
    await page.locator('[data-route=play]').first().click();await page.locator('#play-time').selectOption('15+10');await act('startBattle');
    await act('startBattleTrial');const before=await state();
    await move('d2','d4');await move('d7','d5');
    let after=await state();assert.equal(after.active,'w');assert.ok(after.left.w<before.left.w);assert.deepEqual(after.history,before.history);assert.deepEqual(after.moves,[]);assert.equal(after.requests,0);
    await act('trialUndo');assert.equal(await square('d7').locator('img').count(),1);await act('trialReset');
    await act('exitBattleTrial');assert.equal(await square('d2').locator('img').count(),1);
    await move('e2','e4');await act('startBattleTrial');
    const anchor=await fen(),pending=await state();assert.equal(pending.active,'b');assert.equal(pending.requests,1);
    await move('c7','c5');const hypothetical=await fen();
    assert.equal(await page.locator('.arrows,.legal,.candidate,.piece-review,.control-fill,.score-chip').count(),0);
    await page.evaluate(()=>App.hostEvent({type:'playMove',id:requests[0].id,result:{move:'e7e5'}}));
    await page.waitForFunction(()=>App.state.current.moves.length===2);
    assert.equal(await fen(),hypothetical);after=await state();assert.deepEqual(after.moves,['e2e4','e7e5']);assert.equal(after.active,'w');assert.equal(after.history.length,pending.history.length+1);
    await act('trialReset');assert.equal(await fen(),anchor);
    await act('exitBattleTrial');assert.equal(await square('e5').locator('img').count(),1);assert.equal(await square('c7').locator('img').count(),1);
    await act('startBattleTrial');await move('g1','f3');
    await page.evaluate(()=>App.pause());await page.reload();
    await page.getByRole('heading',{name:'对战推演'}).waitFor();assert.equal(await square('f3').locator('img').count(),1);
    await page.evaluate(()=>App.back());assert.deepEqual((await state()).moves,['e2e4','e7e5']);assert.equal((await state()).active,null);
    await act('resumeBattle');await act('startBattleTrial');
    await page.evaluate(()=>{const c=App.state.battle.clock;c.w=40;c.last=performance.now();});
    await page.waitForFunction(()=>App.state.battle.ended);assert.equal(await page.getByRole('heading',{name:'对战推演'}).count(),0);
    assert.equal(await page.evaluate(()=>App.state.current.result),'0-1');assert.equal(await page.evaluate(()=>analysisCount),0);assert.deepEqual(errors,[]);
    console.log('PASS: isolated trial, live clocks and increments, pending engine reply, undo, reset, real timeout, background/reload and no hints.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
