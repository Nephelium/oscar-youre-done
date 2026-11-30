// Shared by the offline page and the two native WebViews.
const PositionEditor = (() => {
  'use strict';
  function open({modal, pieceUrl, pieceNames, canAnalyze, submit}) {
    const board=new Chess('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    let tool='wp';
    const pieceName=(color,type)=>(color==='w'?'白':'黑')+pieceNames[type];
    const icon=(color,type)=>`<img src="${pieceUrl(color,type)}" alt="" draggable="false">`;
    const palette=['w','b'].map(color=>`<div class="setup-palette" role="group" aria-label="${color==='w'?'白棋':'黑棋'}">${['k','q','r','b','n','p'].map(type=>`<button data-tool="${color+type}" aria-label="${pieceName(color,type)}" aria-pressed="${tool===color+type}">${icon(color,type)}</button>`).join('')}</div>`).join('');
    modal('摆局',`<div id="position-editor">
      <p class="modal-copy">选一枚棋子，再点棋格放置。移动王时直接点新位置。</p>
      <div class="setup-board chessboard" role="group" aria-label="摆局棋盘"></div>${palette}
      <div class="setup-tools"><button data-tool="erase" aria-pressed="false">擦除棋子</button><button data-layout="clear">清空棋盘</button><button data-layout="start">标准开局</button></div>
      <div class="setup-fields"><label>局面名称<input name="title" maxlength="100" placeholder="自定义摆局"></label><label>先走方<select name="turn"><option value="w">白方</option><option value="b">黑方</option></select></label></div>
      <details class="position-details"><summary>易位与吃过路兵</summary><fieldset class="setup-rights"><legend>易位权</legend>${[['K','白方短易位'],['Q','白方长易位'],['k','黑方短易位'],['q','黑方长易位']].map(([right,label])=>`<label><input type="checkbox" name="castle" value="${right}"> ${label}</label>`).join('')}</fieldset>
      <label class="setup-ep">吃过路兵目标格<input name="ep" maxlength="2" placeholder="无，例如 e3" autocapitalize="off" spellcheck="false"></label></details>
      <div class="modal-actions"><button class="button primary" data-use="practice">自己练习</button><button class="button" data-use="analysis" ${canAnalyze?'':'disabled'}>AI 分析</button></div>
      ${canAnalyze?'':'<p class="tiny muted">AI 分析可在 App 中使用。</p>'}</div>`);
    const editor=document.querySelector('#position-editor'),grid=editor.querySelector('.setup-board');
    function paint() {
      grid.innerHTML=board.board().flat().map((piece,index)=>{
        const file='abcdefgh'[index%8],rank=8-Math.floor(index/8),square=file+rank;
        return `<button data-edit-square="${square}" class="square ${(index%8+Math.floor(index/8))%2?'dark':''}" aria-label="${square} ${piece?pieceName(piece.color,piece.type):'空格'}">${piece?icon(piece.color,piece.type):''}${index%8===0?`<span class="coord rank">${rank}</span>`:''}${rank===1?`<span class="coord file">${file}</span>`:''}</button>`;
      }).join('');
    }
    paint();
    const error=document.querySelector('#modal-error');
    editor.addEventListener('click',event=>{
      const action=event.target.closest('button');
      if(!action)return;
      error.textContent='';
      if(action.dataset.tool) {
        tool=action.dataset.tool;
        editor.querySelectorAll('[data-tool]').forEach(b=>b.setAttribute('aria-pressed',String(b===action)));
      } else if(action.dataset.editSquare) {
        const square=action.dataset.editSquare;
        if(tool==='erase')board.remove(square);
        else {
          const [color,type]=tool;
          if(type==='k') {
            const king=board.SQUARES.find(s=>{const p=board.get(s);return p?.color===color&&p.type==='k';});
            if(king)board.remove(king);
          }
          board.remove(square);board.put({color,type},square);
        }
        paint();grid.querySelector(`[data-edit-square="${square}"]`).focus({preventScroll:true});
      } else if(action.dataset.layout) {
        const initial=action.dataset.layout==='start';
        if(initial)board.reset();else board.clear();
        editor.querySelector('[name=turn]').value='w';editor.querySelector('[name=ep]').value='';
        editor.querySelectorAll('[name=castle]').forEach(c=>{c.checked=initial;});
        paint();
      } else if(action.dataset.use) {
        try {
          const pieces=board.board().flat().filter(Boolean);
          for(const color of ['w','b']) {
            const army=pieces.filter(p=>p.color===color);
            if(army.length>16||army.filter(p=>p.type==='p').length>8)throw Error('每方最多 16 枚棋子，其中兵最多 8 枚。');
          }
          const turn=editor.querySelector('[name=turn]').value,rights=[...editor.querySelectorAll('[name=castle]:checked')].map(c=>c.value).join('')||'-';
          const ep=editor.querySelector('[name=ep]').value.trim().toLowerCase()||'-';
          const fen=Sprout.checkPosition([board.fen().split(' ')[0],turn,rights,ep,0,1].join(' '));
          submit(fen,editor.querySelector('[name=title]').value.trim()||'自定义摆局',action.dataset.use);
        } catch(e){error.textContent=e.message;}
      }
    });
  }
  return {open};
})();
