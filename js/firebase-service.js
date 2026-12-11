/* firebase-service.js
   هذا الملف من نوع module (لازم <script type="module"> في index.html).
   بما إن باقي ملفاتك (game.js, ui.js, main.js) مو modules، بنعرض الدوال
   على window.ChessDB عشان تقدر تستدعيها منهم بشكل عادي. */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  sendEmailVerification,
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  onSnapshot,
  increment,
  serverTimestamp,
  arrayUnion,
  runTransaction,
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null;
let authReadyResolve;
const authReady = new Promise((res) => (authReadyResolve = res));

/* true while signUp()/logIn() are running: they handle an unverified user themselves */
let authBusy = false;

/* تسجيل الدخول بالإيميل فقط — أي جلسة مجهولة قديمة تُعتبر "غير مسجّل".
   Accounts whose email is not verified are never treated as logged in. */
onAuthStateChanged(auth, async (user) => {
  if (user && !user.isAnonymous && !user.emailVerified && authBusy) return;
  if (user && (user.isAnonymous || !user.emailVerified)) {
    await signOut(auth).catch(() => {});
    user = null;
  }
  currentUser = user;
  authReadyResolve(user);
  if (user) settlePendingRatings().catch((err) => console.error("Rating settle error:", err));
});

/* ---------- إنشاء بروفايل مستخدم أول مرة ---------- */
async function ensureUserDoc(uid) {
  const ref = doc(db, "users", uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      displayName: "لاعب" + uid.slice(0, 5),
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      friends: [],
      createdAt: serverTimestamp(),
    });
  }
}

async function getUserProfile(uid = currentUser?.uid) {
  if (!uid) return null;
  const snap = await getDoc(doc(db, "users", uid));
  return snap.exists() ? { uid, ...snap.data() } : null;
}

/* ---------- حفظ نتيجة مباراة (بوت / محلي / أونلاين) ---------- */
/**
 * result: "white" | "black" | "draw"
 * reason: "checkmate" | "resignation" | "timeout" | "stalemate" | "draw"
 * opts: { mode, moves, opponentUid } — opponentUid فقط لو أونلاين ضد لاعب حقيقي
 */
async function recordGameResult(result, reason, opts = {}) {
  await authReady;
  if (!currentUser) return null;

  const gameDoc = {
    whiteUid: opts.mode === "online" && opts.youAreWhite ? currentUser.uid : opts.mode === "online" ? opts.opponentUid : currentUser.uid,
    blackUid: opts.mode === "online" && !opts.youAreWhite ? currentUser.uid : opts.mode === "online" ? opts.opponentUid : null,
    mode: opts.mode || "bot",
    result,
    reason,
    moves: opts.moves || [],
    playedAt: serverTimestamp(),
  };

  const ref = await addDoc(collection(db, "games"), gameDoc);

  // تحديث إحصائيات المستخدم الحالي دائمًا
  const outcome = result === "draw" ? "draws" : result === (opts.youAreWhite ? "white" : "black") ? "wins" : "losses";
  await updateDoc(doc(db, "users", currentUser.uid), {
    gamesPlayed: increment(1),
    [outcome]: increment(1),
  });

  return ref.id;
}

/* ---------- سجل المباريات ---------- */
async function getRecentGames(uid = currentUser?.uid, max = 20) {
  if (!uid) return [];
  const q = query(
    collection(db, "games"),
    where("whiteUid", "==", uid),
    orderBy("playedAt", "desc"),
    limit(max)
  );
  const q2 = query(
    collection(db, "games"),
    where("blackUid", "==", uid),
    orderBy("playedAt", "desc"),
    limit(max)
  );
  const [s1, s2] = await Promise.all([getDocs(q), getDocs(q2)]);
  const games = [...s1.docs, ...s2.docs].map((d) => ({ id: d.id, ...d.data() }));
  games.sort((a, b) => (b.playedAt?.seconds || 0) - (a.playedAt?.seconds || 0));
  return games.slice(0, max);
}

/* ---------- سجل المباريات الأونلاين (من مجموعة "matches") ----------
   كل المباريات المنتهية التي شارك فيها اللاعب (أبيض أو أسود)، الأحدث أولًا.
   نستخدم شرطَي مساواة فقط (uid + status) بدون orderBy حتى لا نحتاج composite index؛
   الترتيب يتم هنا في المتصفح. المباريات الملغاة (أقل من نقلتين) تُستبعد. */
