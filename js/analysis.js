/* analysis.js — game review (chess.com style)

   Public globals used by the rest of the app (same names as before):
     startGameReview()       — open the review panel for the finished game
     exitReview()            — close it and restore the game board
     autoAnalyzeAfterGame()  — called from showEndModal(); analyses in the background and
                               fills #endAnalysis with the two accuracy scores
   Extra: window.GameReview.analyze(ucis) runs the analysis headlessly (handy for tests).

   How a move is judged
   ─────────────────────
   1. Every position of the game is evaluated once (Stockfish MultiPV 2, or the built-in
      engine). The eval is turned into WIN CHANCE (0–100 %) with the same logistic curve
      Lichess uses, so "+8" and "+12" no longer look different — both are simply "winning".
   2. A move's loss = win chance before the move − win chance after it, from the mover's
      point of view. If the player picked the engine's first or second choice, the engine's
      own number for that line is used, so a best move can never be punished by noise.
   3. Labels come from that loss (≤2 excellent, ≤5 good, ≤10 inaccuracy, ≤20 mistake,
      above that blunder). On top of that:
        Book       — still inside known opening theory
        Forced     — the only legal move
        Brilliant  — a real piece sacrifice (checked with a static-exchange test) that is
                     still (near) the best move, in a position that was not already won
        Great      — the only move that holds the position (2nd-best line is ≥15 % worse)
        Mistake+   — also assigned when a forced mate was missed
   4. Accuracy per move = 103.17·e^(−k·(loss − tolerance)) − 3.17 with a steeper k than
      Lichess (see SCORING below), so a move's accuracy agrees with its label: an
      inaccuracy lands around 45–70 %, a mistake 20–45 %, a blunder under 30 %.
      The loss also has a centipawn floor, so throwing away a queen in a position that was
      "already winning" is still punished (the win-chance curve alone hides that).
      Forced moves are not scored (there was no choice to judge).
   5. Game score = half a volatility-weighted mean + half a harsh power mean (exponent −2).
      The power mean is dominated by the worst moves, so a few blunders can no longer hide
      behind 30 quiet moves — clean engine-level play still scores ~99 %. */

const CLASS_META = {
  brilliant:  { label: 'Brilliant',  symbol: '!!', color: '#00c2a8', glow: 'rgba(0,194,168,.45)' },
  great:      { label: 'Great',      symbol: '!',  color: '#4a9eff', glow: 'rgba(74,158,255,.4)' },
  best:       { label: 'Best',       symbol: '★',  color: '#81b64c', glow: 'rgba(129,182,76,.35)' },
  excellent:  { label: 'Excellent',  symbol: '✦',  color: '#81b64c', glow: 'rgba(129,182,76,.3)' },
  good:       { label: 'Good',       symbol: '✓',  color: '#95b576', glow: 'rgba(149,181,118,.25)' },
  book:       { label: 'Book',       symbol: '≡',  color: '#a88865', glow: 'rgba(168,136,101,.3)' },
  forced:     { label: 'Forced',     symbol: '→',  color: '#8b8987', glow: 'rgba(139,137,135,.25)' },
  inaccuracy: { label: 'Inaccuracy', symbol: '?!', color: '#f0c04a', glow: 'rgba(240,192,74,.35)' },
  mistake:    { label: 'Mistake',    symbol: '?',  color: '#e88c3a', glow: 'rgba(232,140,58,.4)' },
  blunder:    { label: 'Blunder',    symbol: '??', color: '#e4584a', glow: 'rgba(228,88,74,.45)' },
};

