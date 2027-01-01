/* Yanfa3 — accounts, shared videos and uploads.
   Everything the app needs from the backend lives behind window.FB, so the
   rest of the app never talks to a vendor SDK directly and never shows its
   name. If this file fails to load, the app keeps working on the device. */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect,
  getRedirectResult, signOut, onAuthStateChanged, setPersistence,
  browserLocalPersistence
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
import {
  getFirestore, collection, addDoc, getDocs, query, orderBy, limit,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';
import {
  getStorage, ref, uploadBytes, getDownloadURL
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-storage.js';

const config = {
  apiKey: 'AIzaSyCpVDYvfG3V0WIDzLrOLCtTf-BOz89yslA',
  authDomain: 'yanfa3-3ebe1.firebaseapp.com',
  projectId: 'yanfa3-3ebe1',
  storageBucket: 'yanfa3-3ebe1.firebasestorage.app',
  messagingSenderId: '631110851761',
  appId: '1:631110851761:web:63455fd0e7f1330f719690'
};

let app, auth, db, storage = null;

try {
  app = initializeApp(config);
  auth = getAuth(app);
  db = getFirestore(app);
  setPersistence(auth, browserLocalPersistence).catch(() => {});
  try { storage = getStorage(app); } catch (e) { storage = null; }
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

async function listVideos(max) {
  if (!db) return [];
  const col = collection(db, 'videos');
  try {
    const snap = await getDocs(query(col, orderBy('createdAt', 'desc'), limit(max || 60)));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    try {
      const snap = await getDocs(query(col, limit(max || 60)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (e2) {
      return [];
    }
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

async function uploadVideo(file, uid, id) {
  if (!storage) throw new Error('no-storage');
  const path = 'videos/' + uid + '/' + id + '.mp4';
  const r = ref(storage, path);
  await uploadBytes(r, file, { contentType: file.type || 'video/mp4' });
  return getDownloadURL(r);
}

if (auth) getRedirectResult(auth).catch(() => {});

window.FB = {
  ready: !!(auth && db),
  hasStorage: !!storage,
  auth,
  db,
  signIn,
  signOutUser,
  onUser,
  listVideos,
  addVideo,
  uploadVideo
};

window.dispatchEvent(new Event('fb-ready'));
