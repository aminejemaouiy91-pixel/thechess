/* profile.js — profile modal: name, friends, recent games */

function timeAgo(ts) {
  if (!ts?.seconds) return '';
  const diff = Date.now() / 1000 - ts.seconds;
  if (diff < 60) return 'just now';
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
  return Math.floor(diff / 86400) + 'd ago';
}

function avatarFor(u) {
  return window.avatarHTML ? window.avatarHTML(u) : `<i class="mini-avatar">${((u.displayName || '?')[0] || '?').toUpperCase()}</i>`;
}

/* Bullet / Blitz / Rapid ratings: Online header + the category tabs in Play */
function paintRatings(profile) {
  if (!window.ELO) return;
  window.ELO.CATS.forEach((cat) => {
    const r = window.ELO.ratingOf(profile, cat);
    const a = $('#rating-' + cat);
    if (a) a.textContent = r;
    const b = $('#ctRating-' + cat);
    if (b) b.textContent = r;
  });
}

async function refreshRatings() {
  if (!window.ChessDB) return;
  try {
    await window.ChessDB.authReady;
    if (!window.ChessDB.getCurrentUser()) return;
    paintRatings(await window.ChessDB.getUserProfile());
  } catch (err) {
    console.error('Rating refresh error:', err);
  }
}

async function refreshProfile() {
  if (!window.ChessDB) return;
  await window.ChessDB.authReady;
  const user = window.ChessDB.getCurrentUser();
  if (!user) return;

  const profile = await window.ChessDB.getUserProfile();
  if (profile) {
    $('#profileNameInput').value = profile.displayName || '';
    const w = profile.wins || 0, l = profile.losses || 0, d = profile.draws || 0;
    $('#profileWins').textContent = w;
    $('#profileLosses').textContent = l;
    $('#profileDraws').textContent = d;
    $('#profileRate').textContent = w + l + d ? Math.round((w / (w + l + d)) * 100) + '%' : '—';
    paintRatings(profile);
    if (window.paintAvatar) window.paintAvatar($('#profileAvatar'), profile);
    else $('#profileAvatar').textContent = ((profile.displayName || '?').trim()[0] || '?').toUpperCase();
    if (window.fillMyProfile) window.fillMyProfile(profile);
  }
  $('#profileUid').textContent = user.uid;

  const requests = await window.ChessDB.getIncomingRequests();
  const reqList = $('#requestsList');
  const reqBadge = $('#reqBadge');
  if (reqBadge) {
    reqBadge.textContent = requests.length;
    reqBadge.classList.toggle('hidden', !requests.length);
  }
  reqList.innerHTML = requests.length
    ? requests
        .map(
          (r) =>
            `<li><span class="friend-name-row">${avatarFor(r)}<span>${r.displayName}</span></span><button class="mini-accept" data-uid="${r.fromUid}">Accept</button></li>`
        )
        .join('')
    : '<li class="profile-empty">None</li>';
  reqList.querySelectorAll('.mini-accept').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      await window.ChessDB.acceptFriendRequest(btn.dataset.uid);
      refreshProfile();
    };
  });

  const friends = await window.ChessDB.getFriends();
  const friendsList = $('#friendsList');
  friendsList.innerHTML = friends.length
    ? friends
        .map(
          (f) =>
            `<li><span class="friend-name-row friend-open" data-uid="${f.uid}" role="button" tabindex="0" title="View profile">${avatarFor(f)}<span>${f.displayName}</span></span><button class="mini-play" data-uid="${f.uid}">Play</button></li>`
        )
        .join('')
    : '<li class="profile-empty">No friends yet</li>';
  friendsList.querySelectorAll('.friend-open').forEach((el) => {
    const open = () => window.showPlayerCard && window.showPlayerCard(friends.find((x) => x.uid === el.dataset.uid));
    el.onclick = open;
    el.onkeydown = (e) => { if (e.key === 'Enter') open(); };
  });
  friendsList.querySelectorAll('.mini-play').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      btn.textContent = 'Inviting…';
      try {
        await window.ChessDB.sendGameChallenge(btn.dataset.uid, getSelectedTC());
        btn.textContent = 'Invited!';
      } catch (err) {
        console.error('Challenge error:', err);
        btn.textContent = 'Play';
        btn.disabled = false;
      }
    };
  });

  const games = await window.ChessDB.getRecentGames(user.uid, 10);
  const gamesList = $('#recentGamesList');
  gamesList.innerHTML = games.length
    ? games
        .map((g) => {
          const won = g.result === 'draw' ? 'Draw' : g.whiteUid === user.uid ? (g.result === 'white' ? 'Won' : 'Lost') : g.result === 'black' ? 'Won' : 'Lost';
          return `<li><span class="hist-main"><b class="res res-${won.toLowerCase()}">${won}</b><span>${g.mode} · ${g.reason}</span></span><span class="hist-time">${timeAgo(g.playedAt)}</span></li>`;
        })
        .join('')
    : '<li class="profile-empty">No games yet</li>';
}

/* الاستماع اللحظي لتحديات اللعب الواردة وعرضها في نافذة البروفايل */
function renderGameChallenges(challenges) {
  const list = $('#gameChallengesList');
  if (!list) return;
  list.innerHTML = challenges.length
    ? challenges
        .map(
          (c) =>
            `<li><span>${c.fromName || 'Player'} challenged you${c.timeControl ? ' · ' + tcLabel(c.timeControl) : ''}</span>
             <span class="mini-btn-group">
               <button class="mini-accept" data-uid="${c.fromUid}">Accept</button>
               <button class="mini-decline" data-uid="${c.fromUid}">Decline</button>
             </span></li>`
        )
        .join('')
    : '<li class="profile-empty">None</li>';
  list.querySelectorAll('.mini-accept').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      btn.textContent = '…';
      try {
        const matchId = await window.ChessDB.acceptGameChallenge(btn.dataset.uid);
        if (matchId) joinOnlineMatch(matchId);
      } catch (err) {
        console.error('Accept challenge error:', err);
        btn.disabled = false;
        btn.textContent = 'Accept';
      }
    };
  });
  list.querySelectorAll('.mini-decline').forEach((btn) => {
    btn.onclick = async () => {
      btn.disabled = true;
      await window.ChessDB.declineGameChallenge(btn.dataset.uid).catch(() => {});
    };
  });
}