async function getOnlineHistory(uid = currentUser?.uid, max = 200) {
  await authReady;
  if (!uid) return [];
  const [sw, sb] = await Promise.all([
    getDocs(query(collection(db, "matches"), where("whiteUid", "==", uid), where("status", "==", "finished"), limit(max))),
    getDocs(query(collection(db, "matches"), where("blackUid", "==", uid), where("status", "==", "finished"), limit(max))),
  ]);
  const seen = new Set();
  const out = [];
  for (const d of [...sw.docs, ...sb.docs]) {
    if (seen.has(d.id)) continue; // a game against yourself would match both queries
    seen.add(d.id);
    const m = d.data();
    if ((m.moveCount || 0) < 2) continue; // aborted before both sides moved
    const isWhite = m.whiteUid === uid;
    const ts = m.updatedAt?.seconds || m.createdAt?.seconds || 0;
    out.push({
      id: d.id,
      ts,
      color: isWhite ? "white" : "black",
      myName: (isWhite ? m.whiteName : m.blackName) || "",
      oppName: (isWhite ? m.blackName : m.whiteName) || "Opponent",
      oppUid: isWhite ? m.blackUid : m.whiteUid,
      myRating: typeof (isWhite ? m.whiteRating : m.blackRating) === "number" ? (isWhite ? m.whiteRating : m.blackRating) : null,
      oppRating: typeof (isWhite ? m.blackRating : m.whiteRating) === "number" ? (isWhite ? m.blackRating : m.whiteRating) : null,
      winner: m.winner || null, // "white" | "black" | "draw"
      reason: m.reason || null,
      moveCount: m.moveCount || 0,
      timeControl: m.timeControl || null,
      rated: !!m.rated,
      ratingCat: m.ratingCat || null,
    });
  }
  out.sort((a, b) => b.ts - a.ts);
  return out;
}

async function updateDisplayName(newName) {
  await authReady;
  if (!currentUser || !newName?.trim()) return;
  await updateDoc(doc(db, "users", currentUser.uid), { displayName: newName.trim().slice(0, 24) });
}

/* Editable profile: avatar piece + colour, short bio, country. Everything is validated here. */
async function updateProfile(fields = {}) {
  await authReady;
  if (!currentUser) return;
  const out = {};
  if (typeof fields.bio === "string") out.bio = fields.bio.trim().slice(0, 100);
  if (typeof fields.country === "string") out.country = /^[A-Z]{2}$/.test(fields.country) ? fields.country : "";
  // Profile photo: a small square JPEG data URL made in the browser (see myprofile.js). "" removes it.
  if (typeof fields.photo === "string") {
    const ok = fields.photo === "" || (fields.photo.length < 30000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(fields.photo));
    if (!ok) throw Object.assign(new Error("app/invalid-photo"), { code: "app/invalid-photo" });
    out.photo = fields.photo;
  }
  // the old chess-piece avatars are gone: clear what older accounts saved
  out.avatarColor = "";
  out.avatarPiece = "";
  await updateDoc(doc(db, "users", currentUser.uid), out);
}

async function getIncomingRequests() {
  await authReady;
  if (!currentUser) return [];
  const snap = await getDocs(
    query(collection(db, "users", currentUser.uid, "friendRequests"), where("status", "==", "pending"))
  );
  const requests = [];
  for (const d of snap.docs) {
    const fromProfile = await getUserProfile(d.id);
    requests.push({ fromUid: d.id, displayName: fromProfile?.displayName || d.id.slice(0, 8), photo: fromProfile?.photo });
  }
  return requests;
}

/* ---------- أصدقاء ---------- */
async function sendFriendRequest(toUid) {
  await authReady;
  if (!currentUser || toUid === currentUser.uid) return;
  await setDoc(doc(db, "users", toUid, "friendRequests", currentUser.uid), {
    status: "pending",
    createdAt: serverTimestamp(),
  });
}

async function acceptFriendRequest(fromUid) {
  await authReady;
  if (!currentUser) return;
  await updateDoc(doc(db, "users", currentUser.uid, "friendRequests", fromUid), {
    status: "accepted",
  });
  await Promise.all([
    updateDoc(doc(db, "users", currentUser.uid), { friends: arrayUnion(fromUid) }),
    updateDoc(doc(db, "users", fromUid), { friends: arrayUnion(currentUser.uid) }),
  ]);
}

