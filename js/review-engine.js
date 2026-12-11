/* review-engine.js — position evaluation used by the game review.

   1) Tries to load Stockfish (WASM) in a Web Worker from your own /js folder.
      Put ONE of these file pairs next to this file (see README):
        stockfish-18-lite-single.js + stockfish-18-lite-single.wasm   (recommended, ~7 MB)
        stockfish-18-single.js      + stockfish-18-single.wasm
        stockfish.js (+ stockfish.wasm if that build has one)
   2) If no Stockfish file is found (or the browser blocks workers, e.g. file://),
      it falls back to a built-in alpha-beta engine with quiescence search.

   Every result is expressed from WHITE's point of view:
     { cp, mate, bestUci, lines: [{ cp, mate, uci }], depth, engine }
   cp   = centipawns (mate scores are mapped to ±100000 ∓ distance)
   mate = null, or signed number of moves to mate (+ = White mates, 0 = already mated)

   What changed in this version
   - Quality presets (quick / standard / deep) that set BOTH a depth and a time cap, so
     quiet positions are searched deeper and sharp ones are not cut off too early.
   - abort() lets the review cancel an in-flight search (new game, closed review).
     An abort no longer makes the engine fall back to the weaker built-in one.
   - A watchdog: if Stockfish never answers, the review switches to the built-in engine
     instead of hanging forever.
   - The built-in engine now has an endgame king table, passed / doubled / isolated pawns
     and rook-on-open-file terms, and yields to the browser between positions. */