(function watchChallenges() {
  if (window.ChessDB) {
    window.ChessDB.listenToChallenges(renderGameChallenges);
  } else {
    setTimeout(watchChallenges, 200);
  }
})();

/* The Online window is part of the lobby page now (see lobby.js); opening it = selecting the Online tab */
function openProfileModal() {
  if (window.lobby) window.lobby.select('online');
}

$('#saveNameBtn').onclick = async () => {
  const name = $('#profileNameInput').value;
  if (window.ChessDB) {
    await window.ChessDB.updateDisplayName(name);
    refreshProfile();
  }
};

$('#copyCodeBtn').onclick = async () => {
  const uid = $('#profileUid').textContent;
  try {
    await navigator.clipboard.writeText(uid);
    $('#copyCodeBtn').textContent = 'Copied!';
    setTimeout(() => ($('#copyCodeBtn').textContent = 'Copy'), 1200);
  } catch {
    /* clipboard not available, user can select the text manually */
  }
};

$('#sendRequestBtn').onclick = async () => {
  const code = $('#friendCodeInput').value.trim();
  if (!code || !window.ChessDB) return;
  const toUid = await window.ChessDB.resolveUser(code);
  await window.ChessDB.sendFriendRequest(toUid);
  $('#friendCodeInput').value = '';
  $('#sendRequestBtn').textContent = 'Sent!';
  setTimeout(() => ($('#sendRequestBtn').textContent = 'Send'), 1200);
};


/* ---------- Time control (Bullet / Blitz / Rapid) + quick play ---------- */
const TC_PRESETS = {
  bullet: [[60, 0], [60, 1], [120, 1]],
  blitz: [[180, 0], [180, 2], [300, 0]],
  rapid: [[600, 0], [600, 5], [900, 10]],
};
const CAT_NAMES = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid' };
const lastTCByCat = { bullet: { base: 60, inc: 0 }, blitz: { base: 300, inc: 0 }, rapid: { base: 600, inc: 0 } };
let selectedCat = 'blitz';
let selectedTC = { ...lastTCByCat.blitz };

function getSelectedTC() {
  return { base: selectedTC.base, inc: selectedTC.inc };
}

function renderTimeControls() {
  document.querySelectorAll('#catTabs button').forEach((b) => b.classList.toggle('active', b.dataset.cat === selectedCat));
  const box = $('#tcChips');
  if (!box) return;
  box.innerHTML = '';
  TC_PRESETS[selectedCat].forEach(([base, inc]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.base = base;
    btn.dataset.inc = inc;
    btn.classList.toggle('active', base === selectedTC.base && inc === selectedTC.inc);
    btn.innerHTML = `${tcLabel({ base, inc })}<small>${CAT_NAMES[selectedCat]}</small>`;
    btn.onclick = () => {
      selectedTC = { base, inc };
      lastTCByCat[selectedCat] = { base, inc };
      renderTimeControls();
    };
    box.append(btn);
  });
}

document.querySelectorAll('#catTabs button').forEach((btn) => {
  btn.onclick = () => {
    selectedCat = btn.dataset.cat;
    selectedTC = { ...lastTCByCat[selectedCat] };
    renderTimeControls();
  };
});
renderTimeControls();

let searchingForGame = false;
function resetQuickPlayUI() {
  searchingForGame = false;
  const btn = $('#quickPlayBtn');
  if (!btn) return;
  btn.classList.remove('searching');
  $('#quickPlayLabel').textContent = 'Find opponent';
  $('#quickPlayStatus').textContent = '';
}

if ($('#quickPlayBtn')) {
  $('#quickPlayBtn').onclick = async () => {
    if (!window.ChessDB) return;
    if (searchingForGame) {
      await window.ChessDB.leaveQueue();
      resetQuickPlayUI();
      return;
    }
    searchingForGame = true;
    $('#quickPlayBtn').classList.add('searching');
    $('#quickPlayLabel').textContent = 'Searching… tap to cancel';
    $('#quickPlayStatus').textContent =
      'Looking for a ' + tcLabel(getSelectedTC()) + ' ' + CAT_NAMES[selectedCat].toLowerCase() + ' opponent near your rating. Keep this page open.';
    try {
      const ok = await window.ChessDB.joinQueue(getSelectedTC());
      if (!ok) resetQuickPlayUI();
    } catch (err) {
      console.error('Queue error:', err);
      resetQuickPlayUI();
      $('#quickPlayStatus').textContent = 'Could not start the search. Check your Firestore rules.';
    }
  };
}

$('#logoutBtn').onclick = async () => {
  if (!window.ChessDB) return;
  await window.ChessDB.logOut();
  location.reload();
};

/* ---------- Tabs in the Online window ---------- */
document.querySelectorAll('#olTabs button').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('#olTabs button').forEach((x) => x.classList.toggle('active', x === btn));
    document.querySelectorAll('.ol-panel').forEach((panel) => {
      panel.classList.toggle('hidden', panel.id !== 'olPanel-' + btn.dataset.tab);
    });
  };
});
