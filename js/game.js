/* game.js — game state, makeMove, start / landing, themes */

const MODE_LABEL = { bot: 'Computer', local: 'Pass & play', puzzle: 'Puzzles', online: 'Online' };
const MODE_LABEL_SHORT = { bot: 'Bot', local: 'Local', puzzle: 'Puzzle', online: 'Online' };
const BOT_SEARCH_DEPTH = 3; // one well-tuned bot strength

let settings = {
  mode: 'bot',
  theme: 'ash',
  time: 0,
  puzzle: 0,
};

let state = null;
let selected = null;
let legalForSelected = [];
let flipped = false;
let botTimer = null;
let clockTimer = null;
let draggingFrom = null;
let suppressNextClick = false;
let seconds = { w: 0, b: 0 };
let gameStarted = false;

/* --- لعب أونلاين --- */
let onlineMatchId = null;
let onlineColor = null; // 'w' أو 'b' — لونك أنت في المباراة
let onlineOpponentUid = null;
let onlineUnsub = null;

/* ---------- Premove ---------- */
let premove = null; // { from:[r,c], to:[r,c] } - queued while it is the opponent's turn

function myColor() {
  if (settings.mode === 'bot') return 'w';
  if (settings.mode === 'online') return onlineColor;
  return null; // pass & play / puzzle: no premove
}

function premoveAllowed() {
  return gameStarted && !!state && !state.over && !state.puzzle && !!myColor();
}

function isOpponentsTurn() {
  return premoveAllowed() && state.turn !== myColor();
}

/* Where a piece could go if the board changed: ignores blockers and checks.
   Real legality is checked when the premove is actually played. */
function premoveTargets(r, c) {
  const p = state.board[r][c];
  if (!p || p.c !== myColor()) return [];
  const out = [];
  const add = (rr, cc, extra = {}) => {
    if (inBounds(rr, cc)) out.push({ from: [r, c], to: [rr, cc], ...extra });
  };
  const ray = (dirs) => {
    for (const [dr, dc] of dirs)
      for (let rr = r + dr, cc = c + dc; inBounds(rr, cc); rr += dr, cc += dc) add(rr, cc);
  };
  const diag = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const orth = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  if (p.t === 'p') {
    const dir = p.c === 'w' ? -1 : 1;
    const start = p.c === 'w' ? 6 : 1;
    add(r + dir, c);
    if (r === start) add(r + 2 * dir, c);
    add(r + dir, c - 1);
    add(r + dir, c + 1);
  } else if (p.t === 'n') {
    for (const [dr, dc] of [[2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]]) add(r + dr, c + dc);
  } else if (p.t === 'k') {
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -1; dc <= 1; dc++) if (dr || dc) add(r + dr, c + dc);
    if (c === 4) {
      if (state.castling[p.c].k) add(r, 6, { castle: 'k' });
      if (state.castling[p.c].q) add(r, 2, { castle: 'q' });
    }
  } else if (p.t === 'b') ray(diag);
  else if (p.t === 'r') ray(orth);
  else ray([...diag, ...orth]);
  return out;
}

function clearPremove(repaint = true) {
  if (!premove) return;
  premove = null;
  if (repaint && state) render();
}

/* Called when it may be our turn: play the queued move if it is still legal */
function tryPlayPremove() {
  if (!premove) return;
  if (!premoveAllowed()) return clearPremove();
  if (state.turn !== myColor()) return;
  const pm = premove;
  premove = null;
  const move = legalMoves(state).find(
    (m) => m.from[0] === pm.from[0] && m.from[1] === pm.from[1] && m.to[0] === pm.to[0] && m.to[1] === pm.to[1]
  );
  if (!move) return render(); // no longer legal -> dropped
  makeMove(move, 'q'); // premoved promotions auto-queen
}

/* UI hook for clicks during the opponent's turn. Returns true when handled. */
function premoveClick(r, c) {
  if (!isOpponentsTurn()) return false;
  const p = state.board[r][c];
  const move = selected ? findCastleAwareMove(legalForSelected, selected[0], r, c) : null;
  if (move) {
    premove = { from: [...selected], to: [...move.to] };
    selected = null;
    legalForSelected = [];
  } else if (p && p.c === myColor() && !(selected && selected[0] === r && selected[1] === c)) {
    premove = null;
    selected = [r, c];
    legalForSelected = premoveTargets(r, c);
  } else {
    premove = null;
    selected = null;
    legalForSelected = [];
  }
  render();
  return true;
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') clearPremove();
});

