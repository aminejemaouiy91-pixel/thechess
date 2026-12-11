/* pieces.js — piece style picker (adds a "Pieces" block to both Settings panels).
   Self-contained: it only toggles a `piece-NAME` class on <body> and remembers the choice. */
(function () {
  'use strict';

  var KEY = 'sw-piece-style';
  var STYLES = [
    ['outline', 'Outline'], ['cartoon', 'Cartoon'], ['pixel', 'Pixel'], ['mono', 'Mono'], ['classic', 'Classic'], ['ivory', 'Ivory'], ['flat', 'Flat'], ['bold', 'Bold'],
    ['battlefield', 'Field'], ['steel', 'Steel'], ['gold', 'Gold'], ['walnut', 'Walnut']
  ];
  var IDS = STYLES.map(function (s) { return s[0]; });

  var KNIGHT = '<svg class="pt-n" viewBox="0 0 45 45" aria-hidden="true"><path d="M13.61 6.66C13.56 6.77 13.33 7.01 13.3 7.29C13.24 7.77 13.19 8.77 13.3 9.54C13.4 10.32 13.82 11.53 13.93 11.93C13.64 12.23 12.68 12.85 12.22 13.73C11.56 14.97 11.01 17.45 9.97 19.36C8.93 21.26 6.71 23.7 5.96 25.16C5.41 26.23 5.45 27.29 5.47 28.13C5.48 28.97 5.63 29.52 6.05 30.2C6.48 30.88 7.52 31.86 8.03 32.23C8.39 32.48 8.75 32.43 9.11 32.4C9.47 32.37 10.01 32.1 10.19 32.04L10.64 33.21C10.96 33.21 11.99 33.37 12.53 33.21C13.07 33.06 13.45 32.77 13.88 32.27C14.53 31.53 15.29 29.68 16.4 28.8C17.51 27.93 19.54 27.53 20.54 27C21.37 26.57 22.12 25.88 22.43 25.65L22.84 25.88C22.77 26.25 22.66 27.35 22.43 28.08C22.2 28.82 22.04 29.53 21.44 30.29C20.59 31.37 18.35 33.33 17.3 34.56C16.33 35.71 15.67 36.72 15.19 37.67C14.71 38.61 14.54 39.38 14.42 40.23C14.3 41.09 14.46 42.37 14.47 42.8L39.4 42.8C39.39 40.95 39.45 34.52 39.35 31.69C39.27 29.32 39.14 27.71 38.81 25.79C38.48 23.87 37.95 21.75 37.37 20.16C36.79 18.57 36.19 17.46 35.35 16.25C34.51 15.04 33.24 13.71 32.33 12.88C31.47 12.09 30.77 11.71 29.9 11.25C29.04 10.8 28.22 10.46 27.16 10.17C26.09 9.89 24.12 9.65 23.51 9.54C23.27 9.15 22.43 7.69 22.03 7.16C21.73 6.76 21.24 6.48 21.08 6.35C20.88 6.41 20.19 6.32 19.87 6.71C19.41 7.26 18.59 9.18 18.34 9.68C17.87 9.29 16.34 7.84 15.55 7.34C14.86 6.9 13.94 6.78 13.61 6.66Z"/><path style="fill:var(--hole,#000);stroke:none" d="M12.08 29.66L12.08 30.74C12.01 30.8 11.78 31.05 11.63 31.1C11.48 31.15 11.26 31.06 11.18 31.05L11.05 30.61C11.18 30.46 11.64 29.86 11.81 29.7C11.89 29.63 12.04 29.67 12.08 29.66ZM9.47 26.87C9.55 26.97 9.89 27.34 9.97 27.5C10.02 27.61 10.01 27.73 9.92 27.81C9.7 28.03 8.96 28.64 8.66 28.8C8.49 28.9 8.25 28.8 8.17 28.8L7.99 28.31C8.16 28.08 8.78 27.15 9.02 26.91C9.15 26.79 9.4 26.88 9.47 26.87ZM24.46 20.57L24.91 20.98C24.89 21.19 24.86 21.92 24.77 22.28C24.69 22.64 24.6 22.91 24.41 23.13C24.23 23.36 23.78 23.55 23.65 23.63C23.61 23.55 23.4 23.35 23.42 23.13C23.47 22.68 23.74 21.31 23.92 20.88C24.01 20.65 24.37 20.62 24.46 20.57ZM17.26 15.8C17.23 15.96 17.23 16.48 17.08 16.79C16.92 17.1 16.57 17.48 16.31 17.69C16.06 17.9 15.86 17.99 15.55 18.05C15.23 18.11 14.64 18.08 14.42 18.05C14.32 18.04 14.27 17.9 14.24 17.87C14.29 17.67 14.34 17 14.51 16.66C14.68 16.31 15.01 15.99 15.28 15.8C15.54 15.61 15.82 15.57 16.09 15.53C16.36 15.49 16.7 15.53 16.9 15.57C17.06 15.61 17.2 15.76 17.26 15.8ZM25.45 11.84C25.67 11.87 26.33 11.91 26.8 12.02C27.27 12.13 27.72 12.25 28.28 12.51C28.88 12.79 29.74 13.29 30.35 13.68C30.97 14.08 31.41 14.32 31.97 14.9C32.59 15.54 33.44 16.53 34.04 17.51C34.65 18.48 35.16 19.56 35.62 20.75C36.07 21.94 36.5 23.41 36.79 24.67C37.07 25.92 37.25 26.81 37.33 28.26C37.47 30.95 37.64 38.63 37.64 40.77C37.64 40.97 37.38 41.08 37.33 41.14C37.13 41.14 36.43 41.2 36.16 41.14C35.91 41.07 35.74 40.8 35.66 40.73C35.64 39.39 35.6 34.81 35.53 32.67C35.46 30.76 35.38 29.42 35.21 27.91C35.05 26.39 34.84 24.91 34.54 23.59C34.23 22.27 33.8 21.01 33.37 19.98C32.94 18.96 32.48 18.2 31.97 17.42C31.46 16.64 30.95 15.96 30.31 15.3C29.66 14.65 28.93 14.04 28.1 13.5C27.27 12.97 25.78 12.34 25.31 12.11L25.45 11.84Z"/></svg>';

  /* gradients used by Steel / Gold / Walnut (referenced from pieces.css) */
  function grad(id, a, b) {
    return '<linearGradient id="' + id + '" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="' + a + '"/><stop offset="1" stop-color="' + b + '"/></linearGradient>';
  }
  function injectDefs() {
    if (document.getElementById('swPieceDefs')) return;
    var s = document.createElement('div');
    s.id = 'swPieceDefs';
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = '<svg width="0" height="0" style="position:absolute" focusable="false"><defs>' +
      grad('swGradSteelW', '#f4f7fa', '#aab7c5') + grad('swGradSteelB', '#58667a', '#161c25') +
      grad('swGradGoldW', '#fbeab0', '#c2923a') + grad('swGradGoldB', '#45454b', '#0b0b0e') +
      grad('swGradWalnutW', '#f3e0b8', '#c9a064') + grad('swGradWalnutB', '#7a5230', '#2c190a') +
      '</defs></svg>';
    document.body.appendChild(s);
  }

  function buttons() {
    return STYLES.map(function (s) {
      return '<button type="button" class="ps-btn" data-piece="' + s[0] + '" title="' + s[1] + '" aria-pressed="false">' +
        '<span class="ps-pv"><span class="ps-pc ps-b">' + KNIGHT + '</span><span class="ps-pc ps-w">' + KNIGHT + '</span></span>' +
        '<span class="ps-name">' + s[1] + '</span></button>';
    }).join('');
  }

  function mount() {
    // landing → Settings
    var opt = document.getElementById('optionsPanel');
    if (opt && !opt.querySelector('.ps-grid')) {
      var g = document.createElement('div');
      g.className = 'option-group';
      g.innerHTML = '<label>Pieces</label><div class="ps-grid" id="pieceChoices">' + buttons() + '</div>';
      var themes = document.getElementById('themeChoices');
      var after = themes && themes.closest('.option-group');
      if (after) after.after(g); else opt.appendChild(g);
    }
    // in-game → Settings ▾
    var sp = document.getElementById('settingsPanel');
    if (sp && !sp.querySelector('.ps-grid')) {
      var b = document.createElement('div');
      b.className = 'strip-block';
      b.innerHTML = '<p class="eyebrow">Pieces</p><div class="ps-grid compact" id="inPieces">' + buttons() + '</div>';
      sp.appendChild(b);
    }
  }

  var current = 'outline';

  function sync() {
    var all = document.querySelectorAll('.ps-btn');
    for (var i = 0; i < all.length; i++) {
      var on = all[i].getAttribute('data-piece') === current;
      all[i].classList.toggle('active', on);
      all[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function apply(id, save) {
    if (IDS.indexOf(id) < 0) id = 'outline';
    current = id;
    var body = document.body, cls = 'piece-' + id;
    var list = Array.prototype.slice.call(body.classList);
    var stale = list.filter(function (c) { return c.indexOf('piece-') === 0 && c !== cls; });
    if (stale.length || list.indexOf(cls) < 0) {
      stale.forEach(function (c) { body.classList.remove(c); });
      body.classList.add(cls);
    }
    sync();
    if (save) { try { localStorage.setItem(KEY, id); } catch (e) {} }
  }

  function init() {
    injectDefs();
    mount();
    var saved = null;
    try { saved = localStorage.getItem(KEY); } catch (e) {}
    apply(saved || 'outline', false);

    document.addEventListener('click', function (e) {
      var btn = e.target.closest && e.target.closest('.ps-btn');
      if (btn) apply(btn.getAttribute('data-piece'), true);
    }, true); // capture phase: the in-game Settings panel calls stopPropagation() on clicks

    // if other scripts rewrite <body class="…"> (e.g. when switching Battlefield), put our class back
    new MutationObserver(function () {
      if (!document.body.classList.contains('piece-' + current)) apply(current, false);
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  window.SWPieces = { set: function (id) { apply(id, true); }, get: function () { return current; } };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
