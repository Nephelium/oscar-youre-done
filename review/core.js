(function (root, factory) {
  const api = factory(typeof module === 'object' ? require('../vendor/chess.min.js').Chess : root.Chess,
    typeof module === 'object' ? require('./demo-analysis.js') : root.OscarDemo);
  if (typeof module === 'object') module.exports = api; else root.Sprout = api;
})(typeof window !== 'undefined' ? window : globalThis, function (Chess, demoData) {
  'use strict';
  const START = new Chess().fen();
  // Lichess chess-openings, C53 Classical Variation (CC0), pinned in demo-analysis.md.
  const OPENING = [
    {move:'e2e4',note:'e4 兵控制 d5 和 f5，为 f1 象打开斜线。'},
    {move:'e7e5',note:'黑兵占住 e5，控制 d4，并为 f8 象打开斜线。'},
    {move:'g1f3',note:'白马攻击 e5 兵，同时控制 d4。'},
    {move:'b8c6',note:'c6 马护住 e5 兵，白马若吃兵，黑马可以回吃。'},
    {move:'f1c4',note:'白象瞄准 f7 兵，白方王翼的易位通道也已腾空。'},
    {move:'f8c5',note:'黑象沿 c5–f2 斜线瞄准 f2 兵，途中控制 d4。'},
    {move:'c2c3',note:'c3 兵支援 d4，准备让 d 兵推进攻击 c5 象。'}
  ];
  const id = () => 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  const uci = m => m.from + m.to + (m.promotion || '');
  // Backups and imports share one byte limit on every platform (audit M1).
  const BACKUP_LIMIT = 32 * 1024 * 1024, RECORD_LIMIT = 12 * 1024 * 1024, ANALYSIS_LIMIT = 7000, REVISION_LIMIT = 50;
  const utf8Length = text => new TextEncoder().encode(String(text)).length;
  function move(game, input) {
    if (typeof input !== 'string' || input.length > 24) return null;
    const m = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(input)
      ? game.move({from: input.slice(0, 2), to: input.slice(2, 4), promotion: input[4] || 'q'})
      : game.move(input, {sloppy: true});
    // chess.js 0.12 lets the side to move capture a king in an illegal position.
    if (m && m.captured === 'k') { game.undo(); return null; }
    return m;
  }
  // ---- Position legality (audit H2/L1). chess.js only checks FEN syntax. ----
  const sideName = c => c === 'w' ? '白方' : '黑方';
  function expandPlacement(placement) {
    return String(placement).split('/').map(rank => rank.replace(/[1-8]/g, n => '.'.repeat(Number(n))));
  }
  function inCheck(placement, turn) {
    const fen = placement + ' ' + turn + ' - - 0 1', g = new Chess();
    return g.validate_fen(fen).valid && g.load(fen) && g.in_check();
  }
  function castlingProblem(rows, castling) {
    if (castling === '-') return null;
    const at = (square) => rows[8 - Number(square[1])][square.charCodeAt(0) - 97];
    const need = {K: ['e1', 'K', 'h1', 'R'], Q: ['e1', 'K', 'a1', 'R'], k: ['e8', 'k', 'h8', 'r'], q: ['e8', 'k', 'a8', 'r']};
    for (const right of castling) {
      const n = need[right];
      if (!n || at(n[0]) !== n[1] || at(n[2]) !== n[3]) return right;
    }
    return null;
  }
  function enPassantValid(rows, turn, ep) {
    if (ep === '-') return true;
    const file = ep.charCodeAt(0) - 97, rank = Number(ep[1]);
    if (turn === 'w' ? rank !== 6 : rank !== 3) return false;
    const pawnRank = turn === 'w' ? 5 : 4, fromRank = turn === 'w' ? 7 : 2, pawn = turn === 'w' ? 'p' : 'P';
    return rows[8 - pawnRank][file] === pawn && rows[8 - rank][file] === '.' && rows[8 - fromRank][file] === '.';
  }
  // Problems that make an engine or the rule libraries undefined.
  function engineProblem(fen) {
    const fields = String(fen || '').trim().split(/\s+/), g = new Chess();
    if (fields.length !== 6 || !g.validate_fen(fields.join(' ')).valid) return '局面格式不正确。';
    const rows = expandPlacement(fields[0]), flat = rows.join('');
    if ((flat.match(/K/g) || []).length !== 1 || (flat.match(/k/g) || []).length !== 1) return '局面需要白王和黑王各一枚。';
    if (/[pP]/.test(rows[0] + rows[7])) return '第 1 横排和第 8 横排不能有兵。';
    const other = fields[1] === 'w' ? 'b' : 'w';
    if (inCheck(fields[0], other)) return '轮到' + sideName(fields[1]) + '走，但' + sideName(other) + '的王正被将军。请改为' + sideName(other) + '先走，或核对棋子。';
    if (castlingProblem(rows, fields[2])) return '易位权与王、车的位置不符。';
    return null;
  }
  function positionProblem(fen) {
    const problem = engineProblem(fen);
    if (problem) return problem;
    const fields = String(fen).trim().split(/\s+/);
    if (!enPassantValid(expandPlacement(fields[0]), fields[1], fields[3])) return '吃过路兵格与棋子位置不符。';
    return null;
  }
  function checkPosition(fen) { const problem = positionProblem(fen); if (problem) throw Error(problem); return fen; }
  // Drop rights that the pieces contradict. Used for legacy records only.
  function sanitizeRights(fen) {
    const fields = String(fen).trim().split(/\s+/);
    if (fields.length !== 6) return fen;
    const rows = expandPlacement(fields[0]);
    if (rows.length !== 8 || rows.some(r => r.length !== 8)) return fen;
    let castling = fields[2] === '-' ? '' : fields[2];
    for (let bad = castlingProblem(rows, castling || '-'); bad; bad = castlingProblem(rows, castling || '-')) castling = castling.replace(bad, '');
    fields[2] = castling || '-';
    if (!enPassantValid(rows, fields[1], fields[3])) fields[3] = '-';
    return fields.join(' ');
  }
  // The side in check must be the side to move. Returns null when undecidable.
  function inferTurn(placement) {
    placement = String(placement).split(/\s+/)[0];
    const white = inCheck(placement, 'w'), black = inCheck(placement, 'b');
    return white && !black ? 'w' : black && !white ? 'b' : null;
  }
  // ---- Shared replay cache (audit H1). Rows are frozen and copied by callers. ----
  const REPLAY_LIMIT = 400, replays = new Map();
  function repetitionKey(game, fen) {
    const [pieces, side, rights, ep] = fen.split(' ');
    // An en-passant target distinguishes positions only if a legal capture exists.
    if (ep !== '-') {
      const rank = side === 'w' ? '5' : '4';
      for (const offset of [-1, 1]) {
        const file = ep.charCodeAt(0) + offset;
        if (file < 97 || file > 104) continue;
        const square = String.fromCharCode(file) + rank, pawn = game.get(square);
        if (pawn?.type === 'p' && pawn.color === side &&
            game.moves({square, verbose:true}).some(m => m.to === ep && m.flags.includes('e'))) {
          return [pieces, side, rights, ep].join(' ');
        }
      }
    }
    return [pieces, side, rights, '-'].join(' ');
  }
  function replay(initialFen, inputs) {
    const key = initialFen + '|' + inputs.join(' ');
    const hit = replays.get(key);
    if (hit) { replays.delete(key); replays.set(key, hit); return hit; }
    const g = new Chess(initialFen), rows = [Object.freeze({ply: 0, fen: g.fen(), repetitions:1})], ucis = [];
    const counts = new Map([[repetitionKey(g,rows[0].fen),1]]);
    inputs.forEach((input, i) => {
      const moveNumber = Number(rows[i].fen.split(' ')[5]), m = move(g, input);
      if (!m) { const error = Error('第 ' + (i + 1) + ' 步无法合法重放。'); error.ply = i + 1; throw error; }
      ucis.push(uci(m));
      const fen = g.fen(), key = repetitionKey(g,fen), repetitions = (counts.get(key) || 0) + 1;
      counts.set(key,repetitions);
      rows.push(Object.freeze({ply: i+1, moveNumber, move: input, san: m.san, color: m.color, piece:m.piece, from:m.from, to:m.to, promotion:m.promotion, captured:m.captured, flags:m.flags, check:g.in_check(), mate:g.in_checkmate(), fen, repetitions}));
    });
    const result = {rows, ucis, terminal: terminalResult(g,rows.at(-1).repetitions)};
    replays.set(key, result);
    if (replays.size > REPLAY_LIMIT) replays.delete(replays.keys().next().value);
    return result;
  }
  function position(record, ply = record.moves.length, branch = []) {
    const game = new Chess(record.initialFen || START);
    for (const m of record.moves.slice(0, ply).concat(branch)) if (!move(game, m)) throw Error('棋谱含无法重放的走法，请先校对。');
    return game;
  }
  function validate(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.moves) || raw.moves.length > 6000) throw Error('对局格式不正确。');
    let initialFen = raw.initialFen || START;
    const check = new Chess();
    if (!check.validate_fen(initialFen).valid) throw Error('起始 FEN 无效。');
    const game = new Chess(initialFen);
    for (const side of ['w','b']) if (game.board().flat().filter(p=>p?.color===side&&p.type==='k').length!==1) throw Error('局面需要白王和黑王各一枚。');
    // Legacy rights that contradict the pieces make engines undefined. Remove
    // them unless the stored mainline itself depends on the old value.
    let replayed;
    const cleaned = sanitizeRights(initialFen);
    try { replayed = replay(cleaned, raw.moves); initialFen = cleaned; }
    catch (error) {
      if (cleaned === initialFen) throw Error(error.message || '棋谱无法重放。');
      replayed = replay(initialFen, raw.moves);
    }
    const moves = replayed.ucis.slice();
    const record = {
      schema: 1, id: /^[a-zA-Z0-9_-]{1,80}$/.test(raw.id || '') ? raw.id : id(),
      title: String(raw.title || '新的对局').slice(0, 100), source: String(raw.source || '手动录入').slice(0, 50),
      createdAt: Number(raw.createdAt) || Date.now(), updatedAt: Number(raw.updatedAt) || Number(raw.createdAt) || Date.now(), initialFen, moves,
      result: ['1-0', '0-1', '1/2-1/2', '*'].includes(raw.result) ? raw.result : '*',
      side: raw.side === 'b' ? 'b' : 'w', analysis: {}, branches: [], issues: [],
      notebook: ['game','practice'].includes(raw.notebook)?raw.notebook:(raw.capture?.mode==='position'||initialFen!==START?'practice':'game'),
      capture: raw.capture && typeof raw.capture === 'object' ? raw.capture : null
    };
    (Array.isArray(raw.branches) ? raw.branches : []).slice(0, 200).forEach(b => {
      if (!b || typeof b !== 'object' || !Number.isInteger(b.at) || b.at < 0 || b.at > moves.length || !Array.isArray(b.moves) || !b.moves.length || b.moves.length > 600) return;
      try { replay(initialFen, moves.slice(0, b.at).concat(b.moves)); record.branches.push({id: String(b.id || id()), at: b.at, name: String(b.name || '新的变化').slice(0,80), moves: b.moves.slice()}); } catch (_) { /* Invalid optional variation is not a valid mainline. */ }
    });
    compactBranches(record);
    if (raw.analysis && typeof raw.analysis === 'object') {
      let entries = Object.entries(raw.analysis);
      if (entries.length > ANALYSIS_LIMIT) {
        // Keep positions that are still on the board first, then the newest entries (audit L11).
        const used = new Set(replayed.rows.map(r => r.fen));
        record.branches.forEach(b => { try { replay(initialFen, moves.slice(0, b.at).concat(b.moves)).rows.forEach(r => used.add(r.fen)); } catch (_) { /* validated above */ } });
        entries = entries.filter(([fen]) => used.has(fen)).concat(entries.filter(([fen]) => !used.has(fen)).reverse());
      }
      entries.slice(0, ANALYSIS_LIMIT).forEach(([fen, value]) => {
        if (check.validate_fen(fen).valid && value && Array.isArray(value.lines)) {
          record.analysis[fen] = {engine: String(value.engine || 'Stockfish').slice(0,80), budget: Number(value.budget) || 0,
            lines: value.lines.filter(l => l && typeof l === 'object').slice(0, 3).map(l => ({cp: Number.isFinite(l.cp) ? l.cp : null, mate: Number.isFinite(l.mate) ? l.mate : null,
              depth: Math.max(0, Number(l.depth) || 0), terminal: !!l.terminal, ...(validWdl(l.wdl)?{wdl:l.wdl.slice()}:{}),
              pv: Array.isArray(l.pv) ? l.pv.filter(x => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(x)).slice(0, 80) : []}))};
        }
      });
    }
    record.issues = (Array.isArray(raw.issues) ? raw.issues : []).slice(0, 500).filter(x => x && typeof x === 'object').map(x => ({...x, message: String(x.message || '请核对这段棋谱').slice(0,300)}));
    record.revisions = (Array.isArray(raw.revisions) ? raw.revisions : []).slice(-REVISION_LIMIT);
    record.undoEvents = Array.isArray(raw.undoEvents) ? raw.undoEvents : [];
    const terminal = replayed.terminal;
    if (!terminal) {
      for (const issue of record.issues) {
        if (isTailWarning(issue) && issue.resolution === 'terminal-mainline') {
          issue.resolved = false;
          delete issue.resolution;
        }
      }
    } else {
      record.result = terminal;
      // Legacy end-of-capture warnings have no target placement. Keep the issue
      // and its evidence, but a legal terminal mainline settles this tail warning.
      if (moves.length) record.issues.forEach(issue => {
        if (!issue.resolved && isTailWarning(issue) && Number.isInteger(issue.at) && issue.at >= 0 && issue.at <= moves.length)
          Object.assign(issue, {resolved:true, resolution:'terminal-mainline'});
      });
    }
    return record;
  }
  function terminalResult(game, repetitions) {
    if (game.in_checkmate()) return game.turn() === 'w' ? '0-1' : '1-0';
    const halfmoves = Number(game.fen().split(' ')[4]);
    if (game.in_stalemate() || game.insufficient_material() || halfmoves >= 150) return '1/2-1/2';
    if (repetitions === undefined && halfmoves >= 16) {
      const moves = game.history({verbose:true}).map(uci);
      if (moves.length >= 16) repetitions = replay(game.header().FEN || START,moves).rows.at(-1).repetitions;
    }
    return repetitions >= 5 ? '1/2-1/2' : null;
  }
  function isTailWarning(issue) {
    return !issue.placement && !issue.continuationId && (issue.kind==='unconfirmed-tail' ||
      issue.message==='结束前的画面未能确认，请核对最后几步是否完整');
  }
  function issueAnchor(record, issue) {
    return Math.min(record.moves.length, Math.max(0, Number.isInteger(issue?.at)?issue.at:0));
  }
  function archiveCorrection(record) {
    return (record.revisions||[]).concat({at:Date.now(),moves:record.moves.slice(),result:record.result,
      issues:record.issues.map(x=>({...x})),branches:record.branches.map(b=>({...b,moves:b.moves.slice()}))}).slice(-REVISION_LIMIT);
  }
  function confirmIssue(record, index) {
    if (!Number.isInteger(index) || !record.issues[index] || record.issues[index].resolved) throw Error('这处提示已更新，请重新打开校对。');
    const next=validate(record);next.revisions=archiveCorrection(record);
    Object.assign(next.issues[index],{resolved:true,resolution:'user-confirmed',resolvedAt:Date.now()});
    return next;
  }
  function correctRecord(record, at, moves, index) {
    if (!Number.isInteger(index) || !record.issues[index] || record.issues[index].resolved ||
        at!==issueAnchor(record,record.issues[index])) throw Error('校对起点已更新，请重新打开这处提示。');
    if (!Array.isArray(moves) || !moves.length) throw Error('先补走缺失走法，或返回提示确认现有棋谱完整。');
    const next=validate({...record,moves:record.moves.slice(0,at).concat(moves),result:'*'});
    next.revisions=archiveCorrection(record);
    // Variations anchored after an edited move may still be legal in a different
    // position. Archive them instead of silently reattaching them to a new board.
    next.branches=next.branches.filter(b=>record.moves.slice(0,b.at).join(' ')===next.moves.slice(0,b.at).join(' '));
    Object.assign(next.issues[index],{resolved:true,resolution:'user-corrected',resolvedAt:Date.now()});
    const rows=timeline(next);
    next.issues.forEach((issue,i)=>{
      if (i!==index && !issue.resolved && issue.placement && !issue.continuationId &&
          Number.isInteger(issue.at) && issue.at>=at && issue.at<=next.moves.length &&
          rows.slice(issue.at).some(r=>r.fen.split(' ')[0]===issue.placement))
        Object.assign(issue,{resolved:true,resolution:'matched-correction',resolvedAt:Date.now()});
    });
    return next;
  }
  function create(title = '新的对局') { return validate({title, moves: []}); }
  function importText(text) {
    text = String(text).trim();
    if (!text || utf8Length(text) > BACKUP_LIMIT) throw Error('请选择小于 32 MB 的棋谱或备份。');
    if (text[0] === '{' || text[0] === '[' && !/^\[\w+\s+"/.test(text)) {
      let data; try { data = JSON.parse(text); } catch (_) { throw Error('JSON 内容不完整。'); }
      const records = data.games || (Array.isArray(data) ? data : [data]);
      const backup = data.schema === 1 && Array.isArray(data.games);
      if (!Array.isArray(records) || (!backup && records.length > 500)) throw Error('一次最多导入 500 局。');
      return records.map(validate);
    }
    const g = new Chess();
    if (g.validate_fen(text).valid) return [validate({title: '导入的局面', source: 'FEN', initialFen: checkPosition(text), moves: []})];
    if (!g.load_pgn(text, {sloppy: true})) throw Error('PGN 无法解析，请检查走法或改用 FEN。');
    const h = g.header();
    return [validate({title: h.Event || '导入的棋谱', source: 'PGN', initialFen: h.FEN || START,
      result: h.Result || '*', notebook:h.Notebook, moves: g.history({verbose: true}).map(uci)})];
  }
  function prepareImport(records, existingIds = []) {
    const occupied=new Set(existingIds), ids=new Map();
    for(const record of records){
      if(ids.has(record.id))throw Error('备份中有重复的手记编号，请分别导入对应备份。');
      let next=record.id;
      while(occupied.has(next)||next==='oscar-demo-v1')next=id();
      ids.set(record.id,next);occupied.add(next);
    }
    const linked=value=>ids.get(value)||value;
    return {ids,records:records.map(record=>({...record,id:ids.get(record.id),
      capture:record.capture?{...record.capture,
        ...(record.capture.previousId?{previousId:linked(record.capture.previousId)}:{}),
        ...(record.capture.nextId?{nextId:linked(record.capture.nextId)}:{})}:null,
      issues:record.issues.map(issue=>({...issue,...(issue.continuationId?{continuationId:linked(issue.continuationId)}:{})}))}))};
  }
  function toPgn(record) {
    const g = position(record);
    const date=new Date(record.createdAt), localDate=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('.');
    g.header('Event', record.title.replace(/["\r\n\\]/g, ' '), 'Date', localDate,
      'White', record.side === 'w' ? 'You' : 'Opponent', 'Black', record.side === 'b' ? 'You' : 'Opponent', 'Result', record.result);
    if (record.initialFen !== START) g.header('SetUp', '1', 'FEN', record.initialFen);
    g.header('Notebook',record.notebook==='practice'?'practice':'game');
    const incomplete = record.issues.some(x => !x.resolved) || !!record.capture?.previousId;
    if (incomplete) g.header('Annotator', 'Chess Sprout: capture requires correction');
    return g.pgn({max_width: 80}) + (incomplete ? '\n{ Capture has unresolved positions; this is the confirmed segment. }' : '');
  }
  function toSan(record) {
    const g = position(record);
    g.header('Result', record.result);
    return g.pgn({max_width:80}).replace(/^\[[^\r\n]*\]\r?\n/gm, '').trim();
  }
  function lineSan(fen, moves, limit = 8) {
    const g = new Chess(fen), out = [];
    for (const input of (moves || []).slice(0, limit)) { const m = move(g, input); if (!m) break; out.push(m.san); }
    return out;
  }
  function numeric(evaluation) {
    const l = evaluation?.lines?.[0];
    if (!l) return null;
    if (l.terminal && l.mate === 0) return l.cp;
    if (Number.isFinite(l.mate)) return l.mate > 0 ? 100000 - Math.min(1000, Math.abs(l.mate)) : -100000 + Math.min(1000, Math.abs(l.mate));
    return Number.isFinite(l.cp) ? l.cp : null;
  }
  function viewNumeric(evaluation, side = 'w') {
    const value = numeric(evaluation);
    return value === null ? null : value * (side === 'b' ? -1 : 1);
  }
  function validWdl(wdl) {
    return Array.isArray(wdl)&&wdl.length===3&&wdl.every(n=>Number.isInteger(n)&&n>=0&&n<=1000)&&wdl.reduce((a,b)=>a+b,0)===1000;
  }
  function probabilities(evaluation, side = 'w') {
    const wdl=evaluation?.lines?.[0]?.wdl;
    if(!validWdl(wdl))return null;
    const [win,draw,loss]=side==='b'?wdl.slice().reverse():wdl;
    return {win:win/10,draw:draw/10,loss:loss/10};
  }
  function displayScore(evaluation, side = 'w') {
    const l = evaluation?.lines?.[0];
    if (!l) return '—';
    if (l.terminal && l.mate === 0) return '将死';
    if (Number.isFinite(l.mate)) return (l.mate * (side === 'b' ? -1 : 1) < 0 ? '−' : '') + 'M' + Math.abs(l.mate);
    const value = viewNumeric(evaluation, side);
    if(value===null)return '—';
    const rounded=Number((value/100).toFixed(1));
    return (rounded>0?'+':'')+rounded.toFixed(1);
  }
  function assess(before, after, side, played) {
    if (before?.engine && after?.engine && before.engine !== after.engine) return null;
    const a = numeric(before), b = numeric(after);
    if (a === null || b === null) return null;
    const loss = Math.max(0, (a - b) * (side === 'w' ? 1 : -1));
    const best = before.lines[0].pv?.[0] === played;
    const label = best ? '最佳走法' : loss < 30 ? '好棋' : loss < 90 ? '稳健' : loss < 180 ? '不够准确' : loss < 350 ? '失误' : '严重失误';
    const tone = best || loss < 90 ? 'good' : loss < 180 ? 'soft' : 'bad';
    return {loss, label, tone, best};
  }
  // Replay is cached by initialFen + moves; evaluations and reviews are attached
  // per call because analysis objects change in place.
  function timeline(record) {
    let base;
    try { base = replay(record.initialFen || START, record.moves); } catch (_) { throw Error('棋谱无法重放。'); }
    const analysis = record.analysis || {};
    let book = (record.initialFen || START) === START;
    return base.rows.map((r, i) => {
      if (!i) return {...r, evaluation: analysis[r.fen]};
      book = book && OPENING[i-1]?.move === base.ucis[i-1];
      const review = assess(analysis[base.rows[i-1].fen], analysis[r.fen], r.color, r.move);
      if(book && review && review.loss < 90)Object.assign(review,{book:true,label:'理论走法',tone:'book'});
      return {...r, evaluation: analysis[r.fen], review};
    });
  }
  function moveSymbol(review) {return !review?'':review.book?'▤':review.best?'★':review.loss>=350?'??':review.loss>=180?'?':review.loss>=90?'?!':review.loss<30?'!':'✓';}
  function summary(record, side = record.side, cachedRows = null) {
    const rows = (cachedRows || timeline(record)).slice(1), own = rows.filter(r => r.color === side), ready = own.filter(r => r.review);
    return {plies: rows.length, analyzed: ready.length, total: own.length,
      score: ready.length ? Math.round(100 * Math.exp(-ready.reduce((n,r) => n + Math.min(2000,r.review.loss), 0) / ready.length / 250)) : null,
      mistakes: ready.filter(r => r.review.loss >= 180).length};
  }
  function moveFacts(row,next) {
    if(!row?.move)return [];
    const names={p:'兵',n:'马',b:'象',r:'车',q:'后',k:'王'}, facts=[];
    if(row.mate)facts.push('这一步完成了将杀。');
    else if(row.check)facts.push('这一步形成将军，对方必须先解除将军。');
    if(row.flags?.includes('k')||row.flags?.includes('q'))facts.push('这一步完成王车易位。');
    if(row.captured)facts.push('这一步吃掉了对手的'+names[row.captured]+'。');
    if(next?.captured)facts.push('实战下一手，'+(next.color==='w'?'白方':'黑方')+'的'+names[next.piece]+'吃掉了'+(row.color==='w'?'白方':'黑方')+'的'+names[next.captured]+'。');
    return facts;
  }
  function variationRows(record, at, moves) {
    return timeline({...record,moves:record.moves.slice(0,at).concat(moves)}).map(r=>({...r,variation:r.ply>at}));
  }
  function evaluationChange(before, after, side='w') {
    if(!before || !after || (before.engine&&after.engine&&before.engine!==after.engine))return null;
    const a=before.lines?.[0],b=after.lines?.[0],sign=side==='b'?-1:1;
    const cp=a&&b&&!Number.isFinite(a.mate)&&!Number.isFinite(b.mate)&&Number.isFinite(a.cp)&&Number.isFinite(b.cp)?(b.cp-a.cp)*sign:null;
    const pa=probabilities(before,side),pb=probabilities(after,side);
    const win=pa&&pb?pb.win-pa.win:null;
    return {cp,win,mateChanged:!!a&&!!b&&((Number.isFinite(a.mate)!==Number.isFinite(b.mate))||(Number.isFinite(a.mate)&&Number.isFinite(b.mate)&&Math.sign(a.mate)!==Math.sign(b.mate)))};
  }
  function keyMoment(before,row) {
    if(!before)return null;
    const delta=evaluationChange(before.evaluation,row.evaluation);
    if(!delta || !(Math.abs(delta.cp??0)>=150 || Math.abs(delta.win??0)>=15 || delta.mateChanged || row.mate))return null;
    return {ply:row.ply,san:row.san,...delta,reason:row.mate?'将杀':delta.mateChanged?'将杀转折':Math.abs(delta.win??0)>=15?'胜率转折':'兵值转折'};
  }
  function keyMoments(rows) {
    const result=[];
    for(let i=1;i<rows.length;i++){
      const moment=keyMoment(rows[i-1],rows[i]);
      if(moment)result.push(moment);
    }
    return result;
  }
  const PIECES={p:'兵',n:'马',b:'象',r:'车',q:'后',k:'王'},VALUES={p:1,n:3,b:3,r:5,q:9,k:0};
  function describeMove(m) {
    if(m.flags?.includes('k'))return sideName(m.color)+'短易位，王与车同时调位';
    if(m.flags?.includes('q'))return sideName(m.color)+'长易位，王与车同时调位';
    return sideName(m.color)+PIECES[m.piece]+'从 '+m.from+' 到 '+m.to+
      (m.captured?'，吃掉'+(m.flags?.includes('e')?'途经兵':PIECES[m.captured]):'')+
      (m.promotion?'，升变为'+PIECES[m.promotion]:'');
  }
  function explainMove(rows,index,side='w') {
    const row=rows[index],before=rows[index-1],paragraphs=[];
    if(!row)return {paragraphs:[],delta:null,key:null};
    const delta=before?evaluationChange(before.evaluation,row.evaluation,side):null;
    if(row.review?.book) {
      paragraphs.push(OPENING[row.ply-1].note);
      const pv=lineSan(row.fen,row.evaluation?.lines?.[0]?.pv,3);
      if(pv.length)paragraphs.push('引擎续着：'+pv.join(' ')+'。');
      return {paragraphs,delta,key:keyMoment(before,row)};
    }
    const game=new Chess(row.fen);
    if(row.move) {
      paragraphs.push(describeMove(row)+'。'+(row.mate?'这一手完成将杀。':row.check?'同时形成将军，对手须先解将。':''));
      if(row.review)paragraphs.push(row.review.label+'。'+(row.review.best?'这是当前搜索的首选走法。':row.review.loss<90?'与引擎首选的评价差距较小。':''));
    }else paragraphs.push('这是'+(row.variation?'变化':'记录')+'的起始局面，轮到'+sideName(game.turn())+'走。');
    if(delta) {
      const parts=[];
      if(delta.cp!==null)parts.push(sideName(side)+'兵值 '+displayScore(before.evaluation,side)+' → '+displayScore(row.evaluation,side)+'，'+(delta.cp>=0?'增加':'减少')+' '+(Math.abs(delta.cp)/100).toFixed(2)+' 兵');
      if(delta.win!==null)parts.push('胜率 '+probabilities(before.evaluation,side).win.toFixed(1)+'% → '+probabilities(row.evaluation,side).win.toFixed(1)+'%，'+(delta.win>=0?'上升':'下降')+' '+Math.abs(delta.win).toFixed(1)+' 个百分点');
      if(parts.length)paragraphs.push(parts.join('；')+'。');
      if(delta.mateChanged)paragraphs.push('引擎的将杀判断发生变化：'+sideName(side)+'视角 '+displayScore(before.evaluation,side)+' → '+displayScore(row.evaluation,side)+'。');
    }else if(row.move&&!row.review)paragraphs.push('补齐走子前后的同版本分析后，会显示评级、兵值与胜率变化。');
    if(delta?.cp!==null&&delta?.cp!==undefined&&row.review&&!row.review.best){const loss=evaluationChange(before.evaluation,row.evaluation,row.color)?.cp;if(loss<0)paragraphs.push('这一步使'+sideName(row.color)+'的局面评价损失 '+(-loss/100).toFixed(2)+' 兵。');}
    if(row.review && before && !row.review.best) {
      const pv=before.evaluation?.lines?.[0]?.pv||[],best=lineSan(before.fen,pv,3);
      if(best.length)paragraphs.push('当时优先考虑 '+best[0]+'，推荐线为 '+best.join(' → ')+'。');
    }
    if(game.in_checkmate())paragraphs.push(sideName(game.turn())+'王已无合法解法，对局结束。');
    else if(terminalResult(game,row.repetitions))paragraphs.push(game.in_stalemate()?'当前无合法走法且未被将军，形成逼和。':'当前局面已达到自动和棋条件。');
    else if(row.repetitions>=3 || Number(row.fen.split(' ')[4])>=100)paragraphs.push('行棋方可以申请和棋，也可以继续走子。');
    else {
      const captures=game.moves({verbose:true}).filter(m=>m.captured&&m.captured!=='k').sort((a,b)=>VALUES[b.captured]-VALUES[a.captured]);
      const seen=new Set(),danger=[];
      for(const m of captures) {if(seen.has(m.to))continue;seen.add(m.to);danger.push(sideName(m.color)+PIECES[m.piece]+'可从 '+m.from+' 吃 '+m.to+' 的'+PIECES[m.captured]);if(danger.length===2)break;}
      if(danger.length)paragraphs.push('当前可合法吃子：'+danger.join('，')+'。能吃到不等于值得吃，还要看接下来的交换。');
      const pv=row.evaluation?.lines?.[0]?.pv||[],g=new Chess(row.fen),continuation=[];
      for(const input of pv.slice(0,3)){const m=move(g,input);if(!m)break;continuation.push(m.san+'（'+describeMove(m)+'）');if(g.in_checkmate())break;}
      if(continuation.length)paragraphs.push('引擎预计的应对：'+continuation.join(' → ')+'。');
    }
    if(rows[index+1]?.captured)paragraphs.push('这条棋谱下一步：'+describeMove(rows[index+1])+'。');
    const key=keyMoment(before,row);
    if(key){const changes=[];if(delta?.cp!==null&&delta?.cp!==undefined)changes.push(sideName(side)+'评价'+(delta.cp>=0?'上升':'下降')+(Math.abs(delta.cp)/100).toFixed(2)+'兵');if(delta?.win!==null&&delta?.win!==undefined)changes.push('获胜概率'+(delta.win>=0?'上升':'下降')+Math.abs(delta.win).toFixed(1)+'个百分点');paragraphs.unshift('关键节点 · '+key.reason+'。'+(changes.length?changes.join('，')+'。':'')+(row.captured?'这一步涉及吃'+PIECES[row.captured]+'，结合后续应手看交换结果。':row.mate?'对方已无法解除将军。':row.check?'这步带将军，先看对方有哪些合法解将。':'建议对照推荐线，检查这一手留下的机会。'));}
    return {paragraphs,delta,key};
  }
  function shouldStoreBranch(record, at, moves) {
    if (!moves.length) return false;
    let shared = 0;
    for (const b of record.branches) {
      if (b.at !== at) continue;
      let n = 0;
      while (n < Math.min(b.moves.length, moves.length) && b.moves[n] === moves[n]) n++;
      // An unchanged route or its extension updates the existing saved line.
      if (n === Math.min(b.moves.length, moves.length)) return true;
      shared = Math.max(shared, n);
    }
    return moves.length - shared >= 3;
  }
  function addBranch(record, at, moves) {
    position(record, at, moves);
    if (!moves.length) throw Error('先在棋盘上走出一条变化。');
    const prefix=(a,b)=>a.length<=b.length&&a.every((m,i)=>m===b[i]);
    const existing=record.branches.find(b=>b.at===at&&prefix(moves,b.moves));if(existing)return existing;
    const shorter=record.branches.filter(b=>b.at===at&&prefix(b.moves,moves));
    if(shorter.length){
      const kept=shorter[0];kept.moves=moves.slice();
      record.branches=record.branches.filter(b=>b===kept||!shorter.includes(b));
      return kept;
    }
    if(record.branches.length>=200)throw Error('这局已保存 200 条变化，请另存为一局继续推演。');
    const branch = {id: id(), at, moves: moves.slice(), name: '第 ' + position(record,at).fen().split(' ')[5] + ' 回合的变化'};
    record.branches.push(branch); return branch;
  }
  function compactBranches(record) {
    record.branches=record.branches.filter((b,i,all)=>!all.some((other,j)=>b.at===other.at&&
      (other.moves.length>b.moves.length || other.moves.length===b.moves.length&&j<i)&&
      b.moves.every((m,k)=>m===other.moves[k])));
    return record.branches;
  }
  function fromPlacement(placement, turn = 'w', castling = '-', ep = '-') {
    const fen = placement + ' ' + turn + ' ' + castling + ' ' + ep + ' 0 1';
    const test = new Chess(); if (!test.validate_fen(fen).valid) throw Error('局面格式不正确。'); return checkPosition(fen);
  }
  function demo() {
    const record = importText('[Event "18 回合的王翼攻势"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 d6 5. d4 Nf6 6. dxc5 Bg4 7. h3 O-O 8. hxg4 Qd7 9. Be2 Rad8 10. Nbd2 d5 11. Nh2 Rde8 12. g5 Ng4 13. Nxg4 b5 14. exd5 Qe7 15. Ne4 Nb8 16. Qd3 Qxg5 17. Nef6+ gxf6 18. Qxh7# 1-0')[0];
    record.id = 'oscar-demo-v1'; record.source = '演示棋谱';
    if(demoData && JSON.stringify(record.moves)===JSON.stringify(demoData.moves))record.analysis=JSON.parse(JSON.stringify(demoData.analysis));
    return record;
  }
  return {START, BACKUP_LIMIT, RECORD_LIMIT, utf8Length, positionProblem, engineProblem, checkPosition, sanitizeRights, inferTurn, id, uci, move, position, validate, terminalResult, issueAnchor, correctRecord, confirmIssue, create, importText, prepareImport, toPgn, toSan, lineSan, numeric, viewNumeric, displayScore, probabilities, validWdl, assess, timeline, summary, moveFacts, variationRows, evaluationChange, keyMoments, explainMove, shouldStoreBranch, addBranch, compactBranches, fromPlacement, moveSymbol, demo};
});
