/* history.js — "My online games" screen

   Plain (non-module) script. Load it AFTER main.js:
       <script src="history.js"></script>

   What it does
   ─────────────
   • Adds a "History" button (bottom-left, only while the page is idle) that opens a panel
     listing the player's finished online games: result, opponent, colour, time control,
     rating at the start of the game, number of moves, reason, and date.
   • Filters (All / Wins / Losses / Draws) and a win/loss/draw summary at the top.
   • Data comes from ChessDB.getOnlineHistory() (firebase-service.js).

   Hooks
   ─────
   • Any element with  data-open-history  opens the panel when clicked, so you can put the
     entry point in your own menu and hide the floating button with:
         window.OnlineHistory.hideFloatingButton();
   • window.OnlineHistory.open() / .close() / .refresh()                                  */
(function () {
  'use strict';

  const PAGE = 20;
  const REASONS = {
    checkmate: 'Checkmate',
    resignation: 'Resignation',
    timeout: 'Timeout',
    stalemate: 'Stalemate',
    agreement: 'Draw agreed',
    draw: 'Draw',
  };
  const esc = (t) =>
    String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let games = [];
  let filter = 'all';
  let shown = PAGE;
  let loading = false;
  let loadError = null;
  let root = null;
  let fab = null;
  let lastFocus = null;

  /* ───────── helpers ───────── */
  function outcome(g) {
    if (g.winner === 'draw') return 'draw';
    if (g.winner === 'white' || g.winner === 'black') return g.winner === g.color ? 'win' : 'loss';
    return 'draw'; // unknown result: treat neutrally
  }

  function tcLabel(tc) {
    if (!tc || typeof tc.base !== 'number') return 'Untimed';
    const mins = tc.base / 60;
    const base = Number.isInteger(mins) ? mins : mins.toFixed(1).replace(/\.0$/, '');
    return `${base}+${tc.inc || 0}`;
  }

  function dateLabel(ts) {
    if (!ts) return '';
    const d = new Date(ts * 1000);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    if (sameDay) return 'Today ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const opts = d.getFullYear() === now.getFullYear()
      ? { day: 'numeric', month: 'short' }
      : { day: 'numeric', month: 'short', year: 'numeric' };
    return d.toLocaleDateString([], opts);
  }

  function reasonLabel(g) {
    const r = REASONS[g.reason] || (g.reason ? g.reason[0].toUpperCase() + g.reason.slice(1) : '');
    const o = outcome(g);
    if (g.reason === 'resignation') return o === 'win' ? 'Opponent resigned' : o === 'loss' ? 'You resigned' : r;
    if (g.reason === 'timeout') return o === 'win' ? 'Won on time' : o === 'loss' ? 'Lost on time' : r;
    if (g.reason === 'checkmate') return o === 'win' ? 'Won by checkmate' : o === 'loss' ? 'Lost by checkmate' : r;
    return r;
  }

  /* ───────── styles ───────── */
  function injectStyle() {
    if (document.getElementById('oh-style')) return;
    const st = document.createElement('style');
    st.id = 'oh-style';
    st.textContent = `
.oh-fab{position:fixed;left:14px;bottom:14px;z-index:900;display:flex;align-items:center;gap:7px;padding:9px 14px;border:1px solid rgba(255,255,255,.14);border-radius:999px;background:#262421;color:#f1efec;font:600 13px/1 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.35)}
.oh-fab:hover{background:#32302c;border-color:rgba(129,182,76,.6)}
.oh-fab:focus-visible,.oh-x:focus-visible,.oh-chip:focus-visible,.oh-more:focus-visible,.oh-retry:focus-visible{outline:2px solid #81b64c;outline-offset:2px}
.oh-fab.oh-hidden{display:none}
.oh-back{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.62)}
.oh-back.oh-hidden{display:none}
.oh-panel{width:min(620px,100%);max-height:min(86vh,760px);display:flex;flex-direction:column;border-radius:14px;background:#262421;color:#f1efec;border:1px solid rgba(255,255,255,.1);box-shadow:0 18px 50px rgba(0,0,0,.55);font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;overflow:hidden}
.oh-head{display:flex;align-items:center;justify-content:space-between;padding:14px 16px 10px}
.oh-head h2{margin:0;font-size:18px;font-weight:700}
.oh-x{border:0;background:transparent;color:inherit;font-size:22px;line-height:1;width:34px;height:34px;border-radius:8px;cursor:pointer;opacity:.75}
.oh-x:hover{opacity:1;background:rgba(255,255,255,.08)}
.oh-sum{display:flex;gap:8px;padding:0 16px 10px}
.oh-sum div{flex:1;text-align:center;padding:8px 4px;border-radius:10px;background:rgba(255,255,255,.05)}
.oh-sum b{display:block;font-size:20px}
.oh-sum span{font-size:11px;opacity:.7;text-transform:uppercase;letter-spacing:.04em}
.oh-sum .w b{color:#81b64c}.oh-sum .l b{color:#e4584a}.oh-sum .d b{color:#a9a7a4}
.oh-filters{display:flex;gap:6px;padding:0 16px 10px;flex-wrap:wrap}
.oh-chip{border:1px solid rgba(255,255,255,.14);background:transparent;color:inherit;padding:5px 12px;border-radius:999px;font:600 12px/1 inherit;cursor:pointer}
.oh-chip[aria-pressed="true"]{background:#81b64c;border-color:#81b64c;color:#10130b}
.oh-list{list-style:none;margin:0;padding:0 10px 10px;overflow-y:auto;flex:1;min-height:120px}
.oh-row{display:grid;grid-template-columns:34px 1fr auto;gap:10px;align-items:center;padding:9px 8px;border-radius:10px}
.oh-row:hover{background:rgba(255,255,255,.05)}
.oh-badge{width:34px;height:34px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:15px;color:#10130b}
.oh-badge.win{background:#81b64c}.oh-badge.loss{background:#e4584a;color:#fff}.oh-badge.draw{background:#a9a7a4}
.oh-main{min-width:0}
.oh-opp{display:flex;align-items:center;gap:6px;font-weight:600;white-space:nowrap;overflow:hidden}
.oh-opp .oh-name{overflow:hidden;text-overflow:ellipsis}
.oh-dot{flex:none;width:11px;height:11px;border-radius:50%;border:1px solid rgba(255,255,255,.5)}
.oh-dot.white{background:#f4f4f4}.oh-dot.black{background:#161616}
.oh-rate{font-weight:400;opacity:.6;font-size:12px}
.oh-meta{font-size:12px;opacity:.68;margin-top:2px}
.oh-side{text-align:right;font-size:12px;opacity:.75;white-space:nowrap}
.oh-tag{display:inline-block;margin-top:3px;padding:1px 7px;border-radius:999px;background:rgba(255,255,255,.08);font-size:11px}
.oh-tag.rated{background:rgba(129,182,76,.2);color:#a6d36e}
.oh-empty{padding:38px 16px;text-align:center;opacity:.75}
.oh-more{display:block;margin:6px auto 10px;border:1px solid rgba(255,255,255,.18);background:transparent;color:inherit;padding:8px 18px;border-radius:8px;font:600 13px/1 inherit;cursor:pointer}
.oh-more:hover{background:rgba(255,255,255,.07)}
.oh-retry{margin-top:10px;border:0;background:#81b64c;color:#10130b;padding:8px 16px;border-radius:8px;font:700 13px/1 inherit;cursor:pointer}
.oh-skel{height:52px;margin:6px 8px;border-radius:10px;background:linear-gradient(90deg,rgba(255,255,255,.04),rgba(255,255,255,.09),rgba(255,255,255,.04));background-size:200% 100%;animation:oh-sh 1.2s infinite}
@keyframes oh-sh{from{background-position:200% 0}to{background-position:-200% 0}}
@media (prefers-reduced-motion:reduce){.oh-skel{animation:none}}
@media (max-width:480px){.oh-row{grid-template-columns:30px 1fr}.oh-side{grid-column:2;text-align:left}.oh-badge{width:30px;height:30px}}
`;
    document.head.appendChild(st);
  }

  /* ───────── DOM ───────── */
  function build() {
    if (root) return;
    injectStyle();
    root = document.createElement('div');
    root.className = 'oh-back oh-hidden';
    root.innerHTML = `
      <div class="oh-panel" role="dialog" aria-modal="true" aria-labelledby="ohTitle">
        <div class="oh-head"><h2 id="ohTitle">My online games</h2><button type="button" class="oh-x" aria-label="Close" data-oh="close">×</button></div>
        <div class="oh-sum" id="ohSum"></div>
        <div class="oh-filters" id="ohFilters" role="group" aria-label="Filter games"></div>
        <ul class="oh-list" id="ohList" aria-live="polite"></ul>
      </div>`;
    document.body.appendChild(root);
    root.addEventListener('click', (e) => {
      if (e.target === root) return close();
      const t = e.target.closest('[data-oh]');
      if (!t) return;
      const a = t.dataset.oh;
      if (a === 'close') close();
      else if (a === 'filter') { filter = t.dataset.v; shown = PAGE; paint(); }
      else if (a === 'more') { shown += PAGE; paint(); }
      else if (a === 'retry') load();
    });
    document.addEventListener('keydown', (e) => {
      if (root.classList.contains('oh-hidden')) return;
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
      else if (e.key === 'Tab') trapFocus(e);
    }, true);
  }

  function trapFocus(e) {
    const f = [...root.querySelectorAll('button:not([disabled])')];
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { last.focus(); e.preventDefault(); }
    else if (!e.shiftKey && document.activeElement === last) { first.focus(); e.preventDefault(); }
  }

  function paint() {
    if (!root) return;
    const sum = root.querySelector('#ohSum');
    const filt = root.querySelector('#ohFilters');
    const list = root.querySelector('#ohList');

    const count = { win: 0, loss: 0, draw: 0 };
    games.forEach((g) => count[outcome(g)]++);
    sum.innerHTML = games.length
      ? `<div class="w"><b>${count.win}</b><span>Wins</span></div><div class="d"><b>${count.draw}</b><span>Draws</span></div><div class="l"><b>${count.loss}</b><span>Losses</span></div>`
      : '';

    const chips = [['all', 'All', games.length], ['win', 'Wins', count.win], ['loss', 'Losses', count.loss], ['draw', 'Draws', count.draw]];
    filt.innerHTML = games.length
      ? chips.map(([v, l, n]) => `<button type="button" class="oh-chip" data-oh="filter" data-v="${v}" aria-pressed="${filter === v}">${l} · ${n}</button>`).join('')
      : '';

    if (loading) {
      list.innerHTML = '<li class="oh-skel"></li><li class="oh-skel"></li><li class="oh-skel"></li><li class="oh-skel"></li>';
      return;
    }
    if (loadError) {
      list.innerHTML = `<li class="oh-empty">${esc(loadError)}<br><button type="button" class="oh-retry" data-oh="retry">Try again</button></li>`;
      return;
    }
    const rows = games.filter((g) => filter === 'all' || outcome(g) === filter);
    if (!rows.length) {
      list.innerHTML = `<li class="oh-empty">${
        games.length ? 'No games match this filter.' : 'No online games yet.<br>Finish a game against another player and it will show up here.'
      }</li>`;
      return;
    }
    const letter = { win: 'W', loss: 'L', draw: '½' };
    const word = { win: 'Won', loss: 'Lost', draw: 'Drew' };
    list.innerHTML =
      rows.slice(0, shown).map((g) => {
        const o = outcome(g);
        const rating = (n) => (n == null ? '' : ` <span class="oh-rate">(${n})</span>`);
        const catTag = g.rated ? `<span class="oh-tag rated">Rated${g.ratingCat ? ' · ' + esc(String(g.ratingCat)) : ''}</span>` : '<span class="oh-tag">Casual</span>';
        return `<li class="oh-row">
          <span class="oh-badge ${o}" title="${word[o]}" aria-label="${word[o]}">${letter[o]}</span>
          <div class="oh-main">
            <div class="oh-opp"><i class="oh-dot ${g.color}" title="You played ${g.color}"></i><span class="oh-name">${esc(g.oppName)}</span>${rating(g.oppRating)}</div>
            <div class="oh-meta">${esc(reasonLabel(g))} · ${Math.ceil(g.moveCount / 2)} moves</div>
          </div>
          <div class="oh-side">${esc(tcLabel(g.timeControl))}<br>${esc(dateLabel(g.ts))}<br>${catTag}</div>
        </li>`;
      }).join('') +
      (rows.length > shown ? `<li><button type="button" class="oh-more" data-oh="more">Show more (${rows.length - shown})</button></li>` : '');
  }

  /* ───────── data ───────── */
  async function load() {
    loading = true;
    loadError = null;
    paint();
    try {
      const db = window.ChessDB;
      if (!db || !db.getOnlineHistory) throw new Error('not-ready');
      const user = await db.authReady;
      if (!user) {
        games = [];
        loadError = 'Log in to see your online games.';
      } else {
        games = await db.getOnlineHistory(user.uid);
      }
    } catch (err) {
      console.error('History load failed:', err);
      games = [];
      loadError = err && err.message === 'not-ready'
        ? 'The game service is still loading. Try again in a moment.'
        : 'Could not load your games. Check your connection and try again.';
    }
    loading = false;
    paint();
  }

  /* ───────── open / close ───────── */
  function open() {
    build();
    lastFocus = document.activeElement;
    filter = 'all';
    shown = PAGE;
    root.classList.remove('oh-hidden');
    load();
    const x = root.querySelector('.oh-x');
    if (x) x.focus();
  }

  function close() {
    if (!root) return;
    root.classList.add('oh-hidden');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function addFab() {
    if (fab) return;
    injectStyle();
    fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'oh-fab';
    fab.innerHTML = '<span aria-hidden="true">🕘</span> History';
    fab.title = 'My online games';
    fab.addEventListener('click', open);
    document.body.appendChild(fab);
  }

  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-open-history]');
    if (t) { e.preventDefault(); open(); }
  });

  window.OnlineHistory = {
    open,
    close,
    refresh: () => { if (root && !root.classList.contains('oh-hidden')) load(); },
    hideFloatingButton: () => { if (fab) fab.classList.add('oh-hidden'); },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addFab);
  else addFab();
})();
