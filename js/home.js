/* home.js — Settings page (profile + board style) and login check for online play.
   Load AFTER profile.js and auth.js. */
(function () {
  const $id = (id) => document.getElementById(id);
  const modal = $id('settingsModal');
  if (!modal) return;

  async function currentUser() {
    if (!window.ChessDB) return null;
    try { await window.ChessDB.authReady; } catch (e) { /* ignore */ }
    return window.ChessDB.getCurrentUser();
  }

  async function openSettings() {
    modal.classList.remove('hidden');
    const user = await currentUser();
    $id('settingsProfile').classList.toggle('hidden', !user);
    $id('settingsLoggedOut').classList.toggle('hidden', !!user);
    if (user && typeof refreshProfile === 'function') refreshProfile();
  }
  function closeSettings() { modal.classList.add('hidden'); }

  $id('homeSettingsBtn').onclick = openSettings;
  $id('closeSettings').onclick = closeSettings;
  modal.addEventListener('click', (e) => { if (e.target === modal) closeSettings(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSettings(); });

  $id('settingsLoginBtn').onclick = () => {
    closeSettings();
    if (window.showAuth) window.showAuth('login');
  };

  /* Online play needs an account: ask to log in instead of failing silently.
     Runs in the capture phase, before the handler set in profile.js. */
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('#quickPlayBtn')) return;
    if (window.ChessDB && window.ChessDB.getCurrentUser()) return; // synchronous check
    // not logged in -> block the search and open the login page
    e.stopImmediatePropagation();
    e.preventDefault();
    if (window.showAuth) window.showAuth('login');
  }, true);
})();