async function getFriends() {
  const profile = await getUserProfile();
  if (!profile?.friends?.length) return [];
  const snaps = await Promise.all(profile.friends.map((uid) => getDoc(doc(db, "users", uid))));
  return snaps.filter((s) => s.exists()).map((s) => ({ uid: s.id, ...s.data() }));
}

/* ---------- لعب أونلاين: تحديات ومباريات مباشرة ---------- */

/* إرسال تحدي للعب أونلاين لصديق عبر الـ UID */
async function sendGameChallenge(toUid, timeControl = null) {
  await authReady;
  if (!currentUser || !toUid || toUid === currentUser.uid) return null;
  const myProfile = await getUserProfile();
  await setDoc(doc(db, "users", toUid, "gameChallenges", currentUser.uid), {
    status: "pending",
    fromName: myProfile?.displayName || "لاعب",
    timeControl: timeControl ? { base: timeControl.base, inc: timeControl.inc } : null,
    createdAt: serverTimestamp(),
  });
  return true;
}

async function cancelGameChallenge(toUid) {
  await authReady;
  if (!currentUser) return;
  await deleteDoc(doc(db, "users", toUid, "gameChallenges", currentUser.uid)).catch(() => {});
}

async function declineGameChallenge(fromUid) {
  await authReady;
  if (!currentUser) return;
  await deleteDoc(doc(db, "users", currentUser.uid, "gameChallenges", fromUid)).catch(() => {});
}

/* الاستماع اللحظي للتحديات الواردة */
function listenToChallenges(callback) {
  let unsub = () => {};
  authReady.then((user) => {
    if (!user) return;
    unsub = onSnapshot(
      query(collection(db, "users", user.uid, "gameChallenges"), where("status", "==", "pending")),
      (snap) => {
        callback(snap.docs.map((d) => ({ fromUid: d.id, ...d.data() })));
      }
    );
  });
  return () => unsub();
}

/* قبول تحدي: ينشئ مباراة مباشرة ويحذف التحدي */
async function acceptGameChallenge(fromUid) {
  await authReady;
  if (!currentUser) return null;
  const chRef = doc(db, "users", currentUser.uid, "gameChallenges", fromUid);
  const chSnap = await getDoc(chRef);
  const tc = chSnap.exists() ? chSnap.data().timeControl || null : null;
  const id = await createMatch(currentUser.uid, fromUid, tc);
  await deleteDoc(chRef).catch(() => {});
  return id;
}

