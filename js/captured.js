/* captured.js — shows the pieces each player has captured, plus the material lead (+N),
   inside each player bar, like chess.com.
   It reads the board itself (not the move list), so it is always right: after a refresh,
   in online games, and while stepping through a game review. Never edits other files'
   logic — it only wraps render() so it refreshes every time the board is drawn. */
(function () {
  const START = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const ORDER = ['p', 'n', 'b', 'r', 'q'];

  /* Pure function: from a board, what did each side capture and who is ahead? */
  function capturedInfo(board) {
    const cnt = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
    for (const row of board) for (const p of row) if (p && p.t !== 'k') cnt[p.c][p.t]++;
    const out = { w: {}, b: {}, diff: 0 }; // out.w = black pieces that White captured
    for (const side of ['w', 'b']) {
      const lost = side === 'w' ? 'b' : 'w'; // pieces of this colour were captured by the other side
      let promoted = 0;
      for (const t of ['n', 'b', 'r', 'q']) promoted += Math.max(0, cnt[lost][t] - START[t]);
      for (const t of ORDER) {
        let missing = Math.max(0, START[t] - cnt[lost][t]);
        if (t === 'p') missing = Math.max(0, missing - promoted); // a promoted pawn was not captured
        out[side][t] = missing;
      }
    }
    const mat = (c) => ORDER.reduce((s, t) => s + cnt[c][t] * VALUE[t], 0);
    out.diff = mat('w') - mat('b'); // > 0: White is ahead
    return out;
  }

  function rowFor(side) {
    const clock = document.getElementById(side === 'w' ? 'whiteClock' : 'blackClock');
    const bar = clock && clock.closest('.player-bar');
    if (!bar) return null;
    let row = bar.querySelector('.cap-row');
    if (!row) {
      row = document.createElement('div');
      row.className = 'cap-row';
      bar.insertBefore(row, clock);
    }
    return row;
  }

  function paintRow(row, captured, color, lead) {
    // captured pieces belong to `color` (the colour of the pieces that were taken)
    let html = '';
    for (const t of ORDER) {
      const n = captured[t];
      if (!n) continue;
      html += '<span class="cap-group">';
      for (let i = 0; i < n; i++)
        html += `<span class="piece ${color === 'w' ? 'white-piece' : 'black-piece'} cap-piece">${PIECE_SVG[t]}</span>`;
      html += '</span>';
    }
    if (lead > 0) html += `<b class="cap-lead">+${lead}</b>`;
    if (row.dataset.sig !== html) {
      row.innerHTML = html;
      row.dataset.sig = html;
    }
  }

  function updateCaptured() {
    try {
      const rw = rowFor('w'), rb = rowFor('b');
      if (!rw || !rb) return;
      const show = typeof state !== 'undefined' && state && state.board && !state.puzzle && gameStarted;
      rw.classList.toggle('hidden', !show);
      rb.classList.toggle('hidden', !show);
      if (!show) return;
      const info = capturedInfo(state.board);
      paintRow(rw, info.w, 'b', Math.max(0, info.diff));   // White's row: Black pieces taken
      paintRow(rb, info.b, 'w', Math.max(0, -info.diff));  // Black's row: White pieces taken
    } catch (e) {
      console.error('captured.js', e);
    }
  }

  // refresh whenever the board is drawn (moves, undo, review navigation, new game)
  if (typeof render === 'function') {
    const baseRender = render;
    render = function () {
      const r = baseRender.apply(this, arguments);
      updateCaptured();
      return r;
    };
  }
  window.capturedInfo = capturedInfo;
  window.updateCaptured = updateCaptured;
})();