function makeMove(move, promotion = 'q') {
  if (state.puzzle) {
    const n = algebra(...move.from) + '-' + algebra(...move.to);
    if (n !== state.expected) {
      state.wrongAttempts = (state.wrongAttempts || 0) + 1;
      if (state.wrongAttempts >= 1) state.showHint = true;
      $('#puzzleHint').textContent = state.showHint
        ? 'Incorrect. Gold square shows the target — try that move.'
        : 'Incorrect. Try a different move.';
      selected = null;
      legalForSelected = [];
      render();
      return;
    }
  }
  const pre = state;
  const movedPiece = pre.board[move.from[0]][move.from[1]];
  const capturedPiece = pre.board[move.to[0]][move.to[1]] || (move.enPassant ? pre.board[move.from[0]][move.to[1]] : null);
  const isPromotion = movedPiece?.t === 'p' && (move.to[0] === 0 || move.to[0] === 7);
  state = applyMove(state, move, promotion);
  const reply = legalMoves(state);
  const inCheck = isInCheck(state, state.turn);
  state.history.push(moveNotation(pre, move, promotion, reply, inCheck));
  if (!state.rawMoves) state.rawMoves = [];
  state.rawMoves.push({ move, promotion });
  state.uci = state.uci || [];
  state.uci.push(moveToUci(move, isPromotion ? promotion : ''));
  if (settings.mode === 'online' && onlineMatchId) onlineClockCommitMove(pre.turn);
  selected = null;
  legalForSelected = [];
  render();

  if (window.SFX) {
    if (move.castle) SFX.castle();
    else if (isPromotion) SFX.promote();
    else if (capturedPiece) SFX.capture();
    else SFX.move();
    if (inCheck) SFX.check();
  }

  if (state.puzzle) {
    state.over = true;
    $('#puzzleHint').textContent = 'Correct! Well solved. On to the next when you are ready.';
    $('#nextPuzzle').classList.remove('hidden');
    setStatus('Puzzle solved!', 'Press “Next puzzle” when ready.');
    return;
  }
  if (settings.mode === 'online' && onlineMatchId && window.ChessDB) {
    window.ChessDB.pushMatchMove(onlineMatchId, { ...stateToMatchFields(state), ...onlineClockFields(), drawOffer: null, drawDeclined: null }).catch((err) =>
      console.error('Match sync error:', err)
    );
  }
  checkEnd(reply, inCheck);
  if (!state.over && settings.mode === 'bot' && state.turn === 'b') {
    setStatus('Computer is thinking…', 'Calculating strongest reply.');
    botTimer = setTimeout(botMove, 180);
  }
  tryPlayPremove();
}

/* الانضمام إلى مباراة أونلاين (بعد قبول تحدي أو اكتشافه تلقائيًا) والاستماع لتحديثاتها اللحظية */
function joinOnlineMatch(matchId) {
  if (!window.ChessDB || !matchId) return;
  hideDrawOffer();
  premove = null;
  clearEndRating();
  drawOfferedAtMove = -1;
  if (typeof exitReview === 'function') exitReview();
  if (window.ChessDB.leaveQueue) window.ChessDB.leaveQueue();
  if (typeof resetQuickPlayUI === 'function') resetQuickPlayUI();
  clearTimeout(botTimer);
  stopClocks();
  if (onlineUnsub) {
    onlineUnsub();
    onlineUnsub = null;
  }
  onlineMatchId = matchId;
  onlineColor = null;
  onlineOpponentUid = null;
  settings.mode = 'online';
  gameStarted = true;
  flipped = false;
  selected = null;
  legalForSelected = [];
  $('#landing').classList.add('hidden');
  $('#gameView').classList.remove('hidden');
  $('#endModal').classList.add('hidden');
  $('#puzzleCard').classList.add('hidden');
  $('#inTimeBlock').style.display = 'none';
  setStatus('Connecting…', 'Loading the match.');

  let initialized = false;
  onlineUnsub = window.ChessDB.listenToMatch(matchId, (m) => {
    if (!m) {
      setStatus('Match unavailable', 'This match no longer exists.');
      return;
    }
    if (!initialized) {
      initialized = true;
      const myUid = window.ChessDB.getCurrentUser()?.uid;
      onlineColor = m.whiteUid === myUid ? 'w' : 'b';
      onlineOpponentUid = onlineColor === 'w' ? m.blackUid : m.whiteUid;
      flipped = onlineColor === 'b';
      $('#whiteName').textContent = m.whiteName || 'White';
      $('#blackName').textContent = m.blackName || 'Black';
      const tcTag = m.timeControl ? ' · ' + tcLabel(m.timeControl) : '';
      $('#whiteSub').textContent = (onlineColor === 'w' ? 'You' : 'Opponent') + tcTag + (m.whiteRating ? ' · ' + m.whiteRating : '');
      $('#blackSub').textContent = (onlineColor === 'b' ? 'You' : 'Opponent') + tcTag + (m.blackRating ? ' · ' + m.blackRating : '');
      state = matchFieldsToState(m);
      state.puzzle = false;
      stopClocks();
      onlineClockInit(m);
      onlineClockStartTicker();
      render();
      handleDrawOfferUpdate(m);
      if (m.over) settleOnlineRating(m);
      return;
    }
    applyRemoteMatchUpdate(m);
  });
}

