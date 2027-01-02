// Boots the live app against a stubbed data source, signed in as an onboarded user
// with a populated feed, stories, chats, notifications and one report. Leaves the app
// on the feed so the audit can drive it with real clicks.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try { const rs = await navigator.serviceWorker.getRegistrations(); for (const r of rs) await r.unregister(); } catch (e) {}
try { const ks = await caches.keys(); for (const k of ks) await caches.delete(k); } catch (e) {}
try { Object.defineProperty(navigator.serviceWorker, 'register', { configurable: true, value: function () { return new Promise(function () {}); } }); } catch (e) {}

const resp = await fetch('https://edu12314.github.io/yanfa3/index.html', { cache: 'reload' });
const html = await resp.text();
const clean = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/^[\s\S]*?<html[^>]*>/i, '').replace(/<\/html>[\s\S]*$/i, '');
document.documentElement.innerHTML = clean;
localStorage.clear();
localStorage.setItem('yanfa3.v1', JSON.stringify({ likes: {}, saves: {}, comments: {}, follows: {}, hidden: {}, uploads: [{ id: 'up1', title: 'فيديو رفعته أنا', channel: 'mohamed', category: 'science', duration: 12, ts: Date.now(), src: 'https://example.invalid/own.mp4' }], muted: true, hintSeen: true, introSeen: true, lang: 'ar', theme: 'night', channel: 'mohamed', notifSeen: 0 }));

const ME = 'uidA', A = 'uidME', B = 'uidB';
const USERS = [
  { uid: ME, username: 'mohamed', usernameLower: 'mohamed', name: 'محمد سعد', onboarded: true, verified: true, admin: true },
  { uid: A, username: 'ahmed_x', usernameLower: 'ahmed_x', name: 'أحمد علي', onboarded: true },
  { uid: B, username: 'sara_books', usernameLower: 'sara_books', name: 'سارة', onboarded: true }
];
const now = Date.now();
const VIDEOS = [
  { id: 'v1', title: 'فيديو بتاعي على يوتيوب', channel: 'mohamed', displayName: 'محمد سعد', authorId: ME, category: 'science', type: 'file', src: 'https://example.invalid/own.mp4', poster: '', tags: ['#علوم'], likesCount: 12, commentCount: 2, createdAt: now - 3600e3 },
  { id: 'v2', title: 'مذاكرة ساعة كل يوم #مهارات مع @sara_books', channel: 'ahmed_x', displayName: 'أحمد علي', authorId: A, category: 'skills', type: 'file', src: 'https://example.invalid/x.mp4', poster: '', tags: ['#مهارات'], likesCount: 4, commentCount: 0, createdAt: now - 7200e3 },
  { id: 'v3', title: 'كتاب لذيذ خلصته', channel: 'sara_books', displayName: 'سارة', authorId: B, category: 'languages', type: 'file', src: 'https://example.invalid/y.mp4', poster: '', tags: [], likesCount: 1, commentCount: 0, createdAt: now - 10800e3 }
];
const PIX = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="200"><rect width="120" height="200" fill="#c9a227"/></svg>');
const STORIES = [
  { id: 's1', uid: A, name: 'أحمد علي', photo: PIX, at: now - 600e3, expiresAt: now + 86400e3 },
  { id: 's2', uid: B, name: 'سارة', photo: PIX, at: now - 1200e3, expiresAt: now + 86400e3 },
  { id: 's3', uid: ME, name: 'محمد سعد', photo: PIX, at: now - 300e3, expiresAt: now + 86400e3 },
  { id: 's4', uid: ME, name: 'محمد سعد', text: 'الصبر مفتاح الفرج — جرب تاني بكرة', color: 'linear-gradient(150deg,#16a34a,#0f5132)', ink: '#f5f1e8', at: now - 120e3, expiresAt: now + 86400e3 }
];
const CONVS = [
  { id: 'c1', participants: [ME, A], kind: 'dm', lastText: 'تمام، هبعتلك', lastUid: A, lastAt: now - 300e3, names: { [A]: 'أحمد علي' }, name: '' },
  { id: 'g1', participants: [ME, A, B], kind: 'group', name: 'شلة المذاكرة', lastText: 'مين جاي بكرة؟', lastUid: B, lastAt: now - 900e3, names: { [A]: 'أحمد علي', [B]: 'سارة' } }
];
const MSGS = {
  c1: [
    { id: 'm1', uid: A, name: 'أحمد علي', text: 'عامل ايه؟', at: now - 900e3 },
    { id: 'm2', uid: ME, name: 'محمد سعد', text: 'الحمد لله', at: now - 600e3 },
    { id: 'm3', uid: A, name: 'أحمد علي', text: 'تمام، هبعتلك', at: now - 300e3 }
  ],
  g1: [
    { id: 'm4', uid: A, name: 'أحمد علي', text: 'السلام عليكم', at: now - 1200e3 },
    { id: 'm5', uid: B, name: 'سارة', text: 'مين جاي بكرة؟', at: now - 900e3 }
  ]
};
const NOTIFS = [
  { kind: 'like', uid: A, at: now - 200e3, videoId: 'v1', title: 'فيديو بتاعي على يوتيوب', poster: '', key: 'l-1' },
  { kind: 'follow', uid: B, at: now - 400e3, key: 'f-1' },
  { kind: 'comment', uid: B, name: 'سارة', text: 'جميل جدا', at: now - 500e3, videoId: 'v1', title: 'فيديو بتاعي على يوتيوب', poster: '', key: 'c-1' }
];
const REPORTS = [
  { id: 'r1', kind: 'video', videoId: 'v2', videoTitle: 'مذاكرة ساعة كل يوم', reason: 'spam', note: 'إعلان', byUid: B, text: 'مذاكرة ساعة كل يوم', at: now - 700e3 }
];

