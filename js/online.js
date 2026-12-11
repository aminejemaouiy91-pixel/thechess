/* online.js — chess.com-style clocks for online matches (base + increment)

   How it works (no server needed):
   - The match document stores timeControl {base, inc} in seconds, plus whiteTime / blackTime
     in milliseconds = time left for each side AT THE MOMENT OF THE LAST MOVE.
   - Each client counts down the side-to-move locally. When a player moves, they subtract
     the time they used, add the increment, and write the new times with the move.
   - Like chess.com, the clock only starts after both players have made their first move.
   - If a player's clock hits 0, that client ends the game on time. The opponent's client
     also claims it (after a short grace period) in case the player disconnected. */

const oClock = { tc: null, w: 0, b: 0, turnStart: 0, running: false, moveCount: 0, timer: null };

function tcLabel(tc) {
  if (!tc) return 'Untimed';
  const base = tc.base % 60 === 0 ? tc.base / 60 : tc.base + 's';
  return base + '+' + tc.inc;
}

function fmtClock(ms) {
  ms = Math.max(0, ms);
  if (ms < 10000) {
    const s = Math.floor(ms / 1000);
    const t = Math.floor((ms % 1000) / 100);
    return '0:0' + s + '.' + t;
  }
  const total = Math.ceil(ms / 1000);
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
}

function onlineRemaining(side) {
  let ms = oClock[side];
  if (oClock.running && state && state.turn === side) ms -= performance.now() - oClock.turnStart;
  return ms;
}

/* First snapshot of a match (also used when resuming a game after a refresh) */
function onlineClockInit(m) {
  oClock.tc = m.timeControl || null;
  oClock.w = m.whiteTime ?? 0;
  oClock.b = m.blackTime ?? 0;
  oClock.moveCount = m.moveCount || 0;
  oClock.running = !!oClock.tc && oClock.moveCount >= 2 && !m.over;
  oClock.turnStart = performance.now();
  // Resuming: time kept passing since the last move was written
  if (oClock.running && m.updatedAt && typeof m.updatedAt.toMillis === 'function') {
    const late = Date.now() - m.updatedAt.toMillis();
    if (late > 0 && late < 6 * 3600 * 1000) oClock.turnStart -= late;
  }
}

function onlineClockStartTicker() {
  clearInterval(oClock.timer);
  oClock.timer = null;
  if (oClock.tc) oClock.timer = setInterval(onlineClockTick, 100);
}

/* Opponent's move arrived (or any new update): adopt the clock values stored with it */
function onlineClockSync(m) {
  if (!oClock.tc) return;
  const mc = m.moveCount || 0;
  if (mc === oClock.moveCount && !m.over) return; // echo of our own write
  oClock.w = m.whiteTime ?? oClock.w;
  oClock.b = m.blackTime ?? oClock.b;
  oClock.moveCount = mc;
  oClock.running = mc >= 2 && !m.over;
  oClock.turnStart = performance.now();
}

/* We just played a move: charge our time, add the increment, hand the clock to the opponent.
   Must be called right after the move was pushed onto state.history. */
function onlineClockCommitMove(mover) {
  if (!oClock.tc) return;
  const before = state.history.length - 1;
  if (before >= 2) {
    const used = performance.now() - oClock.turnStart;
    oClock[mover] = Math.max(0, oClock[mover] - used) + oClock.tc.inc * 1000;
  }
  oClock.moveCount = state.history.length;
  oClock.running = oClock.moveCount >= 2;
  oClock.turnStart = performance.now();
}

/* Fields to store in the match document together with the move */
function onlineClockFields() {
  if (!oClock.tc) return {};
  return { whiteTime: Math.round(oClock.w), blackTime: Math.round(oClock.b) };
}

function clearClockClasses() {
  ['#whiteClock', '#blackClock'].forEach((sel) => {
    const el = $(sel);
    if (el) el.classList.remove('low', 'ticking');
  });
}

function onlinePaintClocks() {
  if (!oClock.tc) {
    $('#whiteClock').textContent = '—';
    $('#blackClock').textContent = '—';
    clearClockClasses();
    return;
  }
  ['w', 'b'].forEach((side) => {
    const el = $(side === 'w' ? '#whiteClock' : '#blackClock');
    const ms = onlineRemaining(side);
    el.textContent = fmtClock(ms);
    el.classList.toggle('low', ms < 20000);
    el.classList.toggle('ticking', oClock.running && !!state && !state.over && state.turn === side);
  });
}

function onlineClockTick() {
  if (!state || settings.mode !== 'online' || !oClock.tc) return;
  onlinePaintClocks();
  if (state.over || !oClock.running) return;
  const side = state.turn;
  const left = onlineRemaining(side);
  const mine = side === onlineColor;
  // Our own flag falls immediately; the opponent's gets 1.5 s grace for a move still in flight
  if ((mine && left <= 0) || (!mine && left <= -1500)) onlineHandleTimeout(side);
}

function onlineHandleTimeout(side) {
  oClock[side] = 0;
  state.over = true;
  clearPremove();
  stopClocks();
  onlinePaintClocks();
  const winner = opponentOf(side);
  const winnerStr = winner === 'w' ? 'white' : 'black';
  $('#endTitle').textContent = 'Time';
  $('#endText').textContent = `${colorName(side)} ran out of time. ${colorName(winner)} wins.`;
  setStatus('Time forfeit', `${colorName(winner)} wins on time.`);
  showEndModal(400);
  if (window.SFX) SFX.gameEnd('win');
  saveGameToFirebase(winnerStr, 'timeout');
  if (onlineMatchId && window.ChessDB) {
    window.ChessDB.endMatch(onlineMatchId, winnerStr, 'timeout').catch(() => {});
  }
}

/* Called from stopClocks(): freeze the displayed times */
function onlineClockStop() {
  if (oClock.running && state && settings.mode === 'online') {
    oClock[state.turn] = Math.max(0, onlineRemaining(state.turn));
  }
  oClock.running = false;
  clearInterval(oClock.timer);
  oClock.timer = null;
}
