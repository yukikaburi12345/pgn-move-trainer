/* First Move Audit. Chess rules and PGN parsing use the chess.js release from the earlier Opening Scout trainer. */
import { Chess } from 'https://esm.sh/chess.js@1.4.0';
(() => {
  const $ = (s) => document.querySelector(s);
  const gameInput = { white: '', black: '' };
  let games = [], repertoire = { w: new Map(), b: new Map() };
  let worker = null, workerReady = null, pendingSearch = null, activeSearch = false, fetchAbort = null;
  let analysisRun = 0, results = [], selectedResult = null, flipped = false;

  const fenKey = (fen) => String(fen).trim().split(/\s+/).slice(0, 4).join(' ');
  const uciFor = (m) => `${m.from}${m.to}${m.promotion || ''}`;
  const parseTags = (pgn) => {
    const out = {};
    for (const m of String(pgn || '').replace(/^\uFEFF/, '').matchAll(/^\s*\[(\w+)\s+"((?:\\.|[^"])*)"\]\s*$/gm)) out[m[1]] = m[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    return out;
  };
  function splitPgn(text) {
    const raw = String(text || '').trim();
    if (!raw) return [];
    const chunks = raw.split(/(?=^\s*\[Event\s+")/gm).map(x => x.trim()).filter(Boolean);
    return chunks.length ? chunks : [raw];
  }
  function parsePgn(text, label) {
    const chunks = splitPgn(text);
    const parsed = [];
    for (let i = 0; i < chunks.length; i++) {
      const pgn = chunks[i], tags = parseTags(pgn), chess = new Chess();
      try {
        chess.loadPgn(pgn, { strict: false });
        const history = chess.history({ verbose: true });
        if (!history.length) continue;
        parsed.push({
          tags, moves: history, index: i,
          title: tags.Event && tags.Event !== '?' ? tags.Event : `${label} game ${i + 1}`,
          white: tags.White && tags.White !== '?' ? tags.White : 'White',
          black: tags.Black && tags.Black !== '?' ? tags.Black : 'Black',
          date: (tags.UTCDate || tags.Date) && (tags.UTCDate || tags.Date) !== '????.??.??' ? (tags.UTCDate || tags.Date).replaceAll('.', '-') : '',
          timestamp: (() => {
            const end = Number(tags.EndTime);
            if (Number.isFinite(end) && end > 0) return end * 1000;
            const day = (tags.UTCDate || tags.Date || '').replaceAll('.', '-');
            const clock = tags.UTCTime || tags.Time || '00:00:00';
            const stamp = Date.parse(`${day}T${clock}Z`);
            return Number.isFinite(stamp) ? stamp : 0;
          })(),
          result: tags.Result || '*'
        });
      } catch (err) {
        throw new Error(`${label} game ${i + 1} could not be read: ${err.message || err}`);
      }
    }
    return parsed;
  }
  function repertoireTokens(pgn) {
    return String(pgn || '').replace(/^\uFEFF/, '').replace(/\r/g, '\n')
      .replace(/^\s*\[[^\]]*\]\s*$/gm, ' ').replace(/\{[\s\S]*?\}/g, ' ')
      .replace(/;[^\n]*/g, ' ').replace(/\$\d+/g, ' ').replace(/\b\d+\.(?:\.\.)?/g, ' ')
      .replace(/([()])/g, ' $1 ').split(/\s+/).map(t => t.trim()).filter(Boolean)
      .map(t => t.replace(/[!?]+$/g, '')).filter(t => t !== 'e.p.' && t !== 'ep');
  }
  function addRepertoireGame(pgn, side, target) {
    const tags = parseTags(pgn), start = tags.SetUp === '1' && tags.FEN ? tags.FEN : new Chess().fen();
    let chess = new Chess(start), lastBranch = { fen: chess.fen() };
    const stack = [];
    for (const token of repertoireTokens(pgn)) {
      if (token === '(') {
        stack.push({ fen: chess.fen(), lastBranch });
        chess = new Chess(lastBranch.fen);
        continue;
      }
      if (token === ')') {
        const saved = stack.pop();
        if (saved) { chess = new Chess(saved.fen); lastBranch = saved.lastBranch; }
        continue;
      }
      if (/^(?:1-0|0-1|1\/2-1\/2|\*)$/.test(token) || token.startsWith('[')) continue;
      const before = chess.fen();
      let move;
      try { move = chess.move(token, { strict: false }); } catch { continue; }
      if (!move) continue;
      if (move.color === side) {
        const key = fenKey(before), choices = target.get(key) || new Set();
        choices.add(uciFor(move)); target.set(key, choices);
      }
      lastBranch = { fen: before };
    }
  }
  function buildRepertoires() {
    repertoire = { w: new Map(), b: new Map() };
    for (const side of ['w', 'b']) {
      const text = gameInput[side === 'w' ? 'white' : 'black'];
      if (!text.trim()) continue;
      for (const chunk of splitPgn(text)) addRepertoireGame(chunk, side, repertoire[side]);
    }
  }
  function validateAndEnable() {
    const ready = !!$('#username').value.trim();
    $('#analyzeBtn').disabled = !ready || activeSearch;
    if (ready && !activeSearch && $('#status').textContent === 'Enter your Chess.com username to get started.') $('#status').textContent = 'Ready to fetch your public games.';
  }
  function setFile(nameId, key, file) {
    const reader = new FileReader();
    reader.onload = () => {
      gameInput[key] = String(reader.result || '');
      $(nameId).textContent = `${file.name} · ${gameInput[key].length.toLocaleString()} characters`;
    };
    reader.onerror = () => { $('#status').textContent = `Could not read ${file.name}.`; $('#status').classList.add('error'); };
    reader.readAsText(file);
  }
  $('#whiteFile').addEventListener('change', e => { const f = e.target.files?.[0]; if (f) setFile('#whiteName', 'white', f); });
  $('#blackFile').addEventListener('change', e => { const f = e.target.files?.[0]; if (f) setFile('#blackName', 'black', f); });
  $('#username').addEventListener('input', validateAndEnable);
  $('#whiteText').addEventListener('input', e => { gameInput.white = e.target.value; $('#whiteName').textContent = e.target.value.trim() ? 'Pasted White repertoire PGN' : 'Not imported — White games analyzed from move 1'; });
  $('#blackText').addEventListener('input', e => { gameInput.black = e.target.value; $('#blackName').textContent = e.target.value.trim() ? 'Pasted Black repertoire PGN' : 'Not imported — Black games analyzed from move 1'; });
  $('#threshold').addEventListener('input', e => { $('#thresholdValue').textContent = (+e.target.value / 100).toFixed(2); });

  function ensureEngine() {
    if (workerReady) return workerReady;
    workerReady = new Promise((resolve, reject) => {
      const base = 'https://cdn.jsdelivr.net/npm/stockfish@19.0.1/bin/';
      const script = `${base}stockfish-19-lite-single.js`;
      const source = `self.Module={locateFile:(name)=>'${base}'+name};importScripts('${script}');`;
      const blob = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      try { worker = new Worker(blob); } catch (e) { URL.revokeObjectURL(blob); reject(e); return; }
      let settled = false;
      const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error('Stockfish took too long to start. Check your connection and reload.')); } }, 45000);
      worker.onerror = e => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error(e.message || 'Stockfish could not start.')); } };
      worker.onmessage = e => {
        const line = String(e.data || '');
        if (line === 'uciok') { worker.postMessage('isready'); return; }
        if (line === 'readyok' && !settled) { settled = true; clearTimeout(timer); URL.revokeObjectURL(blob); resolve(worker); return; }
        if (pendingSearch) {
          const m = line.match(/\bdepth (\d+).*?\bscore (cp|mate) (-?\d+).*?\bpv (.+)$/);
          if (m) pendingSearch.info = { depth: +m[1], type: m[2], value: +m[3], pv: m[4].trim() };
          if (line.startsWith('bestmove ')) {
            const done = pendingSearch; pendingSearch = null;
            done.resolve({ bestmove: line.split(/\s+/)[1], ...(done.info || {}) });
          }
        }
      };
      worker.postMessage('uci');
    });
    return workerReady;
  }
  async function search(fen, depth, restrictMove = '') {
    const engine = await ensureEngine();
    if (pendingSearch) throw new Error('Stockfish is already analyzing a position.');
    const promise = new Promise((resolve, reject) => { pendingSearch = { resolve, reject, info: null }; });
    engine.postMessage(`position fen ${fen}`);
    engine.postMessage(`go depth ${depth}${restrictMove ? ` searchmoves ${restrictMove}` : ''}`);
    return promise;
  }
  function scoreCp(result) {
    if (!result || result.value == null) return null;
    return result.type === 'mate' ? (result.value > 0 ? 10000 - result.value : -10000 - Math.abs(result.value)) : result.value;
  }
  const scoreLabel = r => !r || r.value == null ? '—' : r.type === 'mate' ? `M${r.value < 0 ? '-' : ''}${Math.abs(r.value)}` : `${r.value >= 0 ? '+' : ''}${(r.value / 100).toFixed(2)}`;
  function sanFromUci(fen, uci) {
    const c = new Chess(fen);
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
    return m?.san || uci;
  }
  function pvToSan(fen, pv = '') {
    const c = new Chess(fen), sans = [];
    for (const uci of pv.split(/\s+/)) {
      if (!uci || uci.length < 4) break;
      let move; try { move = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' }); } catch { break; }
      if (!move) break; sans.push(move.san);
    }
    return sans.join(' ');
  }
  function infoAtMove(game, index) {
    const m = game.moves[index];
    return { fen: m.before, played: { from: m.from, to: m.to, san: m.san, uci: uciFor(m) }, color: m.color, index };
  }
  async function inspectPosition(game, index, depth, runId) {
    const move = game.moves[index], fen = move.before, side = move.color;
    const repertoireMoves = repertoire[side].get(fenKey(fen));
    if (repertoireMoves?.has(uciFor(move))) return { covered: true };
    const top = await search(fen, depth);
    if (runId !== analysisRun) throw new Error('Analysis stopped.');
    if (!top.bestmove || top.bestmove === '(none)') return { terminal: true };
    const played = uciFor(move);
    let playedEval;
    if (played === top.bestmove) playedEval = top;
    else playedEval = await search(fen, depth, played);
    if (runId !== analysisRun) throw new Error('Analysis stopped.');
    const lossCp = Math.max(0, (scoreCp(top) ?? 0) - (scoreCp(playedEval) ?? 0));
    return {
      covered: false,
      record: {
        game, ...infoAtMove(game, index), best: { uci: top.bestmove, from: top.bestmove.slice(0, 2), to: top.bestmove.slice(2, 4), san: sanFromUci(fen, top.bestmove) },
        topEval: top, playedEval, pv: pvToSan(fen, top.pv || ''), lossCp,
        depth: top.depth || depth, opponentMove: game.moves[index - 1]?.san || '',
        moveNumber: move.color === 'w' ? Math.floor(index / 2) + 1 : Math.floor(index / 2) + 1
      }
    };
  }
  function progress(text) { $('#status').classList.remove('error'); $('#status').textContent = text; }
  async function fetchRecentGames(username, wanted, runId) {
    const user = username.trim();
    const archivesUrl = `https://api.chess.com/pub/player/${encodeURIComponent(user)}/games/archives`;
    fetchAbort = new AbortController();
    let response;
    try { response = await fetch(archivesUrl, { signal: fetchAbort.signal }); }
    catch (e) { if (e.name === 'AbortError') throw e; throw new Error('Could not reach Chess.com. Check your connection and try again.'); }
    if (response.status === 404) throw new Error(`Chess.com could not find the username “${user}”. Check the spelling.`);
    if (!response.ok) throw new Error(`Chess.com returned ${response.status} while loading this account.`);
    const data = await response.json(), archives = Array.isArray(data.archives) ? [...data.archives].reverse() : [];
    if (!archives.length) throw new Error('This Chess.com account has no public game archives.');
    const found = [];
    for (let i = 0; i < archives.length && found.length < wanted; i++) {
      if (runId !== analysisRun) throw new DOMException('Stopped', 'AbortError');
      progress(`Fetching recent games · archive ${i + 1}…`);
      let monthly;
      try { monthly = await fetch(`${archives[i]}/pgn`, { headers: { Accept: 'application/x-chess-pgn' }, signal: fetchAbort.signal }); }
      catch (e) { if (e.name === 'AbortError') throw e; throw new Error('Chess.com could not return a game archive. Try again in a moment.'); }
      if (monthly.status === 404 || monthly.status === 410) continue;
      if (monthly.status === 429) throw new Error('Chess.com is rate limiting game requests. Wait a little, then try again.');
      if (!monthly.ok) throw new Error(`Chess.com returned ${monthly.status} for a monthly game archive.`);
      const pgn = await monthly.text();
      for (const game of parsePgn(pgn, 'Chess.com')) {
        const account = user.toLocaleLowerCase();
        if (game.white.toLocaleLowerCase() === account || game.black.toLocaleLowerCase() === account) found.push({ ...game, archiveRank: i });
      }
    }
    found.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0) || a.archiveRank - b.archiveRank || b.index - a.index);
    return found.slice(0, wanted);
  }
  async function runAnalysis() {
    const btn = $('#analyzeBtn');
    const username = $('#username').value.trim(), wanted = +$('#gameCount').value;
    if (!username) { $('#status').textContent = 'Enter your Chess.com username first.'; $('#status').classList.add('error'); return; }
    analysisRun++; const runId = analysisRun; activeSearch = true; btn.disabled = true; $('#stopBtn').hidden = false;
    results = []; games = []; selectedResult = null; renderResults(); $('#resultCount').textContent = `0 / ${wanted} GAMES`;
    $('#featured').innerHTML = '<div class="featured-empty"><div class="empty-icon">♟</div><strong>Fetching your recent games</strong><p>Looking up your public Chess.com archive, then checking each move.</p></div>';
    $('#engineIntro').textContent = 'Pick a game to compare your move with Stockfish’s best move.'; $('#engineAnalysis').innerHTML = '';
    $('#moveContextLabel').textContent = 'Select a game to browse every move.'; $('#moveContext').innerHTML = '<span class="freq-empty">Every move in the selected game will appear here.</span>';
    resetBoard();
    $('#exportBtn').disabled = true;
    try {
      buildRepertoires();
      progress(`Fetching the last ${wanted} public games from Chess.com…`);
      games = await fetchRecentGames(username, wanted, runId);
      if (runId !== analysisRun) return;
      if (!games.length) throw new Error('No public games were found for this account.');
      if (games.length < wanted) progress(`Found ${games.length} public games. Analyzing them now…`);
      progress(`Loaded ${games.length} games · starting Stockfish…`);
      await ensureEngine();
      const depth = +$('#depth').value, threshold = +$('#threshold').value;
      const analysisGames = games.map(game => {
        const key = username.toLocaleLowerCase();
        const colors = [];
        if (game.white.toLocaleLowerCase() === key) colors.push('w');
        if (game.black.toLocaleLowerCase() === key) colors.push('b');
        return { game, colors };
      }).filter(x => x.colors.length);
      if (!analysisGames.length) throw new Error(`No games in this archive list the account name “${username}” in the White or Black tag.`);
      games = analysisGames.map((x, i) => ({ ...x.game, index: i, userColor: x.colors[0] }));
      for (let gi = 0; gi < analysisGames.length; gi++) {
        if (runId !== analysisRun) break;
        const entry = analysisGames[gi];
        const game = entry.game;
        progress(`Game ${results.length + 1} of ${analysisGames.length} · ${game.white} vs ${game.black} · checking your moves…`);
        let flagged = null, checked = 0;
        for (let mi = 0; mi < game.moves.length; mi++) {
          if (runId !== analysisRun) break;
          const move = game.moves[mi];
          if (!entry.colors.includes(move.color)) continue;
          const personalColor = move.color;
          const line = repertoire[personalColor].get(fenKey(move.before));
          if (line?.has(uciFor(move))) continue;
          checked++;
          const checkedMove = await inspectPosition(game, mi, depth, runId);
          if (checkedMove.record && checkedMove.record.lossCp > 0 && checkedMove.record.lossCp >= threshold) { flagged = checkedMove.record; break; }
        }
        if (runId !== analysisRun) break;
        results.push({ game: games[gi], flagged: flagged ? { ...flagged, game: games[gi] } : null, checked, total: game.moves.length });
        renderResults();
      }
      if (runId === analysisRun) {
        if (results.some(r => r.flagged)) {
          const sorted = sortedResults().filter(r => r.flagged);
          selectResult(sorted[0]);
        progress(`Done · first flagged move found in ${sorted.length} of ${analysisGames.length} games.`);
        } else {
          $('#featured').innerHTML = `<div class="featured-empty"><div class="empty-icon">✓</div><strong>No moves crossed ${(+$('#threshold').value / 100).toFixed(2)} pawn loss</strong><p>Stockfish checked ${analysisGames.length} games, skipping matching repertoire moves.</p></div>`;
          $('#resultCount').textContent = 'NO FLAGGED MOVES';
          progress(`Done · no moves crossed the selected threshold in ${analysisGames.length} games.`);
          resetBoard();
        }
      }
    } catch (e) {
      if (runId === analysisRun && e.name !== 'AbortError') { $('#status').textContent = e.message || 'Stockfish could not complete this analysis.'; $('#status').classList.add('error'); }
    } finally {
      if (runId === analysisRun) { activeSearch = false; fetchAbort = null; $('#stopBtn').hidden = true; validateAndEnable(); }
    }
  }
  $('#analyzeBtn').addEventListener('click', runAnalysis);
  $('#stopBtn').addEventListener('click', () => {
    analysisRun++; activeSearch = false; $('#stopBtn').hidden = true; $('#analyzeBtn').disabled = !$('#username').value.trim();
    fetchAbort?.abort();
    progress(`Stopped · ${results.length} of ${games.length} games completed.`);
    if (worker && pendingSearch) worker.postMessage('stop');
  });

  function sortedResults() {
    return [...results].sort((a, b) => {
      const da = a.game.timestamp || 0, db = b.game.timestamp || 0;
      if (da !== db) return db - da;
      return a.game.index - b.game.index;
    });
  }
  function renderResults() {
    const box = $('#results');
    if (!results.length) { box.innerHTML = '<div class="results-empty">No completed games yet.</div>'; $('#resultCount').textContent = activeSearch ? 'ANALYZING…' : 'WAITING FOR GAMES'; $('#exportBtn').disabled = true; return; }
    const sorted = sortedResults();
    box.innerHTML = `<div class="result-head"><span>Game</span><span>Your move</span><span>Stockfish</span><span>Loss</span><span></span></div>` + sorted.map((r, i) => {
      const x = r.flagged, date = r.game.date || `${r.game.moves.length} plies`;
      return `<div class="result-row ${selectedResult === r ? 'selected' : ''}" data-result-index="${results.indexOf(r)}"><span class="result-game"><strong>${escapeHtml(r.game.white)} – ${escapeHtml(r.game.black)}</strong><small>${escapeHtml(date)} · ${escapeHtml(r.game.result)}</small></span>${x ? `<span class="result-move"><b>${escapeHtml(x.moveNumber + (x.color === 'w' ? '.' : '…') + x.played.san)}</b><small>First miss</small></span><span class="result-move best"><b>${escapeHtml(x.best.san)}</b><small>Stockfish best</small></span><span class="loss">-${(x.lossCp / 100).toFixed(2)}</span><button class="view-btn">Moves</button>` : `<span class="result-clear">No miss</span><span class="result-clear">${r.checked} moves checked</span><span class="loss">—</span><button class="view-btn">Moves</button>`}</div>`;
    }).join('');
    const flagged = results.filter(r => r.flagged).length;
    $('#resultCount').textContent = `${flagged} FLAGGED · ${results.length} / ${games.length} GAMES`;
    $('#exportBtn').disabled = false;
    box.querySelectorAll('[data-result-index]').forEach(el => el.addEventListener('click', () => {
      const r = results[+el.dataset.resultIndex];
      selectResult(r);
    }));
  }
  function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
  let activeMoveIndex = 0;
  function selectResult(row) {
    if (!row) return;
    selectedResult = row; renderResults();
    const r = row.flagged, game = row.game;
    flipped = game.userColor === 'b';
    if (r) {
      $('#featured').innerHTML = `<div class="featured"><div><div class="feature-game">${escapeHtml(game.white)} vs ${escapeHtml(game.black)}</div><div class="feature-date">${escapeHtml(game.date || game.result)}</div></div><div><div class="feature-move"><span class="played">${escapeHtml(r.moveNumber + (r.color === 'w' ? '.' : '…') + r.played.san)}</span><span class="arrow">→</span><span class="best">${escapeHtml(r.best.san)}</span></div><div class="feature-label">Your first missed move → Stockfish’s best</div></div><div class="feature-stat"><b>-${(r.lossCp / 100).toFixed(2)}</b><small>PAWN LOSS</small></div><button class="feature-open" id="focusResult">Jump to miss ↗</button></div>`;
      $('#engineIntro').textContent = `${r.color === 'w' ? 'White' : 'Black'} to move · Stockfish depth ${r.depth}`;
      $('#engineAnalysis').innerHTML = `<div class="engine-stat"><label>You played</label><div class="engine-score"><strong class="played-text">${escapeHtml(r.played.san)}</strong><span class="score-pill">${scoreLabel(r.playedEval)}</span></div></div><div class="engine-stat"><label>Stockfish’s top choice</label><div class="engine-score"><strong class="best-text">${escapeHtml(r.best.san)}</strong><span class="score-pill">${scoreLabel(r.topEval)}</span></div></div><div class="engine-stat"><label>Evaluation loss</label><div class="engine-score"><strong>${(r.lossCp / 100).toFixed(2)} pawns</strong><span class="score-pill">depth ${r.depth}</span></div></div>${r.pv ? `<div class="pvline">Best line: ${escapeHtml(r.pv)}</div>` : ''}`;
    } else {
      $('#featured').innerHTML = `<div class="featured-empty"><div class="empty-icon">✓</div><strong>No qualifying miss found</strong><p>${escapeHtml(game.white)} vs ${escapeHtml(game.black)} · checked ${row.checked} moves outside your repertoire.</p></div>`;
      $('#engineIntro').textContent = 'No move in this game crossed your selected threshold.'; $('#engineAnalysis').innerHTML = '';
    }
    const all = game.moves;
    $('#moveContextLabel').textContent = `${all.length} plies · click a move or use the board controls`;
    $('#moveContext').innerHTML = all.map((m, ix) => {
      const num = Math.floor(ix / 2) + 1, label = m.color === 'w' ? `${num}.` : `${num}…`;
      return `<button class="movechip ${r && ix === r.index ? 'miss-chip' : ''}" data-game-move="${ix}"><span>${label}</span>${escapeHtml(m.san)}</button>`;
    }).join('') + `<button class="movechip final-chip" data-game-move="${all.length}">Final position</button>`;
    $('#moveContext').querySelectorAll('[data-game-move]').forEach(el => el.addEventListener('click', () => showGameMove(row, +el.dataset.gameMove)));
    $('#focusResult')?.addEventListener('click', () => {
      if (r) showGameMove(row, r.index);
      document.querySelector('.boardcard').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    showGameMove(row, r ? r.index : 0);
  }
  function showGameMove(row, ix) {
    const game = row.game, all = game.moves;
    activeMoveIndex = Math.max(0, Math.min(all.length, ix));
    const missed = row.flagged && activeMoveIndex === row.flagged.index;
    if (activeMoveIndex === all.length) {
      const fen = all.length ? all[all.length - 1].after : new Chess().fen();
      showPosition(fen, null, null, 'w', `${game.white} vs ${game.black}`, `${game.date || game.result} · final position`, all.length, 'FINAL POSITION');
    } else {
      const m = all[activeMoveIndex], moveNumber = Math.floor(activeMoveIndex / 2) + 1;
      showPosition(m.before, { from: m.from, to: m.to, san: m.san }, missed ? row.flagged.best : null, m.color,
        `${game.white} vs ${game.black}`, `${game.date || game.result} · ${m.color === 'w' ? 'White' : 'Black'} to move`, moveNumber,
        `MOVE ${moveNumber}${m.color === 'b' ? '…' : '.'}`);
    }
    $('#moveContext').querySelectorAll('[data-game-move]').forEach(el => el.classList.toggle('current', +el.dataset.gameMove === activeMoveIndex));
    $('#prevMoveBtn').disabled = activeMoveIndex <= 0;
    $('#startMoveBtn').disabled = activeMoveIndex <= 0;
    $('#nextMoveBtn').disabled = activeMoveIndex >= all.length;
    $('#endMoveBtn').disabled = activeMoveIndex >= all.length;
    const chip = $('#moveContext').querySelector(`[data-game-move="${activeMoveIndex}"]`);
    chip?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  $('#results').addEventListener('click', e => { const row = e.target.closest('[data-result-index]'); if (!row) return; });

  let shown = { fen: new Chess().fen(), played: null, best: null, color: 'w', moveNo: 0 };
  function resetBoard() { shown = { fen: new Chess().fen(), played: null, best: null, color: 'w', moveNo: 0 }; $('#boardTitle').textContent = 'Game position'; $('#boardSubtitle').textContent = 'Select a game and move to explore the board.'; $('#boardCount').textContent = 'START POSITION'; $('#turnLabel').textContent = 'WHITE TO MOVE'; $('#fenLabel').textContent = 'STANDARD START'; $('#startMoveBtn').disabled = $('#prevMoveBtn').disabled = $('#nextMoveBtn').disabled = $('#endMoveBtn').disabled = true; renderBoard(); }
  function showPosition(fen, played, best, color, title, subtitle, moveNo, note) {
    shown = { fen, played, best, color, moveNo };
    $('#boardTitle').textContent = title; $('#boardSubtitle').textContent = subtitle;
    $('#boardCount').textContent = note || `MOVE ${moveNo || '—'}`;
    const c = new Chess(fen); $('#turnLabel').textContent = `${c.turn() === 'w' ? 'WHITE' : 'BLACK'} TO MOVE`;
    $('#fenLabel').textContent = `${c.turn() === 'w' ? 'WHITE' : 'BLACK'} TO MOVE · ${c.fen().split(' ').slice(0, 2).join(' ')}`;
    renderBoard();
  }
  function renderBoard() {
    const c = new Chess(shown.fen), board = $('#board'), files = 'abcdefgh';
    const ranks = flipped ? [1,2,3,4,5,6,7,8] : [8,7,6,5,4,3,2,1];
    const cols = flipped ? [...files].reverse() : [...files];
    $('#ranks').innerHTML = ranks.map(n => `<span>${n}</span>`).join('');
    $('#files').innerHTML = cols.map(f => `<span>${f}</span>`).join(''); board.innerHTML = '';
    for (const rank of ranks) for (const file of cols) {
      const sq = `${file}${rank}`, piece = c.get(sq), d = document.createElement('div');
      const isLight = (files.indexOf(file) + rank) % 2 === 0;
      d.className = `sq ${isLight ? 'light' : 'dark'}`;
      if (shown.played && (sq === shown.played.from || sq === shown.played.to)) d.classList.add(sq === shown.played.from ? 'played-from' : 'played-to');
      if (shown.best && (sq === shown.best.from || sq === shown.best.to)) d.classList.add(sq === shown.best.from ? 'best-from' : 'best-to');
      if (piece) { const span = document.createElement('span'), img = document.createElement('img'); span.className = 'piece'; img.src = `${piece.color}${piece.type}.png`; img.alt = `${piece.color === 'w' ? 'White' : 'Black'} ${piece.type}`; img.draggable = false; span.append(img); d.append(span); }
      board.append(d);
    }
  }
  $('#flipBtn').addEventListener('click', () => { flipped = !flipped; renderBoard(); });
  $('#startMoveBtn').addEventListener('click', () => { if (selectedResult) showGameMove(selectedResult, 0); });
  $('#prevMoveBtn').addEventListener('click', () => { if (selectedResult) showGameMove(selectedResult, activeMoveIndex - 1); });
  $('#nextMoveBtn').addEventListener('click', () => { if (selectedResult) showGameMove(selectedResult, activeMoveIndex + 1); });
  $('#endMoveBtn').addEventListener('click', () => { if (selectedResult) showGameMove(selectedResult, selectedResult.game.moves.length); });

  function csvCell(value) { return `"${String(value ?? '').replaceAll('"', '""')}"`; }
  $('#exportBtn').addEventListener('click', () => {
    if (!results.length) return;
    const rows = [['White','Black','Date','Result','First flagged move','Played','Stockfish best','Loss (pawns)','Depth','Non-repertoire moves checked']];
    for (const r of sortedResults()) { const x = r.flagged; rows.push([r.game.white,r.game.black,r.game.date,r.game.result,x ? `${x.moveNumber}${x.color === 'w' ? '.' : '...'} ${x.played.san}` : 'No flagged move',x?.played.san || '',x?.best.san || '',x ? (x.lossCp / 100).toFixed(2) : '',x?.depth || '',r.checked]); }
    const blob = new Blob([rows.map(row => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'first-move-audit.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  // Render the familiar board before the first import.
  resetBoard(); validateAndEnable();
})();