const ReviewEngine = (function () {
  const MATE = 100000;
  const INF = 1e9;
  const SF_FILES = ['js/stockfish-18-lite-single.js', 'js/stockfish-18-single.js', 'js/stockfish.js'];

  let backend = null; // 'stockfish' | 'builtin'
  let worker = null;
  let initPromise = null;
  let current = null; // pending Stockfish request
  let sfName = 'Stockfish';
  let abortGen = 0; // bumped by abort() so a cancelled search is not mistaken for a crash

  /* ONE method only: the most accurate setting.
     Stockfish: every position gets up to 1 s or depth 22 (whichever comes first), 2 best lines.
     Built-in engine (no Stockfish file): up to 0.9 s or depth 5 with quiescence search.
     Suspicious moves are then re-searched much deeper by analysis.js (see verifyKeyMoments). */
  const settings = { quality: 'best', moveTimeMs: 1500, depth: 22, builtinMs: 900, builtinDepth: 5 };

  function setQuality() { /* kept so old code does not break — there is only one method now */ }

  /* ---------- helpers shared with the UI ---------- */
  function fullFen(s, ply) {
    const cw = s.castling.w, cb = s.castling.b;
    const castle = (cw.k ? 'K' : '') + (cw.q ? 'Q' : '') + (cb.k ? 'k' : '') + (cb.q ? 'q' : '') || '-';
    const ep = s.ep ? algebra(s.ep[0], s.ep[1]) : '-';
    return `${boardToFen(s.board)} ${s.turn} ${castle} ${ep} ${s.halfmove || 0} ${Math.floor(ply / 2) + 1}`;
  }

  function mateToCp(mateWhite) {
    // positive mateWhite => White mates in N moves
    const sign = mateWhite >= 0 ? 1 : -1;
    return sign * (MATE - Math.abs(mateWhite) * 100);
  }

  /* ---------- Stockfish backend ---------- */
  function trySf(url, timeoutMs) {
    return new Promise((resolve) => {
      let w = null;
      let done = false;
      let timer = null;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!ok && w) {
          try { w.terminate(); } catch (e) { /* ignore */ }
        }
        resolve(ok ? w : null);
      };
      timer = setTimeout(() => finish(false), timeoutMs);
      try {
        w = new Worker(url);
      } catch (e) {
        return finish(false);
      }
      w.onerror = () => finish(false);
      w.onmessage = (e) => {
        const line = String(e.data);
        if (line === 'uciok') {
          w.postMessage('setoption name MultiPV value 2');
          w.postMessage('setoption name Hash value 64');
          w.postMessage('isready');
        } else if (line === 'readyok') {
          finish(true);
        } else if (line.startsWith('id name ')) {
          sfName = line.slice(8).trim();
        }
      };
      w.postMessage('uci');
    });
  }

  function onSfMessage(e) {
    const line = String(e.data);
    if (!current) return;
    if (line.startsWith('info') && line.includes(' score ') && !/(lowerbound|upperbound)/.test(line)) {
      const mpv = /multipv (\d+)/.exec(line);
      const sc = /score (cp|mate) (-?\d+)/.exec(line);
      const pv = / pv (\S+)/.exec(line);
      const dp = /depth (\d+)/.exec(line);
      if (sc && pv) {
        current.lines[mpv ? +mpv[1] : 1] = { type: sc[1], val: +sc[2], uci: pv[1], depth: dp ? +dp[1] : 0 };
      }
    } else if (line.startsWith('bestmove')) {
      const req = current;
      current = null;
      req.resolve(req);
    }
  }

  function sfAnalyze(fen, whiteToMove, boost) {
    const moveTime = Math.round(settings.moveTimeMs * boost);
    const depth = settings.depth + (boost > 1 ? 4 : 0);
    return new Promise((resolve, reject) => {
      const guard = setTimeout(() => {
        if (current === req) {
          current = null;
          reject(new Error('Stockfish timed out'));
        }
      }, moveTime + 10000);
      const req = {
        lines: {},
        resolve: (r) => { clearTimeout(guard); resolve(r); },
        reject: (err) => { clearTimeout(guard); reject(err); },
      };
      current = req;
      worker.onerror = (err) => {
        if (current === req) {
          current = null;
          req.reject(err);
        }
      };
      worker.postMessage('position fen ' + fen);
      // depth AND movetime: stop at whichever is reached first
      worker.postMessage(`go depth ${depth} movetime ${moveTime}`);
    }).then((req) => {
      const keys = Object.keys(req.lines).map(Number).sort((a, b) => a - b);
      if (!keys.length) throw new Error('Stockfish returned no score');
      const lines = keys.map((k) => {
        const l = req.lines[k];
        // Stockfish reports from the side to move; convert to White's point of view
        const f = whiteToMove ? 1 : -1;
        if (l.type === 'mate') {
          const mw = l.val * f;
          return { cp: mateToCp(mw), mate: mw, uci: l.uci, depth: l.depth };
        }
        return { cp: l.val * f, mate: null, uci: l.uci, depth: l.depth };
      });
      return { cp: lines[0].cp, mate: lines[0].mate, bestUci: lines[0].uci, lines, depth: lines[0].depth, engine: sfName };
    });
  }

  /* ---------- Built-in engine ---------- */
  let nodes = 0;
  let deadline = 0;
  let aborted = false;

  // Endgame king table (centralise the king once queens / most pieces are gone)
  const KING_EG = [
    [-50, -40, -30, -20, -20, -30, -40, -50],
    [-30, -20, -10, 0, 0, -10, -20, -30],
    [-30, -10, 20, 30, 30, 20, -10, -30],
    [-30, -10, 30, 40, 40, 30, -10, -30],
    [-30, -10, 30, 40, 40, 30, -10, -30],
    [-30, -10, 20, 30, 30, 20, -10, -30],
    [-30, -30, 0, 0, 0, 0, -30, -30],
    [-50, -30, -30, -30, -30, -30, -30, -50],
  ];
  const PASSED_BONUS = [0, 0, 10, 20, 35, 60, 100, 0]; // by ranks advanced

  function staticEval(s) {
    // White's point of view
    let sc = 0;
    let wB = 0, bB = 0, nonPawn = 0;
    const pawns = { w: Array(8).fill(0), b: Array(8).fill(0) };
    const pawnList = [];
    const rooks = [];
    let wKing = null, bKing = null;
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 8; c++) {
        const p = s.board[r][c];
        if (!p) continue;
        if (p.t === 'p') { pawns[p.c][c]++; pawnList.push([r, c, p.c]); }
        else if (p.t === 'r') rooks.push([r, c, p.c]);
        if (p.t === 'k') { if (p.c === 'w') wKing = [r, c]; else bKing = [r, c]; }
        else if (p.t !== 'p') nonPawn += PIECE_VALUE[p.t];
      }
    const endgame = nonPawn <= 2600;
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 8; c++) {
        const p = s.board[r][c];
        if (!p) continue;
        const pr = p.c === 'w' ? r : 7 - r;
        const table = p.t === 'k' && endgame ? KING_EG : PST[p.t];
        const val = (p.t === 'k' ? 0 : PIECE_VALUE[p.t]) + table[pr][c];
        if (p.c === 'w') {
          sc += val;
          if (p.t === 'b') wB++;
        } else {
          sc -= val;
          if (p.t === 'b') bB++;
        }
      }
    if (wB >= 2) sc += 30;
    if (bB >= 2) sc -= 30;

    // Pawn structure
    for (const [r, c, col] of pawnList) {
      const sign = col === 'w' ? 1 : -1;
      const enemy = col === 'w' ? 'b' : 'w';
      const adv = col === 'w' ? 7 - r : r; // 1..6
      if (pawns[col][c] > 1) sc -= sign * 12; // doubled
      const left = c > 0 ? pawns[col][c - 1] : 0;
      const right = c < 7 ? pawns[col][c + 1] : 0;
      if (!left && !right) sc -= sign * 10; // isolated
      // passed pawn: no enemy pawn ahead on this or adjacent files
      let passed = true;
      for (let cc = Math.max(0, c - 1); cc <= Math.min(7, c + 1) && passed; cc++) {
        for (let rr = r + (col === 'w' ? -1 : 1); rr >= 0 && rr < 8; rr += col === 'w' ? -1 : 1) {
          const q = s.board[rr][cc];
          if (q && q.t === 'p' && q.c === enemy) { passed = false; break; }
        }
      }
      if (passed) sc += sign * PASSED_BONUS[adv] * (endgame ? 1.5 : 1);
    }

    // Rooks on open / half-open files
    for (const [, c, col] of rooks) {
      const sign = col === 'w' ? 1 : -1;
      const enemy = col === 'w' ? 'b' : 'w';
      if (!pawns[col][c]) sc += sign * (!pawns[enemy][c] ? 20 : 10);
    }
    return sc;
  }

  const evalSide = (s) => (s.turn === 'w' ? staticEval(s) : -staticEval(s));

  function captureMoves(s) {
    const out = [];
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 8; c++) {
        const p = s.board[r][c];
        if (!p || p.c !== s.turn) continue;
        for (const m of pseudoMoves(s, r, c)) {
          const isCap = s.board[m.to[0]][m.to[1]] || m.enPassant;
          const isPromo = p.t === 'p' && (m.to[0] === 0 || m.to[0] === 7);
          if (!isCap && !isPromo) continue;
          if (!isInCheck(applyMove(s, m, 'q'), s.turn)) out.push(m);
        }
      }
    return out;
  }

  function orderMoves(s, moves, first) {
    const key = (m) => {
      let k = 0;
      const t = s.board[m.to[0]][m.to[1]];
      const a = s.board[m.from[0]][m.from[1]];
      if (t) k += 10 * PIECE_VALUE[t.t] - PIECE_VALUE[a.t] / 10;
      else if (m.enPassant) k += 900;
      if (a.t === 'p' && (m.to[0] === 0 || m.to[0] === 7)) k += 8000;
      if (m.castle) k += 40;
      if (first && sameMoveE(m, first)) k += 1e6;
      return k;
    };
    return moves.map((m) => ({ m, k: key(m) })).sort((x, y) => y.k - x.k).map((x) => x.m);
  }

  function sameMoveE(a, b) {
    return a.from[0] === b.from[0] && a.from[1] === b.from[1] && a.to[0] === b.to[0] && a.to[1] === b.to[1];
  }

  function qs(s, alpha, beta, qd, ply) {
    if (aborted) return 0;
    if ((++nodes & 255) === 0 && Date.now() > deadline) aborted = true;
    const inChk = isInCheck(s, s.turn);
    let moves;
    if (inChk) {
      moves = legalMoves(s);
      if (!moves.length) return -(MATE - ply);
      if (qd >= 4) return evalSide(s);
    } else {
      const stand = evalSide(s);
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
      if (qd >= 6) return stand;
      moves = captureMoves(s);
    }
    moves = orderMoves(s, moves);
    for (const m of moves) {
      const v = -qs(applyMove(s, m, 'q'), -beta, -alpha, qd + 1, ply + 1);
      if (aborted) return 0;
      if (v >= beta) return v;
      if (v > alpha) alpha = v;
    }
    return alpha;
  }

  function nm(s, depth, alpha, beta, ply) {
    if (aborted) return 0;
    if ((++nodes & 255) === 0 && Date.now() > deadline) aborted = true;
    const inChk = isInCheck(s, s.turn);
    if (inChk) depth++; // check extension
    if (depth <= 0) return qs(s, alpha, beta, 0, ply);
    const moves = legalMoves(s);
    if (!moves.length) return inChk ? -(MATE - ply) : 0;
    if (s.halfmove >= 100) return 0;
    let best = -INF;
    for (const m of orderMoves(s, moves)) {
      const v = -nm(applyMove(s, m, 'q'), depth - 1, -beta, -alpha, ply + 1);
      if (aborted) return 0;
      if (v > best) best = v;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return best;
  }

  function leanState(s) {
    const c = cloneState(s);
    c.positions = [];
    c.history = [];
    c.rawMoves = [];
    c.uci = [];
    return c;
  }

  const uciOf = (m) => algebra(m.from[0], m.from[1]) + algebra(m.to[0], m.to[1]);

  function scoreToLine(scoreStm, turn, ply, uci) {
    // scoreStm is from the side to move; convert to White's view
    const f = turn === 'w' ? 1 : -1;
    const abs = Math.abs(scoreStm);
    if (abs > MATE - 1000) {
      const plies = MATE - abs;
      const moves = Math.ceil(plies / 2);
      const mw = (scoreStm > 0 ? 1 : -1) * f * moves;
      return { cp: mateToCp(mw), mate: mw, uci };
    }
    return { cp: scoreStm * f, mate: null, uci };
  }

  function builtinAnalyze(s0, boost) {
    const s = leanState(s0);
    aborted = false;
    nodes = 0;
    const tEnd = Date.now() + settings.builtinMs * boost;
    const maxDepth = settings.builtinDepth + (boost > 1 ? 1 : 0);
    const rootMoves = legalMoves(s);
    let best = null; // {score, move, second:{score, move}|null, depth}
    let prevBest = null;
    for (let d = 1; d <= maxDepth; d++) {
      deadline = d === 1 ? Infinity : tEnd; // depth 1 must always finish
      let b1 = -INF, b2 = -INF, m1 = null, m2 = null;
      for (const m of orderMoves(s, rootMoves, prevBest)) {
        const v = -nm(applyMove(s, m, 'q'), d - 1, -INF, -b2, 1);
        if (aborted) break;
        if (v > b1) {
          b2 = b1; m2 = m1;
          b1 = v; m1 = m;
        } else if (v > b2) {
          b2 = v; m2 = m;
        }
      }
      if (aborted && d > 1) break;
      if (m1) {
        best = { score: b1, move: m1, second: m2 ? { score: b2, move: m2 } : null, depth: d };
        prevBest = m1;
      }
      if (aborted) break;
      if (Math.abs(b1) > MATE - 1000) break; // forced mate found
    }
    const lines = [scoreToLine(best.score, s.turn, 0, uciOf(best.move))];
    if (best.second) lines.push(scoreToLine(best.second.score, s.turn, 0, uciOf(best.second.move)));
    return { cp: lines[0].cp, mate: lines[0].mate, bestUci: lines[0].uci, lines, depth: best.depth, engine: 'Built-in engine' };
  }

  /* ---------- public API ---------- */
  function init() {
    if (initPromise) return initPromise;
    initPromise = (async () => {
      if (typeof Worker !== 'undefined' && typeof location !== 'undefined' && location.protocol !== 'file:') {
        for (const url of SF_FILES) {
          const w = await trySf(url, 30000);
          if (w) {
            worker = w;
            worker.onmessage = onSfMessage;
            backend = 'stockfish';
            return backend;
          }
        }
      }
      backend = 'builtin';
      return backend;
    })();
    return initPromise;
  }

  /** Call before analysing a new game so Stockfish drops its hash tables. */
  function newGame() {
    if (backend === 'stockfish' && worker) worker.postMessage('ucinewgame');
  }

  /** Cancel the search in progress (the pending analyze() call rejects with Error('aborted')). */
  let stopping = null; // resolves when the cancelled search has really finished (its 'bestmove' arrived)
  function abort() {
    abortGen++;
    aborted = true;
    if (backend === 'stockfish' && worker && current) {
      const old = current;
      const origResolve = old.resolve;
      stopping = new Promise((res) => { old.resolve = (x) => { origResolve(x); res(); }; });
      worker.postMessage('stop');
    }
  }

  /** Evaluate one position. `s` is a game state, `ply` the number of half-moves played so far.
      `boost` > 1 re-searches deeper / longer (used to double-check suspicious moves). */
  async function analyze(s, ply, boost = 1) {
    await init();
    // never start a new search while the cancelled one is still winding down:
    // its late 'bestmove' would be mistaken for the answer to this request
    if (stopping) {
      const st = stopping;
      await Promise.race([st, new Promise((r) => setTimeout(r, 3000))]);
      if (stopping === st) stopping = null;
      current = null;
    }
    const gen = abortGen;
    const moves = legalMoves(s);
    if (!moves.length) {
      const mated = isInCheck(s, s.turn);
      const cp = mated ? (s.turn === 'w' ? -MATE : MATE) : 0;
      return { cp, mate: mated ? 0 : null, bestUci: null, lines: [], depth: 0, engine: backend, terminal: true };
    }
    if (backend === 'stockfish') {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await sfAnalyze(fullFen(s, ply), s.turn === 'w', boost);
          if (gen !== abortGen) throw new Error('aborted');
          return res;
        } catch (err) {
          if (gen !== abortGen || (err && err.message === 'aborted')) throw new Error('aborted');
          console.warn('Stockfish failed (attempt ' + (attempt + 1) + '):', err);
          if (attempt === 0) {
            // one retry before giving up: the built-in engine is much weaker and would hide real blunders
            try { worker.postMessage('stop'); } catch (e) { /* ignore */ }
            current = null;
            await new Promise((r) => setTimeout(r, 400));
            if (gen !== abortGen) throw new Error('aborted');
            continue;
          }
          console.warn('Switching to built-in engine.');
          try { worker.terminate(); } catch (e) { /* ignore */ }
          worker = null;
          backend = 'builtin';
        }
      }
    }
    // let the browser repaint (progress bar, buttons) between built-in searches
    await new Promise((r) => setTimeout(r, 0));
    if (gen !== abortGen) throw new Error('aborted');
    return builtinAnalyze(s, boost);
  }

  return {
    init,
    analyze,
    abort,
    newGame,
    setQuality,
    fullFen,
    settings,
    MATE,
    get backend() { return backend; },
    get engineName() { return backend === 'stockfish' ? sfName : 'Built-in engine'; },
  };
})();
