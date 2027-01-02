/* Yanfa3 — accounts and shared videos.
   Everything the app needs from the backend lives behind window.FB, so the
   rest of the app never talks to a vendor SDK directly and never shows its
   name. If this file fails to load, the app keeps working on the device. */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect,
  getRedirectResult, signOut, onAuthStateChanged, setPersistence,
  browserLocalPersistence, signInAnonymously
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
import {
  getFirestore, collection, addDoc, getDocs, getDoc, setDoc, deleteDoc, updateDoc, doc,
  query, where, orderBy, limit, serverTimestamp, onSnapshot, Timestamp, deleteField
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';

const config = {
  apiKey: 'AIzaSyCpVDYvfG3V0WIDzLrOLCtTf-BOz89yslA',
  authDomain: 'yanfa3-3ebe1.firebaseapp.com',
  projectId: 'yanfa3-3ebe1',
  storageBucket: 'yanfa3-3ebe1.firebasestorage.app',
  messagingSenderId: '631110851761',
  appId: '1:631110851761:web:63455fd0e7f1330f719690'
};

let app, auth, db;

try {
  app = initializeApp(config);
  auth = getAuth(app);
  db = getFirestore(app);
  setPersistence(auth, browserLocalPersistence).catch(() => {});
} catch (e) {
  console.warn('yanfa3: accounts unavailable', e && e.message);
}

const provider = () => {
  const p = new GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  return p;
};

async function signIn() {
  if (!auth) return { ok: false, error: 'unavailable' };
  try {
    const cred = await signInWithPopup(auth, provider());
    return { ok: true, user: cred.user };
  } catch (e) {
    const code = e && e.code ? e.code : '';
    if (code === 'auth/popup-blocked' || code === 'auth/popup-closed-by-user' ||
        code === 'auth/operation-not-supported-in-this-environment' ||
        code === 'auth/cancelled-popup-request') {
      try {
        await signInWithRedirect(auth, provider());
        return { ok: false, redirect: true };
      } catch (e2) {
        return { ok: false, error: e2 && e2.code };
      }
    }
    return { ok: false, error: code || 'failed' };
  }
}

function onUser(cb) {
  if (!auth) { cb(null); return; }
  onAuthStateChanged(auth, (u) => cb(u || null));
  if (auth.currentUser) cb(auth.currentUser);
}

async function signOutUser() {
  if (!auth) return;
  try { await signOut(auth); } catch (e) { /* ignore */ }
}

function newestFirst(rows) {
  rows.sort((a, b) => {
    const at = a.createdAt && typeof a.createdAt.seconds === 'number' ? a.createdAt.seconds : 0;
    const bt = b.createdAt && typeof b.createdAt.seconds === 'number' ? b.createdAt.seconds : 0;
    return bt - at;
  });
  return rows;
}

async function listVideos(max) {
  if (!db) return [];
  try {
    // the feed only ever asks for public videos; a private one belongs to its owner
    const snap = await getDocs(query(collection(db, 'videos'), where('privacy', '==', 'public'), limit(max || 60)));
    return newestFirst(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  } catch (e) {
    return [];
  }
}

async function listMyVideos(uid, max) {
  if (!db || !uid) return [];
  try {
    // the owner's own videos, private ones included
    const snap = await getDocs(query(collection(db, 'videos'), where('authorId', '==', uid), limit(max || 60)));
    return newestFirst(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  } catch (e) {
    return [];
  }
}

async function addVideo(data) {
  if (!db) throw new Error('no-db');
  const payload = Object.assign({
    likesCount: 0,
    commentCount: 0,
    createdAt: serverTimestamp()
  }, data);
  const refDoc = await addDoc(collection(db, 'videos'), payload);
  return refDoc.id;
}


// the owner's own edits: title, cover, privacy. The rules let the author change these
// and keep src and authorId untouched
async function updateVideo(id, patch) {
  if (!db || !id) throw new Error('no-db');
  await updateDoc(doc(db, 'videos', id), patch || {});
  return true;
}

async function deleteVideo(id) {
  if (!db || !id) throw new Error('no-db');
  await deleteDoc(doc(db, 'videos', id));
  return true;
}

async function getProfile(uid) {
  if (!db || !uid) return null;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (snap.exists()) return snap.data();
  } catch (e) { /* not the owner: fall through to the public directory */ }
  try {
    const pub = await getDoc(doc(db, 'directory', uid));
    return pub.exists() ? pub.data() : null;
  } catch (e2) {
    return null;
  }
}

async function findUidByPhoneHash(hash) {
  if (!db || !hash) return null;
  try {
    const snap = await getDoc(doc(db, 'phoneIndex', hash));
    return snap.exists() ? snap.data() : null;
  } catch (e) {
    return null;
  }
}

async function saveProfile(uid, data) {
  if (!db || !uid) throw new Error('no-db');
  // the phone hash never lands on the profile document; it only ever goes into
  // the lookup, and the profile keeps a plain yes/no instead
  const clean = Object.assign({}, data);
  const hash = clean.phoneHash || '';
  delete clean.phoneHash;
  if (hash) clean.hasPhone = true;
  await setDoc(doc(db, 'users', uid), Object.assign({ updatedAt: serverTimestamp() }, clean), { merge: true });
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (snap.exists()) await mirrorProfile(uid, Object.assign({}, snap.data(), hash ? { phoneHash: hash } : {}));
  } catch (e) { /* mirroring is best effort */ }
  return true;
}

async function stripProfilePhoneHash(uid) {
  if (!db || !uid) return false;
  try {
    await updateDoc(doc(db, 'users', uid), { phoneHash: deleteField(), hasPhone: true });
    return true;
  } catch (e) { return false; }
}

async function mirrorProfile(uid, data) {
  if (!db || !uid || !data) return false;
  const pub = {
    uid: uid,
    name: data.name || '',
    photo: data.photo || '',
    username: data.username || '',
    usernameLower: data.usernameLower || '',
    verified: !!data.verified,
    updatedAt: serverTimestamp()
  };
  await setDoc(doc(db, 'directory', uid), pub, { merge: true });
  if (data.phoneHash) {
    await setDoc(doc(db, 'phoneIndex', data.phoneHash), {
      uid: uid,
      name: pub.name,
      photo: pub.photo,
      username: pub.username
    }, { merge: true });
  }
  return true;
}

async function getProfiles(uids) {
  const out = {};
  const list = Array.from(new Set((uids || []).filter(Boolean)));
  await Promise.all(list.map(async (uid) => {
    const p = await getProfile(uid);
    if (p) out[uid] = p;
  }));
  return out;
}

/* ---- the document behind a video ---- */
async function getVideoDoc(id) {
  if (!db || !id) return null;
  try {
    const snap = await getDoc(doc(db, 'videos', id));
    return snap.exists() ? snap.data() : null;
  } catch (e) { return null; }
}

async function createVideoDoc(id, data) {
  if (!db || !id) throw new Error('no-db');
  await setDoc(doc(db, 'videos', id), Object.assign({ createdAt: serverTimestamp() }, data), { merge: true });
  return true;
}

/* ---- likes: one document per user per video, so the number is the same for everyone ---- */
async function getLikeState(videoId, uid) {
  if (!db || !videoId) return { count: 0, mine: false };
  const snap = await getDocs(collection(db, 'videos', videoId, 'likes'));
  const ids = snap.docs.map((d) => d.id);
  return { count: ids.length, mine: uid ? ids.indexOf(uid) >= 0 : false };
}

async function setLike(videoId, uid, on) {
  if (!db) throw new Error('no-db');
  const ref = doc(db, 'videos', videoId, 'likes', uid);
  if (on) await setDoc(ref, { uid: uid, at: serverTimestamp() });
  else await deleteDoc(ref);
  return true;
}

/* ---- comments ---- */
async function listComments(videoId, max) {
  if (!db || !videoId) return [];
  try {
    const snap = await getDocs(query(collection(db, 'videos', videoId, 'comments'), orderBy('at', 'desc'), limit(max || 60)));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    try {
      const snap = await getDocs(query(collection(db, 'videos', videoId, 'comments'), limit(max || 60)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (e2) { return []; }
  }
}


/* ---- likes on a comment: one document per person under the comment ---- */
async function getCommentLikes(videoId, commentId, uid) {
  if (!db || !videoId || !commentId) return { count: 0, mine: false };
  try {
    const snap = await getDocs(collection(db, 'videos', videoId, 'comments', commentId, 'likes'));
    const ids = snap.docs.map((d) => d.id);
    return { count: ids.length, mine: !!uid && ids.indexOf(uid) >= 0 };
  } catch (e) { return { count: 0, mine: false }; }
}

async function setCommentLike(videoId, commentId, uid, on) {
  if (!db || !videoId || !commentId || !uid) throw new Error('no-db');
  const ref = doc(db, 'videos', videoId, 'comments', commentId, 'likes', uid);
  if (on) await setDoc(ref, { at: serverTimestamp() });
  else await deleteDoc(ref);
  return true;
}

async function addComment(videoId, data) {
  if (!db) throw new Error('no-db');
  const r = await addDoc(collection(db, 'videos', videoId, 'comments'), Object.assign({ at: serverTimestamp() }, data));
  return r.id;
}

/* ---- reposts: one document per user per video, carrying a snapshot of the video ---- */
function repostId(uid, videoId) { return uid + '_' + videoId; }

async function getRepostState(videoId, uid) {
  if (!db || !videoId) return { count: 0, mine: false };
  const snap = await getDocs(query(collection(db, 'reposts'), where('videoId', '==', videoId)));
  const ids = snap.docs.map((d) => d.id);
  return { count: ids.length, mine: uid ? ids.indexOf(repostId(uid, videoId)) >= 0 : false };
}

async function setRepost(videoId, uid, on, snapshot) {
  if (!db) throw new Error('no-db');
  const ref = doc(db, 'reposts', repostId(uid, videoId));
  if (on) await setDoc(ref, Object.assign({ uid: uid, videoId: videoId, at: serverTimestamp() }, snapshot || {}));
  else await deleteDoc(ref);
  return true;
}

async function listReposts(uid) {
  if (!db || !uid) return [];
  try {
    const snap = await getDocs(query(collection(db, 'reposts'), where('uid', '==', uid), limit(60)));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) { return []; }
}

/* ---- follows ---- */
async function setFollow(follower, followee, on) {
  if (!db) throw new Error('no-db');
  const ref = doc(db, 'follows', follower + '_' + followee);
  if (on) await setDoc(ref, { follower: follower, followee: followee, at: serverTimestamp() });
  else await deleteDoc(ref);
  return true;
}

async function getFollowState(uid, target) {
  if (!db || !uid || !target) return false;
  try {
    const snap = await getDoc(doc(db, 'follows', uid + '_' + target));
    return snap.exists();
  } catch (e) { return false; }
}

/* ---------------------------------------------------------------- push */

// the Web Push certificate from the Firebase console; without it no browser can get a token
const VAPID = 'BHadOxVf5AiZ15ZF48livuS29B54tFsqIEX0XFk0n5uWk2bPBB_M5IeEcIe7pUSCTBsu5UnxEfDsZWb4fCMeFes';

function pushSupported() {
  return typeof Notification !== 'undefined' && 'serviceWorker' in navigator && !!VAPID;
}

function pushPermission() {
  if (!pushSupported()) return 'unsupported';
  return Notification.permission;   // 'default' | 'granted' | 'denied'
}

// asked for from a tap in settings, never on first open
async function enablePush() {
  if (!pushSupported()) return { ok: false, why: 'unsupported' };
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return { ok: false, why: perm };
  const uid = auth && auth.currentUser ? auth.currentUser.uid : '';
  if (!uid || !db) return { ok: false, why: 'signed-out' };
  const reg = await navigator.serviceWorker.register('/yanfa3/firebase-messaging-sw.js', { scope: '/yanfa3/' });
  const mod = await import('https://www.gstatic.com/firebasejs/11.6.0/firebase-messaging.js');
  const messaging = mod.getMessaging(app);
  const token = await mod.getToken(messaging, { vapidKey: VAPID, serviceWorkerRegistration: reg });
  if (!token) return { ok: false, why: 'no-token' };
  await writeToken(uid, 'web', token);
  return { ok: true, token };
}

// one document per account per platform: the sender looks the account up and takes
// whichever tokens are there, so a new token on the same platform replaces the old one
async function writeToken(uid, platform, token) {
  if (!db || !uid || !token) return false;
  await setDoc(doc(db, 'tokens', uid + '_' + platform), {
    token: String(token),
    uid,
    platform,
    ua: String(navigator.userAgent || '').slice(0, 140),
    at: serverTimestamp()
  });
  return true;
}

// the Android app gets its own FCM token and hands it to the page, which stores it
// under whoever is signed in. Nothing is broadcast: every token carries its account.
async function registerPushToken(token, platform) {
  const uid = auth && auth.currentUser ? auth.currentUser.uid : '';
  if (!uid) return { ok: false, why: 'signed-out' };
  if (!token) return { ok: false, why: 'no-token' };
  try {
    await writeToken(uid, platform || 'android', token);
    return { ok: true, uid };
  } catch (e) {
    return { ok: false, why: 'failed' };
  }
}

async function disablePush() {
  if (!pushSupported()) return { ok: false, why: 'unsupported' };
  try {
    const reg = await navigator.serviceWorker.getRegistration('/yanfa3/');
    const mod = await import('https://www.gstatic.com/firebasejs/11.6.0/firebase-messaging.js');
    const messaging = mod.getMessaging(app);
    await mod.deleteToken(messaging);
    if (reg) { /* the registration stays; the token is what was removed */ }
    return { ok: true };
  } catch (e) { return { ok: false, why: 'failed' }; }
}

// ask the upload worker to push one account's devices. the worker checks the caller's
// own login token, looks the target's tokens up itself, and never broadcasts
const PUSH_ENDPOINT = 'https://yanfa3-push.elembe9945.workers.dev/push';

async function notifyUser(to, title, body, url) {
  try {
    if (!to || !auth || !auth.currentUser) return false;
    if (to === auth.currentUser.uid) return false;          // never notify yourself
    const idToken = await auth.currentUser.getIdToken();
    const res = await fetch(PUSH_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + idToken },
      body: JSON.stringify({ to, title, body, url: url || '/yanfa3/' })
    });
    return res.ok;
  } catch (e) { return false; }
}


// a token belongs to the account that was signed in when it was issued. when that
// account signs out or another one takes over, its documents go, so nothing keeps
// pushing to a device for an account that is no longer there
async function deletePushTokens(uid) {
  if (!db || !uid) return false;
  const out = [];
  for (const platform of ['web', 'android']) {
    try { await deleteDoc(doc(db, 'tokens', uid + '_' + platform)); out.push(platform); }
    catch (e) { /* nothing stored for that platform */ }
  }
  return out;
}

/* ---------------------------------------------------------------- blocks */
// one document per pair, named by the two uids, so a block is one write to set
// and one to undo, and the same pair can never exist twice
async function setBlock(by, target, on) {
  if (!db || !by || !target) throw new Error('no-db');
  const id = by + '_' + target;
  if (on) await setDoc(doc(db, 'blocks', id), { by, target, at: serverTimestamp() });
  else await deleteDoc(doc(db, 'blocks', id));
  return true;
}

async function listBlocks(uid) {
  if (!db || !uid) return [];
  try {
    const snap = await getDocs(query(collection(db, 'blocks'), where('by', '==', uid), limit(300)));
    return snap.docs.map((d) => (d.data() || {}).target || '').filter(Boolean);
  } catch (e) { return []; }
}

async function deleteStory(storyId) {
  if (!db || !storyId) throw new Error('no-db');
  await deleteDoc(doc(db, 'stories', storyId));
  return true;
}

async function deleteReport(reportId) {
  if (!db || !reportId) throw new Error('no-db');
  await deleteDoc(doc(db, 'reports', reportId));
  return true;
}

// the follow rows that point at this account, so the owner screen can offer to clear
// the ones a test account left behind
async function listFollowerRows(uid) {
  if (!db || !uid) return [];
  try {
    const snap = await getDocs(query(collection(db, 'follows'), where('followee', '==', uid), limit(200)));
    return snap.docs.map((d) => Object.assign({ id: d.id }, d.data() || {}));
  } catch (e) { return []; }
}

// every account this uid follows, read from that uid's own follow documents
async function listFollowing(uid) {
  if (!db || !uid) return [];
  try {
    const snap = await getDocs(query(collection(db, 'follows'), where('follower', '==', uid), limit(300)));
    return snap.docs.map((d) => (d.data() || {}).followee).filter(Boolean);
  } catch (e) { return []; }
}

async function countFollowers(uid) {
  if (!db || !uid) return 0;
  try {
    const snap = await getDocs(query(collection(db, 'follows'), where('followee', '==', uid)));
    return snap.size;
  } catch (e) { return 0; }
}

/* a visitor who is not signed in still needs an identity to count a view, and
   the project has anonymous sign-in enabled for exactly this */
async function ensureAnonUser() {
  if (!auth) return '';
  if (auth.currentUser && auth.currentUser.uid) return auth.currentUser.uid;
  try {
    const cred = await signInAnonymously(auth);
    return (cred && cred.user && cred.user.uid) || '';
  } catch (e) {
    return '';
  }
}

/* ---- one view document per person per video ---- */

async function addVideoView(videoId, viewerUid, day) {
  if (!db || !videoId || !viewerUid || !day) return;
  // the rules want the id as uid_day and exactly these two fields
  await setDoc(doc(db, 'videos', videoId, 'views', viewerUid + '_' + day), { uid: viewerUid, day: day });
}

async function countVideoViews(videoId) {
  if (!db || !videoId) return 0;
  try {
    const snap = await getDocs(query(collection(db, 'videos', videoId, 'views'), limit(500)));
    return snap.size;
  } catch (e) { return 0; }
}

async function countFollowing(uid) {
  if (!db || !uid) return 0;
  try {
    const snap = await getDocs(query(collection(db, 'follows'), where('uid', '==', uid)));
    return snap.size;
  } catch (e) { return 0; }
}

/* ---- the numbers on the profile ---- */
async function receivedCounts(uid) {
  const out = { likes: 0, reposts: 0 };
  if (!db || !uid) return out;
  try {
    const mine = await getDocs(query(collection(db, 'videos'), where('authorId', '==', uid), limit(60)));
    const ids = mine.docs.map((d) => d.id);
    for (const id of ids) {
      const ls = await getDocs(collection(db, 'videos', id, 'likes'));
      out.likes += ls.size;
    }
    const reps = await getDocs(query(collection(db, 'reposts'), limit(400)));
    reps.docs.forEach((d) => { if (ids.indexOf(d.data().videoId) >= 0) out.reposts += 1; });
  } catch (e) { /* rules or offline */ }
  return out;
}

/* ---- messages: a conversation document, and its messages underneath ----
   Every write here matches the published rules: a conversation is created by
   one of its two participants with ownerUid set to them, and after that only
   lastText / lastAt / lastUid / unread may change. Messages are create-only. */

/* ---- notifications: what happened on my account and my videos ---- */
function stampOf(v) {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (v.toMillis) return v.toMillis();
  if (v.seconds) return v.seconds * 1000;
  const t = Date.parse(v);
  return isNaN(t) ? 0 : t;
}

async function collectNotifications(uid, max) {
  if (!db || !uid) return [];
  const rows = [];
  try {
    const fs = await getDocs(query(collection(db, 'follows'), where('followee', '==', uid), limit(80)));
    fs.docs.forEach((d) => {
      const x = d.data() || {};
      rows.push({ kind: 'follow', uid: x.follower || '', at: stampOf(x.at), key: 'f-' + d.id });
    });
  } catch (e) { /* rules or offline */ }
  let mine = [];
  try {
    const snap = await getDocs(query(collection(db, 'videos'), where('authorId', '==', uid), limit(40)));
    mine = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
  } catch (e) { mine = []; }
  for (let i = 0; i < mine.length; i++) {
    const v = mine[i];
    try {
      const ls = await getDocs(collection(db, 'videos', v.id, 'likes'));
      ls.docs.forEach((d) => {
        const x = d.data() || {};
        rows.push({ kind: 'like', uid: x.uid || d.id, at: stampOf(x.at), videoId: v.id, title: v.title || '', poster: v.poster || '', key: 'l-' + v.id + '-' + d.id });
      });
    } catch (e) { /* ignore */ }
    try {
      const cs = await getDocs(query(collection(db, 'videos', v.id, 'comments'), orderBy('at', 'desc'), limit(40)));
      cs.docs.forEach((d) => {
        const x = d.data() || {};
        rows.push({ kind: 'comment', uid: x.uid || '', name: x.name || '', text: String(x.text || '').slice(0, 120), at: stampOf(x.at), videoId: v.id, title: v.title || '', poster: v.poster || '', key: 'c-' + v.id + '-' + d.id });
      });
    } catch (e) { /* ignore */ }
  }
  rows.sort((a, b) => b.at - a.at);
  return rows.slice(0, max || 60);
}

async function listUsers(max) {
  if (!db) return [];
  try {
    const snap = await getDocs(query(collection(db, 'directory'), limit(max || 400)));
    const rows = snap.docs.map((d) => Object.assign({ uid: d.id }, d.data()));
    if (rows.length) return rows;
  } catch (e) { /* fall through to the profiles */ }
  // until everybody's app has written a directory entry, the profile documents
  // still carry the same name, photo and username - and no phone hash
  try {
    const snap = await getDocs(query(collection(db, 'users'), limit(max || 400)));
    return snap.docs.map((d) => Object.assign({ uid: d.id }, d.data()));
  } catch (e2) { return []; }
}

async function listConversations(uid) {
  if (!db || !uid) return [];
  try {
    const snap = await getDocs(query(collection(db, 'conversations'), where('participants', 'array-contains', uid), limit(100)));
    return snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
  } catch (e) { return []; }
}

/* the list has to move on its own: the other side sees a new conversation
   without reloading. Sorting happens in the client, so no composite index. */
function watchConversations(uid, onRows, onError) {
  if (!db || !uid) return function () {};
  const q = query(collection(db, 'conversations'), where('participants', 'array-contains', uid), limit(100));
  return onSnapshot(q,
    (snap) => onRows(snap.docs.map((d) => Object.assign({ id: d.id }, d.data()))),
    (err) => { if (onError) onError(err); }
  );
}

async function getConversation(cid) {
  if (!db || !cid) return null;
  try {
    const snap = await getDoc(doc(db, 'conversations', cid));
    return snap.exists() ? Object.assign({ id: snap.id }, snap.data()) : null;
  } catch (e) { return null; }
}

async function createConversation(cid, data) {
  if (!db) throw new Error('no-db');
  await setDoc(doc(db, 'conversations', cid), Object.assign({
    createdAt: serverTimestamp(),
    lastAt: serverTimestamp(),
    lastText: '',
    lastUid: ''
  }, data));
  return cid;
}

/* only the four fields the rules let a participant touch */
async function touchConversation(cid, lastText, uid) {
  if (!db || !cid) throw new Error('no-db');
  await setDoc(doc(db, 'conversations', cid), {
    lastText: String(lastText || '').slice(0, 140),
    lastUid: uid || '',
    lastAt: serverTimestamp()
  }, { merge: true });
  return true;
}

function watchMessages(cid, onRows, onError) {
  if (!db || !cid) return function () {};
  const q = query(collection(db, 'conversations', cid, 'messages'), orderBy('at', 'asc'), limit(300));
  return onSnapshot(q,
    (snap) => onRows(snap.docs.map((d) => Object.assign({ id: d.id }, d.data()))),
    (err) => { if (onError) onError(err); }
  );
}

async function sendMessage(cid, data) {
  if (!db) throw new Error('no-db');
  const r = await addDoc(collection(db, 'conversations', cid, 'messages'), Object.assign({ at: serverTimestamp() }, data));
  return r.id;
}

/* a group is the same document with kind 'group'; the owner is the only one
   who may change its name, photo or members, and only the owner may delete it */
async function createGroupDoc(data) {
  if (!db) throw new Error('no-db');
  const r = await addDoc(collection(db, 'conversations'), Object.assign({
    createdAt: serverTimestamp(),
    lastAt: serverTimestamp(),
    lastText: '',
    lastUid: ''
  }, data));
  return r.id;
}

async function setConversationFields(cid, patch) {
  if (!db || !cid) throw new Error('no-db');
  await setDoc(doc(db, 'conversations', cid), Object.assign({}, patch), { merge: true });
  return true;
}

async function deleteConversation(cid) {
  if (!db || !cid) throw new Error('no-db');
  await deleteDoc(doc(db, 'conversations', cid));
  return true;
}

/* the report lands in the admin inbox; only the admin uid may read it */
/* ---- stories: a photo that lives 24 hours, plus one view document per viewer */

function storyExpiry(hours) {
  return Timestamp.fromMillis(Date.now() + (hours || 24) * 3600 * 1000);
}

async function createStory(data) {
  if (!db) throw new Error('no-db');
  const r = await addDoc(collection(db, 'stories'), Object.assign({ at: serverTimestamp() }, data));
  return r.id;
}

async function listStories(max) {
  if (!db) return [];
  const snap = await getDocs(query(collection(db, 'stories'), orderBy('at', 'desc'), limit(max || 60)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function markStorySeen(storyId, viewerUid) {
  if (!db || !storyId || !viewerUid) return;
  await setDoc(doc(db, 'stories', storyId, 'views', viewerUid), { at: serverTimestamp() });
}

async function listStoryViews(storyId, max) {
  if (!db) return [];
  const snap = await getDocs(query(collection(db, 'stories', storyId, 'views'), limit(max || 60)));
  return snap.docs.map((d) => d.id);
}

async function listReports(max) {
  if (!db) return [];
  try {
    const snap = await getDocs(query(collection(db, 'reports'), orderBy('at', 'desc'), limit(max || 60)));
    return snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
  } catch (e) {
    try {
      const snap = await getDocs(query(collection(db, 'reports'), limit(max || 60)));
      return snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
    } catch (e2) { return []; }
  }
}

async function addReport(data) {
  if (!db) throw new Error('no-db');
  const r = await addDoc(collection(db, 'reports'), Object.assign({ at: serverTimestamp() }, data));
  return r.id;
}

if (auth) getRedirectResult(auth).catch(() => {});

window.FB = {
  ready: !!(auth && db),
  auth,
  db,
  signIn,
  signOutUser,
  onUser,
  listVideos,
  listMyVideos,
  mirrorProfile,
  findUidByPhoneHash,
  stripProfilePhoneHash,
  addVideo,
  getProfile,
  saveProfile,
  getProfiles,
  getVideoDoc,
  createVideoDoc,
  getLikeState,
  setLike,
  listComments,
  addComment,
  getCommentLikes,
  setCommentLike,
  getRepostState,
  setRepost,
  listReposts,
  setFollow,
  getFollowState,
  setBlock,
  listBlocks,
  pushSupported,
  pushPermission,
  enablePush,
  disablePush,
  registerPushToken,
  deletePushTokens,
  updateVideo,
  deleteVideo,
  notifyUser,
  listFollowing,
  deleteStory,
  deleteReport,
  listFollowerRows,
  countFollowers,
  countFollowing,
  addVideoView,
  ensureAnonUser,
  countVideoViews,
  receivedCounts,
  listUsers,
  collectNotifications,
  listConversations,
  watchConversations,
  getConversation,
  createConversation,
  touchConversation,
  watchMessages,
  sendMessage,
  addReport,
  listReports,
  createStory,
  listStories,
  markStorySeen,
  listStoryViews,
  storyExpiry,
  createGroupDoc,
  setConversationFields,
  deleteConversation
};

// the Android shell calls this from the WebView once it has a native FCM token
window.Yanfa3Push = {
  register: function (token, platform) { return registerPushToken(token, platform || 'android'); }
};

window.dispatchEvent(new Event('fb-ready'));
