/* auth.js — email + password log in / sign up, with a unique username chosen at sign up */
(function () {
  const modal = $('#authModal');
  if (!modal) return;
  let mode = 'login';
  let busy = false;

  function setMessage(text, isError = true) {
    const box = $('#authError');
    box.textContent = text || '';
    box.classList.toggle('ok', !isError);
  }

  function setMode(m) {
    mode = m;
    const signup = m === 'signup';
    $('#usernameField').classList.toggle('hidden', !signup);
    $('#authHint').classList.toggle('hidden', !signup);
    $('#authSub').textContent = signup
      ? 'Pick a username, then start playing online.'
      : 'Log in to play online, add friends and track your record.';
    $('#tabLogin').classList.toggle('active', !signup);
    $('#tabSignup').classList.toggle('active', signup);
    $('#authTitle').textContent = signup ? 'Create your account' : 'Welcome back';
    $('#authSubmitLabel').textContent = signup ? 'Sign up' : 'Log in';
    $('#authForgot').classList.toggle('hidden', signup);
    $('#authPassword').autocomplete = signup ? 'new-password' : 'current-password';
    setMessage('');
  }

  function showAuth(m = 'login') {
    setMode(m);
    modal.classList.remove('hidden');
    setTimeout(() => $(m === 'signup' ? '#authUsername' : '#authEmail').focus(), 50);
  }

  function hideAuth() {
    modal.classList.add('hidden');
  }

  function continueAsGuest() {
    try {
      sessionStorage.setItem('sw_guest', '1');
    } catch (e) {
      /* ignore */
    }
    hideAuth();
  }

  function friendlyError(err) {
    switch (err && err.code) {
      case 'app/invalid-username':
        return 'Username must be 3–16 characters: letters, numbers or underscore.';
      case 'app/username-taken':
        return 'That username is already taken. Try another one.';
      case 'auth/email-already-in-use':
        return 'An account with this email already exists. Log in instead.';
      case 'app/email-not-verified':
        return 'Your email is not verified yet. We just sent you a new verification link — check your inbox (and spam).';
      case 'auth/invalid-email':
      case 'auth/missing-email':
        return 'That email address is not valid.';
      case 'auth/weak-password':
        return 'Password is too weak. Use at least 8 characters.';
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/user-not-found':
        return 'Wrong email or password.';
      case 'auth/too-many-requests':
        return 'Too many attempts. Wait a bit and try again.';
      case 'auth/network-request-failed':
        return 'Network error. Check your connection.';
      case 'auth/operation-not-allowed':
        return 'Email sign-in is not enabled yet in Firebase (Authentication → Sign-in method).';
      case 'permission-denied':
      case 'firestore/permission-denied':
        return 'Permission denied. Check your Firestore rules for "usernames" and "users".';
      default:
        console.error('Auth error:', err);
        return 'Something went wrong. Please try again.';
    }
  }

  function setBusy(v) {
    busy = v;
    $('#authSubmit').disabled = v;
    $('#authSubmitLabel').textContent = v ? 'Please wait…' : mode === 'signup' ? 'Sign up' : 'Log in';
  }

  async function submit() {
    if (busy || !window.ChessDB) return;
    const email = $('#authEmail').value.trim();
    const password = $('#authPassword').value;
    const username = $('#authUsername').value.trim();
    if (!email || !password) return setMessage('Enter your email and password.');
    if (mode === 'signup' && password.length < 8) return setMessage(friendlyError({ code: 'auth/weak-password' }));
    if (mode === 'signup' && !/^[A-Za-z0-9_]{3,16}$/.test(username)) {
      return setMessage(friendlyError({ code: 'app/invalid-username' }));
    }
    setBusy(true);
    setMessage('');
    try {
      if (mode === 'signup') {
        await window.ChessDB.signUp(email, username, password);
        // Not logged in yet: the user must click the link we emailed first.
        setMode('login');
        setBusy(false);
        $('#authPassword').value = '';
        setMessage('Account created! We sent a verification link to your email. Verify it, then log in.', false);
        return;
      }
      await window.ChessDB.logIn(email, password);
      location.reload(); // restart listeners with the signed-in user
    } catch (err) {
      setMessage(friendlyError(err));
      setBusy(false);
    }
  }

  async function forgot() {
    const email = $('#authEmail').value.trim();
    if (!email) return setMessage('Type your email first, then press “Forgot password?”.');
    try {
      await window.ChessDB.resetPassword(email);
    } catch (err) {
      console.error('Reset password error:', err);
      // Hide only "no account with this email"; show every other real failure
      if (!err || err.code !== 'auth/user-not-found') return setMessage(friendlyError(err));
    }
    // Same answer whether or not the email has an account
    setMessage('If an account exists for that email, a reset link was sent. Check your inbox (and spam).', false);
  }

  async function updateAuthUI(user) {
    const label = $('#authBtnLabel');
    if (!label) return;
    if (!user) {
      label.textContent = 'Log in';
      return;
    }
    label.textContent = '…';
    try {
      const p = await window.ChessDB.getUserProfile();
      label.textContent = p?.displayName || 'Account';
    } catch (e) {
      label.textContent = 'Account';
    }
  }

  $('#tabLogin').onclick = () => setMode('login');
  $('#tabSignup').onclick = () => setMode('signup');
  $('#authSubmit').onclick = submit;
  $('#authForgot').onclick = forgot;
  $('#authGuest').onclick = continueAsGuest;
  $('#authClose').onclick = continueAsGuest;
  modal.querySelectorAll('input').forEach((inp) => {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submit();
    });
  });

  const authBtn = $('#authBtn');
  if (authBtn) {
    authBtn.onclick = () => {
      if (window.ChessDB && window.ChessDB.getCurrentUser()) $('#profileFab').click();
      else showAuth('login');
    };
  }

  $('#authToggle').onclick = () => {
    const pw = $('#authPassword');
    const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    $('#authToggle').textContent = show ? 'Hide' : 'Show';
  };

  window.showAuth = showAuth;

  (function init() {
    if (!window.ChessDB) return setTimeout(init, 150);
    window.ChessDB.authReady.then((user) => {
      updateAuthUI(user);
      if (!user) {
        let guest = false;
        try {
          guest = sessionStorage.getItem('sw_guest') === '1';
        } catch (e) {
          /* ignore */
        }
        if (!guest) showAuth('login');
      }
    });
  })();
})();
