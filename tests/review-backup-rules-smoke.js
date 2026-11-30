const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');

async function main() {
  const browser = await chromium.launch({channel:'msedge'});
  const url = pathToFileURL(path.resolve(__dirname,'../review/index.html')).href;
  const page = await browser.newPage({viewport:{width:390,height:844}});
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  const act = name => page.locator(`[data-act="${name}"]`).first().click();
  async function importText(text) {
    await act('import');
    await page.locator('#import-text').fill(text);
    await act('importText');
  }
  try {
    await page.goto(url);
    await page.evaluate(()=>{
      const games=Array.from({length:501},(_,i)=>({id:'r'+i,title:'手记 '+i,moves:[]}));
      games[0].capture={nextId:'r1'}; games[1].capture={previousId:'r0'};
      games[0].branches=[{id:'br',at:0,moves:['e2e4']}];
      localStorage.setItem('sprout.games.v1',JSON.stringify(games));
      localStorage.setItem('sprout.elo.v1',JSON.stringify([{id:'a',elo:800,at:'2026-10-19T12:00'}]));
      localStorage.setItem('sprout.library.v1',JSON.stringify({folders:[],entries:{r0:['favorite']}}));
    });
    await page.reload();
    await page.locator('[data-route="games"]').first().click();
    const download=page.waitForEvent('download');
    await act('backup');
    const text=fs.readFileSync(await (await download).path(),'utf8');
    assert.equal(JSON.parse(text).games.length,501);
    await page.evaluate(()=>localStorage.clear());
    await page.reload();
    // Fail the final collection write, after the metadata writes, then retry in place.
    await page.evaluate(()=>{
      const set=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){
        if(key==='sprout.games.v1') {Storage.prototype.setItem=set;throw Error('测试写入失败');}
        return set.call(this,key,value);
      };
    });
    await importText(text);
    assert.match(await page.locator('#modal-error').innerText(),/测试写入失败/);
    assert.deepEqual(await page.evaluate(()=>['sprout.games.v1','sprout.elo.v1','sprout.library.v1'].map(k=>localStorage.getItem(k))),[null,null,null]);
    const padded=Buffer.concat([Buffer.from(text),Buffer.alloc(12*1024*1024,0x20)]);
    await page.locator('#file-input').setInputFiles({name:'501.json',mimeType:'application/json',buffer:padded});
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('sprout.games.v1')||'[]').length===501);
    const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('sprout.games.v1')));
    assert.equal(saved.length,501);
    assert.equal(saved.find(x=>x.id==='r0').capture.nextId,'r1');
    assert.equal(saved.find(x=>x.id==='r1').capture.previousId,'r0');
    assert.deepEqual(saved.find(x=>x.id==='r0').branches[0].moves,['e2e4']);
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('sprout.library.v1')).entries.r0),['favorite']);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('sprout.elo.v1'))[0].elo),800);

    const cycle=['g1f3','g8f6','f3g1','f6g8'];
    await act('home');
    await page.evaluate(()=>{
      localStorage.setItem('sprout.settings.v1',JSON.stringify({animation:false,autoAnalysis:false,appearance:'light'}));
    });
    await page.reload();
    await importText(JSON.stringify({id:'rules',source:'PGN',moves:[...cycle,...cycle],result:'1-0'}));
    await act('last');
    assert.match(await page.locator('.turn-chip').innerText(),/白方胜/);
    const cell=s=>page.locator(`[data-square="${s}"]`);
    await cell('e2').focus(); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.square),'e2');
    await page.evaluate(()=>App.resume());
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.square),'e2');
    await cell('e4').focus(); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.square),'e4');
    assert.equal(await page.evaluate(()=>App.state.branchActive),true);
    for(const [width,appearance] of [[320,'light'],[390,'dark'],[844,'light']]) {
      await page.setViewportSize({width,height:width===844?390:844});
      await page.evaluate(appearance=>{
        const settings=JSON.parse(localStorage.getItem('sprout.settings.v1'));
        localStorage.setItem('sprout.settings.v1',JSON.stringify({...settings,appearance}));
      },appearance);
      await page.reload();
      const style=await page.locator('.coord').first().evaluate(e=>{
        const s=getComputedStyle(e);
        return {size:parseFloat(s.fontSize),fg:s.color,bg:s.backgroundColor};
      });
      assert.ok(style.size>=10 && style.size<=12);
      assert.equal(style.fg,appearance==='dark'?'rgb(242, 243, 235)':'rgb(41, 54, 64)');
      assert.notEqual(style.bg,'rgba(0, 0, 0, 0)');
      const board=await page.locator('#chessboard').boundingBox();
      assert.ok(board.x>=0 && board.x+board.width<=width+1);
    }
    await act('home');
    await page.locator('[data-route="home"]').first().click();
    await act('demo');
    await act('next');
    assert.match(await page.locator('.review-copy').innerText(),/^e4 兵控制 d5 和 f5，为 f1 象打开斜线。$/);
    await page.getByRole('button',{name:'查看引擎续着'}).click();
    assert.match(await page.locator('#modal-content').innerText(),/引擎续着：e5 Nf3 Nc6。/);
    assert.doesNotMatch(await page.locator('#modal-content').innerText(),/e4 兵控制|白方兵从|百分点/);
    await act('close');
    const order=()=>page.locator('[data-review-card]').evaluateAll(nodes=>nodes.map(n=>n.dataset.reviewCard));
    const defaultOrder=['assessment','candidates','curve'];
    assert.deepEqual(await order(),defaultOrder);
    const tabs=()=>page.locator('.review-tabs [data-tab]').evaluateAll(nodes=>nodes.map(n=>n.dataset.tab));
    await act('orderCards');
    const up=page.getByRole('button',{name:'上移局面起伏',exact:true});
    assert.equal(await page.getByRole('button',{name:'下移局面起伏',exact:true}).isDisabled(),true);
    await up.focus();await page.keyboard.press('Enter');await page.keyboard.press('Enter');
    assert.equal(await up.isDisabled(),true);
    assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'下移局面起伏');
    await act('saveCardOrder');
    assert.deepEqual(await order(),['curve','assessment','candidates']);
    assert.deepEqual(await tabs(),['analysis','moves','branches']);
    assert.equal(await page.locator('.ply-counter').innerText(),'1 / 35');
    await page.locator('#curve-scrub').focus();await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('.ply-counter').innerText(),'2 / 35');
    await act('orderCards');await act('defaultCardOrder');await act('close');
    assert.deepEqual(await order(),['curve','assessment','candidates']);
    await page.reload();await act('demo');
    assert.deepEqual(await order(),['curve','assessment','candidates']);
    await page.locator('.review-tabs [data-tab=moves]').click();
    assert.equal(await page.locator('[data-act=orderCards]').count(),0);
    await page.locator('.review-tabs [data-tab=analysis]').click();
    await act('orderCards');await act('defaultCardOrder');await act('saveCardOrder');
    assert.deepEqual(await order(),defaultOrder);
    await page.evaluate(()=>{
      const settings=JSON.parse(localStorage.getItem('sprout.settings.v1'));
      settings.reviewCardOrder=['curve','unknown','curve'];
      localStorage.setItem('sprout.settings.v1',JSON.stringify(settings));
    });
    await page.reload();await act('demo');
    assert.deepEqual(await order(),['curve','assessment','candidates']);
    assert.deepEqual(errors,[]);
    console.log('PASS: backup restore, quota rollback/retry, links, result, keyboard, coordinates, book copy and persistent module order.');
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
