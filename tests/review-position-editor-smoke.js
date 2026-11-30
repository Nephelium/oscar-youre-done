const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const native=process.env.OSCAR_EDITOR_ANDROID==='1';

async function main() {
  let browser,page,disconnect;
  if(native) {
    const {connect,run}=require('./review-android-helper.cjs');
    const connection=await connect();
    ({browser,page}=connection);
    disconnect=()=>run('forward','--remove','tcp:'+connection.port);
  } else {
    browser=await require('playwright').chromium.launch({channel:'msedge'});
    page=await browser.newPage({viewport:{width:360,height:800},reducedMotion:'reduce'});
    await page.goto(pathToFileURL(path.resolve(__dirname,'../review/index.html')).href);
  }
  const act=name=>page.locator('[data-act="'+name+'"]').first().click();
  const cell=sq=>page.locator('[data-edit-square="'+sq+'"]');
  const square=sq=>page.locator('[data-square="'+sq+'"]');
  const tool=name=>page.locator('[data-tool="'+name+'"]').click();
  const hints='.arrows,.legal,.piece-review,.control-fill,.evaluation-bar,.candidate,.analysis-section,.score-chip';
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  try {
    await page.evaluate(()=>{for(let i=0;i<6&&App.back();i++){}});
    await act('editPosition');
    await page.locator('[data-layout=clear]').click();
    await page.locator('[data-use=practice]').click();
    assert.match(await page.locator('#modal-error').innerText(),/王/);
    await tool('wk');await cell('d1').click();await cell('e1').click();
    assert.equal(await cell('d1').locator('img').count(),0);
    await tool('bk');await cell('e8').click();
    await tool('wr');await cell('h1').click();
    await tool('wp');await cell('e4').click();await cell('a8').click();
    await page.locator('[data-use=practice]').click();
    assert.match(await page.locator('#modal-error').innerText(),/不能有兵/);
    await tool('erase');await cell('a8').click();await tool('bp');await cell('d4').click();
    await page.locator('[name=turn]').selectOption('b');
    await page.locator('#position-editor summary').click();
    await page.locator('[name=castle][value=K]').check();await page.locator('[name=ep]').fill('e3');
    await page.locator('[name=title]').fill('摆局回归');
    await page.locator('[data-use=practice]').click();
    const fen='4k3/8/8/8/3pP3/8/8/4K2R b K e3 0 1';
    assert.equal(await page.locator('#chessboard').getAttribute('data-fen'),fen);
    assert.equal(await page.locator('.turn-chip').innerText(),'黑方走');
    await square('d4').click();assert.equal(await page.locator(hints).count(),0);await square('e3').click();
    assert.equal(await square('e4').locator('img').count(),0);
    await square('e1').click();await square('g1').click();
    assert.equal(await square('f1').locator('img').count(),1);
    await act('soloUndo');assert.equal(await square('e1').locator('img').count(),1);
    assert.deepEqual(await page.evaluate(()=>App.state.branch),['d4e3']);
    await page.reload();await page.locator('.solo-page').waitFor();assert.equal(await square('e3').locator('img').count(),1);
    assert.equal(await page.locator(hints).count(),0);
    await act('soloReset');assert.equal(await page.locator('#chessboard').getAttribute('data-fen'),fen);
    const id=await page.evaluate(()=>App.state.current.id);
    await act('soloAnalyze');await page.locator('.review-assessment').waitFor();
    if(native)await page.waitForFunction(fen=>!App.state.busy&&App.state.current.analysis[fen]?.lines?.length,fen,{timeout:120000});
    await act('home');
    await page.locator('[data-open="'+id+'"]').first().click();await page.locator('.solo-page').waitFor();
    assert.equal(await page.locator(hints).count(),0);
    assert.equal(await page.evaluate(()=>App.state.current.branches.some(b=>b.moves[0]==='d4e3')),true);
    await act('home');await act('editPosition');await page.locator('[data-layout=start]').click();
    assert.equal(await page.locator('[data-edit-square] img').count(),32);
    if(native) {
      await page.locator('[data-use=analysis]').click();
      await page.waitForFunction(()=>!App.state.busy&&App.state.current.analysis[Sprout.START]?.lines?.length,null,{timeout:120000});
    } else assert.equal(await page.locator('[data-use=analysis]').isDisabled(),true);
    assert.deepEqual(errors,[]);
    console.log('PASS position setup, rule errors, en passant, castling, blind practice, undo, reload and saved variation'+(native?', native Stockfish from both entries.':'.'));
  } finally {await browser.close();if(disconnect)disconnect();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