/* ---------- Elo: رقم التصنيف الجديد بعد المباراة المصنّفة ---------- */
const ratingSettled = new Set(); // matches already handled in this page session

function clearEndRating() {
  const el = $('#endRating');
  if (el) el.textContent = '';
}

async function settleOnlineRating(m) {
  if (!m || !m.id || ratingSettled.has(m.id) || !window.ChessDB || !window.ChessDB.applyMatchRating) return;
  ratingSettled.add(m.id);
  try {
    const res = await window.ChessDB.applyMatchRating(m);
    if (!res) return;
    const name = res.cat.charAt(0).toUpperCase() + res.cat.slice(1);
    const sign = res.delta >= 0 ? '+' : '';
    const el = $('#endRating');
    if (el) el.textContent = `${name} rating: ${res.before} → ${res.after} (${sign}${res.delta})`;
    if (typeof refreshRatings === 'function') refreshRatings();
  } catch (err) {
    console.error('Rating update error:', err);
  }
}

/* استقبال تحديث لحظي من Firestore لمباراة أونلاين */
function applyRemoteMatchUpdate(m) {
  if (!m || settings.mode !== 'online') return;
  onlineClockSync(m);
  if (m.over) settleOnlineRating(m);
  handleDrawOfferUpdate(m);
  const currentFen = state ? boardToFen(state.board) : null;
  const positionChanged = m.fen !== currentFen || m.turn !== state?.turn;
  if (positionChanged && !state.over) {
    state = matchFieldsToState(m);
    state.puzzle = false;
    selected = null;
    legalForSelected = [];
    render();
    const reply = legalMoves(state);
    const inCheck = isInCheck(state, state.turn);
    checkEnd(reply, inCheck);
  }
  if (!state.over && m.over) {
    state.over = true;
    stopClocks();
    if (window.SFX) {
      const kind =
        m.reason === 'checkmate'
          ? 'checkmate'
          : m.reason === 'stalemate' || m.reason === 'agreement' || m.reason === 'insufficient material' || m.reason === 'fifty-move rule' || m.reason === 'threefold repetition'
            ? 'draw'
            : 'win';
      SFX.gameEnd(kind);
    }
    const titles = {
      checkmate: 'Checkmate',
      stalemate: 'Stalemate',
      resignation: 'Resignation',
      'fifty-move rule': 'Draw',
      'insufficient material': 'Draw',
      'threefold repetition': 'Draw',
      agreement: 'Draw',
      timeout: 'Time',
    };
    const winnerLabel = m.winner === 'draw' ? null : m.winner === 'white' ? 'White' : 'Black';
    const text = m.reason === 'agreement'
      ? 'Both players agreed to a draw.'
      : m.reason === 'timeout'
      ? `${winnerLabel} wins on time.`
      : winnerLabel ? `${winnerLabel} wins — ${m.reason}.` : `Draw — ${m.reason}.`;
    if (m.reason === 'agreement') saveGameToFirebase('draw', 'agreement');
    $('#endTitle').textContent = titles[m.reason] || 'Game over';
    $('#endText').textContent = text;
    setStatus(titles[m.reason] || 'Game over', text);
    showEndModal(300);
  }
  tryPlayPremove(); // also clears the premove if the game just ended
}

