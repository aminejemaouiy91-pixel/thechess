/* elo.js — rating categories (bullet / blitz / rapid) + Elo maths.
   Plain script (no DOM, no Firebase). Load it before everything else; the Firebase module
   and profile.js read it through window.ELO. */
(function () {
  const DEFAULT = 1200;          // everyone starts here, in each category
  const MIN_RATING = 100;
  const PROVISIONAL_GAMES = 30;  // K = 40 until a category has this many rated games, then 20
  const CATS = ['bullet', 'blitz', 'rapid'];

  /* Same idea as Lichess: estimated game length = base + 40 * increment (seconds).
     < 3 min = bullet, < 10 min = blitz, otherwise rapid.
     1+0, 1+1, 2+1 bullet | 3+0, 3+2, 5+0, 5+3 blitz | 10+0, 10+5, 15+10 rapid */
  function category(tc) {
    if (!tc) return null;
    const est = tc.base + 40 * tc.inc;
    return est < 180 ? 'bullet' : est < 600 ? 'blitz' : 'rapid';
  }

  function expected(me, opp) {
    return 1 / (1 + Math.pow(10, (opp - me) / 400));
  }

  function kFactor(games) {
    return games < PROVISIONAL_GAMES ? 40 : 20;
  }

  /* score: 1 win, 0.5 draw, 0 loss. Returns the rating change for `me`. */
  function delta(me, opp, score, games) {
    return Math.round(kFactor(games) * (score - expected(me, opp)));
  }

  function ratingOf(profile, cat) {
    const r = profile && profile.ratings ? profile.ratings[cat] : null;
    return typeof r === 'number' ? r : DEFAULT;
  }

  function gamesOf(profile, cat) {
    const g = profile && profile.ratedGames ? profile.ratedGames[cat] : null;
    return typeof g === 'number' ? g : 0;
  }

  /* Matchmaking: how far apart two waiting players may be. Starts tight and widens
     with the time they have been waiting, so nobody waits forever. */
  function matchRange(waitedMs) {
    return 100 + Math.floor(Math.max(0, waitedMs) / 1000) * 25;
  }

  window.ELO = { DEFAULT, MIN_RATING, PROVISIONAL_GAMES, CATS, category, expected, kFactor, delta, ratingOf, gamesOf, matchRange };
})();