(function () {
  'use strict';

  /* ══════════════════════════ Opening book ══════════════════════════ */
  const BOOK_LINES = [
    ['King’s Pawn Game', 'e2e4'],
    ['Open Game', 'e2e4 e7e5'],
    ['King’s Knight Opening', 'e2e4 e7e5 g1f3 b8c6'],
    ['Ruy Lopez', 'e2e4 e7e5 g1f3 b8c6 f1b5'],
    ['Ruy Lopez: Closed', 'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8'],
    ['Ruy Lopez: Berlin Defence', 'e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f6e4 d2d4 e4d6'],
    ['Italian Game', 'e2e4 e7e5 g1f3 b8c6 f1c4'],
    ['Giuoco Piano', 'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d4 e5d4 c3d4 c5b4'],
    ['Two Knights Defence', 'e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 c6a5'],
    ['Scotch Game', 'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4'],
    ['Scotch Game: Mieses Variation', 'e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 g8f6 d4c6 b7c6 e4e5 d8e7 d1e2 f6d5 c2c4'],
    ['Four Knights Game', 'e2e4 e7e5 g1f3 b8c6 b1c3 g8f6 f1b5'],
    ['Petrov’s Defence', 'e2e4 e7e5 g1f3 g8f6 f3e5 d7d6 e5f3 f6e4 d2d4 d6d5 f1d3 f8e7 e1g1 b8c6'],
    ['Philidor Defence', 'e2e4 e7e5 g1f3 d7d6 d2d4 g8f6 b1c3 b8d7'],
    ['King’s Gambit', 'e2e4 e7e5 f2f4'],
    ['King’s Gambit Accepted', 'e2e4 e7e5 f2f4 e5f4 g1f3'],
    ['Falkbeer Countergambit', 'e2e4 e7e5 f2f4 d7d5'],
    ['Vienna Game', 'e2e4 e7e5 b1c3 g8f6 f2f4'],
    ['Sicilian Defence', 'e2e4 c7c5'],
    ['Sicilian: Open', 'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3'],
    ['Sicilian: Najdorf', 'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 c1e3 e7e5 d4b3 c8e6'],
    ['Sicilian: Dragon', 'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6 c1e3 f8g7 f2f3 e8g8'],
    ['Sicilian: Sveshnikov', 'e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 g8f6 b1c3 e7e5 d4b5 d7d6'],
    ['Sicilian: Taimanov / Kan', 'e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 b8c6 b1c3 d8c7'],
    ['Sicilian: Closed', 'e2e4 c7c5 b1c3 b8c6 g2g3 g7g6 f1g2 f8g7'],
    ['Sicilian: Alapin', 'e2e4 c7c5 c2c3 g8f6 e4e5 f6d5 d2d4 c5d4 g1f3'],
    ['Sicilian: Smith-Morra Gambit', 'e2e4 c7c5 d2d4 c5d4 c2c3 d4c3 b1c3'],
    ['French Defence', 'e2e4 e7e6 d2d4 d7d5'],
    ['French: Winawer', 'e2e4 e7e6 d2d4 d7d5 b1c3 f8b4 e4e5 c7c5 a2a3 b4c3 b2c3'],
    ['French: Classical', 'e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 c1g5 f8e7 e4e5 f6d7'],
    ['French: Advance', 'e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6 g1f3'],
    ['French: Tarrasch', 'e2e4 e7e6 d2d4 d7d5 b1d2 g8f6 e4e5 f6d7'],
    ['French: Exchange', 'e2e4 e7e6 d2d4 d7d5 e4d5 e6d5 g1f3'],
    ['Caro-Kann Defence', 'e2e4 c7c6 d2d4 d7d5'],
    ['Caro-Kann: Classical', 'e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 c8f5 e4g3 f5g6'],
    ['Caro-Kann: Advance', 'e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6 f1e2'],
    ['Caro-Kann: Panov Attack', 'e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 c2c4 g8f6 b1c3 e7e6'],
    ['Scandinavian Defence', 'e2e4 d7d5 e4d5 d8d5 b1c3 d5a5'],
    ['Scandinavian: Modern', 'e2e4 d7d5 e4d5 g8f6 d2d4 f6d5'],
    ['Alekhine’s Defence', 'e2e4 g8f6 e4e5 f6d5 d2d4 d7d6'],
    ['Pirc Defence', 'e2e4 d7d6 d2d4 g8f6 b1c3 g7g6'],
    ['Modern Defence', 'e2e4 g7g6 d2d4 f8g7'],
    ['Queen’s Pawn Game', 'd2d4'],
    ['Queen’s Gambit', 'd2d4 d7d5 c2c4'],
    ['Queen’s Gambit Declined', 'd2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3 b8d7'],
    ['Queen’s Gambit Accepted', 'd2d4 d7d5 c2c4 d5c4 g1f3 g8f6 e2e3 e7e6 f1c4 c7c5'],
    ['Slav Defence', 'd2d4 d7d5 c2c4 c7c6 g1f3 g8f6 b1c3 d5c4 a2a4 c8f5'],
    ['London System', 'd2d4 d7d5 g1f3 g8f6 c1f4 e7e6 e2e3 c7c5 c2c3 b8c6'],
    ['London System (vs Indian)', 'd2d4 g8f6 c1f4'],
    ['Trompowsky Attack', 'd2d4 g8f6 c1g5'],
    ['Indian Defence', 'd2d4 g8f6'],
    ['Nimzo-Indian Defence', 'd2d4 g8f6 c2c4 e7e6 b1c3 f8b4 e2e3 e8g8 f1d3 d7d5 g1f3 c7c5'],
    ['Queen’s Indian Defence', 'd2d4 g8f6 c2c4 e7e6 g1f3 b7b6 g2g3 c8b7 f1g2 f8e7'],
    ['Catalan Opening', 'd2d4 g8f6 c2c4 e7e6 g2g3 d7d5 f1g2 f8e7 g1f3 e8g8'],
    ['King’s Indian Defence', 'd2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6 g1f3 e8g8 f1e2 e7e5'],
    ['Grünfeld Defence', 'd2d4 g8f6 c2c4 g7g6 b1c3 d7d5 c4d5 f6d5 e2e4 d5c3 b2c3 f8g7'],
    ['Benoni Defence', 'd2d4 g8f6 c2c4 c7c5 d4d5 e7e6 b1c3 e6d5 c4d5 d7d6'],
    ['Dutch Defence', 'd2d4 f7f5 g2g3 g8f6 f1g2 e7e6 g1f3 f8e7 e1g1 e8g8'],
    ['English Opening', 'c2c4'],
    ['English: Reversed Sicilian', 'c2c4 e7e5 b1c3 g8f6 g1f3 b8c6'],
    ['English: Four Knights', 'c2c4 e7e5 b1c3 g8f6 g2g3 d7d5 c4d5 f6d5 f1g2'],
    ['English: Symmetrical', 'c2c4 c7c5 g1f3 g8f6 b1c3 b8c6'],
    ['Réti Opening', 'g1f3 d7d5 c2c4'],
    ['King’s Indian Attack', 'g1f3 d7d5 g2g3 g8f6 f1g2 e7e6 e1g1 f8e7'],
    ['Réti: King’s Fianchetto', 'g1f3 g8f6 g2g3 g7g6 f1g2 f8g7 e1g1 e8g8'],
    ['Bird Opening', 'f2f4 d7d5 g1f3 g8f6'],
    ['Larsen Opening', 'b2b3 e7e5 c1b2 b8c6'],
  ];
  const BOOK_SET = new Set(); // every prefix of every line
  const BOOK_NAMES = new Map(); // full line key -> opening name
  for (const [name, line] of BOOK_LINES) {
    const mv = line.split(' ');
    for (let i = 1; i <= mv.length; i++) BOOK_SET.add(mv.slice(0, i).join(' '));
    BOOK_NAMES.set(line, name);
  }
  /** deepest named opening that the played sequence has reached */
  function openingFor(uciSeq) {
    for (let i = uciSeq.length; i >= 1; i--) {
      const nm = BOOK_NAMES.get(uciSeq.slice(0, i).join(' '));
      if (nm) return nm;
    }
    return null;
  }

  /* ══════════════════════════ Small helpers ══════════════════════════ */
  const PN = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
  const an = (w) => (/^[aeiou]/i.test(w) ? 'an ' : 'a ') + w;
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const sameUci = (a, b) => !!a && !!b && a.slice(0, 4) === b.slice(0, 4);

  /** White's winning chance in % from centipawns (Lichess curve) */
  function winPct(cp) {
    return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamp(cp, -3000, 3000))) - 1);
  }
  /* ── How strict the accuracy score is. Tuned on real Stockfish-analysed games: clean
        engine play stays ≈99 %, while a side with 2–3 blunders lands around 45–60 %.
        Lichess' own values would be decay 0.04354, tolerance 0, cpFloor 0, meanWeight 0.5,
        harshPower −1 (those are the "forgiving" numbers this file used before). */
  const SCORING = {
    decay: 0.06,        // how fast a move's accuracy falls per 1 % of win chance lost
    tolerance: 0.6,     // win-% of engine noise forgiven on every move
    cpFloor: 0.03,      // pseudo win-% lost per centipawn dropped (counted up to 800 cp)
    meanWeight: 0.5,    // share of the volatility-weighted mean in the game score
    harshPower: -2,     // power-mean exponent for the rest (−1 = harmonic, −2 = much harsher)
  };
  // A label always implies at least this much loss (e.g. a missed forced mate is a "mistake")
  const LABEL_MIN_LOSS = { inaccuracy: 5.01, mistake: 10.01, blunder: 20.01 };

  /** accuracy of one move from the (pseudo) win-chance it lost */
  function moveAccuracy(loss) {
    return clamp(103.1668 * Math.exp(-SCORING.decay * Math.max(0, loss - SCORING.tolerance)) - 3.1669, 0, 100);
  }

  function fmtEval(e) {
    if (!e) return '…';
    if (e.mate !== null && e.mate !== undefined) {
      if (e.mate === 0) return '#';
      return (e.mate > 0 ? '+' : '−') + 'M' + Math.abs(e.mate);
    }
    const v = e.cp / 100;
    return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1);
  }

  const mateForMover = (e, mover) =>
    !!e && e.mate !== null && e.mate !== undefined &&
    (e.mate === 0 ? e.cp > 0 === (mover === 'w') : e.mate > 0 === (mover === 'w'));
  const mateAgainst = (e, mover) => !!e && e.mate !== null && e.mate !== undefined && !mateForMover(e, mover);

  /* ══════════════════════════ SAN with disambiguation ══════════════════════════ */
  function toSan(pre, move, promo, legal) {
    const post = applyMove(pre, move, promo || 'q');
    const check = isInCheck(post, post.turn);
    const mate = check && legalMoves(post).length === 0;
    let base;
    if (move.castle) base = move.castle === 'k' ? 'O-O' : 'O-O-O';
    else {
      const piece = pre.board[move.from[0]][move.from[1]];
      const cap = !!pre.board[move.to[0]][move.to[1]] || !!move.enPassant;
      const sq = algebra(move.to[0], move.to[1]);
      const file = 'abcdefgh'[move.from[1]];
      if (piece.t === 'p') {
        base = (cap ? file + 'x' : '') + sq;
        if (move.to[0] === 0 || move.to[0] === 7) base += '=' + (promo || 'q').toUpperCase();
      } else {
        const others = (legal || legalMoves(pre)).filter(
          (m) => m !== move && !m.castle && m.to[0] === move.to[0] && m.to[1] === move.to[1] &&
            pre.board[m.from[0]][m.from[1]].t === piece.t && (m.from[0] !== move.from[0] || m.from[1] !== move.from[1])
        );
        let dis = '';
        if (others.length) {
          const sameFile = others.some((m) => m.from[1] === move.from[1]);
          const sameRank = others.some((m) => m.from[0] === move.from[0]);
          if (!sameFile) dis = file;
          else if (!sameRank) dis = String(8 - move.from[0]);
          else dis = file + (8 - move.from[0]);
        }
        base = piece.t.toUpperCase() + dis + (cap ? 'x' : '') + sq;
      }
    }
    return base + (mate ? '#' : check ? '+' : '');
  }

  /* ══════════════════════════ Replay a game from its UCI list ══════════════════════════ */
  function replay(ucis) {
    const states = [createGameState()];
    const moves = [];
    const legalCounts = [];
    for (const u of ucis) {
      const s = states[states.length - 1];
      const legal = legalMoves(s);
      const fc = u.charCodeAt(0) - 97, fr = 8 - +u[1], tc = u.charCodeAt(2) - 97, tr = 8 - +u[3];
      const move = legal.find((m) => m.from[0] === fr && m.from[1] === fc && m.to[0] === tr && m.to[1] === tc);
      if (!move) break;
      const piece = s.board[fr][fc];
      const isPromo = piece.t === 'p' && (tr === 0 || tr === 7);
      const promo = isPromo ? u[4] || 'q' : '';
      legalCounts.push(legal.length);
      moves.push({ uci: moveToUci(move, promo), move, promo, san: toSan(s, move, promo, legal) });
      states.push(applyMove(s, move, promo || 'q'));
    }
    return { states, moves, legalCounts };
  }

  /* ══════════════════════════ Static exchange (for sacrifices / hanging pieces) ══════════════════════════ */
  function attackersOn(board, r, c, color) {
    const probe = { board, ep: null, castling: { w: { k: false, q: false }, b: { k: false, q: false } } };
    const vals = [];
    for (let i = 0; i < 8; i++)
      for (let j = 0; j < 8; j++) {
        const p = board[i][j];
        if (!p || p.c !== color || (i === r && j === c)) continue;
        if (pseudoMoves(probe, i, j, true).some((m) => m.to[0] === r && m.to[1] === c)) vals.push(PIECE_VALUE[p.t]);
      }
    return vals.sort((a, b) => a - b);
  }

  /** Material the side `by` nets by capturing whatever stands on (r,c), assuming best exchange. 0 if nothing to win. */
  function seeSquare(s, r, c, by, detail) {
    const victim = s.board[r][c];
    if (!victim || victim.c === by) return detail ? { gain: 0, defended: false } : 0;
    const A = attackersOn(s.board, r, c, by);
    if (!A.length) return detail ? { gain: 0, defended: false } : 0;
    const probeBoard = s.board.map((row) => row.slice());
    probeBoard[r][c] = { c: by, t: 'p' }; // dummy enemy so the victim's side "attacks" the square
    const D = attackersOn(probeBoard, r, c, victim.c);
    const gain = [PIECE_VALUE[victim.t]];
    let onSquare = A[0];
    let ai = 1, di = 0, defTurn = true;
    for (;;) {
      const list = defTurn ? D : A;
      const idx = defTurn ? di : ai;
      if (idx >= list.length) break;
      gain.push(onSquare - gain[gain.length - 1]);
      onSquare = list[idx];
      if (defTurn) di++; else ai++;
      defTurn = !defTurn;
    }
    for (let k = gain.length - 1; k > 0; k--) gain[k - 1] = -Math.max(-gain[k - 1], gain[k]);
    const net = Math.max(0, gain[0]);
    return detail ? { gain: net, defended: D.length > 0 } : net;
  }

  /** Did `mover` give up real material with this move (a piece that can be won back by force is not a sacrifice)? */
  function sacrificeInfo(pre, move, post, mover) {
    const piece = pre.board[move.from[0]][move.from[1]];
    if (!piece || piece.t === 'p' || piece.t === 'k' || move.castle) return null;
    const cap = pre.board[move.to[0]][move.to[1]];
    const got = cap ? PIECE_VALUE[cap.t] : 0;
    const lost = seeSquare(post, move.to[0], move.to[1], opponentOf(mover));
    if (lost - got >= 200) return { piece: PN[piece.t], sq: algebra(move.to[0], move.to[1]), net: lost - got };
    return null;
  }

  /* ══════════════════════════ Accuracy ══════════════════════════ */
  function volatilityWeights(wins) {
    const n = wins.length - 1;
    const w = clamp(Math.floor(wins.length / 10), 2, 8);
    const out = [];
    for (let i = 0; i < n; i++) {
      const win = wins.slice(i, i + w);
      if (win.length < 2) { out.push(0.5); continue; }
      const mean = win.reduce((a, b) => a + b, 0) / win.length;
      const sd = Math.sqrt(win.reduce((a, b) => a + (b - mean) * (b - mean), 0) / win.length);
      out.push(clamp(sd, 0.5, 12));
    }
    return out;
  }

  function summarize(job) {
    const n = job.replay.moves.length;
    const rows = job.rows;
    for (let i = 0; i < n; i++) if (!rows[i]) return null;
    const wins = job.evals.map((e) => winPct(e.cp));
    const weights = volatilityWeights(wins);
    const out = { w: { acc: 0, counts: {}, moves: 0 }, b: { acc: 0, counts: {}, moves: 0 } };
    for (const color of ['w', 'b']) {
      let sw = 0, swa = 0, harsh = 0, cnt = 0;
      rows.forEach((r, i) => {
        if (r.color !== color) return;
        out[color].counts[r.cls] = (out[color].counts[r.cls] || 0) + 1;
        if (r.cls === 'forced') return; // the only legal move: nothing to judge, so it must not pad the score
        const wgt = weights[i];
        sw += wgt;
        swa += wgt * r.acc;
        harsh += Math.pow(Math.max(r.acc, 1), SCORING.harshPower);
        cnt++;
      });
      out[color].moves = cnt;
      if (!cnt) { out[color].acc = 100; continue; }
      const mean = swa / sw;                                   // volatility-weighted mean
      const worst = Math.pow(harsh / cnt, 1 / SCORING.harshPower); // power mean: dominated by the worst moves
      out[color].acc = SCORING.meanWeight * mean + (1 - SCORING.meanWeight) * worst;
    }
    return out;
  }

  /* ══════════════════════════ Per-move judgement ══════════════════════════ */
  function classifyMove(job, i) {
    const { states, moves, legalCounts } = job.replay;
    const pre = states[i], post = states[i + 1], mv = moves[i];
    const mover = pre.turn, opp = opponentOf(mover);
    const before = job.evals[i], after = job.evals[i + 1];
    const mw = (cp) => (mover === 'w' ? winPct(cp) : 100 - winPct(cp));
    const lines = before.lines || [];
    const top = lines[0] || null;
    const second = lines[1] || null;
    const isTop = !!top && sameUci(mv.uci, top.uci);
    const wB = mw(before.cp);
    // Cross-check the engine's own line against the evaluation of the position AFTER the move.
    // If the two disagree a lot, the "best move" was probably a search error, so trust the
    // position that was actually reached and flag the move for a deeper re-check.
    const wAfter = mw(after.cp);
    const mcp = (cp) => (mover === 'w' ? cp : -cp); // centipawns from the mover's point of view
    let src; // which evaluation describes the position the player actually reached
    if (isTop) src = (wB - wAfter > 8) ? after : before;
    else if (second && sameUci(mv.uci, second.uci)) src = (mw(second.cp) - wAfter > 8) ? after : second;
    else src = after;
    const wA = mw(src.cp);
    const disputed = (isTop || (second && sameUci(mv.uci, second.uci))) && (wB - wAfter > 8);
    // loss = the bigger of (a) win chance given up and (b) a centipawn-based floor. The win-chance
    // curve goes flat once a game is decided, so (a) alone calls "+9 → +3" free; (b) does not.
    // Mate scores are left to (a) and to the missed-mate / allowed-mate rules below.
    const cpLoss = Math.max(0, mcp(before.cp) - mcp(src.cp));
    const noMate = (before.mate === null || before.mate === undefined) && (src.mate === null || src.mate === undefined);
    let loss = Math.max(0, wB - wA, noMate ? SCORING.cpFloor * Math.min(cpLoss, 800) : 0);
    const gap = second ? wB - mw(second.cp) : 0;

    const missedMate = mateForMover(before, mover) && !isTop && !mateForMover(after, mover);
    const allowedMate = mateAgainst(after, mover) && !mateAgainst(before, mover);

    let cls;
    let sac = null;
    if (legalCounts[i] === 1) cls = 'forced';
    else if (job.book[i]) cls = 'book';
    else {
      if (loss > 20) cls = 'blunder';
      else if (loss > 10) cls = 'mistake';
      else if (loss > 5) cls = 'inaccuracy';
      else if (isTop) cls = 'best';
      else if (loss > 2) cls = 'good';
      else cls = 'excellent';

      if (missedMate && ['best', 'excellent', 'good', 'inaccuracy'].includes(cls)) cls = 'mistake';
      if (allowedMate && cls !== 'blunder') {
        if (wB >= 25) cls = 'blunder';
        // Already lost? Walking into a SHORT forced mate that the engine's best line avoids is still
        // a bad move (the win-chance curve is flat down there, so it would otherwise look free).
        else if (Math.abs(after.mate) <= 1) cls = 'blunder';                       // mated next move
        else if (Math.abs(after.mate) <= 3 && cls !== 'mistake') cls = 'mistake';  // mated within 3
      }

      if (cls === 'best' || cls === 'excellent') {
        sac = sacrificeInfo(pre, mv.move, post, mover);
        if (sac && wB <= 90 && wA >= 45 && loss <= 2) cls = 'brilliant';
        else if (isTop && gap >= 15 && wB <= 92 && cls === 'best') cls = 'great';
      }
    }

    // a label that was raised by a rule (missed / allowed mate) must also cost accuracy
    if (LABEL_MIN_LOSS[cls]) loss = Math.max(loss, LABEL_MIN_LOSS[cls]);

    // ----- what to say about it -----
    const bestMove = top && !isTop ? findInState(pre, top.uci) : null;
    const bestSan = bestMove ? toSan(pre, bestMove.move, bestMove.promo) : null;
    let threat = null;
    if (['inaccuracy', 'mistake', 'blunder'].includes(cls) && after.bestUci) {
      const rep = findInState(post, after.bestUci);
      if (rep) {
        const target = post.board[rep.move.to[0]][rep.move.to[1]];
        const see = target && target.c === mover ? seeSquare(post, rep.move.to[0], rep.move.to[1], opp, true) : null;
        if (see && see.gain >= 200) {
          const repSan = toSan(post, rep.move, rep.promo);
          const sq = algebra(rep.move.to[0], rep.move.to[1]);
          threat = see.defended
            ? `${repSan} wins material: the ${PN[target.t]} on ${sq} is lost in the exchange.`
            : rep.move.to[0] === mv.move.to[0] && rep.move.to[1] === mv.move.to[1]
              ? `The ${PN[target.t]} on ${sq} is left hanging — ${repSan} wins it.`
              : `${repSan} now wins your undefended ${PN[target.t]}.`;
        }
      }
    }

    const ctx = { gapToBest: loss, mating: mateForMover(before, mover), cls, san: mv.san, bestSan, bestEval: top, isTop, wB, wA, gap, sac, missedMate, allowedMate, threat, before, after, opening: job.openingAt[i] };
    return {
      ply: i, color: mover, san: mv.san, uci: mv.uci, cls, loss, disputed, acc: moveAccuracy(loss),
      wB, wA, bestUci: top ? top.uci : null, bestSan, isTop,
      bestEvalText: top && !isTop ? fmtEval(top) : null,
      comment: buildComment(ctx),
    };
  }

  /** true when the engine had a better move than the one played (book / forced moves are never second-guessed) */
  function hasBetter(row) {
    return !!row && !!row.bestUci && !row.isTop && row.cls !== 'book' && row.cls !== 'forced';
  }

  function findInState(s, uci) {
    if (!uci) return null;
    const fc = uci.charCodeAt(0) - 97, fr = 8 - +uci[1], tc = uci.charCodeAt(2) - 97, tr = 8 - +uci[3];
    const move = legalMoves(s).find((m) => m.from[0] === fr && m.from[1] === fc && m.to[0] === tr && m.to[1] === tc);
    if (!move) return null;
    const piece = s.board[fr][fc];
    const promo = piece.t === 'p' && (tr === 0 || tr === 7) ? uci[4] || 'q' : '';
    return { move, promo };
  }

  function buildComment(c) {
    const lab = CLASS_META[c.cls].label.toLowerCase();
    switch (c.cls) {
      case 'book':
        return `${c.san} is a book move${c.opening ? ` in the ${c.opening}` : ''}.`;
      case 'forced':
        return `${c.san} is the only legal move.`;
      case 'brilliant':
        return `${c.san} is brilliant! Offering your ${c.sac.piece} on ${c.sac.sq} costs material, yet the engine confirms it is the strongest idea in the position.`;
      case 'great':
        return `${c.san} is a great find — the only move that keeps the position healthy. Every alternative gives up at least ${Math.round(c.gap)}% of your winning chances.`;
      case 'best':
        if (c.san.endsWith('#')) return `${c.san} is checkmate!`;
        return `${c.san} is the best move.` + (c.mating ? ' It keeps the forced mate going.' : '');
      case 'excellent':
      case 'good':
        return `${c.san} is ${lab}, but not the best move.` + (c.bestSan ? ` ${c.bestSan} was ${c.gapToBest >= 1 ? 'more accurate' : 'slightly stronger'}.` : '');
      default: {
        const s = [`${c.san} is ${an(lab)}.`];
        if (c.missedMate) s.push(`You had a forced mate in ${Math.abs(c.before.mate)}${c.bestSan ? ' starting with ' + c.bestSan : ''}.`);
        else if (c.allowedMate) s.push(`This allows a forced mate in ${Math.abs(c.after.mate)}.`);
        else if (c.threat) s.push(c.threat);
        else if (c.wB >= 65 && c.wA < 50) s.push('You let a winning advantage slip.');
        else if (c.wB >= 45 && c.wA < 30) s.push('This hands your opponent a clear advantage.');
        else if (c.wB >= 30 && c.wA < 15) s.push('The position is now close to lost.');
        if (c.bestSan && !c.missedMate) s.push(`${c.bestSan} was best (${fmtEval(c.bestEval)}).`);
        return s.join(' ');
      }
    }
  }

  /* ══════════════════════════ Analysis job ══════════════════════════ */
  let job = null;

  function gameUci(s) {
    if (!s) return [];
    if (s.uci && s.uci.length) return s.uci.slice();
    return (s.rawMoves || []).map((r) => moveToUci(r.move, r.promotion));
  }

  function posKey(s) {
    return positionKey(s);
  }

  function makeJob(ucis) {
    const j = {
      key: ucis.join(' '), ucis, status: 'running', done: 0, total: 0,
      evals: [], rows: [], summary: null, replay: null, book: [], openingAt: [], opening: null,
      phase: 'scan', subs: new Set(), cancelled: false, error: null, live: true,
    };
    j.replay = replay(ucis);
    const n = j.replay.moves.length;
    j.total = n + 1;
    // opening book flags
    let inBook = true;
    const seq = [];
    for (let i = 0; i < n; i++) {
      seq.push(j.replay.moves[i].uci.slice(0, 4));
      inBook = inBook && BOOK_SET.has(seq.join(' '));
      j.book[i] = inBook;
      j.openingAt[i] = openingFor(seq);
    }
    j.opening = openingFor(seq);
    return j;
  }

  function notify(j) {
    j.subs.forEach((fn) => { try { fn(j); } catch (e) { console.error(e); } });
  }

  async function runJob(j) {
    try {
      await ReviewEngine.init();
      ReviewEngine.newGame();
      const n = j.replay.moves.length;
      const cache = new Map();
      notify(j);
      for (let i = 0; i <= n; i++) {
        if (j.cancelled || !j.live) { j.status = 'cancelled'; return; }
        const s = j.replay.states[i];
        const key = posKey(s);
        let ev = cache.get(key);
        if (!ev) {
          ev = await ReviewEngine.analyze(s, i);
          cache.set(key, ev);
        }
        j.evals[i] = ev;
        j.done = i + 1;
        if (i >= 1) j.rows[i - 1] = classifyMove(j, i - 1);
        notify(j);
      }
      await verifyKeyMoments(j);
      if (j.cancelled || !j.live) { j.status = 'cancelled'; return; }
      j.phase = 'done';
      j.summary = summarize(j);
      j.status = 'done';
      notify(j);
    } catch (err) {
      if (err && err.message === 'aborted') { j.status = 'cancelled'; return; }
      console.error('Review failed:', err);
      j.status = 'error';
      j.error = err;
      notify(j);
    }
  }

  /** Re-search the positions around every suspicious verdict with more time/depth, then re-judge.
      This removes one-off search errors (a "blunder" that the engine only thought was one at low depth). */
  async function verifyKeyMoments(j) {
    const n = j.replay.moves.length;
    const flagged = [];
    j.rows.forEach((r, i) => {
      if (r && (r.disputed || ['inaccuracy', 'mistake', 'blunder', 'brilliant', 'great'].includes(r.cls))) flagged.push(i);
    });
    if (!flagged.length) return;
    const todo = flagged.slice(0, 24);
    j.phase = 'verify';
    j.verifyTotal = todo.length;
    j.verifyDone = 0;
    notify(j);
    for (const i of todo) {
      if (j.cancelled || !j.live) return;
      j.evals[i] = await ReviewEngine.analyze(j.replay.states[i], i, 3);
      j.evals[i + 1] = await ReviewEngine.analyze(j.replay.states[i + 1], i + 1, 3);
      for (const k of [i - 1, i, i + 1]) if (k >= 0 && k < n) j.rows[k] = classifyMove(j, k);
      j.verifyDone++;
      notify(j);
    }
  }

  function cancelJob(j) {
    if (!j) return;
    j.cancelled = true;
    if (j.status === 'running') ReviewEngine.abort();
  }

  function ensureJob() {
    const ucis = gameUci(reviewing ? savedState : state);
    const key = ucis.join(' ');
    if (job && job.key === key && job.status !== 'error' && job.status !== 'cancelled') return job;
    if (job) cancelJob(job);
    job = makeJob(ucis);
    runJob(job);
    return job;
  }

  /** A new game replaced the one being analysed → stop wasting CPU */
  function watchdog() {
    if (!job || job.status !== 'running') return;
    if (typeof state === 'undefined') return;
    const cur = reviewing ? savedState : state;
    const still = cur && gameUci(cur).join(' ') === job.ucis.join(' ');
    if (!still) { job.live = false; cancelJob(job); }
  }
  setInterval(watchdog, 1000);

  /* Headless entry point (tests, future features) */
  async function analyzeHeadless(ucis) {
    const j = makeJob(ucis);
    await runJob(j);
    return { rows: j.rows, evals: j.evals, summary: j.summary, opening: j.opening, moves: j.replay.moves.map((m) => m.san), status: j.status };
  }

  /* ══════════════════════════ UI ══════════════════════════ */
  let reviewing = false;
  let savedState = null;
  let savedHidden = [];
  let panel = null;
  let view = { ply: 0, showBest: false };
  let subscribedJob = null;

  const ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'forced', 'inaccuracy', 'mistake', 'blunder'];
  const SHOW_IN_LIST = new Set(['brilliant', 'great', 'inaccuracy', 'mistake', 'blunder']);

  function sideName(color) {
    const el = $(color === 'w' ? '#whiteName' : '#blackName');
    const t = el ? el.textContent.trim() : '';
    return t || (color === 'w' ? 'White' : 'Black');
  }

  function buildPanel() {
    panel = document.createElement('aside');
    panel.id = 'reviewPanel';
    panel.className = 'rv-panel';
    panel.setAttribute('aria-label', 'Game review');
    panel.innerHTML = `
      <header class="rv-head">
        <div class="rv-title"><b>Game review</b><span id="rvEngine" class="rv-sub"></span></div>
        <button type="button" class="rv-close" data-act="close">Close</button>
      </header>
      <div class="rv-progress" id="rvProgress"><div class="rv-track"><i></i></div><span></span></div>
      <section class="rv-acc" id="rvAcc"></section>
      <section class="rv-eval"><div class="rv-bar"><i id="rvBarFill"></i></div><b id="rvEvalNum">0.0</b></section>
      <section class="rv-coach" id="rvCoach"></section>
      <nav class="rv-nav" aria-label="Move navigation">
        <button type="button" data-act="first" title="Start (Home)">⏮</button>
        <button type="button" data-act="prev" title="Previous (←)">◀</button>
        <button type="button" data-act="next" title="Next (→)">▶</button>
        <button type="button" data-act="last" title="End (End)">⏭</button>
        <button type="button" data-act="flip" title="Flip board">⇅</button>
      </nav>
      <svg class="rv-graph" id="rvGraph" viewBox="0 0 300 64" preserveAspectRatio="none" aria-label="Evaluation graph"></svg>
      <button type="button" class="rv-key" data-act="nextkey">Next mistake</button>
      <section class="rv-counts" id="rvCounts"></section>
      <ol class="rv-moves" id="rvMoves"></ol>`;
    panel.addEventListener('click', onPanelClick);
    // keyboard: Enter / Space on a focused move-type row or count does the same as a click
    panel.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const t = e.target.closest && e.target.closest('[data-jump]');
      if (!t) return;
      e.preventDefault();
      jumpToClass(t.dataset.jump, t.dataset.side || 'any');
      revealBoard();
    });
    injectJumpStyle();
    const g = panel.querySelector('#rvGraph');
    g.addEventListener('pointerdown', (e) => {
      const rect = g.getBoundingClientRect();
      const n = job.replay.moves.length;
      goTo(Math.round(((e.clientX - rect.left) / rect.width) * n));
    });
  }

  function layoutEnter() {
    const gv = $('#gameView');
    if (!gv) return;
    const shell = gv.querySelector('.game-shell') || gv;
    shell.append(panel);
    const boardEl = $('#board');
    let keep = boardEl;
    while (keep && keep.parentElement !== shell) keep = keep.parentElement;
    savedHidden = [];
    if (keep) {
      [...shell.children].forEach((ch) => {
        if (ch === keep || ch === panel) return;
        savedHidden.push([ch, ch.style.display]);
        ch.style.display = 'none';
      });
    }
    gv.classList.add('reviewing');
  }

  /** stacked layout (panel under the board): bring the board back into view so the move is seen */
  function revealBoard() {
    if (window.matchMedia && window.matchMedia('(max-width: 860px)').matches) {
      const fr = $('#board') && $('#board').closest('.board-frame');
      if (fr && fr.scrollIntoView) fr.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function onPanelClick(e) {
    const cell = e.target.closest('[data-ply]');
    if (cell) {
      goTo(+cell.dataset.ply);
      revealBoard();
      return;
    }
    // move-types table: click a row (any side) or a count (that side only) to see that move
    const jump = e.target.closest('[data-jump]');
    if (jump) {
      jumpToClass(jump.dataset.jump, jump.dataset.side || 'any');
      revealBoard();
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const n = job.replay.moves.length;
    switch (b.dataset.act) {
      case 'close': closeReview(); break;
      case 'first': goTo(0); break;
      case 'prev': goTo(view.ply - 1); break;
      case 'next': goTo(view.ply + 1); break;
      case 'last': goTo(n); break;
      case 'flip': flipped = !flipped; render(); paintOverlays(); break;
      case 'best': view.showBest = !view.showBest; paintOverlays(); updateCoach(); break;
      case 'nextkey': jumpToKey(); break;
      default: break;
    }
  }

  function onKey(e) {
    if (!reviewing || !job) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName || '')) return;
    const n = job.replay.moves.length;
    if (e.key === 'ArrowLeft') { goTo(view.ply - 1); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { goTo(view.ply + 1); e.preventDefault(); }
    else if (e.key === 'Home') { goTo(0); e.preventDefault(); }
    else if (e.key === 'End') { goTo(n); e.preventDefault(); }
    else if (e.key === 'Escape') closeReview();
  }
  document.addEventListener('keydown', onKey);

  function rebindJob() {
    if (subscribedJob) subscribedJob.subs.delete(onJobUpdate);
    job = ensureJob();
    subscribedJob = job;
    job.subs.add(onJobUpdate);
  }

  function jumpToKey() {
    const rows = job.rows;
    const n = rows.length;
    const bad = (r) => r && (r.cls === 'mistake' || r.cls === 'blunder');
    for (let k = 1; k <= n; k++) {
      const idx = (view.ply + k - 1) % n; // ply view.ply+k shows move index view.ply+k-1
      if (bad(rows[idx])) { goTo(idx + 1); return; }
    }
  }

  /* ----- move-types table → jump to the moves of one type ----- */
  let lastJump = null; // { cls, side, ply } — the last move shown through the table

  /** plies (1-based, = the position AFTER the move) of every move of this grade, optionally for one side */
  function movesOfClass(cls, side) {
    const hits = [];
    job.rows.forEach((r, i) => {
      if (r && r.cls === cls && (side === 'any' || r.color === side)) hits.push(i + 1);
    });
    return hits;
  }

  /** First click shows the first such move; clicking the same cell again steps to the next one (and wraps). */
  function jumpToClass(cls, side) {
    if (!reviewing || !job) return;
    const hits = movesOfClass(cls, side);
    if (!hits.length) return;
    const again = lastJump && lastJump.cls === cls && lastJump.side === side && lastJump.ply === view.ply;
    let idx = 0;
    if (again) {
      idx = hits.findIndex((p) => p > view.ply);
      if (idx < 0) idx = 0;
    }
    lastJump = { cls, side, ply: hits[idx] };
    goTo(hits[idx]);
  }

  function injectJumpStyle() {
    if (document.getElementById('rv-jump-style')) return;
    const st = document.createElement('style');
    st.id = 'rv-jump-style';
    st.textContent =
      '.rv-counts [data-jump]{cursor:pointer}' +
      '.rv-counts li[data-jump]:hover{background:rgba(128,128,128,.14)}' +
      '.rv-counts b[data-jump]:hover{background:rgba(129,182,76,.28);box-shadow:0 0 0 1px rgba(129,182,76,.55);border-radius:6px}' +
      '.rv-counts li.rv-jump-on{background:rgba(129,182,76,.13)}' +
      '.rv-counts b.rv-jump-on{background:rgba(129,182,76,.38);box-shadow:0 0 0 1px #81b64c;border-radius:6px}' +
      '.rv-counts [data-jump]:focus-visible{outline:2px solid #81b64c;outline-offset:1px;border-radius:6px}' +
      '.rv-jump-note{margin:6px 2px 0;font-size:12px;opacity:.8}' +
      '.rv-notbest{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:8px 0 2px;padding:7px 10px;border-radius:8px;font-size:13px;background:rgba(129,182,76,.12);border:1px solid rgba(129,182,76,.45)}' +
      '.rv-notbest .rv-nb-x{color:#e4584a;font-weight:700}' +
      '.rv-notbest .rv-nb-best{color:#81b64c;font-weight:700}' +
      '.rv-notbest em{font-style:normal;opacity:.85;font-weight:600}';
    document.head.appendChild(st);
  }

  function goTo(ply) {
    if (!reviewing || !job) return;
    const n = job.replay.moves.length;
    view.ply = clamp(ply, 0, n);
    view.showBest = true; // the better move (if any) is drawn automatically; the button can hide it
    const snap = cloneState(job.replay.states[view.ply]);
    snap.over = true;
    snap.puzzle = false;
    snap.history = savedState ? savedState.history : snap.history;
    state = snap;
    selected = null;
    legalForSelected = [];
    render();
    paintOverlays();
    const keepScroll = panel ? panel.scrollTop : 0;
    updatePanel();
    if (panel) panel.scrollTop = keepScroll;
  }

  function onJobUpdate() {
    if (!reviewing) return;
    updatePanel();
    paintOverlays();
  }

  /* ----- board overlays: classification badge + best-move arrow ----- */
  function paintOverlays() {
    const board = $('#board');
    if (!board || !reviewing) return;
    board.querySelectorAll('.rv-badge, .rv-arrows').forEach((el) => el.remove());
    board.querySelectorAll('.rv-from, .rv-to').forEach((el) => {
      el.classList.remove('rv-from', 'rv-to');
      el.style.removeProperty('--rv-hl');
    });
    const row = view.ply > 0 ? job.rows[view.ply - 1] : null;
    // the move that was just played: both squares get a clear highlight in the grade's colour
    if (view.ply > 0 && state.last) {
      const hl = row && CLASS_META[row.cls] ? CLASS_META[row.cls].color : '';
      [['rv-from', state.last[0]], ['rv-to', state.last[1]]].forEach(([cls, rc]) => {
        const q = board.querySelector(`.square[data-r="${rc[0]}"][data-c="${rc[1]}"]`);
        if (!q) return;
        q.classList.add(cls);
        if (hl) q.style.setProperty('--rv-hl', hl);
      });
    }
    if (row && state.last) {
      const to = state.last[1];
      const sq = board.querySelector(`.square[data-r="${to[0]}"][data-c="${to[1]}"]`);
      const meta = CLASS_META[row.cls];
      if (sq && meta && row.cls !== 'forced') {
        const badge = document.createElement('span');
        badge.className = 'rv-badge';
        badge.textContent = meta.symbol;
        badge.dataset.k = row.cls;
        badge.style.setProperty('--kc', meta.color);
        sq.append(badge);
      }
    }
    if (view.showBest && hasBetter(row)) {
      const f = row.bestUci;
      const pt = (file, rank) => {
        const col = file.charCodeAt(0) - 97, r = 8 - +rank;
        return [(flipped ? 7 - col : col) + 0.5, (flipped ? 7 - r : r) + 0.5];
      };
      const [x1, y1] = pt(f[0], f[1]);
      const [x2, y2] = pt(f[2], f[3]);
      const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len, head = 0.42, hw = 0.3, sw = 0.09;
      const bx = x2 - ux * head, by = y2 - uy * head;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'rv-arrows');
      svg.setAttribute('viewBox', '0 0 8 8');
      svg.innerHTML =
        `<line x1="${x1}" y1="${y1}" x2="${bx}" y2="${by}" stroke="#81b64c" stroke-width="${sw * 2}" stroke-linecap="round" opacity=".9"/>` +
        `<polygon points="${x2},${y2} ${bx - uy * hw},${by + ux * hw} ${bx + uy * hw},${by - ux * hw}" fill="#81b64c" opacity=".9"/>`;
      board.append(svg);
    }
  }

  /* ----- panel sections ----- */
  function updatePanel() {
    if (!panel || !job) return;
    panel.querySelector('#rvEngine').textContent = ' ' + ReviewEngine.engineName;
    updateProgress();
    updateAccuracy();
    updateEvalBar();
    updateCoach();
    updateGraph();
    updateCounts();
    updateMoveList();
  }

  function updateProgress() {
    const el = panel.querySelector('#rvProgress');
    const label = el.querySelector('span');
    if (job.status === 'running') {
      el.classList.remove('hidden');
      el.querySelector('i').style.width = (job.total ? (job.done / job.total) * 100 : 0) + '%';
      if (job.phase === 'verify') {
        el.querySelector('i').style.width = (job.verifyDone / job.verifyTotal) * 100 + '%';
        label.textContent = `Double-checking key moments ${job.verifyDone}/${job.verifyTotal}`;
      } else {
        label.textContent = job.done < 1 ? 'Starting the engine…' : `Analyzing ${job.done} of ${job.total} positions`;
      }
    } else if (job.status === 'error') {
      el.classList.remove('hidden');
      el.querySelector('i').style.width = '0%';
      label.textContent = 'The analysis failed. Reload the page and try again.';
    } else {
      el.classList.add('hidden');
    }
  }

  function updateAccuracy() {
    const el = panel.querySelector('#rvAcc');
    const sm = job.summary;
    const card = (color) => {
      const v = sm ? sm[color].acc.toFixed(1) : '…';
      return `<div class="rv-acc-card ${color === 'w' ? 'white' : 'black'}">
        <span class="rv-acc-name">${esc(sideName(color))}</span>
        <b>${v}${sm ? '<small>%</small>' : ''}</b>
        <span class="rv-acc-label">accuracy</span></div>`;
    };
    el.innerHTML = card('w') + card('b');
  }

  function evalAt(ply) {
    return job.evals[ply] || null;
  }

  function updateEvalBar() {
    const e = evalAt(view.ply);
    const w = e ? winPct(e.cp) : 50;
    panel.querySelector('#rvBarFill').style.width = w + '%';
    panel.querySelector('#rvEvalNum').textContent = e ? fmtEval(e) : '…';
  }

  function updateCoach() {
    const el = panel.querySelector('#rvCoach');
    const rep = job.replay;
    const ply = view.ply;
    const n = rep.moves.length;
    if (ply === 0) {
      el.innerHTML = `<p class="rv-text">${
        job.opening ? `Opening: <b>${esc(job.opening)}</b>. ` : ''
      }Step through the game with the arrows or ← →. Moves are graded against the engine’s best play.</p>`;
      return;
    }
    const mv = rep.moves[ply - 1];
    const num = Math.floor((ply - 1) / 2) + 1;
    const tag = (ply - 1) % 2 ? `${num}…` : `${num}.`;
    const row = job.rows[ply - 1];
    if (!row) {
      el.innerHTML = `<div class="rv-coach-top"><span class="rv-mv">${tag} ${esc(mv.san)}</span></div><p class="rv-text rv-dim">Waiting for the engine…</p>`;
      return;
    }
    const meta = CLASS_META[row.cls];
    const before = evalAt(ply - 1), after = evalAt(ply);
    const lines = after && after.lines && ply < n + 1 && !after.terminal
      ? after.lines.slice(0, 2).map((l) => {
          const f = findInState(rep.states[ply], l.uci);
          return f ? `<span>${esc(toSan(rep.states[ply], f.move, f.promo))} <em>${fmtEval(l)}</em></span>` : '';
        }).join('')
      : '';
    const showBestBtn = hasBetter(row);
    el.innerHTML = `
      <div class="rv-coach-top">
        <span class="rv-chip" data-k="${row.cls}" style="--kc:${meta.color}">${meta.symbol}</span>
        <span class="rv-mv">${tag} ${esc(mv.san)}</span>
        <span class="rv-cls" data-k="${row.cls}" style="--kc:${meta.color}">${meta.label}</span>
        <span class="rv-swing">${fmtEval(before)} → ${fmtEval(after)}</span>
      </div>
      <p class="rv-text">${esc(row.comment)}</p>
      ${showBestBtn ? `<div class="rv-notbest"><span class="rv-nb-x">✗</span> <b>${esc(mv.san)}</b> is not the best move <span class="rv-nb-arrow">→</span> <span class="rv-nb-best">★ ${esc(row.bestSan || 'best move')}${row.bestEvalText ? ` <em>${esc(row.bestEvalText)}</em>` : ''}</span></div>` : ''}
      ${showBestBtn ? `<button type="button" class="rv-best${view.showBest ? ' on' : ''}" data-act="best">${view.showBest ? 'Hide' : 'Show'} best move on board</button>` : ''}
      ${lines ? `<div class="rv-lines"><span class="rv-dim">Engine suggests</span>${lines}</div>` : ''}`;
  }

  function updateGraph() {
    const g = panel.querySelector('#rvGraph');
    const n = job.replay.moves.length;
    const W = 300, H = 64;
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const e = job.evals[i];
      if (!e) break;
      pts.push([n ? (i / n) * W : 0, H * (1 - winPct(e.cp) / 100)]);
    }
    if (pts.length < 2) { g.innerHTML = ''; return; }
    const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const area = `${line} L${pts[pts.length - 1][0].toFixed(1)} ${H} L0 ${H} Z`;
    let marks = '';
    job.rows.forEach((r, i) => {
      if (!r || !['brilliant', 'great', 'mistake', 'blunder'].includes(r.cls) || !pts[i + 1]) return;
      marks += `<circle cx="${pts[i + 1][0].toFixed(1)}" cy="${pts[i + 1][1].toFixed(1)}" r="2.6" fill="${CLASS_META[r.cls].color}" vector-effect="non-scaling-stroke"/>`;
    });
    const cx = n ? (view.ply / n) * W : 0;
    g.innerHTML =
      `<rect width="${W}" height="${H}" style="fill:var(--rv-graph-bg)"/>` +
      `<path d="${area}" style="fill:var(--rv-graph-fill)"/>` +
      `<line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" style="stroke:var(--rv-line)" stroke-width="1" vector-effect="non-scaling-stroke"/>` +
      `<path d="${line}" fill="none" style="stroke:var(--rv-graph-line)" stroke-width="1.2" vector-effect="non-scaling-stroke"/>` +
      marks +
      `<line x1="${cx}" x2="${cx}" y1="0" y2="${H}" stroke="#81b64c" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
  }

  /** how many moves of each grade each side has played so far (live: grows while the engine works) */
  function countClasses() {
    const out = { w: {}, b: {} };
    job.rows.forEach((r) => {
      if (r) out[r.color][r.cls] = (out[r.color][r.cls] || 0) + 1;
    });
    return out;
  }

  /** every move type, one row each: icon · name · White's count · Black's count (zero rows are dimmed, so the table never changes size) */
  function updateCounts() {
    const el = panel.querySelector('#rvCounts');
    const c = countClasses();
    // the table is rebuilt on every step: remember a focused cell so keyboard users keep their place
    const fa = document.activeElement;
    const focusKey = fa && fa.dataset && fa.dataset.jump && el.contains(fa) ? fa.dataset.jump + '|' + fa.dataset.side : null;
    // the cell that produced the move currently on the board (if the user got here through the table)
    const on = lastJump && lastJump.ply === view.ply ? lastJump : null;
    const rows = ORDER.map((k) => {
      const m = CLASS_META[k];
      const w = c.w[k] || 0, b = c.b[k] || 0;
      const rowOn = on && on.cls === k;
      // zero-count rows / cells have nothing to show, so they are not clickable
      const cell = (n, side, who) => n
        ? `<b class="${rowOn && on.side === side ? 'rv-jump-on' : ''}" data-jump="${k}" data-side="${side}" role="button" tabindex="0" title="Show ${esc(who)}’s ${m.label.toLowerCase()} moves">${n}</b>`
        : `<b>${n}</b>`;
      const rowAttrs = w + b
        ? ` data-jump="${k}" data-side="any" role="button" tabindex="0" title="Show ${m.label.toLowerCase()} moves"`
        : '';
      return `<li class="${w + b ? '' : 'rv-zero'}${rowOn && on.side === 'any' ? ' rv-jump-on' : ''}"${rowAttrs}><span class="rv-dot" data-k="${k}" style="--kc:${m.color}">${m.symbol}</span><span class="rv-cl">${m.label}</span>${cell(w, 'w', sideName('w'))}${cell(b, 'b', sideName('b'))}</li>`;
    }).join('');
    let note = '';
    if (on) {
      const hits = movesOfClass(on.cls, on.side);
      const pos = hits.indexOf(view.ply) + 1;
      if (pos) {
        const who = on.side === 'any' ? '' : ` · ${esc(sideName(on.side))}`;
        note = `<p class="rv-jump-note">${CLASS_META[on.cls].label}${who} — ${pos} of ${hits.length}${hits.length > 1 ? '. Click again for the next one.' : '.'}</p>`;
      }
    }
    el.innerHTML = `<ul><li class="rv-counts-head"><span></span><span>Move types</span><b>${esc(sideName('w'))}</b><b>${esc(sideName('b'))}</b></li>${rows}</ul>${note}`;
    if (focusKey) {
      const [k, s] = focusKey.split('|');
      const again = el.querySelector(`[data-jump="${k}"][data-side="${s}"]`);
      if (again) again.focus({ preventScroll: true });
    }
  }

  function updateMoveList() {
    const ol = panel.querySelector('#rvMoves');
    const moves = job.replay.moves;
    let html = '';
    for (let i = 0; i < moves.length; i += 2) {
      const cell = (k) => {
        if (k >= moves.length) return '<span></span>';
        const r = job.rows[k];
        const meta = r && SHOW_IN_LIST.has(r.cls) ? CLASS_META[r.cls] : null;
        const sym = meta ? `<i data-k="${r.cls}" style="--kc:${meta.color}">${meta.symbol}</i>` : '';
        return `<button type="button" class="rv-mvcell${view.ply === k + 1 ? ' cur' : ''}" data-ply="${k + 1}">${esc(moves[k].san)}${sym}</button>`;
      };
      html += `<li><span class="rv-no">${i / 2 + 1}</span>${cell(i)}${cell(i + 1)}</li>`;
    }
    ol.innerHTML = html;
    const cur = ol.querySelector('.cur');
    if (cur) {
      // .rv-moves is positioned, so offsetTop is already relative to the list
      const top = cur.offsetTop;
      if (top < ol.scrollTop + 4 || top > ol.scrollTop + ol.clientHeight - 36) ol.scrollTop = Math.max(0, top - ol.clientHeight / 2);
    }
  }

  /* ----- public: open / close ----- */
  function startGameReview() {
    if (reviewing) return;
    if (typeof state === 'undefined' || !state || state.puzzle) return;
    if (settings.mode === 'online' && !state.over) return;
    if (!gameUci(state).length) {
      setStatus('Nothing to review', 'Play a few moves first.');
      return;
    }
    savedState = state;
    reviewing = true;
    lastJump = null;
    view = { ply: 0, showBest: false };
    buildPanel();
    layoutEnter();
    rebindJob();
    goTo(0);
  }

  function exitReview() {
    if (!reviewing) return;
    reviewing = false;
    if (subscribedJob) subscribedJob.subs.delete(onJobUpdate);
    subscribedJob = null;
    savedHidden.forEach(([el, d]) => { el.style.display = d; });
    savedHidden = [];
    if (panel) panel.remove();
    panel = null;
    const gv = $('#gameView');
    if (gv) gv.classList.remove('reviewing');
    if (savedState) {
      state = savedState;
      savedState = null;
      selected = null;
      legalForSelected = [];
      render();
    }
  }

  function closeReview() {
    exitReview();
    if (state && state.over) $('#endModal').classList.remove('hidden');
  }

  /* ----- end-of-game summary inside the end modal ----- */
  function renderEndSummary(j) {
    const box = $('#endAnalysis');
    if (!box) return;
    if (j.status === 'running') {
      const verifying = j.phase === 'verify';
      const pct = verifying ? (j.verifyDone / j.verifyTotal) * 100 : j.total ? (j.done / j.total) * 100 : 0;
      box.innerHTML = `<div class="ea ea-busy"><div class="ea-bar"><i style="width:${pct}%"></i></div><span>${verifying ? 'Double-checking key moments…' : `Reviewing the game… ${j.done}/${j.total}`}</span></div>`;
    } else if (j.status === 'done' && j.summary) {
      const s = j.summary;
      const col = (c) => `<div class="ea-side"><span>${esc(sideName(c))}</span><b>${s[c].acc.toFixed(1)}%</b></div>`;
      box.innerHTML = `<div class="ea">${col('w')}<span class="ea-label">accuracy</span>${col('b')}</div>`;
    } else if (j.status === 'error') {
      box.innerHTML = '';
    }
  }

  function autoAnalyzeAfterGame() {
    if (typeof state === 'undefined' || !state || state.puzzle || !state.over) return;
    if (gameUci(state).length < 2) return;
    const j = ensureJob();
    if (!j.endSub) {
      j.endSub = () => renderEndSummary(j);
      j.subs.add(j.endSub);
    }
    renderEndSummary(j);
  }

  window.startGameReview = startGameReview;
  window.exitReview = exitReview;
  window.autoAnalyzeAfterGame = autoAnalyzeAfterGame;
  window.GameReview = { analyze: analyzeHeadless, winPct, moveAccuracy, openingFor, BOOK_LINES, replay, seeSquare };
})();
