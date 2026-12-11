/* myprofile.js — editable player profile (photo avatar, bio, country) and the
   read-only player card you get when you tap a friend. Data lives in users/{uid}.
   The avatar is the player's own photo, cropped to a small square JPEG (data URL) in the browser. */
(function () {
  const COUNTRIES = [
    ['MA', 'Morocco'], ['DZ', 'Algeria'], ['TN', 'Tunisia'], ['EG', 'Egypt'], ['LY', 'Libya'], ['SD', 'Sudan'],
    ['SA', 'Saudi Arabia'], ['AE', 'United Arab Emirates'], ['QA', 'Qatar'], ['KW', 'Kuwait'], ['JO', 'Jordan'],
    ['LB', 'Lebanon'], ['PS', 'Palestine'], ['IQ', 'Iraq'], ['SY', 'Syria'], ['YE', 'Yemen'], ['TR', 'Türkiye'],
    ['FR', 'France'], ['ES', 'Spain'], ['DE', 'Germany'], ['IT', 'Italy'], ['GB', 'United Kingdom'],
    ['US', 'United States'], ['CA', 'Canada'], ['BR', 'Brazil'], ['AR', 'Argentina'], ['IN', 'India'],
    ['PK', 'Pakistan'], ['CN', 'China'], ['JP', 'Japan'], ['RU', 'Russia'], ['NG', 'Nigeria'], ['ZA', 'South Africa'],
    ['AU', 'Australia'],
  ];
  const BIO_MAX = 100;
  const PHOTO_SIZE = 160; // px, square
  const PHOTO_MAX_CHARS = 30000; // must match the Firestore rule
  const PHOTO_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
  const FILE_MAX_BYTES = 15 * 1024 * 1024;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const flag = (code) => (/^[A-Z]{2}$/.test(code || '') ? String.fromCodePoint(...[...code].map((c) => 127397 + c.charCodeAt(0))) : '');
  const countryName = (code) => (COUNTRIES.find((c) => c[0] === code) || [])[1] || '';
  const initial = (p) => ((p.displayName || '?').trim()[0] || '?').toUpperCase();

  /* ---------- avatar (used by the header, friend rows, the editor and the player card) ---------- */
  function hasPhoto(p) {
    return !!p && typeof p.photo === 'string' && p.photo.length < PHOTO_MAX_CHARS && PHOTO_RE.test(p.photo);
  }
  function paintAvatar(el, p) {
    if (!el) return;
    p = p || {};
    if (hasPhoto(p)) {
      el.classList.add('custom', 'has-photo');
      el.style.backgroundImage = `url("${p.photo}")`;
      el.textContent = '';
    } else {
      el.classList.remove('custom', 'has-photo');
      el.style.backgroundImage = '';
      el.textContent = initial(p);
    }
  }
  function avatarHTML(p, cls = 'mini-avatar') {
    p = p || {};
    if (hasPhoto(p)) return `<i class="${cls} custom has-photo" style="background-image:url('${p.photo}')"></i>`;
    return `<i class="${cls}">${esc(initial(p))}</i>`;
  }

  /* square-crop + shrink a picked image to a small JPEG data URL */
  function fileToAvatar(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const w = img.naturalWidth, h = img.naturalHeight;
          if (!w || !h) throw new Error('empty image');
          const s = Math.min(w, h);
          const sx = (w - s) / 2;
          const sy = h > w ? (h - s) * 0.2 : (h - s) / 2; // portrait photos: keep the top (faces)
          const c = document.createElement('canvas');
          c.width = c.height = PHOTO_SIZE;
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#fff'; // transparent PNGs get a white background
          ctx.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, sx, sy, s, s, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
          let q = 0.86;
          let out = c.toDataURL('image/jpeg', q);
          while (out.length > PHOTO_MAX_CHARS - 2000 && q > 0.4) {
            q -= 0.1;
            out = c.toDataURL('image/jpeg', q);
          }
          if (!PHOTO_RE.test(out) || out.length >= PHOTO_MAX_CHARS) throw new Error('too large');
          resolve(out);
        } catch (e) {
          reject(e);
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('decode'));
      };
      img.src = url;
    });
  }

  /* ---------- editor (Profile tab) ---------- */
  let draft = { photo: '', bio: '', country: '' };
  let photoChanged = false;
  let myName = '';

  function setMsg(text, isErr) {
    const msg = $('#mpMsg');
    if (!msg) return;
    msg.textContent = text || '';
    msg.classList.toggle('err', !!isErr);
  }

  function paintEditor() {
    paintAvatar($('#mpPreview'), { photo: draft.photo, displayName: myName });
    const reset = $('#mpReset');
    if (reset) reset.disabled = !draft.photo;
    $('#mpBioCount').textContent = `${draft.bio.length}/${BIO_MAX}`;
  }

  function buildEditor() {
    const country = $('#mpCountry');
    if (!country || country.dataset.built) return;
    country.dataset.built = '1';
    country.innerHTML =
      '<option value="">— Not set —</option>' + COUNTRIES.map(([c, n]) => `<option value="${c}">${flag(c)}  ${esc(n)}</option>`).join('');
    country.onchange = () => (draft.country = country.value);

    const input = $('#mpPhotoInput');
    $('#mpPhotoBtn').onclick = () => input.click();
    input.onchange = async () => {
      const file = input.files && input.files[0];
      input.value = '';
      if (!file) return;
      if (!/^image\//.test(file.type)) return setMsg('Please choose an image file.', true);
      if (file.size > FILE_MAX_BYTES) return setMsg('That image is too big. Choose one under 15 MB.', true);
      setMsg('Preparing photo…');
      try {
        draft.photo = await fileToAvatar(file);
        photoChanged = true;
        paintEditor();
        setMsg('Photo ready. Press “Save profile” to keep it.');
      } catch (err) {
        console.error('Photo error:', err);
        setMsg('Could not read that image. Try a JPG or PNG.', true);
      }
    };
    $('#mpReset').onclick = () => {
      draft.photo = '';
      photoChanged = true;
      paintEditor();
      setMsg('Photo removed. Press “Save profile” to keep it.');
    };

    $('#mpBio').oninput = () => {
      draft.bio = $('#mpBio').value.slice(0, BIO_MAX);
      paintEditor();
    };
    $('#mpSave').onclick = async () => {
      if (!window.ChessDB) return;
      $('#mpSave').disabled = true;
      setMsg('Saving…');
      try {
        const payload = { bio: draft.bio, country: draft.country };
        if (photoChanged) payload.photo = draft.photo;
        await window.ChessDB.updateProfile(payload);
        photoChanged = false;
        setMsg('Profile saved.');
        if (typeof refreshProfile === 'function') refreshProfile();
      } catch (err) {
        console.error('Profile save error:', err);
        setMsg('Could not save. Check your Firestore rules for the "users" document.', true);
      }
      $('#mpSave').disabled = false;
      setTimeout(() => setMsg(''), 3500);
    };
  }

  /* called by profile.js every time the Online window loads your profile */
  function fillMyProfile(p) {
    buildEditor();
    if (!$('#mpBio')) return;
    myName = p.displayName || '';
    draft = {
      photo: hasPhoto(p) ? p.photo : '',
      bio: (p.bio || '').slice(0, BIO_MAX),
      country: p.country || '',
    };
    photoChanged = false;
    $('#mpBio').value = draft.bio;
    $('#mpCountry').value = draft.country;
    $('#mpName').textContent = myName;
    paintEditor();
    // header: flag next to the title line
    const role = document.querySelector('.ol-role');
    if (role) role.textContent = [flag(draft.country), draft.bio ? draft.bio : 'Commander'].filter(Boolean).join('  ');
  }

  /* ---------- read-only player card (tap a friend) ---------- */
  function showPlayerCard(u) {
    const card = $('#playerCard');
    if (!card || !u) return;
    paintAvatar($('#pcAvatar'), u);
    $('#pcName').textContent = u.displayName || 'Player';
    const where = u.country ? `${flag(u.country)} ${countryName(u.country)}` : '';
    $('#pcCountry').textContent = where;
    $('#pcCountry').classList.toggle('hidden', !where);
    $('#pcBio').textContent = u.bio || 'No bio yet.';
    const w = u.wins || 0, l = u.losses || 0, d = u.draws || 0;
    $('#pcW').textContent = w;
    $('#pcL').textContent = l;
    $('#pcD').textContent = d;
    $('#pcRate').textContent = w + l + d ? Math.round((w / (w + l + d)) * 100) + '%' : '—';
    const play = $('#pcPlay');
    play.disabled = false;
    play.textContent = 'Challenge';
    play.onclick = async () => {
      play.disabled = true;
      play.textContent = 'Inviting…';
      try {
        await window.ChessDB.sendGameChallenge(u.uid, typeof getSelectedTC === 'function' ? getSelectedTC() : null);
        play.textContent = 'Invited!';
      } catch (err) {
        console.error('Challenge error:', err);
        play.disabled = false;
        play.textContent = 'Challenge';
      }
    };
    card.classList.remove('hidden');
  }

  const card = $('#playerCard');
  if (card) {
    $('#pcClose').onclick = () => card.classList.add('hidden');
    card.addEventListener('click', (e) => {
      if (e.target === card) card.classList.add('hidden');
    });
  }

  window.avatarHTML = avatarHTML;
  window.paintAvatar = paintAvatar;
  window.fillMyProfile = fillMyProfile;
  window.showPlayerCard = showPlayerCard;
  window.profileFlag = flag;
})();