/* إنشاء مباراة جديدة (ألوان عشوائية) مع وقت اختياري: tc = { base (ثواني), inc (ثواني) } */
async function createMatch(meUid, oppUid, tc) {
  const [meProfile, oppProfile] = await Promise.all([getUserProfile(meUid), getUserProfile(oppUid)]);
  const whiteFirst = Math.random() < 0.5;
  const meName = meProfile?.displayName || "لاعب";
  const oppName = oppProfile?.displayName || "لاعب";
  const baseMs = tc ? tc.base * 1000 : null;
  const cat = tc ? window.ELO.category(tc) : null;
  const meR = cat ? window.ELO.ratingOf(meProfile, cat) : null;
  const oppR = cat ? window.ELO.ratingOf(oppProfile, cat) : null;
  const matchDoc = {
    whiteUid: whiteFirst ? meUid : oppUid,
    blackUid: whiteFirst ? oppUid : meUid,
    whiteName: whiteFirst ? meName : oppName,
    blackName: whiteFirst ? oppName : meName,
    fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR",
    turn: "w",
    history: [],
    moveCount: 0,
    timeControl: tc ? { base: tc.base, inc: tc.inc } : null,
    whiteTime: baseMs,
    blackTime: baseMs,
    status: "active",
    over: false,
    winner: null,
    reason: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  // Timed online games are rated. Each player's rating at the start is stored with the match,
  // so both clients compute the same Elo change from the same numbers.
  if (cat) {
    matchDoc.rated = true;
    matchDoc.ratingCat = cat;
    matchDoc.whiteRating = whiteFirst ? meR : oppR;
    matchDoc.blackRating = whiteFirst ? oppR : meR;
    matchDoc.whiteSettled = false;
    matchDoc.blackSettled = false;
  }
  const ref = await addDoc(collection(db, "matches"), matchDoc);
  return ref.id;
}

/* ---------- بحث سريع عن خصم (مثل chess.com) ----------
   كل لاعب يضع وثيقة في مجموعة "queue" مفتاحها نوع الوقت (مثلاً "300+0") مع تصنيفه.
   اللاعب صاحب الـ uid الأصغر هو من ينشئ المباراة. يبحث أولاً عن خصم بتصنيف قريب،
   ومع طول الانتظار يتسع المدى (ELO.matchRange) فلا ينتظر أحد للأبد. لا يوجد بوت:
   إن لم يوجد أحد يبقى اللاعب في الانتظار.
   نبضة كل 15 ثانية تمنع الاقتران مع لاعبين أغلقوا الصفحة. */
let queueUnsub = null;
let queueBeat = null;
let queueScan = null;
let queueCreating = false;

async function leaveQueue() {
  if (queueUnsub) {
    queueUnsub();
    queueUnsub = null;
  }
  if (queueBeat) {
    clearInterval(queueBeat);
    queueBeat = null;
  }
  if (queueScan) {
    clearInterval(queueScan);
    queueScan = null;
  }
  if (currentUser) await deleteDoc(doc(db, "queue", currentUser.uid)).catch(() => {});
}

async function joinQueue(tc) {
  await authReady;
  if (!currentUser || !tc) return false;
  await leaveQueue();
  queueCreating = false;
  const ELO = window.ELO;
  const myUid = currentUser.uid;
  const key = tc.base + "+" + tc.inc;
  const myProfile = await getUserProfile();
  const myRating = ELO.ratingOf(myProfile, ELO.category(tc));
  const since = Date.now();
  const ref = doc(db, "queue", myUid);
  await setDoc(ref, { key, base: tc.base, inc: tc.inc, rating: myRating, since, ts: Date.now() });
  queueBeat = setInterval(() => updateDoc(ref, { ts: Date.now() }).catch(() => {}), 15000);

  let waiting = [];
  const scan = async () => {
    if (queueCreating) return;
    const now = Date.now();
    let best = null;
    let bestDiff = Infinity;
    for (const d of waiting) {
      if (d.id === myUid || !(myUid < d.id)) continue; // only the smaller uid creates the match
      const q = d.data();
      if (now - (q.ts || 0) >= 45000) continue; // stale: tab was closed
      const diff = Math.abs((typeof q.rating === "number" ? q.rating : ELO.DEFAULT) - myRating);
      const allowed = Math.max(ELO.matchRange(now - since), ELO.matchRange(now - (q.since || q.ts || now)));
      if (diff <= allowed && diff < bestDiff) {
        best = d;
        bestDiff = diff;
      }
    }
    if (!best) return;
    queueCreating = true;
    try {
      await createMatch(myUid, best.id, tc);
    } catch (err) {
      console.error("Create match error:", err);
      queueCreating = false;
      return;
    }
    await leaveQueue();
  };

  queueUnsub = onSnapshot(query(collection(db, "queue"), where("key", "==", key)), (snap) => {
    waiting = snap.docs;
    scan();
  });
  queueScan = setInterval(scan, 2000); // the allowed rating gap grows while we wait
  return true;
}

/* الاستماع اللحظي لمباراة مباشرة معينة */
function listenToMatch(matchId, callback) {
  const unsub = onSnapshot(doc(db, "matches", matchId), (snap) => {
    callback(snap.exists() ? { id: snap.id, ...snap.data() } : null);
  });
  return unsub;
}

/* إرسال نقلة (أو أي تحديث لحالة اللوحة) للمباراة المباشرة */
async function pushMatchMove(matchId, fields) {
  await updateDoc(doc(db, "matches", matchId), { ...fields, updatedAt: serverTimestamp() });
}

/* الاستماع اللحظي لأي مباراة نشطة يشارك فيها المستخدم الحالي (تُستخدم لاكتشاف قبول التحدي تلقائيًا) */
function listenToMyActiveMatch(callback) {
  let unsub1 = () => {};
  let unsub2 = () => {};
  authReady.then((user) => {
    if (!user) return;
    const handle = (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type === "added" || change.type === "modified") {
          callback({ id: change.doc.id, ...change.doc.data() });
        }
      });
    };
    unsub1 = onSnapshot(
      query(collection(db, "matches"), where("whiteUid", "==", user.uid), where("status", "==", "active")),
      handle
    );
    unsub2 = onSnapshot(
      query(collection(db, "matches"), where("blackUid", "==", user.uid), where("status", "==", "active")),
      handle
    );
  });
  return () => {
    unsub1();
    unsub2();
  };
}