function showLanding() {
  hideDrawOffer();
  premove = null;
  clearEndRating();
  if (typeof exitReview === 'function') exitReview();
  clearTimeout(botTimer);
  clearTimeout(showEndModal._t);
  stopClocks();
  if (settings.mode === 'online' && onlineMatchId && state && !state.over && window.ChessDB) {
    const winner = opponentOf(onlineColor) === 'w' ? 'white' : 'black';
    window.ChessDB.endMatch(onlineMatchId, winner, 'resignation').catch(() => {});
  }
  if (onlineUnsub) {
    onlineUnsub();
    onlineUnsub = null;
  }
  onlineMatchId = null;
  onlineColor = null;
  onlineOpponentUid = null;
  if (settings.mode === 'online') settings.mode = 'bot';
  gameStarted = false;
  $('#landing').classList.remove('hidden');
  $('#gameView').classList.add('hidden');
  $('#endModal').classList.add('hidden');
  updateModeUI();
  if (window.lobby) window.lobby.refresh();
}

function start() {
  if (settings.mode === 'online') return;
  hideDrawOffer();
  premove = null;
  clearEndRating();
  drawOfferedAtMove = -1; // المباريات الأونلاين تُدار عبر joinOnlineMatch فقط
  clearTimeout(botTimer);
  stopClocks();
  if (onlineUnsub) {
    onlineUnsub();
    onlineUnsub = null;
  }
  onlineMatchId = null;
  onlineColor = null;
  onlineOpponentUid = null;
  gameStarted = true;
  $('#landing').classList.add('hidden');
  $('#gameView').classList.remove('hidden');
  $('#endModal').classList.add('hidden');
  if (typeof exitReview === 'function') exitReview();
  const endA = $('#endAnalysis');
  if (endA) endA.innerHTML = '';

  if (settings.mode === 'puzzle') {
    const pz = PUZZLES[settings.puzzle];
    state = createGameState(pz[2]);
    state.puzzle = true;
    state.expected = pz[3];
    state.stage = settings.puzzle;
    state.showHint = false;
    state.wrongAttempts = 0;
    state.turn = sideToMoveFromExpected(state.board, state.expected);
    $('#puzzleCard').classList.remove('hidden');
    $('#puzzleName').textContent = pz[0];
    $('#puzzleHint').textContent = pz[1];
    $('#puzzleProgress').textContent = `${settings.puzzle + 1} / ${PUZZLES.length}`;
    $('#puzzleProgressBar').style.width = ((settings.puzzle + 1) / PUZZLES.length) * 100 + '%';
    $('#nextPuzzle').classList.add('hidden');
    const youColor = state.turn === 'w' ? 'White' : 'Black';
    $('#blackName').textContent = state.turn === 'b' ? 'You' : 'Puzzle';
    $('#whiteName').textContent = state.turn === 'w' ? 'You' : 'Puzzle';
    $('#blackSub').textContent = state.turn === 'b' ? youColor : 'Side to move';
    $('#whiteSub').textContent = state.turn === 'w' ? youColor : 'Side to move';
    setStatus('Find the best move', 'No hints yet — solve it yourself.');
    $('#inTimeBlock').style.display = 'none';
  } else {
    state = createGameState();
    $('#puzzleCard').classList.add('hidden');
    $('#blackName').textContent = settings.mode === 'bot' ? 'Computer' : 'Player 2';
    $('#whiteName').textContent = settings.mode === 'bot' ? 'You' : 'Player 1';
    $('#blackSub').textContent = 'Black';
    $('#whiteSub').textContent = 'White';
    setStatus('White to move', 'Choose a piece to see legal moves.');
    $('#inTimeBlock').style.display = 'block';
  }

  document.querySelectorAll('#inTime button').forEach((b) =>
    b.classList.toggle('active', +b.dataset.time === settings.time)
  );
  document.querySelectorAll('#inThemes .theme').forEach((b) =>
    b.classList.toggle('active', b.dataset.theme === settings.theme)
  );

  flipped = false;
  selected = null;
  legalForSelected = [];
  startClocks();
  render();
}

function applyTheme(theme) {
  settings.theme = theme;
  document.body.className = 'theme-' + theme + ' piece-classic';
  document.querySelectorAll('.theme').forEach((x) => x.classList.toggle('active', x.dataset.theme === theme));
}

