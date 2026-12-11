/* checker-bg.js — builds the 8x8 watercolour board behind the whole site.
   White squares (row + col even) carry a chess phrase; edit PHRASES freely (32 of them). */
(function () {
  const PHRASES = [
    'Checkmate', 'En passant', 'Castling', 'The fork',
    'The pin', 'Skewer', 'Gambit', 'Zugzwang',
    'Stalemate', 'Promotion', 'Fianchetto', 'Zwischenzug',
    'Discovered check', 'Back rank', 'Open file', 'Passed pawn',
    'Control the center', 'Castle early', 'Protect the king', 'Think ahead',
    'Develop pieces', 'Mind the tempo', 'Every pawn counts', 'Knights before bishops',
    "J\u2019adoube", 'Sacrifice', 'Blunder', 'Brilliant move',
    'Opening', 'Middlegame', 'Endgame', 'Your move'
  ];
  const board = document.createElement('div');
  board.id = 'checkerBoard';
  board.setAttribute('aria-hidden', 'true');
  let n = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const cell = document.createElement('div');
      cell.className = 'ck-cell';
      if ((r + c) % 2 === 0) cell.textContent = PHRASES[n++ % PHRASES.length];
      board.appendChild(cell);
    }
  }
  document.body.insertBefore(board, document.body.firstChild);
})();