/* إنهاء المباراة (كش ملك / استسلام / تعادل / وقت) */
async function endMatch(matchId, winner, reason) {
  await updateDoc(doc(db, "matches", matchId), {
    status: "finished",
    over: true,
    winner,
    reason,
    updatedAt: serverTimestamp(),
  });
}

/* عرض تعادل: drawOffer = لون العارض ('w' أو 'b')، ويُمسح عند أي نقلة */
async function offerDraw(matchId, color) {
  await updateDoc(doc(db, "matches", matchId), { drawOffer: color, drawDeclined: null, updatedAt: serverTimestamp() });
}

/* رفض عرض التعادل: نمسح العرض ونخزّن لون الرافض ليعرف العارض */
async function declineDraw(matchId, color) {
  await updateDoc(doc(db, "matches", matchId), { drawOffer: null, drawDeclined: color, updatedAt: serverTimestamp() });
}

/* آخر مباراة أونلاين غير منتهية للمستخدم الحالي (لاستئنافها لو رجع للصفحة) */
async function getActiveMatchFor(uid = currentUser?.uid) {
  if (!uid) return null;
  const qw = query(collection(db, "matches"), where("whiteUid", "==", uid), where("status", "==", "active"), limit(5));
  const qb = query(collection(db, "matches"), where("blackUid", "==", uid), where("status", "==", "active"), limit(5));
  const [sw, sb] = await Promise.all([getDocs(qw), getDocs(qb)]);
  const docs = [...sw.docs, ...sb.docs];
  return docs.length ? { id: docs[0].id, ...docs[0].data() } : null;
}

/* ---------- Elo: تحديث تصنيف اللاعب الحالي بعد نهاية مباراة مصنّفة ----------
   كل لاعب يحدّث تصنيفه هو فقط (من تصنيفَي بداية المباراة المخزّنين فيها)، فيحصل
   الاثنان على نفس النتيجة دون كتابة في وثيقة الخصم. العملية idempotent:
   ratedMatches (آخر 20 مباراة) تمنع احتساب المباراة مرتين.
   لا تُحتسب المباراة إذا لم يلعب كل طرف نقلة واحدة على الأقل (moveCount < 2). */
async function applyMatchRating(m) {
  await authReady;
  if (!currentUser || !m || !m.id || !m.over || !m.rated || !m.ratingCat) return null;
  const ELO = window.ELO;
  const myUid = currentUser.uid;
  const isWhite = m.whiteUid === myUid;
  if (!isWhite && m.blackUid !== myUid) return null;
  if (isWhite ? m.whiteSettled : m.blackSettled) return null;

  const markSettled = () =>
    updateDoc(doc(db, "matches", m.id), isWhite ? { whiteSettled: true } : { blackSettled: true }).catch(() => {});

  const myStart = isWhite ? m.whiteRating : m.blackRating;
  const oppStart = isWhite ? m.blackRating : m.whiteRating;
  const validWinner = m.winner === "white" || m.winner === "black" || m.winner === "draw";
  if ((m.moveCount || 0) < 2 || !validWinner || typeof myStart !== "number" || typeof oppStart !== "number") {
    await markSettled(); // aborted / unrated: nothing to change
    return null;
  }

  const cat = m.ratingCat;
  const score = m.winner === "draw" ? 0.5 : m.winner === (isWhite ? "white" : "black") ? 1 : 0;
  const userRef = doc(db, "users", myUid);

  const result = await runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    const d = snap.exists() ? snap.data() : {};
    const done = Array.isArray(d.ratedMatches) ? d.ratedMatches : [];
    if (done.includes(m.id)) return null;
    const ratings = { ...(d.ratings || {}) };
    const games = { ...(d.ratedGames || {}) };
    const before = typeof ratings[cat] === "number" ? ratings[cat] : ELO.DEFAULT;
    const played = typeof games[cat] === "number" ? games[cat] : 0;
    const after = Math.max(ELO.MIN_RATING, before + ELO.delta(myStart, oppStart, score, played));
    ratings[cat] = after;
    games[cat] = played + 1;
    tx.update(userRef, { ratings, ratedGames: games, ratedMatches: [...done, m.id].slice(-20) });
    return { cat, before, after, delta: after - before };
  });

  await markSettled();
  return result;
}