function updateModeUI() {
  const isPuzzle = settings.mode === 'puzzle';
  $('#timeGroup').style.display = isPuzzle ? 'none' : 'block';
  $('#puzzleGroup').classList.toggle('hidden', !isPuzzle);
  syncDropdown('#modeDropdownBtn', '#modeDropdownList', MODE_LABEL);
  document.querySelectorAll('#modeChoices button').forEach((b) => b.classList.toggle('active', b.dataset.mode === settings.mode));
}

function syncDropdown(btnSel, listSel, labels) {
  const btn = $(btnSel);
  const list = $(listSel);
  if (!btn || !list) return;
  btn.querySelector('.dropdown-value').textContent = labels[settings.mode];
  list.querySelectorAll('li').forEach((li) => li.classList.toggle('active', li.dataset.mode === settings.mode));
}

function rebuildPuzzleSelect() {
  const puzzleSelect = $('#puzzleSelect');
  puzzleSelect.innerHTML = '';
  PUZZLES.forEach((p, i) => {
    const diff = ['Easy', 'Medium', 'Hard', 'Expert'][p[4] - 1] || 'Easy';
    const opt = document.createElement('option');
    opt.value = i;
    opt.textContent = `${i + 1}. ${p[0]} (${diff})`;
    puzzleSelect.append(opt);
  });
  puzzleSelect.value = settings.puzzle;
}


/* ---------- Draw offers ---------- */
let drawOfferedAtMove = -1; // move count when WE last offered (one offer per move, no spamming)
let drawDeclineShown = false;

function showToast(text) {
  let t = $('#toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast';
    document.body.append(t);
  }
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => t.classList.remove('show'), 2800);
}

function hideDrawOffer() {
  const box = $('#drawOffer');
  if (box) box.classList.add('hidden');
  drawDeclineShown = false;
}

/* Called for every online match snapshot: shows the opponent's offer, tells us if ours was declined */
function handleDrawOfferUpdate(m) {
  const box = $('#drawOffer');
  if (!box || !onlineColor) return;
  const incoming = !m.over && m.drawOffer && m.drawOffer !== onlineColor;
  const wasHidden = box.classList.contains('hidden');
  box.classList.toggle('hidden', !incoming);
  if (incoming && wasHidden && window.SFX) SFX.select();
  if (m.drawDeclined && m.drawDeclined !== onlineColor) {
    if (!drawDeclineShown) showToast('Draw offer declined');
    drawDeclineShown = true;
  } else {
    drawDeclineShown = false;
  }
}

/* A draw agreed in bot / pass & play mode ends the game right here */
function endDrawByAgreement() {
  clearTimeout(botTimer);
  stopClocks();
  state.over = true;
  clearPremove();
  $('#endTitle').textContent = 'Draw';
  $('#endText').textContent = 'Both players agreed to a draw.';
  setStatus('Draw', 'Draw by agreement.');
  showEndModal(300);
  if (window.SFX) SFX.gameEnd('draw');
  saveGameToFirebase('draw', 'agreement');
}

function offerDraw() {
  if (!gameStarted || !state || state.over || state.puzzle) return;
  const moves = state.history.length;
  if (settings.mode === 'online') {
    if (!window.ChessDB || !onlineMatchId || !onlineColor) return;
    if (drawOfferedAtMove === moves) return showToast('Make a move before offering again');
    drawOfferedAtMove = moves;
    window.ChessDB.offerDraw(onlineMatchId, onlineColor)
      .then(() => showToast('Draw offer sent'))
      .catch((err) => {
        console.error('Draw offer error:', err);
        drawOfferedAtMove = -1;
        showToast('Could not send the offer');
      });
    return;
  }
  if (settings.mode === 'bot') {
    if (state.turn !== 'w') return;
    if (drawOfferedAtMove === moves) return showToast('Make a move before offering again');
    drawOfferedAtMove = moves;
    // the computer accepts when it is not clearly better (evaluate > 0 favours black = the computer)
    if (evaluate(state) <= 100) endDrawByAgreement();
    else showToast('The computer declined the draw');
    return;
  }
  // pass & play: ask the other player on the same screen
  const offerer = state.turn;
  if (window.confirm(`${colorName(offerer)} offers a draw.\n${colorName(opponentOf(offerer))}, do you accept?`)) endDrawByAgreement();
}