const base = {
  ready: true,
  onUser: function (cb) { setTimeout(function () { cb({ uid: ME, displayName: 'محمد سعد', onboarded: true }); }, 40); },
  signIn: async () => ({ ok: true }),
  signOutUser: async () => {},
  listVideos: async () => VIDEOS,
  getVideoDoc: async (id) => VIDEOS.find((v) => v.id === id) || null,
  listStories: async () => STORIES,
  listUsers: async () => USERS,
  getProfiles: async (uids) => { const o = {}; (uids || []).forEach(function (u) { const h = USERS.find((x) => x.uid === u); if (h) o[u] = { name: h.name, photo: '', verified: !!h.verified }; }); return o; },
  getProfile: async (uid) => { const h = USERS.find((x) => x.uid === uid); return h ? { name: h.name, photo: '', username: h.username, onboarded: true, verified: !!h.verified, admin: !!h.admin } : { name: 'محمد سعد', photo: '', username: 'mohamed', onboarded: true, verified: true, admin: true }; },
  saveProfile: async () => true,
  listConversations: async () => CONVS,
  watchConversations: function (uid, onRows) { setTimeout(function () { onRows(CONVS); }, 30); return function () {}; },
  getConversation: async (cid) => CONVS.find((c) => c.id === cid) || null,
  watchMessages: function (cid, onRows) { setTimeout(function () { onRows(MSGS[cid] || []); }, 30); return function () {}; },
  sendMessage: async () => 'm9',
  createConversation: async () => 'c9',
  touchConversation: async () => true,
  createGroupDoc: async () => 'g9',
  setConversationFields: async () => true,
  deleteConversation: async () => true,
  listReports: async () => REPORTS,
  deleteReport: async () => true,
  addReport: async () => 'r9',
  collectNotifications: async () => NOTIFS,
  receivedCounts: async () => ({ followers: 3, likes: 12, comments: 2 }),
  countFollowers: async () => 3, countFollowing: async () => 2, countVideoViews: async () => 40,
  listReposts: async () => [], getLikeState: async () => ({}), getRepostState: async () => ({}),
  listComments: async () => ([{ id: 'k1', uid: A, name: 'أحمد علي', text: 'جزاك الله خير', at: now - 800e3 }]),
  addComment: async () => 'k2',
  listStoryViews: async () => (['uidA', 'uidB']), markStorySeen: async () => true, deleteStory: async () => true,
  listFollowerRows: async () => ([{ uid: A, name: 'أحمد علي', at: now - 400e3 }]),
  listFollowing: async () => ([{ uid: B, name: 'سارة', at: now - 500e3 }]),
  getFollowState: async () => false,
  setFollow: async () => true,
  ensureAnonUser: async () => ({ uid: 'anon1' }),
  addVideoView: async () => true,
  createVideoDoc: async () => 'v9', addVideo: async () => 'v9',
  getCommentLikes: async (vid, cid, uid) => ({ count: 2, mine: false }),
  setCommentLike: async (vid, cid, uid, on) => { (window.__calls = window.__calls || []).push(['setCommentLike', vid, cid, uid, on]); return true; },
  updateVideo: async (id, patch) => { (window.__calls = window.__calls || []).push(['updateVideo', id, patch]); return true; },
  deleteVideo: async (id) => { (window.__calls = window.__calls || []).push(['deleteVideo', id]); return true; },
  storyExpiry: (h) => Date.now() + (h || 24) * 3600000,
  createStory: async () => 's9'
};
window.FB = new Proxy(base, { get: function (t, k) { if (k in t) return t[k]; return function () { return Promise.resolve(undefined); }; } });

await new Promise(function (res) { const s = document.createElement('script'); s.src = 'https://edu12314.github.io/yanfa3/assets/js/app.js?v=a' + Date.now(); s.onload = res; s.onerror = res; document.body.appendChild(s); });
await wait(4000);
return { view: [...document.querySelectorAll('.view.is-active')].map((v) => v.id), onboardOpen: !!document.querySelector('#onboard:not([hidden])'), cards: document.querySelectorAll('.card').length, lang: document.documentElement.lang };