/* عند تسجيل الدخول: أي مباراة مصنّفة انتهت ولم نحتسبها (مثلاً أغلق اللاعب الصفحة وهو يخسر) */
async function settlePendingRatings() {
  await authReady;
  if (!currentUser) return;
  const uid = currentUser.uid;
  const [sw, sb] = await Promise.all([
    getDocs(query(collection(db, "matches"), where("whiteUid", "==", uid), where("whiteSettled", "==", false), limit(10))),
    getDocs(query(collection(db, "matches"), where("blackUid", "==", uid), where("blackSettled", "==", false), limit(10))),
  ]);
  const ms = [...sw.docs, ...sb.docs]
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((m) => m.over)
    .sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0));
  let changed = false;
  for (const m of ms) {
    if (await applyMatchRating(m)) changed = true;
  }
  if (changed && typeof window.refreshRatings === "function") window.refreshRatings();
}

/* ---------- حسابات: تسجيل / دخول / خروج ---------- */
const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

function appError(code) {
  return Object.assign(new Error(code), { code });
}

/* إنشاء حساب: إيميل + كلمة سر + اسم مستخدم فريد.
   الاسم محجوز في مجموعة "usernames" (المفتاح = الاسم بحروف صغيرة) داخل transaction،
   فلا يستطيع شخصان أخذ نفس الاسم. إذا الاسم مأخوذ نحذف الحساب الذي أُنشئ للتو. */
async function signUp(email, username, password) {
  const name = (username || "").trim();
  if (!USERNAME_RE.test(name)) throw appError("app/invalid-username");
  const key = name.toLowerCase();
  authBusy = true;
  try {
    return await doSignUp(email, name, key, password);
  } finally {
    authBusy = false;
  }
}

async function doSignUp(email, name, key, password) {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  try {
    await runTransaction(db, async (tx) => {
      const nameRef = doc(db, "usernames", key);
      const snap = await tx.get(nameRef);
      if (snap.exists()) throw appError("app/username-taken");
      tx.set(nameRef, { uid: cred.user.uid });
      tx.set(doc(db, "users", cred.user.uid), {
        displayName: name,
        usernameLower: key,
        gamesPlayed: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        friends: [],
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    await cred.user.delete().catch(() => {});
    throw err;
  }
  // Send the verification link, then sign out: the user must verify before logging in.
  await sendEmailVerification(cred.user);
  await signOut(auth);
}

async function logIn(email, password) {
  authBusy = true;
  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    if (!cred.user.emailVerified) {
      await sendEmailVerification(cred.user).catch(() => {}); // send a fresh link
      await signOut(auth);
      throw appError("app/email-not-verified");
    }
  } finally {
    authBusy = false;
  }
}

async function logOut() {
  await leaveQueue().catch(() => {});
  await signOut(auth);
}

async function resetPassword(email) {
  await sendPasswordResetEmail(auth, email.trim());
}

/* يقبل اسم مستخدم أو كود (uid) ويرجع الـ uid */
async function resolveUser(input) {
  const text = (input || "").trim();
  if (USERNAME_RE.test(text)) {
    const snap = await getDoc(doc(db, "usernames", text.toLowerCase()));
    if (snap.exists()) return snap.data().uid;
  }
  return text;
}

/* ---------- تصدير للاستخدام من ملفاتك العادية (غير module) ---------- */
window.ChessDB = {
  authReady,
  getCurrentUser: () => currentUser,
  getUserProfile,
  updateDisplayName,
  updateProfile,
  recordGameResult,
  getRecentGames,
  getOnlineHistory,
  sendFriendRequest,
  acceptFriendRequest,
  getIncomingRequests,
  getFriends,
  sendGameChallenge,
  cancelGameChallenge,
  declineGameChallenge,
  listenToChallenges,
  acceptGameChallenge,
  listenToMatch,
  listenToMyActiveMatch,
  pushMatchMove,
  endMatch,
  offerDraw,
  declineDraw,
  getActiveMatchFor,
  applyMatchRating,
  joinQueue,
  leaveQueue,
  signUp,
  logIn,
  logOut,
  resetPassword,
  resolveUser,
};
