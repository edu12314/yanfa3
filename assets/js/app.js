/* ==========================================================================
   Yanfa3 — ينفع
   Client-side short-video feed: YouTube embeds + videos from the device.
   No backend, no accounts. Everything local is kept in localStorage + IndexedDB.
   ========================================================================== */

(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var LS_KEY = 'yanfa3.v1';

  var FEED = { categories: [], items: [] };
  var CATS = {};
  var uploadItems = [];
  var remoteItems = [];
  var fb = null;
  var me = null;
  var anonUid = '';      // a visitor's anonymous identity, used only to count a view
  var list = [];
  var activeCat = 'all';
  var searchCat = 'all';   // the chip picked on the search page
  var activeCard = null;
  var observer = null;
  var progressTimer = null;
  var ytReady = null;

  /* ------------------------------------------------------------------ store */

  /* An account's follows, likes, saves, comments and uploads live in their own slice of
     the local store. Signing out, or signing in as someone else on the same device,
     swaps the slice, so nothing of the last account can show up under the next one. */
  var ACCT_KEYS = ['follows', 'followUids', 'likes', 'saves', 'comments', 'hidden', 'uploads', 'channel', 'notifSeen'];
  var acctUid = '';

  var store = {
    data: {
      likes: {}, saves: {}, comments: {}, follows: {}, followUids: {}, hidden: {}, uploads: [],
      muted: true, hintSeen: false, introSeen: false, lang: 'en', theme: 'dark',
      channel: '', notifSeen: 0
    },
    load: function () {
      try {
        var raw = localStorage.getItem(LS_KEY);
        if (raw) Object.assign(this.data, JSON.parse(raw));
      } catch (e) { /* ignore */ }
    },
    save: function () {
      try { localStorage.setItem(LS_KEY, JSON.stringify(this.data)); } catch (e) { /* quota */ }
    },
    has: function (bucket, id) { return !!this.data[bucket][id]; },
    toggle: function (bucket, id) {
      var m = this.data[bucket];
      if (m[id]) { delete m[id]; this.save(); return false; }
      m[id] = true; this.save(); return true;
    },
    count: function (bucket) { return Object.keys(this.data[bucket]).length; },
    addComment: function (id, text) {
      if (!this.data.comments[id]) this.data.comments[id] = [];
      this.data.comments[id].push({ text: text, ts: Date.now() });
      this.save();
    },
    userComments: function (id) { return this.data.comments[id] || []; }
  };

  function emptyAcctSlice() {
    return { follows: {}, followUids: {}, likes: {}, saves: {}, comments: {}, hidden: {}, uploads: [], channel: '', notifSeen: 0 };
  }

  function saveAcctSlice() {
    if (!acctUid) return;
    var all = store.data.accounts || (store.data.accounts = {});
    var slice = {};
    ACCT_KEYS.forEach(function (k) { slice[k] = store.data[k]; });
    all[acctUid] = slice;
    store.save();
  }

  function loadAcctSlice(uid) {
    var all = store.data.accounts;
    if (!all) {
      // first run after this change: the old device-wide buckets belong to whoever signs in now
      all = store.data.accounts = {};
      if (uid) {
        var seed = {};
        ACCT_KEYS.forEach(function (k) { seed[k] = store.data[k]; });
        all[uid] = seed;
      }
    } else {
      saveAcctSlice();
    }
    acctUid = uid || '';
    var slice = (uid && all[uid]) || emptyAcctSlice();
    ACCT_KEYS.forEach(function (k) {
      var v = slice[k];
      store.data[k] = (v === undefined || v === null) ? emptyAcctSlice()[k] : v;
    });
    store.save();
  }

  function resetAccountMemory() {
    uploadItems = [];
    storyGroups = [];
    storySeen = {};
    usernameTried = {};
    myUsername = '';
    notifRows = [];
    social = {};
    sheetComments = null;
  }

  /* -------------------------------------------------------------------- idb */

  var DB = {
    promise: null,
    open: function () {
      if (this.promise) return this.promise;
      this.promise = new Promise(function (resolve) {
        if (!window.indexedDB) { resolve(null); return; }
        var req = indexedDB.open('yanfa3', 1);
        req.onupgradeneeded = function () {
          var d = req.result;
          if (!d.objectStoreNames.contains('clips')) d.createObjectStore('clips', { keyPath: 'id' });
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      });
      return this.promise;
    },
    all: async function () {
      var d = await this.open();
      if (!d) return [];
      return new Promise(function (resolve) {
        var req = d.transaction('clips', 'readonly').objectStore('clips').getAll();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { resolve([]); };
      });
    },
    put: async function (rec) {
      var d = await this.open();
      if (!d) throw new Error('no-idb');
      return new Promise(function (resolve, reject) {
        var tx = d.transaction('clips', 'readwrite');
        tx.objectStore('clips').put(rec);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    },
  };

  /* ------------------------------------------------------------------ utils */

  var toastTimer = null;
  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg;
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-on'); }, 2200);
  }

  function fmt(n) {
    n = n || 0;
    if (n < 1000) return String(n);
    if (n < 1000000) return (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1).replace('.0', '') + ' ألف';
    return (n / 1000000).toFixed(1).replace('.0', '') + ' مليون';
  }

  function initial(text) {
    var t = (text || 'ي').trim();
    return t.charAt(0);
  }

  /* the signed-in account is the only source of a name, handle and photo */
  function meName() {
    if (!me) return '';
    var n = (me.displayName || '').trim();
    if (n) return n;
    if (me.email) return me.email.split('@')[0];
    return '';
  }

  function meHandle() {
    if (!me) return '';
    // the username chosen at sign-up is the account's handle: the profile link, the QR
    // and the search all go by it, so it has to be this one and not a made-up one
    if (myUsername) return myUsername;
    if (myProfile && myProfile.username) return myProfile.username;
    if (me.email && me.email.indexOf('@') > 0) return me.email.split('@')[0];
    return meName().toLowerCase().replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '');
  }

  function mePhoto() {
    return (me && me.photoURL) ? me.photoURL : '';
  }

  /* the name and photo a person chooses, kept per account: Firestore is the
     record everyone reads, localStorage is this device's copy for offline */
  var myProfile = null;
  var profileCache = {};
  var PROFILE_KEY = 'yanfa3.profiles';

  function profileBook() {
    try {
      var raw = localStorage.getItem(PROFILE_KEY);
      var o = raw ? JSON.parse(raw) : {};
      return (o && typeof o === 'object') ? o : {};
    } catch (e) { return {}; }
  }

  function cacheProfile(uid, p) {
    if (!uid || !p) return;
    var book = profileBook();
    book[uid] = { name: p.name || '', photo: p.photo || '', verified: !!p.verified };
    var keys = Object.keys(book);
    if (keys.length > 24) keys.slice(0, keys.length - 24).forEach(function (k) { delete book[k]; });
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(book)); } catch (e) { /* quota */ }
  }

  function myName() {
    return (myProfile && myProfile.name) || meName() || '';
  }

  function myPhoto() {
    if (myProfile) return myProfile.photo || '';
    return mePhoto();
  }

  function fillAvatar(el, photo, letter) {
    if (!el) return;
    var keep = String(el.className || '').split(' ').filter(function (c) {
      return c.indexOf('avatar--') === 0 && c !== 'avatar--photo' && c !== 'avatar--guest';
    });
    var wasGuest = String(el.className || '').indexOf('avatar--guest') >= 0;
    el.innerHTML = '';
    el.className = 'avatar' + (keep.length ? ' ' + keep.join(' ') : '') + (wasGuest && !photo ? ' avatar--guest' : '');
    if (photo) {
      var img = document.createElement('img');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.src = photo;
      el.classList.add('avatar--photo');
      el.appendChild(img);
    } else {
      el.textContent = initial(letter || '');
    }
  }

  function haptic() {
    if (navigator.vibrate) { try { navigator.vibrate(8); } catch (e) { } }
  }

  /* ------------------------------------------------------------------- yt */

  function loadYT() {
    if (ytReady) return ytReady;
    ytReady = new Promise(function (resolve) {
      var settled = false;
      function done(api) { if (!settled) { settled = true; resolve(api || null); } }
      window.onYouTubeIframeAPIReady = function () { done(window.YT); };
      var s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = function () { done(null); };
      document.head.appendChild(s);
      setTimeout(function () { done(window.YT || null); }, 9000);
    });
    return ytReady;
  }

  function ytPlayer(card) {
    if (card._player) return card._player;
    var YT = window.YT;
    if (!YT || !YT.Player) return null;
    var frame = card.querySelector('.yt-frame');
    if (!frame) return null;
    frame.innerHTML = '';
    var host = document.createElement('div');
    frame.appendChild(host);
    var id = card._item.youtubeId;
    card._player = new YT.Player(host, {
      videoId: id,
      host: 'https://www.youtube-nocookie.com',
      playerVars: {
        autoplay: 1, mute: 1, controls: 0, rel: 0, playsinline: 1, loop: 1,
        playlist: id, modestbranding: 1, iv_load_policy: 3, disablekb: 1,
        fs: 0, origin: location.origin
      },
      events: {
        onReady: function (e) {
          card._ready = true;
          try {
            if (store.data.muted) { e.target.mute(); } else { e.target.unMute(); e.target.setVolume(100); }
          } catch (err) { }
          if (card.classList.contains('is-active')) {
            try { e.target.playVideo(); } catch (err) { }
            resumePosition(card);
          }
        },
        onStateChange: function (e) {
          if (e.data === 0) { try { e.target.seekTo(0); e.target.playVideo(); } catch (err) { } }
          // the player only owns the pixels while it is actually playing;
          // any other state shows our own poster instead of YouTube's UI
          var ov = card.querySelector('.card__play');
          if (e.data === 1) {
            card.classList.remove('is-idle');
            if (ov) ov.classList.remove('is-on');
          } else {
            card.classList.add('is-idle');
            if (ov && card.classList.contains('is-active')) ov.classList.add('is-on');
          }
        },
        onError: function () { showYTError(card); }
      }
    });
    return card._player;
  }

  function destroyYT(card) {
    if (card._player) {
      try { card._player.destroy(); } catch (e) { }
      card._player = null;
      card._ready = false;
      var frame = card.querySelector('.yt-frame');
      if (frame) frame.innerHTML = '';
    }
  }

  function showYTError(card) {
    var box = card.querySelector('.card__error');
    if (box) box.classList.add('is-on');
  }

  /* ---------------------------------------------------------------- cards */

  function catLabel(id) { return (CATS[id] || {}).label || id; }

  function buildCard(item) {
    var el = document.createElement('article');
    el.className = 'card';
    el.dataset.id = item.id;
    el.dataset.type = item.type;
    el._item = item;

    var media = document.createElement('div');
    media.className = 'card__media';
    if (item.poster) media.style.backgroundImage = 'url("' + item.poster + '")';

    if (item.type === 'youtube') {
      media.classList.add('is-youtube');
      el.classList.add('is-idle');
      var slot = document.createElement('div');
      slot.className = 'yt-slot';
      var frame = document.createElement('div');
      frame.className = 'yt-frame';
      slot.appendChild(frame);
      media.appendChild(slot);
    } else {
      var v = document.createElement('video');
      v.className = 'clip';
      v.setAttribute('playsinline', '');
      v.setAttribute('webkit-playsinline', '');
      v.setAttribute('muted', '');
      v.playsInline = true;
      v.muted = true;
      v.loop = true;
      v.preload = 'none';
      v.dataset.src = item.src;
      if (item.poster) v.poster = item.poster;

      v.addEventListener('loadedmetadata', function () {
        if (v.videoWidth && v.videoHeight) {
          media.classList.toggle('is-wide', v.videoWidth > v.videoHeight);
        }
        var pos = item._pos;
        if (pos && pos > 0.6 && el.classList.contains('is-active')) {
          try { v.currentTime = pos; } catch (e) { }
        }
      });
      v.addEventListener('canplay', function () {
        v.classList.add('is-ready');
        if (el.classList.contains('is-active') && v.paused) {
          v.play().catch(function () { });
        }
      });
      v.addEventListener('error', function () {
        if (retryVideo(el, v)) return;
        var box = el.querySelector('.card__error');
        if (box) box.classList.add('is-on');
      });
      media.appendChild(v);
      el._video = v;
    }
    el.appendChild(media);

    var scrim = document.createElement('div');
    scrim.className = 'card__scrim';
    el.appendChild(scrim);

    if (item.type === 'youtube') {
      var bt = document.createElement('div');
      bt.className = 'card__band card__band--top';
      el.appendChild(bt);
      var bb = document.createElement('div');
      bb.className = 'card__band card__band--bottom';
      el.appendChild(bb);
    }

    // transparent layer above the player: YouTube never receives a gesture
    var tapLayer = document.createElement('div');
    tapLayer.className = 'card__tap';
    el.appendChild(tapLayer);

    var scrub = document.createElement('div');
    scrub.className = 'scrub';
    scrub.innerHTML = '<i></i><b></b>';
    wireScrub(el, scrub);
    el.appendChild(scrub);

    if (item.type === 'upload') {
      var badge = document.createElement('span');
      badge.className = 'card__badge';
      badge.textContent = 'من جهازك';
      el.appendChild(badge);
    }

    var sound = document.createElement('button');
    sound.type = 'button';
    sound.className = 'card__sound';
    sound.dataset.act = 'sound';
    sound.innerHTML = '<svg class="icon"><use href="#i-mute"></use></svg><span>اضغط للصوت</span>';
    el.appendChild(sound);

    var err = document.createElement('div');
    err.className = 'card__error';
    var fallback = item.url || (item.youtubeId ? ('https://www.youtube.com/watch?v=' + item.youtubeId) : '');
    err.innerHTML =
      '<span>مش متاح يتشغّل جوه التطبيق</span>' +
      (fallback ? '<a target="_blank" rel="noopener" href="' + fallback + '">' + (item.youtubeId ? 'افتح على يوتيوب' : 'افتح الفيديو') + '</a>' : '');
    el.appendChild(err);

    var play = document.createElement('div');
    play.className = 'card__play';
    play.innerHTML = '<span><svg class="icon"><use href="#i-play"></use></svg></span>';
    el.appendChild(play);

    // meta
    var meta = document.createElement('div');
    meta.className = 'card__meta';

    var chan = document.createElement('button');
    chan.type = 'button';
    chan.className = 'card__channel';
    // the caption carries the name and the check only: the avatar belongs to the left rail
    var cname = document.createElement('span');
    cname.setAttribute('dir', 'auto');
    cname.textContent = item.displayName ? item.displayName : ('@' + item.channel);
    addVerify(cname, item.authorId || '');
    chan.appendChild(cname);

    var title = document.createElement('p');
    title.className = 'card__title';
    linkifyHashtags(title, item.title);

    var tags = document.createElement('div');
    tags.className = 'card__tags';
    var tagCat = document.createElement('span');
    tagCat.textContent = '#' + catLabel(item.category);
    tags.appendChild(tagCat);
    (item.tags || []).forEach(function (t) {
      var s = document.createElement('span');
      s.textContent = t;
      tags.appendChild(s);
    });

    var snd = soundOf(item);
    var audio = document.createElement('button');
    audio.type = 'button';
    audio.className = 'card__track';
    var discLabel = document.createElement('span');
    discLabel.textContent = snd.title || ('الصوت الأصلي — ' + item.channel);
    audio.appendChild(discLabel);
    audio.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openSound(snd.id);
    });

    chan.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openChannel(item.channel);
    });
    meta.appendChild(chan);
    meta.appendChild(title);
    meta.appendChild(audio);
    meta.appendChild(tags);
    el.appendChild(meta);

    // rail
    var rail = document.createElement('div');
    rail.className = 'rail';

    // the author sits at the top of the rail; a red plus sits on the avatar
    // until you follow them, and then there is no badge at all
    var mineCard = !!(me && item.authorId && item.authorId === me.uid);
    var owner = document.createElement('button');
    owner.type = 'button';
    owner.className = 'rail__owner' + (mineCard ? ' is-mine' : '');
    owner.dataset.act = 'owner';
    owner.setAttribute('aria-label', (mineCard ? 'حسابك — ' : 'حساب ') + (item.displayName || item.channel));
    var ownerAv = document.createElement('span');
    fillAvatar(ownerAv, item.authorPhoto || '', item.displayName || item.channel);
    owner.appendChild(ownerAv);
    if (!mineCard) {
      var ownerPlus = document.createElement('span');
      ownerPlus.className = 'rail__plus';
      ownerPlus.innerHTML = '<svg class="icon"><use href="#i-plus"></use></svg>';
      owner.appendChild(ownerPlus);
    }
    rail.appendChild(owner);

    rail.appendChild(railBtn('like', 'i-heart', 'أعجبني', item));
    rail.appendChild(railBtn('comments', 'i-comment', 'تعليقات', item));
    rail.appendChild(railBtn('save', 'i-bookmark', 'حفظ', item));
    rail.appendChild(railBtn('share', 'i-share', 'مشاركة', item));

    // the record: the creator's photo turning under the share button
    var railSound = document.createElement('button');
    railSound.type = 'button';
    railSound.className = 'rail__sound';
    railSound.dataset.act = 'sound';
    railSound.setAttribute('aria-label', snd.title || 'الصوت');
    var railDisc = document.createElement('span');
    railDisc.className = 'disc disc--rail';
    if (snd.authorPhoto) {
      var railImg = document.createElement('img');
      railImg.alt = '';
      railImg.referrerPolicy = 'no-referrer';
      railImg.src = snd.authorPhoto;
      railDisc.appendChild(railImg);
    }
    railSound.appendChild(railDisc);
    railSound.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openSound(snd.id);
    });
    rail.appendChild(railSound);
    el.appendChild(rail);

    el._rail = {
      owner: owner,
      like: rail.querySelector('[data-act="like"]'),
      comments: rail.querySelector('[data-act="comments"]'),
      save: rail.querySelector('[data-act="save"]')
    };
    syncRail(el);

    // the end card: it comes up when the video reaches its end, over the loop,
    // and stays until the person does something or swipes on
    var endc = document.createElement('div');
    endc.className = 'card__end';
    endc.hidden = true;
    endc.innerHTML =
      '<div class="card__end-inner">' +
      '<div class="card__end-mark">ينفع</div>' +
      '<h3>خلص الفيديو</h3>' +
      '<p>ينفع — فيديوهات قصيرة تفيدك.</p>' +
      '<div class="card__end-actions">' +
      '<button class="btn btn--primary" type="button" data-vend="next">الفيديو اللي بعده</button>' +
      '<button class="btn btn--ghost" type="button" data-vend="replay">شوفه تاني</button>' +
      '<button class="btn btn--ghost" type="button" data-vend="share">شارك الفيديو</button>' +
      '</div>' +
      '</div>';
    el.appendChild(endc);
    el._endCard = endc;

    endc.addEventListener('click', function (e) {
      var b = e.target.closest('[data-vend]');
      if (!b) return;
      var act = b.dataset.vend;
      if (act === 'replay') {
        endc.hidden = true;
        el._endShown = false;
        if (el._video) { try { el._video.currentTime = 0; el._video.play().catch(function () { }); } catch (x) { } }
        return;
      }
      if (act === 'share') {
        var shareBtn = rail.querySelector('[data-act="share"]');
        if (shareBtn) shareBtn.click();
        return;
      }
      var next = el.nextElementSibling;
      if (next && next.scrollIntoView) next.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    armEndCard(el);
    return el;
  }

  function armEndCard(el) {
    var v = el._video;
    if (!v || el._endArmed) return;
    el._endArmed = true;
    v.addEventListener('timeupdate', function () {
      if (el._endShown) return;
      if (!v.duration || !isFinite(v.duration)) return;
      // a wide window, because the loop can reset the clock between samples
      if (v.currentTime >= v.duration - 1.2) {
        el._endShown = true;
        if (el._endCard) el._endCard.hidden = false;
      }
    });
    v.addEventListener('ended', function () {
      if (el._endShown) return;
      el._endShown = true;
      if (el._endCard) el._endCard.hidden = false;
    });
    v.addEventListener('playing', function () {
      // starting the video again from the top puts the card away
      if (el._endShown && v.currentTime < 0.5 && el._endCard) {
        el._endCard.hidden = true;
        el._endShown = false;
      }
    });
  }

  function railBtn(act, icon, label, item) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'act';
    b.dataset.act = act;
    b.setAttribute('aria-label', label);
    b.innerHTML = '<span class="act__bubble"><svg class="icon"><use href="#' + icon + '"></use></svg></span>' +
      '<span class="act__count"></span>';
    return b;
  }

  function syncRail(card) {
    if (!card._rail) return;
    var item = card._item;
    var st = socialFor(item);
    var liked = st.loaded ? st.liked : (!me && store.has('likes', item.id));
    var saved = store.has('saves', item.id);
    card._rail.like.classList.toggle('is-liked', liked);
    card._rail.save.classList.toggle('is-saved', saved);

    var lc = card._rail.like.querySelector('.act__count');
    lc.textContent = st.loaded ? fmt(st.likes) : (liked ? 'أعجبني' : 'إعجاب');

    var n = (sheetComments && sheetItem === item) ? sheetComments.length : commentsFor(item).length;
    card._rail.comments.querySelector('.act__count').textContent = n ? fmt(n) : 'تعليقات';
    card._rail.save.querySelector('.act__count').textContent = saved ? 'محفوظ' : 'حفظ';

    if (card._rail.owner) {
      card._rail.owner.classList.toggle('is-following', isFollowing({ name: item.channel, uid: item.authorId }));
    }

    if (card._rail.repost) {
      card._rail.repost.classList.toggle('is-liked', !!st.reposted);
      card._rail.repost.querySelector('.act__count').textContent =
        st.reposts ? fmt(st.reposts) : 'ريبوست';
    }
  }

  /* shared numbers: likes, comments, reposts, follows */
  var social = {};          // video key -> { likes, liked, reposts, reposted }
  var sheetComments = null; // the open sheet's comments, straight from the record
  var replyTo = null;       // the comment being answered, if any: { id, name }
  var commentLikes = {};    // commentId -> { count, mine }, filled as the sheet shows rows

  function vkey(item) { return item.docId || item.id; }

  function socialFor(item) {
    var k = vkey(item);
    if (!social[k]) social[k] = { likes: 0, liked: false, reposts: 0, reposted: false, loaded: false };
    return social[k];
  }

  async function syncSocial(item, card) {
    if (!fb || !fb.ready || !item) return;
    var k = vkey(item);
    var st = socialFor(item);
    try {
      if (fb.getLikeState) {
        var ls = await fb.getLikeState(k, me ? me.uid : '');
        st.likes = ls.count;
        st.liked = !!ls.mine;
      }
      if (fb.getRepostState) {
        var rs = await fb.getRepostState(k, me ? me.uid : '');
        st.reposts = rs.count;
        st.reposted = !!rs.mine;
      }
      st.loaded = true;
      if (card) syncRail(card);
    } catch (e) { /* rules or offline */ }
  }

  function personFor(uid, snapName, snapPhoto) {
    var p = uid ? profileCache[uid] : null;
    if (p && (p.name || p.photo)) {
      return { name: p.name || snapName || 'مستخدم', photo: p.photo || '' };
    }
    return { name: snapName || 'مستخدم', photo: snapPhoto || '' };
  }

  // the seeded videos on the feed get a real document the first time their owner is signed in,
  // so likes, comments and reposts on them behave like any other video
  var seedTried = {};
  async function ensureVideoDocs() {
    if (!me || !fb || !fb.ready || !fb.getVideoDoc || !fb.createVideoDoc) return;
    var mine = (FEED.items || []).filter(function (i) { return i.src && i.authorId && i.authorId === me.uid; });
    for (var i = 0; i < mine.length; i++) {
      var it = mine[i];
      if (seedTried[it.id]) continue;
      seedTried[it.id] = true;
      try {
        var doc = await fb.getVideoDoc(it.id);
        if (doc) continue;
        await fb.createVideoDoc(it.id, {
          authorId: me.uid,
          authorName: myName() || meHandle(),
          authorPhoto: myPhoto(),
          title: it.title || '',
          src: it.src,
          poster: it.poster || '',
          category: it.category || 'religion',
          likesCount: 0,
          commentCount: 0
        });
      } catch (e) {
        seedTried[it.id] = false;
        try { console.warn('[yanfa3] seeding video doc failed', it.id, e && (e.code || e.message)); } catch (x) { }
      }
    }
  }

  /* --------------------------------------------------------------- sounds */

  // every video carries the sound it was made with. A video with no sound of its
  // own (the seeded ones, or anything posted before this) keeps its own audio.
  function soundOf(item) {
    if (!item) return { id: '', title: '', authorId: '', authorName: '', authorPhoto: '' };
    var id = item.soundId || ('snd_' + vkey(item));
    var who = item.soundAuthorId ? personOf(item.soundAuthorId) : null;
    return {
      id: id,
      title: item.soundTitle || ('الصوت الأصلي — ' + (item.displayName || item.channel || '')),
      authorId: item.soundAuthorId || item.authorId || '',
      authorName: (who && who.name) ? who.name : (item.soundAuthorName || item.displayName || item.channel || ''),
      authorPhoto: (who && who.photo) ? who.photo : (item.soundAuthorPhoto || item.authorPhoto || '')
    };
  }

  function soundItems(sid) {
    return allItems().filter(function (i) { return soundOf(i).id === sid; });
  }

  function soundsInApp() {
    var seen = {};
    var out = [];
    allItems().forEach(function (i) {
      var snd = soundOf(i);
      if (!snd.id || seen[snd.id]) return;
      seen[snd.id] = true;
      out.push({ sound: snd, item: i, uses: soundItems(snd.id).length });
    });
    return out;
  }

  function openSound(sid) {
    if (!sid) return;
    soundId = sid;
    renderSound();
    showView('sound');
    try { history.replaceState(null, '', '#sound/' + encodeURIComponent(sid)); } catch (e) { }
  }

  function renderSound() {
    var grid = $('#sound-grid');
    if (!grid) return;
    var items = soundItems(soundId);
    var head = items[0] ? soundOf(items[0]) : { title: '', authorName: '', authorPhoto: '' };
    var disc = $('#sound-disc');
    if (disc) {
      disc.innerHTML = '';
      if (head.authorPhoto) {
        var im = document.createElement('img');
        im.alt = '';
        im.referrerPolicy = 'no-referrer';
        im.src = head.authorPhoto;
        disc.appendChild(im);
      }
    }
    var t = $('#sound-title');
    if (t) { t.textContent = head.title || ''; t.setAttribute('dir', 'auto'); }
    var m = $('#sound-meta');
    if (m) m.textContent = (head.authorName ? head.authorName + ' · ' : '') + items.length + ' فيديو';
    grid.innerHTML = '';
    items.forEach(function (item) {
      var tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'tile';
      tile.dataset.id = item.id;
      tile.innerHTML = '<img alt="" loading="lazy">' +
        '<span class="tile__badge"></span>' +
        '<span class="tile__play"><svg class="icon"><use href="#i-play"></use></svg></span>' +
        '<span class="tile__shade"></span>';
      tile.querySelector('img').src = item.poster || 'assets/icon-192.png';
      tile.querySelector('.tile__badge').textContent = catLabel(item.category);
      tile.querySelector('.tile__shade').textContent = item.title;
      grid.appendChild(tile);
    });
  }

  function promptSignIn(line) {
    toast(line || 'سجّل دخولك الأول');
    if (fb && fb.ready && fb.signIn) {
      fb.signIn().then(function (r) {
        if (r && r.redirect) toast('بنكمل تسجيل الدخول…');
        else if (!r || !r.ok) toast('مش قادر أسجّل دخولك دلوقتي');
      }).catch(function () { });
    }
  }

  function commentsFor(item) {
    var seeded = (item.comments || []).map(function (c) {
      return { name: c.name || 'مستخدم', text: c.text };
    });
    var mine = store.userComments(item.id).map(function (c) {
      return { name: 'أنت', text: c.text };
    });
    return seeded.concat(mine);
  }

  /* --------------------------------------------------------------- playing */

  function ensureYTLoaded(card) {
    loadYT().then(function (api) {
      if (!api) { showYTError(card); return; }
      ytPlayer(card);
    });
  }

  function isIdle(card) { return card.classList.contains('is-idle'); }

  function dayKey() {
    var d = new Date();
    var m = String(d.getMonth() + 1);
    var day = String(d.getDate());
    if (m.length < 2) m = '0' + m;
    if (day.length < 2) day = '0' + day;
    return String(d.getFullYear()) + m + day;
  }

  async function countViewFor(item) {
    if (!item) return;
    var id = vkey(item);
    if (!id) return;
    var day = dayKey();
    var stamp = id + '_' + day;
    if (!store.data.viewed) store.data.viewed = {};
    if (store.data.viewed[stamp]) return;
    store.data.viewed[stamp] = true;
    store.save();
    if (!fb || !fb.ready || !fb.addVideoView) return;
    var uid = me ? me.uid : anonUid;
    if (!uid && fb.ensureAnonUser) {
      try { uid = await fb.ensureAnonUser(); } catch (e) { uid = ''; }
      if (uid) anonUid = uid;
    }
    if (!uid) return;
    fb.addVideoView(id, uid, day).catch(function () { });
  }

  function activate(card) {
    if (!card || card === activeCard) return;
    if (card._item) countViewFor(card._item);
    if (activeCard) deactivate(activeCard, true);
    activeCard = card;
    card.classList.add('is-active');
    var playOv = card.querySelector('.card__play');
    if (playOv) playOv.classList.remove('is-on');
    syncSound(card);
    prefetchNext(card);
    if (isIdle(card)) {
      var po = card.querySelector('.card__play');
      if (po) po.classList.add('is-on');
    }
    var item = card._item;
    syncSocial(item, card);

    if (item.type === 'youtube') {
      if (card._player) {
        try {
          if (store.data.muted) card._player.mute(); else { card._player.unMute(); card._player.setVolume(100); }
          card._player.playVideo();
        } catch (e) { }
      } else {
        clearTimeout(card._createT);
        card._createT = setTimeout(function () {
          if (activeCard === card && !card._player) ensureYTLoaded(card);
        }, 300);
      }
    } else if (card._video) {
      claimVideo(card);
      silenceOthers(card._video);
      card._video.muted = store.data.muted;
      resumePosition(card);
      var p = card._video.play();
      if (p && p.catch) {
        p.catch(function () { card.querySelector('.card__play').classList.add('is-on'); });
      }
    }
    startProgress();
  }

  var activeVideoCard = null;

  // one sound at a time: whatever starts playing silences and pauses every other video
  function silenceOthers(except) {
    $$('video').forEach(function (v) {
      if (v === except) return;
      try { v.pause(); } catch (e) { }
      v.muted = true;
    });
  }

  document.addEventListener('play', function (e) {
    var el = e.target;
    if (!el || el.tagName !== 'VIDEO') return;
    silenceOthers(el);
  }, true);

  function claimVideo(card) {
    var v = card._video;
    if (!v) return;
    if (activeVideoCard && activeVideoCard !== card && activeVideoCard._video) {
      var prev = activeVideoCard._video;
      try { prev.pause(); } catch (e) { }
      prev.preload = 'none';
    }
    activeVideoCard = card;
    if (!v.src) v.src = v.dataset.src;
    v.preload = 'auto';
    if (v.readyState < 2) {
      try { v.load(); } catch (e) { }
    }
  }

  function bustUrl(src) {
    var u = src.split('#')[0];
    return u + (u.indexOf('?') === -1 ? '?' : '&') + 'r=' + Date.now();
  }

  function retryVideo(card, v) {
    if (card._retried || !card._item || !card._item.src) return false;
    card._retried = true;
    var at = 0;
    try { at = v.currentTime || 0; } catch (e) { at = 0; }
    var wasActive = card.classList.contains('is-active');
    v.src = bustUrl(card._item.src);
    try { v.load(); } catch (e) { }
    if (wasActive) {
      v.addEventListener('loadedmetadata', function () {
        try { if (at > 0.4) v.currentTime = at; } catch (e) { }
        v.play().catch(function () { });
      }, { once: true });
    }
    return true;
  }

  function prefetchNext(card) {
    var i = list.indexOf(card._item);
    if (i < 0 || i + 1 >= list.length) return;
    var next = list[i + 1];
    if (!next || !next.poster || next._prefetched) return;
    next._prefetched = true;
    var img = new Image();
    img.decoding = 'async';
    img.src = next.poster;

    // let the next card read its header (duration, aspect) without playing
    var nextCard = $('#feed').querySelector('[data-id="' + next.id + '"]');
    var nv = nextCard && nextCard._video;
    if (nv && nv.preload === 'none' && nv.readyState === 0) {
      nv.preload = 'metadata';
      if (!nv.src) nv.src = nv.dataset.src;
    }
  }

  function deactivate(card, immediate) {
    if (!card) return;
    card.classList.remove('is-active');
    clearTimeout(card._createT);
    if (card._item && card._item.type === 'youtube') {
      if (card._player) {
        try { card._player.pauseVideo(); } catch (e) { }
        if (immediate) {
          destroyYT(card);
        } else {
          clearTimeout(card._destroyT);
          card._destroyT = setTimeout(function () {
            if (!card.classList.contains('is-active')) destroyYT(card);
          }, 7000);
        }
      }
    } else if (card._video) {
      try { card._video.pause(); } catch (e) { }
      card._video.muted = true;
    }
    rememberPosition(card);
    paintScrub(card, 0);
  }

  function rememberPosition(card) {
    if (!card || !card._item) return;
    var t = 0;
    try {
      if (card._video) t = card._video.currentTime;
      else if (card._player && card._player.getCurrentTime) t = card._player.getCurrentTime();
    } catch (e) { t = 0; }
    card._item._pos = (t && t > 0.6) ? t : 0;
  }

  function resumePosition(card) {
    var pos = card && card._item && card._item._pos;
    if (!pos || pos < 0.6) return;
    if (card._video) { try { card._video.currentTime = pos; } catch (e) { } }
    else if (card._player) { try { card._player.seekTo(pos, true); } catch (e) { } }
  }

  function startProgress() {
    stopProgress();
    progressTimer = setInterval(function () {
      var card = activeCard;
      if (!card || document.hidden || card._seeking) return;
      var p = 0;
      if (card._player && card._player.getDuration) {
        try {
          var d = card._player.getDuration() || 0;
          var t = card._player.getCurrentTime() || 0;
          if (d > 0.5) p = t / d;
        } catch (e) { }
      } else if (card._video && card._video.duration) {
        p = card._video.currentTime / card._video.duration;
      }
      paintScrub(card, Math.max(0, Math.min(1, p)));
      watchStall(card);
    }, 180);
  }

  function watchStall(card) {
    var v = card._video;
    if (!v || card._player) return;
    var t = v.currentTime || 0;
    if (v.paused || t !== card._lastT) {
      card._lastT = t;
      card._stuckSince = 0;
      return;
    }
    if (!card._stuckSince) { card._stuckSince = Date.now(); return; }
    if (Date.now() - card._stuckSince > 4000 && v.readyState < 3) {
      card._stuckSince = 0;
      retryVideo(card, v);
    }
  }

  function stopProgress() {
    if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
  }

  var tapTimer = null;

  function wireScrub(card, el) {
    function pct(ev) {
      var r = el.getBoundingClientRect();
      return Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
    }
    el.addEventListener('pointerdown', function (ev) {
      ev.stopPropagation();
      card._seeking = true;
      try { el.setPointerCapture(ev.pointerId); } catch (e) { }
      seekTo(card, pct(ev));
    });
    el.addEventListener('pointermove', function (ev) {
      if (!card._seeking) return;
      ev.stopPropagation();
      seekTo(card, pct(ev));
    });
    el.addEventListener('pointerup', function () { card._seeking = false; });
    el.addEventListener('pointercancel', function () { card._seeking = false; });
    el.addEventListener('click', function (ev) { ev.stopPropagation(); });
  }

  function duration(card) {
    if (card._player && card._player.getDuration) {
      try { return card._player.getDuration() || 0; } catch (e) { return 0; }
    }
    if (card._video && card._video.duration) return card._video.duration;
    return 0;
  }

  function seekTo(card, p) {
    var d = duration(card);
    if (!d) return;
    if (card._player) { try { card._player.seekTo(p * d, true); } catch (e) { } }
    else if (card._video) { try { card._video.currentTime = p * d; } catch (e) { } }
    paintScrub(card, p);
  }

  function paintScrub(card, p) {
    var s = card.querySelector('.scrub');
    if (!s) return;
    var f = s.querySelector('i');
    var k = s.querySelector('b');
    if (f) f.style.width = (p * 100).toFixed(2) + '%';
    if (k) k.style.left = (p * 100).toFixed(2) + '%';
  }

  function syncSound(card) {
    var pill = card.querySelector('.card__sound');
    if (!pill) return;
    var muted = store.data.muted;
    pill.querySelector('use').setAttribute('href', muted ? '#i-mute' : '#i-sound');
    pill.querySelector('span').textContent = muted ? 'اضغط للصوت' : 'الصوت شغال';
    pill.classList.toggle('is-urgent', muted);
    pill.classList.add('is-on');
    clearTimeout(pill._t);
    if (!muted) pill._t = setTimeout(function () { pill.classList.remove('is-on'); }, 1400);
  }

  function isPlaying(card) {
    if (card._video) return !card._video.paused;
    if (card._player && card._player.getPlayerState) {
      try { return card._player.getPlayerState() === 1; } catch (e) { }
    }
    return false;
  }

  function togglePause(card) {
    var ov = card.querySelector('.card__play');
    if (isIdle(card) && card._player) {
      try { card._player.playVideo(); } catch (e) { }
      return;
    }
    if (isPlaying(card)) {
      if (card._video) { try { card._video.pause(); } catch (e) { } }
      if (card._player) {
        try { card._player.pauseVideo(); } catch (e) { }
        card.classList.add('is-idle');
      }
      if (ov) ov.classList.add('is-on');
    } else {
      if (card._video) { card._video.play().catch(function () { }); }
      if (card._player) { try { card._player.playVideo(); } catch (e) { } }
      if (ov) ov.classList.remove('is-on');
    }
  }

  async function toggleLike(card) {
    var item = card._item;
    var st = socialFor(item);
    if (!me) { promptSignIn('عشان تعجب بفيديو، سجّل دخولك الأول'); return; }
    var on = !st.liked;
    st.liked = on;
    st.likes = Math.max(0, (st.likes || 0) + (on ? 1 : -1));
    st.loaded = true;
    syncRail(card);
    haptic();
    if (fb && fb.ready && fb.setLike) {
      try { await fb.setLike(vkey(item), me.uid, on); }
      catch (e) {
        st.liked = !on;
        st.likes = Math.max(0, (st.likes || 0) + (on ? -1 : 1));
        syncRail(card);
        try { console.warn('[yanfa3] like write failed', e && (e.code || e.message)); } catch (x) { }
        toast('الإعجاب مش راضي يتسجّل — ' + ((e && (e.code || e.message)) || 'جرب تاني'));
        return;
      }
    }
    if (on) toast('الإعجاب اتسجّل');
    if (on && item.authorId && fb && fb.notifyUser) {
      // the person whose video it is hears about it on their own devices, never anyone else's
      fb.notifyUser(item.authorId, 'ينفع', (myName() || 'حد') + ' عمل لايك على الفيديو بتاعك', location.origin + '/yanfa3/')
        .catch(function () { });
    }
  }

  async function toggleRepost(card) {
    var item = card._item;
    var st = socialFor(item);
    if (!me) { promptSignIn('عشان تعمل ريبوست، سجّل دخولك الأول'); return; }
    var on = !st.reposted;
    st.reposted = on;
    st.reposts = Math.max(0, (st.reposts || 0) + (on ? 1 : -1));
    st.loaded = true;
    syncRail(card);
    haptic();
    if (fb && fb.ready && fb.setRepost) {
      try {
        await fb.setRepost(vkey(item), me.uid, on, {
          title: item.title || '',
          src: item.src || '',
          poster: item.poster || '',
          category: item.category || '',
          authorName: item.displayName || item.channel || '',
          authorId: item.authorId || ''
        });
      } catch (e) {
        st.reposted = !on;
        st.reposts = Math.max(0, (st.reposts || 0) + (on ? -1 : 1));
        syncRail(card);
        try { console.warn('[yanfa3] repost write failed', e && (e.code || e.message)); } catch (x) { }
        toast('الريبوست مش راضي يتسجّل — ' + ((e && (e.code || e.message)) || 'جرب تاني'));
        return;
      }
    }
    toast(on ? 'الريبوست اتحفظ على حسابك' : 'اتشال الريبوست');
    if (profileTab === 'reposts' && currentView === 'profile') renderProfile();
  }

  function likeBurst(card, ev) {
    var r = card.getBoundingClientRect();
    var b = document.createElement('div');
    b.className = 'burst';
    b.style.left = (ev.clientX - r.left) + 'px';
    b.style.top = (ev.clientY - r.top) + 'px';
    b.innerHTML = '<svg class="icon"><use href="#i-heart"></use></svg>';
    card.appendChild(b);
    setTimeout(function () { if (b.parentNode) b.parentNode.removeChild(b); }, 800);
    if (me && !socialFor(card._item).liked) toggleLike(card);
    else if (!me) promptSignIn('عشان تعجب بفيديو، سجّل دخولك الأول');
    haptic();
  }

  function setMuted(muted) {
    store.data.muted = muted;
    store.save();
    var use = $('#sound-use');
    if (use) use.setAttribute('href', muted ? '#i-mute' : '#i-sound');
    var soundToggle = $('#btn-sound');
    if (soundToggle) soundToggle.classList.toggle('is-on', !muted);
    if (activeCard) {
      if (activeCard._player) {
        try {
          if (muted) { activeCard._player.mute(); }
          else { activeCard._player.unMute(); activeCard._player.setVolume(100); }
        } catch (e) { }
      } else if (activeCard._video) {
        activeCard._video.muted = muted;
      }
      syncSound(activeCard);
    }
  }

  /* ------------------------------------------------------------------ feed */

  function publicUploads() {
    return uploadItems.filter(function (i) { return i.visibility !== 'private'; });
  }

  function allItems() {
    var seen = {};
    var out = [];
    publicUploads().concat(FEED.items, remoteItems).forEach(function (i) {
      var k = vkey(i);
      if (!k || store.has('hidden', k)) return;
      if (i.authorId && isBlocked(i.authorId)) return;   // a blocked person's videos are gone
      if (i.privacy === 'private' && !(me && i.authorId === me.uid)) return;   // خاص is for its owner
      var first = seen[k];
      if (first) {
        // the same video can reach us twice: the built-in list and its Firestore copy.
        // keep the copy that carries a document id, because that one can be shared.
        if (i.docId && !first.docId) {
          out[out.indexOf(first)] = i;
          seen[k] = i;
        }
        return;
      }
      seen[k] = i;
      out.push(i);
    });
    return out;
  }

  function itemsFor(cat) {
    var all = allItems();
    if (cat === 'all') return all;
    if (cat === 'following') return all.filter(function (i) { return isFollowing({ name: i.channel, uid: i.authorId }); });
    return all.filter(function (i) { return i.category === cat; });
  }

  function channels() {
    var map = {};
    allItems().forEach(function (i) {
      if (!map[i.channel]) map[i.channel] = { name: i.channel, display: i.displayName || i.channel, items: [], avatar: i.avatar || initial(i.channel), photo: i.authorPhoto || '' };
      map[i.channel].items.push(i);
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  // the chips live on the search page now; the feed carries only لك and متابَعين
  function renderCats() {
    var box = $('#search-cats');
    if (!box) return;
    box.innerHTML = '';
    FEED.categories.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat' + (c.id === searchCat ? ' is-active' : '');
      b.dataset.cat = c.id;
      b.textContent = c.label;
      box.appendChild(b);
    });
  }

  var feedOwner = null;

  function renderFeed(scrollToId) {
    var feedEl = $('#feed');
    feedOwner = me ? me.uid : '';
    // a video removed from the page keeps playing in some browsers; stop them all first
    $$('video', feedEl).forEach(function (v) {
      try { v.pause(); } catch (e) { }
      v.muted = true;
      v.removeAttribute('src');
      try { v.load(); } catch (e) { }
    });
    if (observer) { observer.disconnect(); observer = null; }
    stopProgress();
    activeCard = null;
    $$('.card', feedEl).forEach(function (c) { destroyYT(c); });
    feedEl.innerHTML = '';
    list = itemsFor(activeCat);

    var frag = document.createDocumentFragment();
    list.forEach(function (item) { frag.appendChild(buildCard(item)); });
    frag.appendChild(buildEndCard());
    feedEl.appendChild(frag);

    observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting && e.intersectionRatio >= 0.6) {
          if (e.target.classList.contains('card')) activate(e.target);
        } else if (e.target === activeCard) {
          deactivate(e.target, true);
          activeCard = null;
        }
      });
    }, { root: feedEl, threshold: [0, 0.6, 1] });

    $$('.card', feedEl).forEach(function (c) { observer.observe(c); });

    if (scrollToId) {
      var target = feedEl.querySelector('[data-id="' + scrollToId + '"]');
      if (target) { feedEl.scrollTop = target.offsetTop; return; }
    }
    feedEl.scrollTop = 0;
    var first = feedEl.querySelector('.card');
    if (first) activate(first);
  }

  var STAR = '<svg viewBox="0 0 32 32" aria-hidden="true">' +
    '<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round">' +
    '<rect x="7.6" y="7.6" width="16.8" height="16.8" rx="1.6"/>' +
    '<rect x="7.6" y="7.6" width="16.8" height="16.8" rx="1.6" transform="rotate(45 16 16)"/>' +
    '</g><circle cx="16" cy="16" r="1.9" fill="currentColor"/></svg>';

  function buildEndCard() {
    var el = document.createElement('section');
    el.className = 'endcard';
    var total = list.length;
    var catName = activeCat === 'all' ? null : catLabel(activeCat);

    if (!total && activeCat === 'following') {
      el.innerHTML =
        '<div class="endcard__inner">' +
        '<div class="endcard__mark">' + STAR + '</div>' +
        '<h2>مفيش قنوات متابَعَة</h2>' +
        '<p>لمّا تتابع قناة، فيديوهاتها الجديدة تظهر هنا لوحدها. اختار من الاقتراحات:</p>' +
        '<div class="suggest" id="suggest-box"></div>' +
        '<div class="endcard__actions"><button class="btn btn--ghost" data-end="all" type="button">شوف كل الأقسام</button></div>' +
        '</div>';
      var box = el.querySelector('#suggest-box');
      channels().slice(0, 4).forEach(function (ch) {
        var row = document.createElement('div');
        row.className = 'suggest__row';
        row.innerHTML = '<span class="suggest__av"></span>' +
          '<span class="suggest__body"><span class="suggest__name" dir="auto"></span><span class="suggest__count"></span></span>' +
          '<button class="suggest__btn" type="button">متابعة</button>';
        row.querySelector('.suggest__av').textContent = ch.avatar;
        row.querySelector('.suggest__name').textContent = ch.display || ch.name;
        row.querySelector('.suggest__count').textContent = ch.items.length + ' فيديو';
        var btn = row.querySelector('.suggest__btn');
        if (isFollowing({ name: ch.name, uid: channelUid(ch.name) })) { btn.classList.add('is-on'); btn.textContent = 'متابَع'; }
        btn.addEventListener('click', function () {
          toggleFollow(ch.name, channelUid(ch.name));
          var on = isFollowing({ name: ch.name, uid: channelUid(ch.name) });
          btn.classList.toggle('is-on', on);
          btn.textContent = on ? 'متابَع' : 'متابعة';
        });
        box.appendChild(row);
      });
      return el;
    }

    if (!total) {
      el.innerHTML =
        '<div class="endcard__inner">' +
        '<div class="endcard__mark">' + STAR + '</div>' +
        '<h2>مفيش فيديوهات هنا لسه</h2>' +
        '<p>' + (catName
          ? 'قسم ' + catName + ' فاضي دلوقتي. جرّب قسم تاني، أو ارفع أول فيديو فيه من جهازك.'
          : 'القائمة فاضية. ارفع فيديو من جهازك، أو ضيف لينكات من ملف الفيد.') +
        '</p>' +
        '<div class="endcard__actions">' +
        '<button class="btn btn--primary" data-end="upload" type="button">ارفع فيديو</button>' +
        '<button class="btn btn--ghost" data-end="all" type="button">شوف كل الأقسام</button>' +
        '</div></div>';
      return el;
    }
    el.innerHTML =
      '<div class="endcard__inner">' +
      '<div class="endcard__mark">' + STAR + '</div>' +
      '<h2>' + (catName ? 'خلصت فيديوهات ' + catName : 'خلصت كل الفيديوهات') + '</h2>' +
      '<p>' + (catName
        ? 'شفت كل اللي في القسم ده (' + total + ' فيديو). جرّب قسم تاني، أو ارجع للأول.'
        : 'شفت كل اللي في ينفع دلوقتي (' + total + ' فيديو). ارجع من الأول، أو بص على اللي حفظته.')
      + '</p>' +
      '<div class="endcard__actions">' +
      '<button class="btn btn--primary" data-end="top" type="button">ارجع من الأول</button>' +
      '<button class="btn btn--ghost" data-end="saves" type="button">المحفوظات</button>' +
      '</div>' +
      '<span class="endcard__stats">' + total + ' فيديو في القائمة</span>' +
      '</div>';
    return el;
  }

  function setCategory(cat) {
    if (cat === searchCat) return;
    searchCat = cat;
    $$('#search-cats .cat').forEach(function (b) { b.classList.toggle('is-active', b.dataset.cat === cat); });
    renderSearch();
    var active = $('#search-cats .cat.is-active');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }

  /* -------------------------------------------------------------- comments */

  var sheetItem = null;

  async function openSheet(item) {
    sheetItem = item;
    var sheet = $('#sheet');
    var scrim = $('#sheet-scrim');
    sheetComments = null;
    commentLikes = {};       // likes belong to the comments of this video only
    replyTo = null;          // a reply target belongs to the video it was picked on
    paintReplyBar();
    renderComments();
    if (fb && fb.ready && fb.listComments) {
      try {
        var rows = await fb.listComments(vkey(item));
        if (sheetItem !== item) return;
        var uids = rows.map(function (c) { return c.authorId || c.uid; });
        if (fb.getProfiles && uids.length) {
          try {
            var profs = await fb.getProfiles(uids);
            Object.keys(profs).forEach(function (u) {
              profileCache[u] = { name: profs[u].name || '', photo: profs[u].photo || '', verified: !!profs[u].verified };
              cacheProfile(u, profileCache[u]);
            });
          } catch (e) { /* fall back to what the comment carries */ }
        }
        sheetComments = rows.map(function (c) {
          var who = c.authorId || c.uid || '';
          var p = personFor(who, c.name, c.photo);
          // the id and the parent travel with the row: a reply needs both to nest
          return { id: c.id || '', name: p.name, photo: p.photo, text: c.text || '', uid: who, parentId: c.parentId || '' };
        });
        renderComments();
        var card = $('#feed').querySelector('[data-id="' + item.id + '"]');
        if (card) syncRail(card);
      } catch (e) { /* offline: keep what is on the device */ }
    }
    scrim.hidden = false;
    sheet.hidden = false;
    requestAnimationFrame(function () {
      scrim.classList.add('is-on');
      sheet.classList.add('is-on');
    });
  }

  function closeSheet() {
    var sheet = $('#sheet');
    var scrim = $('#sheet-scrim');
    replyTo = null;
    paintReplyBar();
    sheet.classList.remove('is-on');
    scrim.classList.remove('is-on');
    setTimeout(function () {
      sheet.hidden = true;
      scrim.hidden = true;
    }, 300);
    sheetItem = null;
  }

  async function toggleCommentLike(c, btn) {
    if (!me) { promptSignIn('عشان تعجب بتعليق، سجّل دخولك الأول'); return; }
    var cur = commentLikes[c.id] || { count: 0, mine: false };
    var on = !cur.mine;
    commentLikes[c.id] = { count: Math.max(0, cur.count + (on ? 1 : -1)), mine: on };
    btn.textContent = 'إعجاب' + (commentLikes[c.id].count ? ' ' + fmt(commentLikes[c.id].count) : '');
    btn.classList.toggle('is-on', on);
    try {
      if (fb && fb.ready && fb.setCommentLike) await fb.setCommentLike(vkey(sheetItem), c.id, me.uid, on);
    } catch (e) {
      commentLikes[c.id] = cur;
      btn.textContent = 'إعجاب' + (cur.count ? ' ' + fmt(cur.count) : '');
      btn.classList.toggle('is-on', !!cur.mine);
      toast('الإعجاب مش راضي يتسجّل');
    }
  }

  function paintReplyBar() {
    var bar = $('#reply-bar');
    var who = $('#reply-who');
    var box = $('#comment-input');
    if (!bar || !who) return;
    bar.hidden = !replyTo;
    who.textContent = replyTo ? ('بترد على ' + replyTo.name) : '';
    if (box && !replyTo) box.placeholder = 'اكتب تعليق مفيد...';
  }

  function renderComments() {
    if (!sheetItem) return;
    var listEl = $('#sheet-list');
    var all = (sheetComments ? sheetComments : commentsFor(sheetItem)).filter(function (c) {
      return !isBlocked(c.uid);
    });
    $('#sheet-count').textContent = all.length ? '(' + fmt(all.length) + ')' : '';
    listEl.innerHTML = '';
    if (!all.length) {
      var empty = document.createElement('div');
      empty.className = 'cmt cmt--empty';
      empty.textContent = 'مفيش تعليقات لسه — كن أول واحد يكتب حاجة مفيدة.';
      listEl.appendChild(empty);
      return;
    }
    function buildRow(c, isReply) {
      var row = document.createElement('div');
      row.className = isReply ? 'cmt cmt--reply' : 'cmt';
      var av = document.createElement('span');
      av.className = 'cmt__av';
      var liveAv = c.uid ? personOf(c.uid) : null;
      var avPhoto = (liveAv && liveAv.photo) ? liveAv.photo : (c.photo || '');
      if (avPhoto) {
        var avImg = document.createElement('img');
        avImg.alt = '';
        avImg.referrerPolicy = 'no-referrer';
        avImg.src = avPhoto;
        av.style.overflow = 'hidden';
        av.appendChild(avImg);
      } else {
        av.textContent = initial(c.name);
      }
      var body = document.createElement('div');
      body.className = 'cmt__body';
      var name = document.createElement('span');
      name.className = 'cmt__name';
      // a rename should show on old comments too, so ask who this person is now
      var live = c.uid ? personOf(c.uid) : null;
      name.textContent = (live && live.name && live.name !== 'مستخدم') ? live.name : c.name;
      if (c.uid) addVerify(name, c.uid);
      var text = document.createElement('span');
      text.className = 'cmt__text';
      linkifyHashtags(text, c.text);
      body.appendChild(name);
      body.appendChild(text);
      if (c.id) {
        var likeBtn = document.createElement('button');
        likeBtn.type = 'button';
        likeBtn.className = 'cmt__reply cmt__like';
        var lk = commentLikes[c.id];
        likeBtn.textContent = 'إعجاب' + (lk && lk.count ? ' ' + fmt(lk.count) : '');
        likeBtn.classList.toggle('is-on', !!(lk && lk.mine));
        likeBtn.addEventListener('click', function () { toggleCommentLike(c, likeBtn); });
        body.appendChild(likeBtn);
        if (!lk && me && fb && fb.ready && fb.getCommentLikes) {
          fb.getCommentLikes(vkey(sheetItem), c.id, me.uid).then(function (r) {
            commentLikes[c.id] = r || { count: 0, mine: false };
            var now = commentLikes[c.id];
            likeBtn.textContent = 'إعجاب' + (now.count ? ' ' + fmt(now.count) : '');
            likeBtn.classList.toggle('is-on', !!now.mine);
          }).catch(function () { });
        }
      }
      if (me && c.id) {
        var replyBtn = document.createElement('button');
        replyBtn.type = 'button';
        replyBtn.className = 'cmt__reply';
        replyBtn.textContent = 'رد';
        replyBtn.addEventListener('click', function () {
          replyTo = { id: c.id, name: name.textContent || 'التعليق' };
          paintReplyBar();
          var box = $('#comment-input');
          if (box) { box.placeholder = 'رد على ' + replyTo.name + '...'; box.focus(); }
        });
        body.appendChild(replyBtn);
      }
      row.appendChild(av);
      row.appendChild(body);
      return row;
    }
    // a reply sits under the comment it answers; if its parent is gone it still shows,
    // because a comment nobody can see again reads like it was deleted
    var tops = all.filter(function (c) { return !c.parentId; });
    var kids = {};
    all.forEach(function (c) { if (c.parentId) (kids[c.parentId] = kids[c.parentId] || []).push(c); });
    var topIds = {};
    tops.forEach(function (t) { topIds[t.id] = true; });
    tops.forEach(function (c) {
      listEl.appendChild(buildRow(c, false));
      (kids[c.id] || []).forEach(function (k) { listEl.appendChild(buildRow(k, true)); });
    });
    all.forEach(function (c) {
      if (c.parentId && !topIds[c.parentId]) listEl.appendChild(buildRow(c, true));
    });
    listEl.scrollTop = listEl.scrollHeight;
  }

  /* ----------------------------------------------------------------- share */

  // the worker serves a page with this video's own preview tags, then lands on the app
  var SHARE_BASE = 'https://yanfa3-upload.elembe9945.workers.dev/v/';

  function shareLink(item) {
    if (item.type === 'youtube') return item.url || ('https://www.youtube.com/watch?v=' + item.youtubeId);
    var id = item.docId || item.id;
    if (!id) return '';
    return SHARE_BASE + encodeURIComponent(id);
  }

  var shareSheetItem = null;

  function sharePeople() {
    var seen = {};
    var out = [];
    function add(uid) {
      if (!uid || (me && uid === me.uid) || seen[uid]) return;
      seen[uid] = true;
      out.push({ uid: uid, p: personOf(uid) });
    }
    (conversations || []).forEach(function (c) {
      if (c.kind === 'group') return;
      add(convPeer(c));
    });
    allItems().forEach(function (i) {
      if (i.authorId && isFollowing({ name: i.channel, uid: i.authorId })) add(i.authorId);
    });
    return out.slice(0, 14);
  }

  function renderSharePeople() {
    var box = $('#share-people');
    if (!box) return;
    box.innerHTML = '';
    var people = sharePeople();
    if (!people.length) {
      var empty = document.createElement('div');
      empty.className = 'sharepeople__empty';
      empty.textContent = 'لسه مفيش ناس — تابع حد أو ابعت رسالة وهتلاقيهم هنا.';
      box.appendChild(empty);
      return;
    }
    people.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'sperson';
      b.dataset.uid = it.uid;
      b.appendChild(msgAvatarEl(it.p.photo, it.p.name, 'avatar--sm'));
      var n = document.createElement('span');
      n.className = 'sperson__name';
      n.setAttribute('dir', 'auto');
      n.textContent = it.p.name;
      b.appendChild(n);
      box.appendChild(b);
    });
  }

  async function sendItemTo(uid) {
    var it = shareSheetItem;
    if (!me) { closeShareSheet(); promptSignIn('عشان تبعت فيديو، سجّل دخولك الأول'); return; }
    if (!it || !uid) return;
    if (!fb || !fb.ready) { toast('الرسائل محتاجة اتصال'); return; }
    var vid = vkey(it);
    if (!vid) { toast('مش لاقي الفيديو ده'); return; }
    var cid = [me.uid, uid].sort().join('_');
    var existing = conversations.filter(function (c) { return c.id === cid; })[0] || null;
    if (!existing) {
      try { existing = await fb.getConversation(cid); } catch (e) { existing = null; }
    }
    if (!existing) {
      try {
        await fb.createConversation(cid, { kind: 'direct', ownerUid: me.uid, participants: [me.uid, uid] });
      } catch (e) {
        var again = null;
        try { again = await fb.getConversation(cid); } catch (e2) { again = null; }
        if (!again) { toast(msgFailLine('فتح محادثة', msgFail('open chat', e))); return; }
      }
    }
    var title = (it.title || 'فيديو على ينفع').slice(0, 400);
    try {
      await fb.sendMessage(cid, { uid: me.uid, text: title, videoId: vid, kind: 'video', flagged: false });
      await fb.touchConversation(cid, title, me.uid);
      closeShareSheet();
      toast('اتبعتت في الرسائل');
    } catch (e) {
      toast(msgFailLine('إرسال الفيديو', msgFail('send video', e)));
    }
  }

  // a report is not something a stray tap should file: ask for the reason first,
  // with the same sheet the messages use
  function openReportVideo(it) {
    if (!me) { promptSignIn('عشان تبلّغ، سجّل دخولك الأول'); return; }
    if (!it) return;
    reportTarget = { kind: 'video', videoId: vkey(it), uid: it.authorId || '', text: it.title || '', conv: '' };
    reportReason = '';
    var head = document.querySelector('#report-sheet .sheet__head h2');
    if (head) head.textContent = 'إبلاغ عن الفيديو';
    var box = $('#report-sheet');
    if (box) box.setAttribute('aria-label', 'إبلاغ عن الفيديو');
    var quote = $('#report-quote');
    if (quote) quote.textContent = maskText(it.title || '');
    $$('#report-reasons .chip').forEach(function (c) { c.classList.remove('is-active'); });
    var sheet = $('#report-sheet');
    var scrim = $('#report-scrim');
    if (!sheet || !scrim) return;
    scrim.hidden = false;
    sheet.hidden = false;
    requestAnimationFrame(function () {
      scrim.classList.add('is-on');
      sheet.classList.add('is-on');
    });
  }

  function reportItem() {
    var it = shareSheetItem;
    if (!me) { closeShareSheet(); promptSignIn('عشان تبلّغ، سجّل دخولك الأول'); return; }
    if (!it) return;
    closeShareSheet();
    setTimeout(function () { openReportVideo(it); }, 180);
  }

  function hideItem() {
    var it = shareSheetItem;
    if (!it) return;
    store.data.hidden[vkey(it)] = true;
    store.save();
    closeShareSheet();
    renderFeed();
    toast('مش هتشوف الفيديو ده تاني');
  }

  function openShareSheet(item) {
    shareSheetItem = item;
    renderSharePeople();
    var st = socialFor(item);
    var label = $('#share-repost');
    if (label) {
      var span = label.querySelector('.shareact__label');
      if (span) span.textContent = st.reposted ? 'شيل الريبوست' : 'ريبوست';
      label.classList.toggle('is-on', !!st.reposted);
    }
    var mine = isMyVideo(item);
    var editBtn = $('#share-edit');
    var delBtn = $('#share-delete');
    var rep = $('#share-report');
    var hide = $('#share-hide');
    if (editBtn) editBtn.hidden = !mine;
    if (delBtn) delBtn.hidden = !mine;
    if (rep) rep.hidden = mine;
    if (hide) hide.hidden = mine;
    var hint = $('#share-hint');
    if (hint) hint.textContent = st.reposts ? (fmt(st.reposts) + ' ريبوست') : '';
    // a code for this video, so it can be opened by pointing a phone at the screen
    var qrWrap = $('#share-qr-wrap');
    var qrImg = $('#share-qr');
    var link = shareLink(item);
    if (qrWrap && qrImg && link) {
      qrImg.src = 'https://api.qrserver.com/v1/create-qr-code/?size=170x170&margin=6&data=' + encodeURIComponent(link);
      qrWrap.hidden = false;
    } else if (qrWrap) {
      qrWrap.hidden = true;
    }
    var sheet = $('#share-sheet');
    var scrim = $('#share-scrim');
    if (!sheet || !scrim) return;
    scrim.hidden = false;
    sheet.hidden = false;
    requestAnimationFrame(function () {
      scrim.classList.add('is-on');
      sheet.classList.add('is-on');
    });
  }

  function closeShareSheet() {
    var sheet = $('#share-sheet');
    var scrim = $('#share-scrim');
    if (!sheet || !scrim) return;
    sheet.classList.remove('is-on');
    scrim.classList.remove('is-on');
    setTimeout(function () { sheet.hidden = true; scrim.hidden = true; }, 260);
    shareSheetItem = null;
  }


  /* ------------------------------------------- own video: edit and delete */

  var editVideoItem = null;
  var editVideoPrivacy = 'public';
  var editVideoPoster = null;   // null means the cover was not touched in this edit

  function isMyVideo(it) {
    return !!(me && it && it.authorId && it.authorId === me.uid);
  }

  function paintEditPrivacy() {
    $$('#editvideo-privacy .chip').forEach(function (c) {
      c.classList.toggle('is-active', c.dataset.privacy === editVideoPrivacy);
    });
  }

  function openEditVideo(it) {
    if (!isMyVideo(it)) return;
    editVideoItem = it;
    editVideoPrivacy = it.privacy === 'private' ? 'private' : 'public';
    editVideoPoster = null;
    var t = $('#editvideo-title');
    if (t) t.value = it.title || '';
    var img = $('#editvideo-cover-img');
    if (img) {
      if (it.poster) { img.src = it.poster; img.hidden = false; }
      else { img.removeAttribute('src'); img.hidden = true; }
    }
    paintEditPrivacy();
    var sheet = $('#editvideo-sheet');
    var scrim = $('#editvideo-scrim');
    if (!sheet || !scrim) return;
    scrim.hidden = false;
    sheet.hidden = false;
    requestAnimationFrame(function () {
      scrim.classList.add('is-on');
      sheet.classList.add('is-on');
    });
  }

  function closeEditVideo() {
    var sheet = $('#editvideo-sheet');
    var scrim = $('#editvideo-scrim');
    if (!sheet || !scrim) return;
    sheet.classList.remove('is-on');
    scrim.classList.remove('is-on');
    setTimeout(function () { sheet.hidden = true; scrim.hidden = true; }, 240);
    editVideoItem = null;
  }

  // a cover is a small picture: 480 wide keeps the card sharp without putting big bytes
  // into the document, which is the rule for everything this app stores
  function shrinkCover(file, done) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      var w = 480;
      var h = Math.round(480 * (img.naturalHeight / img.naturalWidth)) || 360;
      var c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      try { URL.revokeObjectURL(url); } catch (e) { }
      try { done(c.toDataURL('image/jpeg', 0.72)); } catch (e) { done(''); }
    };
    img.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) { } done(''); };
    img.src = url;
  }

  async function saveVideoEdit() {
    var it = editVideoItem;
    if (!it) return;
    var box = $('#editvideo-title');
    var title = ((box && box.value) || '').trim().slice(0, 140);
    if (!title) { toast('اكتب عنوان للفيديو'); return; }
    var patch = { title: title, privacy: editVideoPrivacy };
    if (editVideoPoster !== null) patch.poster = editVideoPoster;
    try {
      if (it.docId && fb && fb.ready && fb.updateVideo) await fb.updateVideo(it.docId, patch);
    } catch (e) {
      toast('التعديل مش راضي يتسجّل — ' + ((e && (e.code || e.message)) || 'جرب تاني'));
      return;
    }
    // the same video can sit in the feed list, the remote list and the device list
    [FEED.items, remoteItems, uploadItems].forEach(function (list) {
      (list || []).forEach(function (x) {
        if (vkey(x) !== vkey(it)) return;
        x.title = title;
        x.privacy = editVideoPrivacy;
        if (editVideoPoster !== null) x.poster = editVideoPoster;
      });
    });
    (store.data.uploads || []).forEach(function (u) { if (u.id === it.id) u.title = title; });
    store.save();
    closeEditVideo();
    renderFeed();
    if (currentView === 'profile') renderProfile();
    toast('الفيديو اتعدّل');
  }

  function removeVideoEverywhere(it) {
    var k = vkey(it);
    [FEED.items, remoteItems, uploadItems].forEach(function (list) {
      if (!list) return;
      for (var i = list.length - 1; i >= 0; i--) if (vkey(list[i]) === k) list.splice(i, 1);
    });
    if (store.data.uploads) {
      store.data.uploads = store.data.uploads.filter(function (u) { return u.id !== it.id; });
      store.save();
    }
  }

  function deleteOwnVideo(it) {
    if (!isMyVideo(it)) return;
    closeShareSheet();
    setTimeout(function () {
      askConfirm('حذف الفيديو', 'الفيديو هيتشال من الفيديو ومن البروفايل نهائي. متأكد؟', 'حذف', async function () {
        try {
          if (it.docId && fb && fb.ready && fb.deleteVideo) await fb.deleteVideo(it.docId);
        } catch (e) {
          toast('الحذف مش راضي يتم — ' + ((e && (e.code || e.message)) || 'جرب تاني'));
          return;
        }
        removeVideoEverywhere(it);
        renderFeed();
        if (currentView === 'profile') renderProfile();
        toast('الفيديو اتشال');
      });
    }, 200);
  }

  // sharing the video itself, not just a link: the phone's own sheet can put the
  // file straight into WhatsApp status or a chat, where the link alone only shows a card.
  var SHARE_FILE_MAX = 60 * 1024 * 1024;

  function shareFileName(item, type) {
    var base = String(item.title || 'ينفع').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48) || 'ينفع';
    var ext = type.indexOf('webm') >= 0 ? 'webm' : (type.indexOf('quicktime') >= 0 ? 'mov' : 'mp4');
    return base + '.' + ext;
  }

  // the worker streams the mp4 with CORS for this origin, which the GitHub release
  // download does not; the phone can only be handed a file it can actually read
  var FILE_BASE = 'https://yanfa3-upload.elembe9945.workers.dev/f/';

  function shareFileUrl(item) {
    if (!item || item.type === 'youtube') return '';
    var id = vkey(item);
    return id ? FILE_BASE + encodeURIComponent(id) : '';
  }

  async function fetchVideoFile(item) {
    var url = shareFileUrl(item);
    if (!url) throw new Error('no-src');
    var res = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (!res.ok) throw new Error('http-' + res.status);
    var declared = Number(res.headers.get('content-length') || 0);
    if (declared && declared > SHARE_FILE_MAX) throw new Error('too-big');
    var blob = await res.blob();
    if (!blob || !blob.size) throw new Error('empty');
    if (blob.size > SHARE_FILE_MAX) throw new Error('too-big');
    var type = (blob.type && blob.type.indexOf('video/') === 0) ? blob.type : 'video/mp4';
    return new File([blob], shareFileName(item, type), { type: type });
  }

  function canShareFiles() {
    if (!navigator.share || !navigator.canShare) return false;
    try {
      var probe = new File([new Blob(['x'], { type: 'video/mp4' })], 'x.mp4', { type: 'video/mp4' });
      return !!navigator.canShare({ files: [probe] });
    } catch (e) { return false; }
  }

  async function shareLinkOnly(item, link) {
    var title = item.title || 'فيديو على ينفع';
    if (navigator.share) {
      try { await navigator.share({ title: title, text: title, url: link }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    copyLink(link);
  }

  async function shareItem(item) {
    if (item.visibility === 'private') { toast('الفيديو ده على تليفونك بس — مش بيتشارك'); return; }
    var link = shareLink(item);
    if (!link) { toast('مش لاقي لينك للفيديو ده'); return; }
    var title = item.title || 'فيديو على ينفع';

    if (canShareFiles()) {
      toast('بنجهز الفيديو للمشاركة...');
      var file = null;
      try {
        file = await fetchVideoFile(item);
      } catch (e) {
        var why = e && e.message === 'too-big'
          ? 'الفيديو كبير أوي ينزل كملف على التليفون. ده لينك الفيديو، ولو بعته من التطبيقات هيفتح هنا.'
          : 'مش قادر أجهز الفيديو كملف دلوقتي. ده لينك الفيديو، ابعته زي ما تحب.';
        openPublished(link, 'share', why);
        return;
      }
      if (file) {
        try {
          await navigator.share({ files: [file], title: title, text: title + '\n' + link });
          return;
        } catch (e) {
          if (e && e.name === 'AbortError') return;   // he closed the phone's sheet
        }
      }
    }

    await shareLinkOnly(item, link);
  }

  /* ---------------------------------------------------------------- upload */

  var pending = null;

  function resetEditor() {
    pending = null;
    $('#editor').hidden = true;
    $('#dropzone').hidden = false;
    $('#preview').removeAttribute('src');
    $('#up-title').value = '';
    $('#preview-dur').textContent = '';
    $('#poster-time').textContent = '0:00';
    var pp = $('#poster-preview');
    if (pp) pp.removeAttribute('src');
    var sc = $('#poster-scrub');
    if (sc) { sc.value = '0'; sc.max = '100'; }
    $('#btn-publish').disabled = false;
    $('#file-input').value = '';
    uploadSound = null;
    var sv = $('#up-sound-value');
    if (sv) sv.textContent = 'الصوت الأصلي';
    setVisibility('public');
  }

  function readMeta(video) {
    return new Promise(function (resolve) {
      if (video.readyState >= 1 && video.duration) { resolve(); return; }
      var done = false;
      function fin() { if (!done) { done = true; resolve(); } }
      video.addEventListener('loadedmetadata', fin, { once: true });
      video.addEventListener('error', fin, { once: true });
      setTimeout(fin, 4000);
    });
  }

  function seekToTime(video, t) {
    return new Promise(function (resolve) {
      var done = false;
      function fin() { if (!done) { done = true; resolve(); } }
      video.addEventListener('seeked', fin, { once: true });
      try { video.currentTime = t; } catch (e) { fin(); }
      setTimeout(fin, 900);
    });
  }

  // capture the current frame, cropped the same way the feed crops it
  function captureFrame(video) {
    try {
      var c = document.createElement('canvas');
      c.width = 360; c.height = 640;
      var ctx = c.getContext('2d');
      var vw = video.videoWidth || 9;
      var vh = video.videoHeight || 16;
      if (!vw || !vh) return '';
      var scale = Math.max(c.width / vw, c.height / vh);
      var dw = vw * scale;
      var dh = vh * scale;
      ctx.drawImage(video, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
      return c.toDataURL('image/jpeg', 0.74);
    } catch (e) {
      return '';
    }
  }

  async function pickPoster(video, t) {
    await seekToTime(video, t);
    var url = captureFrame(video);
    if (url) {
      pending.poster = url;
      var img = $('#poster-preview');
      if (img) img.src = url;
    }
    var lbl = $('#poster-time');
    if (lbl) lbl.textContent = formatDur(t);
    return url;
  }

  async function handleFile(file) {
    if (!file) return;
    if (file.type && file.type.indexOf('video/') !== 0) { toast('اختار ملف فيديو'); return; }
    if (file.size > 95 * 1024 * 1024) { toast('الفيديو أكبر من ٩٥ ميجا'); return; }

    var url = URL.createObjectURL(file);
    var preview = $('#preview');
    preview.src = url;
    pending = { file: file, url: url, duration: 0, poster: '', visibility: 'public' };

    $('#dropzone').hidden = true;
    $('#editor').hidden = false;

    await readMeta(preview);
    pending.duration = preview.duration || 0;
    $('#preview-dur').textContent = pending.duration ? formatDur(pending.duration) : '';
    if (pending.duration > 180) {
      toast('الفيديو أطول من ٣ دقايق — ممكن ترفعه بس الأفضل تقصّه');
    }

    var scrub = $('#poster-scrub');
    var start = Math.min(0.6, (pending.duration || 1) / 4);
    scrub.max = String(pending.duration || 1);
    scrub.value = String(start);
    $('#poster-preview').removeAttribute('src');
    await pickPoster(preview, start);
    try { preview.play().catch(function () { }); } catch (e) { }
  }

  function formatDur(s) {
    s = Math.round(s || 0);
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  function setVisibility(v) {
    var isPrivate = v === 'private';
    if (pending) pending.visibility = isPrivate ? 'private' : 'public';
    $$('#up-vis .chip').forEach(function (c) {
      var on = c.dataset.vis === (isPrivate ? 'private' : 'public');
      c.classList.toggle('is-active', on);
      c.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    var note = $('#up-vis-note');
    if (note) {
      note.textContent = isPrivate
        ? 'الخاص بيفضل على تليفونك — محدش يشوفه غيرك.'
        : 'العام بيظهر لكل الناس في الفيد.';
    }
    var btn = $('#btn-publish');
    if (btn) btn.textContent = isPrivate ? 'احفظ على تليفونك' : 'انشر في الفيد';
  }

  async function publish() {
    if (!pending) { toast('اختار فيديو الأول'); return; }

    if (fb && fb.ready && !me) {
      toast('سجّل دخولك الأول عشان ننشر باسمك');
      var r = await fb.signIn();
      if (!r || !r.ok) { if (r && r.redirect) toast('بنكمل تسجيل الدخول…'); return; }
      await new Promise(function (res) { setTimeout(res, 800); });
      if (!me) return;
    }

    var title = $('#up-title').value.trim();
    if (!title) { $('#up-title').focus(); toast('اكتب عنوان للفيديو'); return; }
    var channel = ($('#up-channel').value.trim() || store.data.channel || meHandle() || 'قناتي').replace(/^@/, '');
    var cat = ($('#up-cats .chip.is-active') || {}).dataset ? $('#up-cats .chip.is-active').dataset.cat : 'religion';

    var id = 'up-' + Date.now().toString(36);
    var rec = {
      id: id,
      blob: pending.file,
      poster: pending.poster || '',
      title: title,
      channel: channel,
      category: cat,
      duration: pending.duration || 0,
      ts: Date.now()
    };

    var btn = $('#btn-publish');
    var originalLabel = btn.textContent;
    btn.disabled = true;

    // private: nothing leaves the phone. no upload, no record, just this device and this account
    if (pending.visibility === 'private') {
      rec.visibility = 'private';
      rec.uid = me ? me.uid : '';
      var okLocal = false;
      try {
        await DB.put(rec);
        store.data.uploads.unshift({
          id: id, title: title, channel: channel, category: cat,
          duration: rec.duration, ts: rec.ts, visibility: 'private', uid: rec.uid
        });
        store.data.channel = channel;
        store.save();
        await hydrateUploads();
        okLocal = true;
      } catch (e) { okLocal = false; }

      btn.disabled = false;
      btn.textContent = originalLabel;
      if (!okLocal) { toast('مش قادر أحفظ الفيديو على الجهاز'); return; }

      resetEditor();
      activeCat = 'all';
      renderCats();
      profileTab = 'uploads';
      $$('#profile-tabs .seg').forEach(function (b) { b.classList.toggle('is-active', b.dataset.tab === 'uploads'); });
      openOwnProfile();
      toast('الفيديو اتحفظ على تليفونك — محدش تاني بيشوفه');
      return;
    }

    var src = '';
    var upErr = '';

    try {
      var res = await upUpload(pending.file, { title: title, category: cat, poster: rec.poster }, function (p) {
        btn.textContent = 'برفع الفيديو ' + p + '%';
      });
      src = res.url || '';
      if (res.poster_url) rec.poster = res.poster_url;
      else if (String(rec.poster || '').indexOf('data:') === 0) rec.poster = '';
    } catch (e) {
      upErr = (e && e.message) || 'الرفع فشل — جرب تاني';
      src = '';
    }
    btn.textContent = originalLabel;
    btn.disabled = false;

    var shared = false;
    if (src) {
      shared = true;
      if (fb && fb.ready && me) {
        try {
          var pubVis = (function () {
            var chip = $('#up-vis .chip.is-active');
            return (chip && chip.dataset.vis === 'private') ? 'private' : 'public';
          })();
          var sndRec = uploadSound || {
            id: 'snd_' + id,
            title: 'الصوت الأصلي — ' + (myName() || meHandle()),
            authorId: me.uid,
            authorName: myName() || meHandle(),
            authorPhoto: myPhoto() || ''
          };
          await fb.addVideo({
            authorId: me.uid,
            authorName: myName() || meHandle(),
            authorPhoto: myPhoto(),
            title: title,
            src: src,
            poster: rec.poster || '',
            category: cat,
            privacy: pubVis,
            soundId: sndRec.id,
            soundTitle: sndRec.title,
            soundAuthorId: sndRec.authorId || me.uid,
            soundAuthorName: sndRec.authorName || myName() || meHandle(),
            soundAuthorPhoto: sndRec.authorPhoto || myPhoto() || '',
            likesCount: 0,
            commentCount: 0
          });
        } catch (e) { /* the file is up; the record is best effort */ }
      }
      store.data.uploads.unshift({
        id: id, title: title, channel: channel, category: cat,
        duration: rec.duration, ts: rec.ts, src: src,
        uid: me ? me.uid : '', displayName: myName() || '', authorPhoto: myPhoto() || '',
        soundId: (uploadSound && uploadSound.id) || ('snd_' + id),
        soundTitle: (uploadSound && uploadSound.title) || ('الصوت الأصلي — ' + (myName() || meHandle())),
        soundAuthorId: (uploadSound && uploadSound.authorId) || (me ? me.uid : ''),
        soundAuthorName: (uploadSound && uploadSound.authorName) || myName() || '',
        soundAuthorPhoto: (uploadSound && uploadSound.authorPhoto) || myPhoto() || ''
      });
      store.data.channel = channel;
      store.save();
      uploadItems.unshift({
        id: id, type: 'file', src: src, poster: rec.poster || '',
        title: title, channel: channel, avatar: initial(channel),
        authorId: me ? me.uid : '', displayName: myName() || '', authorPhoto: myPhoto() || '',
        soundId: (uploadSound && uploadSound.id) || ('snd_' + id),
        soundTitle: (uploadSound && uploadSound.title) || ('الصوت الأصلي — ' + (myName() || meHandle())),
        soundAuthorId: (uploadSound && uploadSound.authorId) || (me ? me.uid : ''),
        soundAuthorName: (uploadSound && uploadSound.authorName) || myName() || '',
        soundAuthorPhoto: (uploadSound && uploadSound.authorPhoto) || myPhoto() || '',
        category: cat, audio: 'الصوت الأصلي — ' + channel,
        tags: [], comments: [], origin: 'shared'
      });
    } else {
      try {
        await DB.put(rec);
      } catch (e) {
        btn.disabled = false;
        toast('مش قادر أحفظ الفيديو على الجهاز');
        return;
      }
      store.data.uploads.unshift({
        id: id, title: title, channel: channel, category: cat,
        duration: rec.duration, ts: rec.ts,
        uid: me ? me.uid : '', displayName: myName() || '', authorPhoto: myPhoto() || '',
        soundId: (uploadSound && uploadSound.id) || ('snd_' + id),
        soundTitle: (uploadSound && uploadSound.title) || ('الصوت الأصلي — ' + (myName() || meHandle())),
        soundAuthorId: (uploadSound && uploadSound.authorId) || (me ? me.uid : ''),
        soundAuthorName: (uploadSound && uploadSound.authorName) || myName() || '',
        soundAuthorPhoto: (uploadSound && uploadSound.authorPhoto) || myPhoto() || ''
      });
      store.data.channel = channel;
      store.save();
      await hydrateUploads();
    }

    resetEditor();
    activeCat = 'all';
    renderCats();
    showView('feed');
    renderFeed(id);
    if (shared) {
      loadRemote();
      toast('الفيديو اتنشر وظهر في الفيد');
      openPublished(shareLink({ id: id }));
    }
    else toast(upErr ? (upErr + ' — الفيديو محفوظ على جهازك') : 'الفيديو محفوظ على جهازك');
  }

  async function hydrateUploads() {
    uploadItems.forEach(function (i) { if (i.src) URL.revokeObjectURL(i.src); });
    uploadItems = [];
    var recs = await DB.all();
    var byId = {};
    recs.forEach(function (r) { byId[r.id] = r; });
    store.data.uploads.forEach(function (meta) {
      var rec = byId[meta.id];
      if (!rec || !rec.blob) return;
      var priv = (meta.visibility || rec.visibility) === 'private';
      var owner = meta.uid || rec.uid || '';
      // uploads saved before this fix carry only the username; the username is enough to know it is his
      if (!owner && me && (meta.channel === store.data.channel || meta.channel === meHandle())) owner = me.uid;
      // a private video belongs to the account that saved it: signed out, or another account, it stays hidden
      if (priv && (!me || !owner || owner !== me.uid)) return;
      var mine = !!(me && owner && owner === me.uid);
      uploadItems.push({
        id: meta.id,
        type: 'upload',
        title: meta.title,
        channel: meta.channel || store.data.channel,
        authorId: owner,
        displayName: meta.displayName || (mine ? myName() : ''),
        authorPhoto: meta.authorPhoto || (mine ? myPhoto() : ''),
        soundId: meta.soundId || ('snd_' + meta.id),
        soundTitle: meta.soundTitle || '',
        soundAuthorId: meta.soundAuthorId || owner,
        soundAuthorName: meta.soundAuthorName || '',
        soundAuthorPhoto: meta.soundAuthorPhoto || '',
        category: meta.category || 'religion',
        duration: meta.duration || 0,
        ts: meta.ts,
        poster: rec.poster || '',
        src: URL.createObjectURL(rec.blob),
        visibility: priv ? 'private' : 'public',
        uid: owner,
        comments: []
      });
    });
  }

  /* ---------------------------------------------------------------- profile */

  var profileTab = 'uploads';

  function renderVisitorProfile() {
    var apk = $('#apk-card');
    if (apk) apk.hidden = true;
    var acc = $('#account');
    if (acc) acc.hidden = true;
    renderVisitorId();
    var likes = 0;
    allItems().forEach(function (i) { if (i.authorId === profileOwner) likes += Number(i.likesCount || 0); });
    setStat('stat-likes', likes);
    setStat('stat-followers', 0);
    setStat('stat-following', 0);
    if (fb && fb.ready && fb.countFollowing) {
      fb.countFollowing(profileOwner).then(function (n) {
        if (profileOwner) setStat('stat-following', n);
      }).catch(function () { });
    }
    if (fb && fb.ready && fb.countFollowers) {
      fb.countFollowers(profileOwner).then(function (n) {
        if (profileOwner) setStat('stat-followers', n);
      }).catch(function () { });
    }
    // a visitor gets the two public tabs; saves and likes are device-local, so the
    // tabs are simply not offered rather than shown empty
    $$('#profile-tabs .seg').forEach(function (b) {
      var t = b.dataset.tab;
      b.hidden = (t === 'saves' || t === 'likes');
      b.classList.toggle('is-active', t === profileTab);
    });
    if (profileTab === 'saves' || profileTab === 'likes') profileTab = 'uploads';

    var items;
    if (profileTab === 'reposts') {
      items = ownerReposts.map(function (r) { return itemById(r.videoId || r.id) || null; }).filter(Boolean);
    } else {
      items = allItems().filter(function (i) { return i.authorId === profileOwner; });
    }

    var grid = $('#profile-grid');
    var empty = $('#profile-empty');
    grid.innerHTML = '';
    if (!items.length) {
      grid.hidden = true;
      empty.hidden = false;
      $('#empty-title').textContent = profileTab === 'reposts' ? 'مفيش ريبوستات لسه' : 'مفيش فيديوهات هنا لسه';
      $('#empty-text').textContent = profileTab === 'reposts'
        ? 'لما يعمل ريبوست لفيديو، هيتجمع هنا.'
        : 'الحساب ده مرفعش فيديوهات لسه.';
      $('#empty-cta').textContent = 'روح للفيد';
      return;
    }
    grid.hidden = false;
    empty.hidden = true;
    items.forEach(function (item) { grid.appendChild(profileTile(item)); });
  }

  function fillTileViews(tile, item) {
    if (!fb || !fb.ready || !fb.countVideoViews) return;
    var id = vkey(item);
    if (!id) return;
    fb.countVideoViews(id).then(function (n) {
      var el = tile.querySelector('.tile__views');
      if (!el) return;
      if (!n) { el.hidden = true; return; }
      el.hidden = false;
      // write into the number's own span: setting text on the pill would wipe the eye
      var num = el.querySelector('span');
      if (num) num.textContent = fmt(n); else el.textContent = fmt(n);
    }).catch(function () { });
  }

  function profileTile(item) {
    var tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'tile';
    tile.dataset.id = item.id;
    var img = document.createElement('img');
    img.alt = item.title || '';
    img.loading = 'lazy';
    img.src = item.poster || 'assets/icon-192.png';
    var shade = document.createElement('span');
    shade.className = 'tile__shade';
    shade.textContent = item.title || '';
    var views = document.createElement('span');
    views.className = 'tile__views';
    views.hidden = true;
    views.innerHTML = '<svg class="icon"><use href="#i-eye"></use></svg><span></span>';
    tile.appendChild(img);
    tile.appendChild(shade);
    tile.appendChild(views);
    fillTileViews(tile, item);
    tile.addEventListener('click', function () { openVideoById(item.id); });
    return tile;
  }

  function renderProfileId() {
    // this writes the signed-in account's name, photo and buttons; it must never run
    // while the page is showing someone else
    if (!isOwnProfile()) return;
    var signedIn = !!me;
    var name = signedIn ? (myName() || 'حسابك') : 'زائر';
    var handle = signedIn ? meHandle() : '';
    renderProfileActions();

    var nm = $('#profile-name');
    if (nm) { nm.textContent = name; nm.setAttribute('dir', 'auto'); addVerify(nm, me ? me.uid : ''); }

    var hd = $('#profile-handle');
    if (hd) {
      hd.textContent = handle ? '@' + handle : '';
      hd.hidden = !handle;
      hd.setAttribute('dir', 'auto');
    }

    var av = $('#profile-avatar');
    if (!av) return;
    av.className = 'avatar avatar--xl' + (signedIn ? '' : ' avatar--guest');
    fillAvatar(av, signedIn ? myPhoto() : '', name);

    var bio = $('#profile-bio');
    if (bio) {
      var bioText = signedIn ? String((myProfile && myProfile.bio) || '').trim() : '';
      bio.textContent = bioText;
      bio.hidden = !bioText;
    }
    var det = $('#profile-details');
    if (det) {
      var detText = signedIn ? String((myProfile && myProfile.details) || '').trim() : '';
      det.textContent = detText;
      det.hidden = !detText;
    }
    var lnk = $('#profile-link');
    if (lnk) {
      var raw = signedIn ? String((myProfile && myProfile.link) || '').trim() : '';
      var href = raw && !/^https?:\/\//i.test(raw) ? 'https://' + raw : raw;
      lnk.textContent = raw.replace(/^https?:\/\//i, '');
      lnk.href = href || '#';
      lnk.hidden = !raw;
    }
  }

  function profileUrl() {
    var handle = me ? (meHandle() || '') : '';
    var base = 'https://edu12314.github.io/yanfa3/';
    return handle ? (base + '?u=' + encodeURIComponent(handle)) : base;
  }

  var lastPublished = '';
  var lastProfileLink = '';

  function openPublished(link, mode, why) {
    lastPublished = link || '';
    var sheet = $('#pub-sheet'), scrim = $('#pub-scrim');
    if (!sheet) return;
    var head = sheet.querySelector('.sheet__head h2');
    var line = sheet.querySelector('.pubsheet__line');
    var shareMode = mode === 'share';
    if (head) head.textContent = shareMode ? 'مشاركة الفيديو' : 'الفيديو اتنشر';
    if (line) {
      line.textContent = shareMode
        ? (why || 'مش قادر أجهز الفيديو كملف على التليفون ده — ده لينك الفيديو، ابعته زي ما تحب.')
        : 'لينك الفيديو جاهز — ابعته لحد على طول.';
    }
    $('#pub-link').textContent = lastPublished;
    scrim.hidden = false;
    sheet.hidden = false;
    requestAnimationFrame(function () {
      scrim.classList.add('is-on');
      sheet.classList.add('is-on');
    });
  }

  function openProfileLink() {
    if (!me) { promptSignIn('سجّل دخولك الأول عشان يبقى لحسابك لينك'); return; }
    var url = profileUrl();
    var sheet = $('#link-sheet');
    var scrim = $('#link-scrim');
    if (!sheet || !scrim) return;
    var txt = $('#profile-link-text');
    if (txt) txt.textContent = url;
    var qr = $('#profile-qr');
    if (qr) qr.src = 'https://api.qrserver.com/v1/create-qr-code/?size=200x200&margin=8&data=' + encodeURIComponent(url);
    lastProfileLink = url;
    scrim.hidden = false;
    sheet.hidden = false;
    requestAnimationFrame(function () {
      scrim.classList.add('is-on');
      sheet.classList.add('is-on');
    });
  }

  function closeProfileLink() {
    var sheet = $('#link-sheet');
    var scrim = $('#link-scrim');
    if (!sheet || !scrim) return;
    sheet.classList.remove('is-on');
    scrim.classList.remove('is-on');
    setTimeout(function () { sheet.hidden = true; scrim.hidden = true; }, 240);
  }

  function closePublished() {
    var sheet = $('#pub-sheet'), scrim = $('#pub-scrim');
    if (!sheet || sheet.hidden) return;
    sheet.classList.remove('is-on');
    scrim.classList.remove('is-on');
    setTimeout(function () { sheet.hidden = true; scrim.hidden = true; }, 240);
  }

  var editPhoto = null;

  // the number is never stored as text: only its hash, and the same hash of a contact's
  // number is what makes a match. Nothing shows the number back, not even to him.
  function e164(raw) {
    var d = String(raw || '').replace(/[^0-9+]/g, '');
    if (!d) return '';
    if (d.indexOf('00') === 0) d = '+' + d.slice(2);
    if (d.charAt(0) !== '+') {
      if (d.charAt(0) === '0') d = '+20' + d.slice(1);   // an Egyptian local number
      else if (d.length <= 11) d = '+20' + d;
      else d = '+' + d;
    }
    return d;
  }

  async function phoneHash(raw) {
    var num = e164(raw);
    if (!num || num.length < 8) return '';
    var text = 'yanfa3-phone-v1:' + num;
    try {
      if (window.crypto && crypto.subtle && crypto.subtle.digest) {
        var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
      }
    } catch (e) { }
    return '';
  }

  function openEditSheet() {
    if (!me) return;
    editPhoto = myPhoto() || '';
    fillAvatar($('#edit-avatar'), editPhoto, myName());
    $('#edit-name').value = myName() || '';
    var bioEl = $('#edit-bio');
    if (bioEl) bioEl.value = String((myProfile && myProfile.bio) || '');
    var detEl = $('#edit-details');
    if (detEl) detEl.value = String((myProfile && myProfile.details) || '');
    var lnkEl = $('#edit-link');
    if (lnkEl) lnkEl.value = String((myProfile && myProfile.link) || '');
    var phoneEl = $('#edit-phone');
    if (phoneEl) phoneEl.value = '';
    var phoneNote = $('#edit-phone-note');
    if (phoneNote) {
      phoneNote.textContent = (myProfile && (myProfile.hasPhone || myProfile.phoneHash))
        ? 'رقمك متسجل ومشفّر. اكتب رقم جديد لو عايز تغيّره، أو سيبه فاضي.'
        : 'بينفع تلاقي أصحابك اللي عندهم ينفع. الرقم بيتخزن مشفّر، ومحدش يشوفه — لا في حسابك ولا في البحث.';
    }
    var sheet = $('#edit-sheet');
    var scrim = $('#edit-scrim');
    scrim.hidden = false;
    sheet.hidden = false;
    requestAnimationFrame(function () {
      scrim.classList.add('is-on');
      sheet.classList.add('is-on');
    });
  }

  function closeEditSheet() {
    var sheet = $('#edit-sheet');
    var scrim = $('#edit-scrim');
    if (!sheet || sheet.hidden) return;
    sheet.classList.remove('is-on');
    scrim.classList.remove('is-on');
    setTimeout(function () { sheet.hidden = true; scrim.hidden = true; }, 240);
  }

  // a small square is all an avatar needs; keep the stored copy light.
  // some Android pickers hand back a HEIC or a file the browser cannot decode,
  // so if decoding fails we still keep a small file as-is rather than losing the photo
  function readAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result || '')); };
      fr.onerror = function () { reject(new Error('read')); };
      fr.readAsDataURL(file);
    });
  }

  /* ------------------------------------------------------------ photo crop */

  var cropState = null;

  function openCrop(file, onDone) {
    var box = $('#crop');
    var img = $('#crop-img');
    var stage = $('#crop-stage');
    var zoom = $('#crop-zoom');
    if (!box || !img || !stage) { onDone(''); return; }
    var url = URL.createObjectURL(file);
    img.onload = function () {
      // the square has no size while the screen is hidden, so show it first, then measure
      box.hidden = false;
      document.documentElement.classList.add('cropping');
      requestAnimationFrame(function () {
        var frame = stage.querySelector('.crop__frame');
        var side = frame ? frame.getBoundingClientRect().width : Math.min(stage.clientWidth, stage.clientHeight);
        if (!side) side = Math.min(window.innerWidth * 0.82, 340);
        var cover = Math.max(side / img.naturalWidth, side / img.naturalHeight);
        cropState = {
          side: side,
          base: cover,
          scale: 1,
          x: 0,
          y: 0,
          w: img.naturalWidth,
          h: img.naturalHeight,
          url: url,
          done: (cropState && cropState.done) || null
        };
        zoom.value = '1';
        paintCrop();
      });
    };
    img.onerror = function () {
      try { URL.revokeObjectURL(url); } catch (e) { }
      onDone('');
    };
    img.src = url;
    cropState = cropState || {};
    cropState.done = onDone;
  }

  function paintCrop() {
    var img = $('#crop-img');
    if (!img || !cropState || !cropState.base) return;
    var s = cropState.base * cropState.scale;
    img.style.width = (cropState.w * s) + 'px';
    img.style.height = (cropState.h * s) + 'px';
    img.style.marginLeft = (-cropState.w * s / 2) + 'px';
    img.style.marginTop = (-cropState.h * s / 2) + 'px';
    img.style.transform = 'translate(' + cropState.x + 'px,' + cropState.y + 'px)';
    clampCrop();
    img.style.transform = 'translate(' + cropState.x + 'px,' + cropState.y + 'px)';
  }

  function clampCrop() {
    if (!cropState || !cropState.base) return;
    var s = cropState.base * cropState.scale;
    var half = cropState.side / 2;
    var maxX = Math.max(0, (cropState.w * s / 2) - half);
    var maxY = Math.max(0, (cropState.h * s / 2) - half);
    cropState.x = Math.min(maxX, Math.max(-maxX, cropState.x));
    cropState.y = Math.min(maxY, Math.max(-maxY, cropState.y));
  }

  function closeCrop() {
    var box = $('#crop');
    if (box) box.hidden = true;
    document.documentElement.classList.remove('cropping');
    if (cropState && cropState.url) { try { URL.revokeObjectURL(cropState.url); } catch (e) { } }
    cropState = null;
  }

  function finishCrop() {
    if (!cropState) return;
    var st = cropState;
    var done = st.done;
    try {
      var s = st.base * st.scale;
      var half = st.side / 2;
      // the part of the picture under the square window, in source pixels
      var srcX = (st.w / 2) - ((half - st.x) / s);
      var srcY = (st.h / 2) - ((half - st.y) / s);
      var srcSide = st.side / s;
      var c = document.createElement('canvas');
      c.width = 160;
      c.height = 160;
      var ctx = c.getContext('2d');
      var img = $('#crop-img');
      ctx.drawImage(img, srcX, srcY, srcSide, srcSide, 0, 0, 160, 160);
      var out = c.toDataURL('image/jpeg', 0.82);
      closeCrop();
      if (done) done(out);
    } catch (e) {
      closeCrop();
      if (done) done('');
    }
  }

  function wireCrop() {
    var box = $('#crop');
    if (!box) return;
    var stage = $('#crop-stage');
    var zoom = $('#crop-zoom');
    var dragging = null;
    stage.addEventListener('pointerdown', function (e) {
      if (!cropState) return;
      dragging = { x: e.clientX, y: e.clientY, ox: cropState.x, oy: cropState.y };
      try { stage.setPointerCapture(e.pointerId); } catch (x) { }
    });
    stage.addEventListener('pointermove', function (e) {
      if (!dragging || !cropState) return;
      cropState.x = dragging.ox + (e.clientX - dragging.x);
      cropState.y = dragging.oy + (e.clientY - dragging.y);
      paintCrop();
    });
    stage.addEventListener('pointerup', function () { dragging = null; });
    stage.addEventListener('pointercancel', function () { dragging = null; });
    if (zoom) zoom.addEventListener('input', function () {
      if (!cropState) return;
      cropState.scale = Number(zoom.value) || 1;
      paintCrop();
    });
    var use = $('#crop-use');
    if (use) use.addEventListener('click', finishCrop);
    var cancel = $('#crop-cancel');
    if (cancel) cancel.addEventListener('click', function () {
      closeCrop();
      if (cropState && cropState.done) { /* nothing to hand back */ }
    });
  }

  function shrinkImage(file, size) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      var settled = false;

      function fallback(reason) {
        if (settled) return;
        settled = true;
        try { URL.revokeObjectURL(url); } catch (e) { }
        var looksImage = file.type && file.type.indexOf('image/') === 0;
        var smallEnough = !file.size || file.size <= 800 * 1024;
        if (!looksImage || !smallEnough) { reject(new Error(reason || 'not-image')); return; }
        readAsDataUrl(file).then(resolve).catch(function () { reject(new Error('read')); });
      }

      img.onload = function () {
        if (settled) return;
        try {
          var c = document.createElement('canvas');
          c.width = size; c.height = size;
          var ctx = c.getContext('2d');
          var side = Math.min(img.width, img.height) || size;
          ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
          var out = c.toDataURL('image/jpeg', 0.82);
          settled = true;
          try { URL.revokeObjectURL(url); } catch (e) { }
          if (!out || out.length < 200) { fallback('empty'); return; }
          resolve(out);
        } catch (e) {
          fallback('draw');
        }
      };
      img.onerror = function () {
        if (settled) return;
        if (typeof createImageBitmap === 'function') {
          createImageBitmap(file).then(function (bmp) {
            if (settled) { try { bmp.close(); } catch (e) { } return; }
            try {
              var c = document.createElement('canvas');
              c.width = size; c.height = size;
              var side = Math.min(bmp.width, bmp.height) || size;
              c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
              var out = c.toDataURL('image/jpeg', 0.82);
              settled = true;
              try { URL.revokeObjectURL(url); } catch (e) { }
              try { bmp.close(); } catch (e) { }
              if (out && out.length > 200) { resolve(out); return; }
              fallback('empty');
            } catch (e) { fallback('draw'); }
          }).catch(function () { fallback('decode'); });
          return;
        }
        fallback('decode');
      };
      setTimeout(function () { if (!settled) fallback('slow'); }, 6000);
      img.src = url;
    });
  }

  async function saveProfileEdit() {
    if (!me) return;
    var name = ($('#edit-name').value || '').trim().slice(0, 24);
    if (!name) { toast('اكتب اسمك الأول'); $('#edit-name').focus(); return; }
    var btn = $('#edit-save');
    btn.disabled = true;
    var bioEl = $('#edit-bio');
    var detEl = $('#edit-details');
    var lnkEl = $('#edit-link');
    var phoneEl = $('#edit-phone');
    var extra = {
      bio: bioEl ? bioEl.value.trim().slice(0, 140) : '',
      details: detEl ? detEl.value.trim().slice(0, 40) : '',
      link: lnkEl ? lnkEl.value.trim().slice(0, 120) : ''
    };
    if (phoneEl && phoneEl.value.trim()) {
      var h = await phoneHash(phoneEl.value.trim());
      if (!h) { toast('الرقم ده مش مفهوم — اكتبه بالمقدمة الدولية'); btn.disabled = false; return; }
      extra.phoneHash = h;
    }
    var saved = await saveMyProfile(name, editPhoto || '', extra);
    btn.disabled = false;
    closeEditSheet();
    renderProfileId();
    refreshAuthors();
    feedOwner = null;   // the feed is stale now: rebuild it next time it is opened
    if (sheetComments) {
      sheetComments = sheetComments.map(function (c) {
        if (c.uid && me && c.uid === me.uid) {
          return { name: myName() || c.name, photo: myPhoto() || '', text: c.text, uid: c.uid };
        }
        return c;
      });
      if (sheetItem && !$('#sheet').hidden) renderComments();
    }
    if (currentView === 'profile') renderProfile();
    toast(saved ? 'الاسم والصورة اتحدّثوا' : 'اتحفظ على جهازك — هيظهر هنا على طول');
  }

  var myReposts = [];

  function setStat(id, n) {
    var el = $('#' + id);
    if (el) el.textContent = fmt(n || 0);
  }

  async function loadProfileCounts() {
    if (!isOwnProfile()) return;
    if (!me || !fb || !fb.ready) {
      setStat('stat-likes', 0); setStat('stat-reposts', 0); setStat('stat-followers', 0);
      return;
    }
    try {
      if (fb.receivedCounts) {
        var c = await fb.receivedCounts(me.uid);
        if (!isOwnProfile()) return;
        setStat('stat-likes', c.likes);
        setStat('stat-reposts', c.reposts);
      }
      if (fb.countFollowers) {
        var n = await fb.countFollowers(me.uid);
        if (isOwnProfile()) setStat('stat-followers', n);
      }
    } catch (e) { /* rules or offline */ }
  }

  function repostKey() {
    return myReposts.length + ':' + myReposts.map(function (i) { return i.id; }).join(',');
  }

  async function loadMyReposts() {
    if (!me || !fb || !fb.ready || !fb.listReposts) { myReposts = []; return; }
    try {
      var rows = await fb.listReposts(me.uid);
      myReposts = rows.filter(function (r) { return r && r.src; }).map(function (r) {
        return {
          id: 'rp-' + r.videoId,
          type: 'file',
          src: r.src,
          poster: r.poster || '',
          title: r.title || 'بدون عنوان',
          channel: r.authorName || 'مستخدم',
          displayName: r.authorName || '',
          avatar: initial(r.authorName || ''),
          authorId: r.authorId || '',
          category: r.category || 'religion',
          origin: 'remote',
          tags: [],
          comments: []
        };
      });
    } catch (e) { myReposts = []; }
  }

  var profileOwner = '';      // '' means his own profile
  var ownerProfile = null;    // the other person's users document
  var ownerReposts = [];

  // Who the profile page is about. One decision, made here and nowhere else: the page is
  // yours unless it is carrying someone else's uid, and it is only theirs when that uid
  // differs from the account signed in on this device.
  function isOwnProfile() {
    if (!profileOwner) return true;                 // '' is this device's own page, signed in or guest
    return !!me && profileOwner === me.uid;         // the one comparison: viewed uid vs signed-in uid
  }

  function viewingOther() {
    return !isOwnProfile();
  }

  // The only place that decides which profile buttons exist. Edit belongs to your own
  // page, follow belongs to someone else's, and the two can never both be on.
  function renderProfileActions() {
    var own = isOwnProfile();
    var edit = $('#profile-edit');
    var share = $('#profile-share');
    var followBtn = $('#profile-follow');
    if (edit) edit.hidden = !(own && !!me);
    if (share) share.hidden = !(own && !!me);
    // the pencil on the photo is an edit affordance too, so it belongs to your own page only
    var view = $('#view-profile');
    if (view) view.classList.toggle('is-visitor', !own);
    var avaBtn = $('#profile-avatar-btn');
    if (avaBtn) {
      var who = own ? '' : (personOf(profileOwner).name || '');
      avaBtn.setAttribute('aria-label', own ? 'غيّر صورتك' : ('حساب ' + who));
    }
    if (!followBtn) return;
    var blkOwn = $('#profile-block');
    if (blkOwn) blkOwn.hidden = own;
    if (own) {
      followBtn.hidden = true;
      followBtn.dataset.channel = '';
      followBtn.classList.remove('is-on');
      followBtn.textContent = T('متابعة');
      return;
    }
    var blk = $('#profile-block');
    if (blk) {
      var blocked = isBlocked(profileOwner);
      blk.hidden = !profileOwner;
      blk.textContent = T(blocked ? 'إلغاء الحظر' : 'حظر');
      blk.classList.toggle('is-on', blocked);
      blk.dataset.uid = profileOwner || '';
    }
    var ch = channelOfUid(profileOwner);
    var on = isFollowing({ uid: profileOwner, name: ch });
    followBtn.hidden = false;
    followBtn.dataset.channel = ch || '';
    followBtn.dataset.uid = profileOwner || '';
    followBtn.classList.toggle('is-on', on);
    followBtn.textContent = T(on ? 'إلغاء المتابعة' : 'متابعة');
  }

  /* ------------------------------------------------------------------ blocks */

  // who this account has blocked. kept on the device as well, so their videos stay
  // hidden even before the server answers
  function blockedMap() {
    if (!store.data.blocked) store.data.blocked = {};
    return store.data.blocked;
  }

  function isBlocked(uid) {
    return !!(uid && blockedMap()[uid]);
  }

  function refreshAfterBlock() {
    renderFeed();
    if (currentView === 'profile') renderProfile();
    if (currentView === 'search') renderSearch();
    if (currentView === 'notifications') renderNotifications();
    if (sheetItem) renderComments();
  }

  async function loadBlocks() {
    if (!me) { store.data.blocked = {}; store.save(); return; }
    if (!fb || !fb.ready || !fb.listBlocks) return;
    try {
      var uids = await fb.listBlocks(me.uid) || [];
      var merged = {};
      uids.forEach(function (u) { if (u) merged[u] = true; });
      // anything blocked on this device while offline stays blocked
      Object.keys(blockedMap()).forEach(function (u) { merged[u] = true; });
      store.data.blocked = merged;
      store.save();
      refreshAfterBlock();
    } catch (e) { /* offline: the device copy decides */ }
  }

  async function toggleBlock(uid, handle) {
    if (!me) { promptSignIn('عشان تحظر حد، سجّل دخولك الأول'); return; }
    if (!uid || uid === me.uid) return;
    var on = !isBlocked(uid);
    var who = handle ? '@' + handle : 'الحساب';
    var m = blockedMap();
    if (on) m[uid] = true; else delete m[uid];
    store.save();
    toast(on ? ('حظرت ' + who + ' — مش هتشوف فيديوهاته ولا تعليقاته') : ('شيلت الحظر عن ' + who));
    refreshAfterBlock();
    if (fb && fb.ready && fb.setBlock) {
      try { await fb.setBlock(me.uid, uid, on); }
      catch (e) { toast(msgFailLine(on ? 'الحظر' : 'إلغاء الحظر', msgFail('block', e))); }
    }
  }

  // text set by script goes through the same lookup the page text does
  function T(s) {
    try {
      if (window.Yanfa3Lang === 'en' && window.Yanfa3I18n && window.Yanfa3I18n.tr) {
        return window.Yanfa3I18n.tr(s);
      }
    } catch (e) { /* no language layer */ }
    return s;
  }

  // every way into your own page goes through here, so a person you looked at before
  // can never be left behind as the profile being shown
  function openOwnProfile() {
    profileOwner = '';
    ownerProfile = null;
    ownerReposts = [];
    showView('profile');
  }

  /* ---------------------------------------------------------------- adhan */

  var PRAYERS = [['Fajr', 'الفجر'], ['Dhuhr', 'الظهر'], ['Asr', 'العصر'], ['Maghrib', 'المغرب'], ['Isha', 'العشاء']];
  var adhanTimer = null;
  var soundId = '';        // the sound page is open on this one
  var uploadSound = null;  // null means the upload keeps its own audio
  var adhanAudio = null;
  var adhanNeedsTap = false;
  var ADHAN_AUDIO = {
    regular: 'assets/audio/adhan-regular.mp3',   // Nasser al-Qatami, public domain
    fajr: 'assets/audio/adhan-fajr.mp3'          // Mishary al-Afasy, Fajr with الصلاة خير من النوم
  };

  // on unless he turned it off: the row in settings is the one switch
  function adhanOn() {
    return !(store.data.adhan && store.data.adhan.on === false);
  }

  function dayKey(d) {
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }

  // the times come from Aladhan for wherever the phone is, and from Cairo when the
  // phone will not say. A day's answer is kept, so a prayer time survives being offline
  async function prayerTimes() {
    var key = dayKey(new Date());
    var cache = store.data.adhanTimes;
    if (cache && cache.key === key && cache.times) return cache;
    var coords = null;
    try {
      coords = await new Promise(function (resolve) {
        if (!navigator.geolocation) { resolve(null); return; }
        var settled = false;
        var timer = setTimeout(function () { if (!settled) { settled = true; resolve(null); } }, 6000);
        navigator.geolocation.getCurrentPosition(function (pos) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        }, function () {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(null);
        }, { timeout: 6000, maximumAge: 3600000 });
      });
    } catch (e) { coords = null; }
    var lat = coords ? coords.lat : 30.0444;      // Cairo
    var lon = coords ? coords.lon : 31.2357;
    var d = new Date();
    var stamp = ('0' + d.getDate()).slice(-2) + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + d.getFullYear();
    try {
      var res = await fetch('https://api.aladhan.com/v1/timings/' + stamp +
        '?latitude=' + lat + '&longitude=' + lon + '&method=5');   // 5 = Egyptian General Authority
      var data = await res.json();
      var timings = data && data.data && data.data.timings;
      if (!timings) throw new Error('no-timings');
      var times = {};
      PRAYERS.forEach(function (p) { times[p[0]] = String(timings[p[0]] || '').slice(0, 5); });
      var rec = { key: key, times: times, lat: lat, lon: lon, at: Date.now() };
      store.data.adhanTimes = rec;
      store.save();
      return rec;
    } catch (e) {
      return (cache && cache.times) ? cache : null;
    }
  }

  function nextPrayer(rec) {
    if (!rec || !rec.times) return null;
    var now = new Date();
    for (var i = 0; i < PRAYERS.length; i++) {
      var hm = rec.times[PRAYERS[i][0]];
      if (!hm) continue;
      var bits = hm.split(':');
      var when = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(bits[0]), Number(bits[1]), 0, 0);
      if (when.getTime() > now.getTime() + 1000) return { name: PRAYERS[i][1], at: when };
    }
    return null;
  }

  function scheduleAdhan() {
    if (adhanTimer) { clearTimeout(adhanTimer); adhanTimer = null; }
    if (!adhanOn()) return;
    prayerTimes().then(function (rec) {
      var next = nextPrayer(rec);
      if (!next) return;
      var ms = next.at.getTime() - Date.now();
      if (ms <= 0 || ms > 6 * 3600000) return;   // longer than six hours: a reload will reschedule
      adhanTimer = setTimeout(function () {
        showAdhan(next.name);
        adhanFromUrl();
        scheduleAdhan();
      }, ms);
    }).catch(function () { });
  }

  function adhanSource(name) {
    var fajr = name === 'الفجر';
    return fajr
      ? (window.YANFA3_ADHAN_FAJR || ADHAN_AUDIO.fajr)
      : (window.YANFA3_ADHAN || ADHAN_AUDIO.regular);
  }

  // browsers refuse sound until the page has been touched: when that happens the
  // screen stays up and the first tap on it starts the recording
  function playAdhanAudio(name) {
    try {
      if (adhanAudio) { adhanAudio.pause(); adhanAudio = null; }
      adhanAudio = new Audio(adhanSource(name));
      adhanAudio.preload = 'auto';
      var p = adhanAudio.play();
      if (p && p.catch) {
        p.catch(function () { adhanNeedsTap = true; });
      }
    } catch (e) { adhanNeedsTap = true; }
  }

  function showAdhan(name) {
    var box = $('#adhan');
    if (!box) return;
    var who = $('#adhan-prayer');
    if (who) who.textContent = 'صلاة ' + name;
    var now = new Date();
    var at = $('#adhan-time');
    if (at) at.textContent = ('0' + now.getHours()).slice(-2) + ':' + ('0' + now.getMinutes()).slice(-2);
    box.hidden = false;
    try { if (window.Yanfa3I18n && window.Yanfa3I18n.apply) window.Yanfa3I18n.apply(); } catch (e) { }
    var vid = $('#adhan-video');
    if (vid) { try { vid.currentTime = 0; var vp = vid.play(); if (vp && vp.catch) vp.catch(function () { }); } catch (e) { } }
    adhanNeedsTap = false;
    playAdhanAudio(name);
  }

  // the Android build keeps its own alarms, so the switch has to reach it: an intent,
  // not a page read. Only a real change sends one.
  function tellAppAdhan(on) {
    try {
      var frame = document.createElement('iframe');
      frame.style.cssText = 'display:none;width:0;height:0;border:0';
      frame.src = 'yanfa3://adhan?adhan=' + (on ? 'on' : 'off');
      document.body.appendChild(frame);
      setTimeout(function () { try { frame.remove(); } catch (e) { } }, 1500);
    } catch (e) { }
  }

  // a launch URL carrying ?adhan=on|off sets the switch, and does not bounce back
  function adhanFromUrl() {
    try {
      var m = /[?&]adhan=(on|off)\b/.exec(location.search || '');
      if (!m) return;
      var want = m[1] === 'on';
      if (!store.data.adhan) store.data.adhan = {};
      if (adhanOn() !== want) {
        store.data.adhan.on = want;
        store.save();
        renderSettings();
      }
    } catch (e) { }
  }

  function hideAdhan() {
    var box = $('#adhan');
    if (box) box.hidden = true;
    var vid = $('#adhan-video');
    if (vid) { try { vid.pause(); } catch (e) { } }
    adhanNeedsTap = false;
    try { if (adhanAudio) { adhanAudio.pause(); adhanAudio.currentTime = 0; adhanAudio = null; } } catch (e) { }
  }

  /* ------------------------------------------------------------------ push token from the app */

  // the Android shell opens this page with ?fcm_token=<token> once it has one, which may
  // only happen from the second launch. the token belongs to whoever is signed in here, so
  // it is claimed after auth resolves, then wiped from the address bar so it never rides
  // along into a shared link
  var urlPushToken = '';
  try {
    urlPushToken = new URLSearchParams(location.search || '').get('fcm_token') || '';
  } catch (e) { urlPushToken = ''; }

  function dropUrlPushToken() {
    try {
      var u = new URL(location.href);
      u.searchParams.delete('fcm_token');
      history.replaceState(null, '', u.pathname + (u.search || '') + (u.hash || ''));
    } catch (e) { /* no history API: the parameter stays, nothing else breaks */ }
  }

  async function claimUrlPushToken() {
    if (!urlPushToken) return;
    var token = urlPushToken;
    urlPushToken = '';
    try {
      if (fb && fb.ready && fb.registerPushToken) await fb.registerPushToken(token, 'android');
    } catch (e) { /* the app hands it over again on the next launch */ }
    dropUrlPushToken();
  }

  async function openProfileOf(uid) {
    if (!uid) return;
    if (me && uid === me.uid) { openOwnProfile(); return; }
    profileOwner = uid;
    ownerProfile = null;
    ownerReposts = [];
    profileTab = 'uploads';
    showView('profile');
    renderProfile();
    try { ownerProfile = await fb.getProfile(uid); } catch (e) { ownerProfile = null; }
    try { ownerReposts = await fb.listReposts(uid); } catch (e) { ownerReposts = []; }
    if (profileOwner === uid) renderProfile();
  }

  function renderVisitorId() {
    var p = personOf(profileOwner);
    var nm = $('#profile-name');
    if (nm) { nm.textContent = p.name; nm.setAttribute('dir', 'auto'); addVerify(nm, profileOwner); }
    var hd = $('#profile-handle');
    if (hd) { hd.textContent = p.handle ? '@' + p.handle : ''; hd.hidden = !p.handle; }
    var av = $('#profile-avatar');
    if (av) { av.className = 'avatar avatar--xl'; fillAvatar(av, p.photo, p.name); }
    var bio = $('#profile-bio');
    var bioText = String((ownerProfile && ownerProfile.bio) || '').trim();
    if (bio) { bio.textContent = bioText; bio.hidden = !bioText; }
    var det = $('#profile-details');
    var detText = String((ownerProfile && ownerProfile.details) || '').trim();
    if (det) { det.textContent = detText; det.hidden = !detText; }
    var lnk = $('#profile-link');
    var raw = String((ownerProfile && ownerProfile.link) || '').trim();
    var href = raw && !/^https?:\/\//i.test(raw) ? 'https://' + raw : raw;
    if (lnk) { lnk.textContent = raw.replace(/^https?:\/\//i, ''); lnk.href = href || '#'; lnk.hidden = !raw; }

    renderProfileActions();
  }

  function channelOfUid(uid) {
    if (!uid) return '';
    var hit = allItems().filter(function (i) { return i.authorId === uid; })[0];
    if (hit) return hit.channel;
    var p = personOf(uid);
    return p.handle || '';
  }

  function renderProfile() {
    if (viewingOther()) {
      renderVisitorProfile();
      return;
    }
    profileOwner = '';
    renderProfileActions();
    var accOwn = $('#account');
    if (accOwn) accOwn.hidden = true;
    renderApkCard();
    var fol = $('#stat-following');
    if (fol) fol.textContent = store.count('follows');
    if (me && fb && fb.ready && fb.countFollowing) {
      fb.countFollowing(me.uid).then(function (n) {
        if (isOwnProfile()) setStat('stat-following', n);
      }).catch(function () { });
    }
    setStat('stat-likes', 0);
    setStat('stat-followers', 0);
    renderProfileId();
    loadProfileCounts();

    $$('#profile-tabs .seg').forEach(function (b) {
      b.hidden = false;
      b.classList.toggle('is-active', b.dataset.tab === profileTab);
    });

    var items;
    if (profileTab === 'likes') {
      items = allItems().filter(function (i) { return store.has('likes', i.id); });
    } else if (profileTab === 'saves') {
      items = allItems().filter(function (i) { return store.has('saves', i.id); });
    } else if (profileTab === 'reposts') {
      items = myReposts.slice();
      // redraw only when the list actually changed: redrawing every time made this tab
      // re-fetch and re-render for ever, and the whole app froze on it
      var before = repostKey();
      loadMyReposts().then(function () {
        if (repostKey() !== before && profileTab === 'reposts' && currentView === 'profile') renderProfile();
      });
    } else {
      items = uploadItems.concat(me ? remoteItems.filter(function (i) { return i.authorId === me.uid; }) : []);
    }

    var grid = $('#profile-grid');
    var empty = $('#profile-empty');
    grid.innerHTML = '';

    if (!items.length) {
      grid.hidden = true;
      empty.hidden = false;
      if (profileTab === 'saves') {
        $('#empty-title').textContent = 'مفيش محفوظات لسه';
        $('#empty-text').textContent = 'دوس على أيقونة الحفظ في أي فيديو، وهتلاقيه هنا.';
        $('#empty-cta').textContent = 'روح للفيد';
      } else if (profileTab === 'likes') {
        $('#empty-title').textContent = 'مفيش إعجابات لسه';
        $('#empty-text').textContent = 'الفيديوهات اللي بتعجبك بتتجمع هنا.';
        $('#empty-cta').textContent = 'روح للفيد';
      } else if (profileTab === 'reposts') {
        $('#empty-title').textContent = 'مفيش ريبوستات لسه';
        $('#empty-text').textContent = 'لما تعمل ريبوست لفيديو، هيتجمع هنا على حسابك.';
        $('#empty-cta').textContent = 'روح للفيد';
      } else {
        $('#empty-title').textContent = 'مفيش فيديوهات رفعتها لسه';
        $('#empty-text').textContent = 'ارفع فيديو من جهازك وبيظهر هنا وفي الفيد.';
        $('#empty-cta').textContent = 'ارفع فيديو';
      }
      return;
    }

    grid.hidden = false;
    empty.hidden = true;

    items.forEach(function (item) { grid.appendChild(profileTile(item)); });
  }

  function openItem(id) {
    activeCat = 'all';
    renderCats();
    showView('feed');
    renderFeed(id);
  }

  /* ---------------------------------------------------------------- channel */

  var channelName = null;

  function channelUid(name) {
    var hit = allItems().filter(function (i) { return i.channel === name && i.authorId; })[0];
    return hit ? hit.authorId : '';
  }

  // one truth for "do I follow this account": keyed by uid, with the channel name kept
  // alongside so the متابعين feed still works from the local copy when offline
  function followUids() {
    if (!store.data.followUids) store.data.followUids = {};
    return store.data.followUids;
  }

  function isFollowing(o) {
    var x = o || {};
    if (x.uid && followUids()[x.uid]) return true;
    if (x.name && store.data.follows[x.name]) return true;
    return false;
  }

  function setFollowLocal(uid, name, on) {
    var uids = followUids();
    if (uid) { if (on) uids[uid] = true; else delete uids[uid]; }
    if (name) { if (on) store.data.follows[name] = true; else delete store.data.follows[name]; }
    store.save();
  }

  async function toggleFollow(name, uid) {
    if (!me) { promptSignIn('عشان تتابع حد، سجّل دخولك الأول'); return false; }
    // the profile you are looking at is the person, even when they have no videos yet
    var target = uid || channelUid(name) ||
      (currentView === 'profile' && profileOwner && name === channelOfUid(profileOwner) ? profileOwner : '');
    if (target && target === me.uid) { toast('مش هتقدر تتابع نفسك'); return false; }
    var on = !isFollowing({ uid: target, name: name });
    if (fb && fb.ready && fb.getFollowState && target) {
      // the server's own record for this account decides, so a stale local copy cannot
      // make the button say one thing and the write do another
      try {
        var serverOn = await fb.getFollowState(me.uid, target);
        if (serverOn !== on) { setFollowLocal(target, name, serverOn); on = !serverOn; }
      } catch (e) { /* offline: the local copy decides */ }
    }
    setFollowLocal(target, name, on);
    syncFollowButtons(name);
    if (activeCat === 'following') renderFeed();
    if (fb && fb.ready && fb.setFollow && target) {
      try { await fb.setFollow(me.uid, target, on); }
      catch (e) {
        setFollowLocal(target, name, !on);
        syncFollowButtons(name);
        try { console.warn('[yanfa3] follow write failed', e && (e.code || e.message)); } catch (x) { }
        toast('المتابعة مش راضية تتسجّل — ' + ((e && (e.code || e.message)) || 'جرب تاني'));
        return !on;
      }
      if (on && target && fb.notifyUser) {
        fb.notifyUser(target, 'ينفع', (myName() || 'حد') + ' بدأ يتابعك', location.origin + '/yanfa3/')
          .catch(function () { });
      }
    }
    // say the person's name, not a placeholder: a person with no videos has no channel
    // name on the follow button, and "بقيت متابع مستخدم" reads like a bug
    var shownName = (name && name !== 'مستخدم') ? name : '';
    if (!shownName && target) {
      var pc = profileCache[target];
      if (pc && pc.name) shownName = pc.name;
      else { try { var pp = personOf(target); if (pp && pp.name) shownName = pp.name; } catch (e) { } }
    }
    toast(on ? 'بقيت متابع ' + (shownName || 'مستخدم') : 'شيلت المتابعة');
    if (currentView === 'profile') loadProfileCounts();
    return on;
  }

  // the signed-in account's follows, read back from its own follow documents
  async function hydrateFollows() {
    if (!me || !fb || !fb.ready || !fb.listFollowing) return;
    var uid = me.uid;
    var rows = [];
    try { rows = await fb.listFollowing(uid) || []; } catch (e) { return; }
    if (!me || me.uid !== uid) return;   // the account changed while this was in flight
    var names = {};
    allItems().forEach(function (i) {
      if (!i.authorId) return;
      names[i.authorId] = names[i.authorId] || [];
      if (i.channel) names[i.authorId].push(i.channel);
    });
    store.data.follows = {};
    var uids = {};
    rows.forEach(function (f) {
      if (!f) return;
      uids[f] = true;
      (names[f] || []).forEach(function (n) { store.data.follows[n] = true; });
    });
    store.data.followUids = uids;
    store.save();
    if (currentView === 'feed') renderFeed();
    else if (currentView === 'profile') renderProfileActions();
    else if (currentView === 'channel') renderChannel();
  }

  function syncFollowButtons(name) {
    var on = isFollowing({ name: name, uid: channelUid(name) });
    var btn = $('#chan-follow');
    if (btn && channelName === name) {
      btn.classList.toggle('is-on', on);
      btn.textContent = on ? 'متابَع' : 'متابعة';
    }
  }

  function openChannel(name) {
    channelName = name;
    renderChannel();
    showView('channel');
  }

  function renderChannel() {
    var ch = channels().filter(function (c) { return c.name === channelName; })[0];
    var grid = $('#chan-grid');
    grid.innerHTML = '';
    if (!ch) return;

    fillAvatar($('#chan-avatar'), ch.photo, ch.display || ch.name);
    $('#chan-name').textContent = ch.display || ch.name;
    $('#chan-meta').textContent = ch.items.length + ' فيديو' + (isFollowing({ name: ch.name, uid: channelUid(ch.name) }) ? ' · متابَع' : '');
    var btn = $('#chan-follow');
    btn.classList.toggle('is-on', isFollowing({ name: ch.name, uid: channelUid(ch.name) }));
    btn.textContent = isFollowing({ name: ch.name, uid: channelUid(ch.name) }) ? 'متابَع' : 'متابعة';

    ch.items.forEach(function (item) {
      var tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'tile';
      tile.dataset.id = item.id;
      tile.innerHTML = '<img alt="" loading="lazy">' +
        '<span class="tile__badge"></span>' +
        '<span class="tile__play"><svg class="icon"><use href="#i-play"></use></svg></span>' +
        '<span class="tile__shade"></span>';
      tile.querySelector('img').src = item.poster || 'assets/icon-192.png';
      tile.querySelector('.tile__badge').textContent = catLabel(item.category);
      tile.querySelector('.tile__shade').textContent = item.title;
      grid.appendChild(tile);
    });
  }

  /* ------------------------------------------------------------ share card */

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = function () { resolve(img); };
      img.onerror = reject;
      img.src = src;
    });
  }

  function drawCover(ctx, img, w, h) {
    var r = Math.max(w / img.width, h / img.height);
    var dw = img.width * r;
    var dh = img.height * r;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }

  function drawStar(ctx, cx, cy, r, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, r * 0.10);
    ctx.lineJoin = 'round';
    for (var k = 0; k < 2; k++) {
      ctx.beginPath();
      for (var i = 0; i < 4; i++) {
        var a = Math.PI / 2 * i + (k ? Math.PI / 4 : 0);
        var x = cx + r * Math.cos(a);
        var y = cy + r * Math.sin(a);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  function wrapLines(ctx, text, maxWidth, maxLines) {
    var words = String(text).split(' ');
    var lines = [];
    var cur = '';
    for (var i = 0; i < words.length; i++) {
      var trial = cur ? cur + ' ' + words[i] : words[i];
      if (ctx.measureText(trial).width <= maxWidth || !cur) cur = trial;
      else { lines.push(cur); cur = words[i]; }
      if (lines.length === maxLines) break;
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    return lines;
  }

  async function buildShareCard(item) {
    var W = 1080, H = 1920;
    var c = document.createElement('canvas');
    c.width = W; c.height = H;
    var ctx = c.getContext('2d');

    ctx.fillStyle = '#0a0d11';
    ctx.fillRect(0, 0, W, H);

    if (item.poster) {
      try {
        var img = await loadImage(item.poster);
        drawCover(ctx, img, W, H);
      } catch (e) { /* keep the ink background */ }
    }

    // legibility: a light top wash for the mark, a deeper bottom for the text
    var top = ctx.createLinearGradient(0, 0, 0, 320);
    top.addColorStop(0, 'rgba(10,13,17,0.72)');
    top.addColorStop(1, 'rgba(10,13,17,0)');
    ctx.fillStyle = top;
    ctx.fillRect(0, 0, W, 320);

    var g = ctx.createLinearGradient(0, H * 0.46, 0, H);
    g.addColorStop(0, 'rgba(10,13,17,0)');
    g.addColorStop(0.30, 'rgba(10,13,17,0.55)');
    g.addColorStop(0.58, 'rgba(10,13,17,0.88)');
    g.addColorStop(1, 'rgba(10,13,17,0.98)');
    ctx.fillStyle = g;
    ctx.fillRect(0, H * 0.46, W, H * 0.54);

    try {
      await document.fonts.load('800 48px "Noto Kufi Arabic"');
      await document.fonts.load('700 68px Cairo');
      await document.fonts.load('600 36px Cairo');
    } catch (e) { }

    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    drawStar(ctx, W - 96, 104, 36, '#d9b25f');
    ctx.fillStyle = '#f5f1e8';
    ctx.font = '800 48px "Noto Kufi Arabic"';
    ctx.fillText('ينفع', W - 156, 108);

    var pad = 84;
    var maxW = W - pad * 2;

    // category, then the title, then the channel, stacked from the bottom
    var catY = H - 250;
    var titleFont = 68;
    ctx.font = '700 ' + titleFont + 'px Cairo';
    var lines = wrapLines(ctx, item.title, maxW, 3);
    var lh = Math.round(titleFont * 1.42);
    var blockH = lines.length * lh;
    var titleTop = catY - 46 - blockH;

    ctx.font = '600 36px Cairo';
    ctx.fillStyle = '#d9b25f';
    ctx.fillText('#' + catLabel(item.category), W - pad, catY);

    ctx.font = '700 ' + titleFont + 'px Cairo';
    ctx.fillStyle = '#f5f1e8';
    lines.forEach(function (line, i) {
      ctx.fillText(line, W - pad, titleTop + lh * i + lh / 2);
    });

    ctx.font = '600 34px Cairo';
    ctx.fillStyle = 'rgba(245,241,232,0.66)';
    ctx.direction = 'ltr';
    ctx.fillText('@' + item.channel, W - pad, catY + 58);
    ctx.direction = 'rtl';

    ctx.font = '600 30px Cairo';
    ctx.fillStyle = 'rgba(245,241,232,0.40)';
    ctx.fillText('محتوى ينفعك', W - pad, H - 86);

    drawStar(ctx, pad + 22, H - 86, 20, 'rgba(217,178,95,0.55)');

    return new Promise(function (resolve) {
      c.toBlob(function (blob) { resolve(blob); }, 'image/jpeg', 0.92);
    });
  }

  function showSharePreview(url, item, link) {
    var wrap = document.createElement('div');
    wrap.className = 'sharecard';
    wrap.innerHTML = '<img alt="بطاقة المشاركة">' +
      '<div class="sharecard__actions">' +
      '<a class="btn btn--primary" download="yanfa3-' + item.id + '.jpg">احفظ الصورة</a>' +
      '<button class="btn btn--ghost" type="button">انسخ اللينك</button>' +
      '</div>';
    wrap.querySelector('img').src = url;
    wrap.querySelector('a').href = url;
    wrap.querySelector('button').addEventListener('click', function () {
      copyLink(link);
      wrap.remove();
    });
    wrap.addEventListener('click', function (e) { if (e.target === wrap) wrap.remove(); });
    $('.app').appendChild(wrap);
  }

  function copyLink(link) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(function () { toast('اللينك اتنسخ'); },
        function () { toast(link); });
    } else {
      toast(link);
    }
  }

  /* ------------------------------------------------------------ publishing */

  // uploads go through our own proxy; the repo key lives on the server, never here
  var UP_URL = 'https://yanfa3-upload.elembe9945.workers.dev/upload';
  var UP_MAX = 95 * 1024 * 1024;

  function posterPayload(dataUrl) {
    var s = String(dataUrl || '');
    var i = s.indexOf(',');
    if (i < 0) return '';
    if (s.slice(0, i).indexOf('base64') < 0) return '';
    var b64 = s.slice(i + 1);
    return b64.length > 60000 ? '' : b64;   // the header cap is 60KB encoded
  }

  function upMessage(status, code) {
    if (!status) return 'مش قادر أوصل — اتأكد من النت وجرب تاني';
    if (status === 413) return 'الفيديو أكبر من ٩٥ ميجا';
    if (status === 415) return 'الملف ده مش فيديو';
    if (status === 411) return 'المتصفح مش بعت حجم الملف — جرب تاني';
    if (status === 400) return 'اكتب عنوان للفيديو واختار قسم';
    if (status === 403) return 'الرفع مش مسموح من المكان ده';
    if (status === 503) return 'الرفع مش شغال دلوقتي — جرب تاني بعد شوية';
    if (status === 502) return 'جيتهاب رفض الرفع — جرب تاني';
    if (code === 'too_large') return 'الفيديو أكبر من ٩٥ ميجا';
    if (code === 'not_a_video') return 'الملف ده مش فيديو';
    return 'الرفع فشل — جرب تاني';
  }

  function upUpload(file, meta, onProgress) {
    return new Promise(function (resolve, reject) {
      var url = UP_URL +
        '?title=' + encodeURIComponent(meta.title) +
        '&category=' + encodeURIComponent(meta.category);
      var xhr = new XMLHttpRequest();
      xhr.open('POST', url, true);
      xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');
      var pb = posterPayload(meta.poster);
      if (pb) xhr.setRequestHeader('X-Poster', pb);

      function fail(status, code) {
        var e = new Error(upMessage(status, code));
        e.status = status;
        e.code = code || '';
        reject(e);
      }

      xhr.upload.onprogress = function (e) {
        if (onProgress && e.lengthComputable && e.total) {
          onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
        }
      };
      xhr.onload = function () {
        var data = null;
        try { data = JSON.parse(xhr.responseText || '{}'); } catch (e) { }
        if (xhr.status === 200 && data && data.ok && data.url) {
          if (onProgress) onProgress(100);
          resolve(data);
          return;
        }
        fail(xhr.status, data && data.error);
      };
      xhr.onerror = function () { fail(0, ''); };
      xhr.ontimeout = function () { fail(0, ''); };
      xhr.send(file);
    });
  }

  /* ---------------------------------------------------------------- accounts */

  function initFB() {
    var started = false;
    function go() {
      // the fallback timer below must never start this twice: a second start re-runs the
      // auth callback and restarts whatever the person is in the middle of
      if (started) return;
      fb = window.FB || null;
      if (!fb || !fb.ready) { renderAccount(); return; }
      started = true;
      fb.onUser(function (u) {
        var was = me;
        // an anonymous session exists only so a view can be counted; it is not an account
        if (u && u.isAnonymous) { anonUid = u.uid || ''; return; }
        var prevUid = (was && was.uid) || '';
        var nextUid = (u && u.uid) || '';
        var switched = prevUid !== nextUid;   // a different account, or signed out
        me = u;
        if (switched) {
          // nothing of the last account carries over: its follows, likes, uploads and caches
          if (prevUid && fb && fb.deletePushTokens) {
            // and its notifications stop too: the token documents belong to that account
            fb.deletePushTokens(prevUid).catch(function () { });
          }
          loadAcctSlice(nextUid);
          resetAccountMemory();
        }
        if (u) { loadMyProfile(); loadBlocks(); } else { myProfile = null; store.data.blocked = {}; store.save(); }
        if (u && !u.isAnonymous) { claimUrlPushToken(); privacyBackfill(); profileMirrorBackfill(); }
        scheduleAdhan();
        // a different account sees different likes, comments and reposts
        social = {};
        sheetComments = null;
        renderAccount();
        messagesOnAuth(u);
        if (u) { loadNotifications(true); maybeOnboard(); loadReports(); } else { notifRows = []; renderNotifDot(); }
        if (switched) {
          hydrateUploads().then(function () {
            if (currentView === 'profile') renderProfile();
            else if (currentView === 'feed') renderFeed();
            else if (currentView === 'channel') renderChannel();
          });
          loadRemote().then(function () { hydrateFollows(); });
          loadStories();
          if (currentView === 'feed') renderFeed();
          else if (currentView === 'profile') renderProfile();
        }
      });
      loadRemote();
      loadStories();
    }
    if (window.FB) go();
    else window.addEventListener('fb-ready', go, { once: true });
    setTimeout(go, 6000);
  }

  async function loadRemote() {
    if (!fb || !fb.ready) return;
    try {
      var rows = await fb.listVideos(60);
      if (me && fb.listMyVideos) {
        // the feed only carries public videos; the owner's own ones are loaded
        // separately so a private video still shows on their profile
        try {
          var mineRows = await fb.listMyVideos(me.uid, 60);
          var seen = {};
          rows.forEach(function (r) { seen[r.id] = 1; });
          mineRows.forEach(function (r) { if (!seen[r.id]) { seen[r.id] = 1; rows.push(r); } });
        } catch (e2) { /* ignore */ }
      }
      remoteItems = rows
        .filter(function (r) { return r && r.src; })
        .map(function (r) {
          return {
            id: 'fb-' + r.id,
            docId: r.id,
            type: 'file',
            src: r.src,
            poster: r.poster || '',
            title: r.title || 'بدون عنوان',
            channel: r.authorName || 'مستخدم',
            displayName: r.authorName || '',
            avatar: initial(r.authorName || ''),
            authorPhoto: r.authorPhoto || '',
            category: r.category || 'religion',
            origin: 'remote',
            authorId: r.authorId || '',
            soundId: r.soundId || '',
            soundTitle: r.soundTitle || '',
            soundAuthorId: r.soundAuthorId || '',
            soundAuthorName: r.soundAuthorName || '',
            soundAuthorPhoto: r.soundAuthorPhoto || '',
            tags: [],
            comments: []
          };
        });
      if (fb && fb.ready && fb.getProfiles) {
        var uids = remoteItems.map(function (i) { return i.authorId; });
        var profs = {};
        try { profs = await fb.getProfiles(uids); } catch (e) { profs = {}; }
        Object.keys(profs).forEach(function (uid) {
          var p = profs[uid];
          profileCache[uid] = { name: p.name || '', photo: p.photo || '', verified: !!p.verified };
          cacheProfile(uid, profileCache[uid]);
        });
      }
      refreshAuthors();
      if (deepLinkId()) openDeepLink(0);
      else if (currentView === 'feed' && !activeCard) renderFeed();
      if (currentView === 'profile') renderProfile();
    } catch (e) { /* offline or rules */ }
  }

  async function loadMyProfile() {
    if (!me) { myProfile = null; return; }
    var uid = me.uid;
    var cached = profileBook()[uid];
    myProfile = cached ? { name: cached.name || '', photo: cached.photo || '', verified: !!cached.verified } : { name: meName(), photo: mePhoto() };
    profileCache[uid] = myProfile;

    if (fb && fb.ready && fb.getProfile) {
      var remote = null;
      try { remote = await fb.getProfile(uid); } catch (e) { remote = null; }
      if (remote) {
        // every field the rest of the app reads has to come through: dropping the owner
        // flag here is what hides the reports inbox from an account that owns the app
        myProfile = {
          name: remote.name || meName(),
          photo: remote.photo || '',
          verified: !!remote.verified,
          admin: remote.admin === true,
          username: remote.username || '',
          bio: remote.bio || '',
          details: remote.details || '',
          link: remote.link || ''
        };
        cacheProfile(uid, myProfile);
        profileCache[uid] = myProfile;
      } else if (!cached) {
        // first sign-in on this account: seed the record from the account itself
        try { await fb.saveProfile(uid, { name: myProfile.name, photo: myProfile.photo }); } catch (e) { /* rules or offline */ }
      }
    }
    renderProfileId();
    refreshAuthors();
    ensureVideoDocs();
    if (currentView === 'settings') renderSettings();
  }

  async function saveMyProfile(name, photo, extra) {
    if (!me) return false;
    var patch = { name: name, photo: photo };
    if (extra) {
      if (extra.bio !== undefined) patch.bio = extra.bio;
      if (extra.details !== undefined) patch.details = extra.details;
      if (extra.link !== undefined) patch.link = extra.link;
      if (extra.phoneHash) patch.phoneHash = extra.phoneHash;
    }
    if (patch.phoneHash) { patch.hasPhone = true; delete patch.phoneHash; }
    myProfile = Object.assign({}, myProfile || {}, patch);
    profileCache[me.uid] = myProfile;
    cacheProfile(me.uid, myProfile);
    var saved = false;
    if (fb && fb.ready && fb.saveProfile) {
      try { await fb.saveProfile(me.uid, patch); saved = true; } catch (e) { saved = false; }
    }
    return saved;
  }

  // videos read the uploader's current name and photo, falling back to the snapshot on the video
  // the public directory and the phone lookup are written from the private profile
  var mirrorPassDone = {};
  async function profileMirrorBackfill() {
    if (!me || !fb || !fb.ready || !fb.getProfile || !fb.mirrorProfile) return;
    if (mirrorPassDone[me.uid]) return;
    mirrorPassDone[me.uid] = true;
    try {
      var prof = await fb.getProfile(me.uid);
      if (prof) {
        await fb.mirrorProfile(me.uid, prof);
        if (prof.phoneHash && fb.stripProfilePhoneHash) await fb.stripProfilePhoneHash(me.uid);
      }
    } catch (e) { mirrorPassDone[me.uid] = false; }
  }

  var privacyPassDone = {};
  async function privacyBackfill() {
    if (!me || !fb || !fb.ready || !fb.listMyVideos || !fb.updateVideo) return;
    if (privacyPassDone[me.uid]) return;
    privacyPassDone[me.uid] = true;
    var rows = [];
    try { rows = await fb.listMyVideos(me.uid, 200); } catch (e) { return; }
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r || r.authorId !== me.uid) continue;
      if (r.privacy === 'public' || r.privacy === 'private') continue;
      try { await fb.updateVideo(r.id, { privacy: 'public' }); } catch (e) { privacyPassDone[me.uid] = false; }
    }
  }

  function refreshAuthors() {
    var touched = false;
    store.data.uploads.forEach(function (u) {
      var uid = u.uid || '';
      if (!uid) return;
      var p = profileCache[uid];
      if (!p) return;
      if (p.name && u.displayName !== p.name) { u.displayName = p.name; touched = true; }
      if ((p.photo || '') !== (u.authorPhoto || '')) { u.authorPhoto = p.photo || ''; touched = true; }
    });
    if (touched) {
      store.save();
      hydrateUploads().then(function () { if (currentView === 'feed') renderFeed(); }).catch(function () { });
    }
    remoteItems.forEach(function (i) {
      var p = i.authorId ? profileCache[i.authorId] : null;
      if (!p) return;
      if (p.name) i.displayName = p.name;
      i.authorPhoto = p.photo || '';
    });
    if (currentView === 'feed' && !document.querySelector('#sheet:not([hidden])')) renderFeed();
  }

  function renderAccount() {
    var box = $('#account');
    if (!box) return;
    box.innerHTML = '';
    // nothing of the account state belongs on the profile any more: no card, no note,
    // no sign-in or sign-out line. Signing in and out lives in settings.
    $$('.account__card--inline').forEach(function (n) { n.remove(); });
    var note = $('.profile__note');
    if (note) note.textContent = '';
    var top = $('.profile__top');
    if (top) top.style.display = '';
    renderProfileId();
  }

  /* ----------------------------------------------------------------- search */

  function norm(t) {
    return (t || '').toString().toLowerCase()
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/[^\p{L}\p{N} ]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function haystack(item) {
    var who = item.authorId ? personOf(item.authorId) : null;
    return norm([
      item.title, item.channel, item.displayName, (item.tags || []).join(' '),
      catLabel(item.category), who ? who.name : '', who ? who.handle : ''
    ].join(' '));
  }

  // every word has to be somewhere in the text, so a reordered or partial query still hits
  function matchesQuery(hay, q) {
    if (!q) return false;
    if (hay.indexOf(q) !== -1) return true;
    var toks = q.split(' ').filter(Boolean);
    if (toks.length < 2) return false;
    return toks.every(function (t) { return hay.indexOf(t) !== -1; });
  }

  function peopleIndex() {
    var out = {};
    var book = usersBook || {};
    Object.keys(book).forEach(function (uid) {
      var u = book[uid] || {};
      out[uid] = { uid: uid, name: u.name || '', username: u.username || u.usernameLower || '', photo: u.photo || '' };
    });
    allItems().forEach(function (i) {
      if (!i.authorId) return;
      var p = out[i.authorId];
      if (!p) out[i.authorId] = { uid: i.authorId, name: i.displayName || i.channel || '', username: i.channel || '', photo: i.authorPhoto || '' };
      else {
        if (!p.name && i.displayName) p.name = i.displayName;
        if (!p.username && i.channel) p.username = i.channel;
      }
    });
    if (me && !out[me.uid]) out[me.uid] = { uid: me.uid, name: myName(), username: meHandle() || myUsername || '', photo: myPhoto() };
    return Object.keys(out).map(function (k) { return out[k]; });
  }

  function personHaystack(p) {
    return norm([p.name, p.username, p.uid === (me ? me.uid : '') ? myUsername : ''].join(' '));
  }

  /* ------------------------------------------------------- hashtags */

  // a hashtag in a title or a comment is a way into everything carrying that tag
  // who is @someone: the same book the search uses, so a mention resolves to a profile
  function uidForHandle(handle) {
    var want = norm(handle);
    if (!want) return '';
    var people = peopleIndex();
    for (var i = 0; i < people.length; i++) {
      var p = people[i];
      if (norm(p.username) === want) return p.uid;
    }
    return '';
  }

  function linkifyHashtags(el, text) {
    var str = String(text || '');
    el.textContent = '';
    if (!str) return;
    var re = /([#@])([^\s#@]{1,40})/g;
    var last = 0;
    var m;
    while ((m = re.exec(str))) {
      if (m.index > last) el.appendChild(document.createTextNode(str.slice(last, m.index)));
      (function (kind, word) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = kind === '@' ? 'taglink taglink--mention' : 'taglink';
        b.textContent = kind + word;
        b.addEventListener('click', function (e) {
          e.stopPropagation();
          if (kind === '@') {
            var uid = uidForHandle(word);
            if (uid) openProfileOf(uid);
            else toast('مفيش حساب بالاسم ده');
          } else {
            openHashtag(word);
          }
        });
        el.appendChild(b);
      })(m[1], m[2]);
      last = m.index + m[0].length;
    }
    if (last < str.length) el.appendChild(document.createTextNode(str.slice(last)));
  }

  function openHashtag(tag) {
    var t = String(tag || '').replace(/^#/, '').trim();
    if (!t) return;
    showView('search');
    var input = $('#search-input');
    if (input) input.value = '#' + t;
    searchCat = 'all';
    renderSearch();
  }

  function renderSearch() {
    var input = $('#search-input');
    var q = norm(input.value);
    // the people results need the user book, which may still be arriving
    if (!usersLoaded && fb && fb.ready) {
      loadUsers().then(function () { if (currentView === 'search') renderSearch(); });
    }
    var box = $('#search-results');
    var empty = $('#search-empty');
    var hint = $('#search-hint');
    $('#search-clear').hidden = !input.value;

    box.innerHTML = '';

    var hits;
    var people = [];
    if (!q) {
      if (searchCat === 'all') {
        hint.hidden = false;
        empty.hidden = true;
        return;
      }
      hits = itemsFor(searchCat);
    } else {
      hits = allItems().filter(function (item) {
        if (searchCat !== 'all' && item.category !== searchCat) return false;
        return matchesQuery(haystack(item), q);
      });
      people = peopleIndex().filter(function (p) {
        if (isBlocked(p.uid)) return false;
        return matchesQuery(personHaystack(p), q);
      });
    }

    hint.hidden = true;

    if (people.length) {
      var phead = document.createElement('div');
      phead.className = 'res__head';
      phead.textContent = 'حسابات';
      box.appendChild(phead);
      people.slice(0, 8).forEach(function (p) {
        var row = document.createElement('button');
        row.type = 'button';
        row.className = 'res res--person';
        row.dataset.uid = p.uid;
        var av = document.createElement('span');
        av.className = 'res__thumb res__thumb--avatar';
        fillAvatar(av, p.photo, p.name || p.username || 'مستخدم');
        var body = document.createElement('div');
        body.className = 'res__body';
        var nm = document.createElement('span');
        nm.className = 'res__title';
        nm.setAttribute('dir', 'auto');
        nm.textContent = p.name || ('@' + p.username);
        addVerify(nm, p.uid);
        var meta = document.createElement('span');
        meta.className = 'res__meta';
        var handle = document.createElement('span');
        handle.setAttribute('dir', 'ltr');
        handle.textContent = p.username ? ('@' + p.username) : '';
        meta.appendChild(handle);
        body.appendChild(nm);
        body.appendChild(meta);
        row.appendChild(av);
        row.appendChild(body);
        box.appendChild(row);
      });
      if (hits.length) {
        var vhead = document.createElement('div');
        vhead.className = 'res__head';
        vhead.textContent = 'فيديوهات';
        box.appendChild(vhead);
      }
    }

    if (!hits.length && !people.length) {
      empty.hidden = false;
      $('#search-empty-text').textContent = 'مفيش حاجة فيها "' + input.value.trim() + '". جرّب كلمة تانية، أو شوف الأقسام من فوق.';
      return;
    }

    empty.hidden = true;

    hits.forEach(function (item) {
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'res';
      row.dataset.id = item.id;

      var img = document.createElement('img');
      img.className = 'res__thumb';
      img.loading = 'lazy';
      img.alt = '';
      img.src = item.poster || 'assets/icon-192.png';

      var body = document.createElement('div');
      body.className = 'res__body';
      var title = document.createElement('span');
      title.className = 'res__title';
      title.textContent = item.title;
      var meta = document.createElement('span');
      meta.className = 'res__meta';
      var cat = document.createElement('span');
      cat.className = 'res__cat';
      cat.textContent = catLabel(item.category);
      var dot = document.createElement('i');
      var chan = document.createElement('span');
      chan.setAttribute('dir', 'auto');
      chan.textContent = '@' + item.channel;
      meta.appendChild(cat);
      meta.appendChild(dot);
      meta.appendChild(chan);
      body.appendChild(title);
      body.appendChild(meta);

      row.appendChild(img);
      row.appendChild(body);
      box.appendChild(row);
    });
  }

  /* -------------------------------------------------------------- first run */

  function showIntro() {
    var el = $('#intro');
    el.hidden = false;
    el.classList.remove('is-out');
  }

  function closeIntro() {
    var el = $('#intro');
    el.classList.add('is-out');
    store.data.introSeen = true;
    store.save();
    setTimeout(function () { el.hidden = true; }, 360);
  }

  /* -------------------------------------------------------------- download */

  function isStandalone() {
    if (window.navigator.standalone === true) return true;
    if (!window.matchMedia) return false;
    return ['standalone', 'fullscreen', 'minimal-ui'].some(function (m) {
      return window.matchMedia('(display-mode: ' + m + ')').matches;
    });
  }

  // the download card is for people who do not have the app yet
  function renderApkCard() {
    // the download lives in settings only; the profile is the profile
    var card = $('#apk-card');
    if (card) card.hidden = true;
  }

  /* ----------------------------------------------------------------- views */

  var currentView = 'feed';

  // the shell height follows the real window, so the bar cannot end up below the fold
  function syncViewport() {
    var h = window.innerHeight || 0;
    if (h > 0) document.documentElement.style.setProperty('--app-h', Math.round(h) + 'px');
  }

  // coming back to the app: fix the height, put the bar back, drop anything left covering it
  function onResume() {
    syncViewport();
    var sheet = $('#sheet');
    if (sheet && !sheet.hidden) closeSheet();
    var edit = $('#edit-sheet');
    if (edit && !edit.hidden) closeEditSheet();
    var report = $('#report-sheet');
    if (report && !report.hidden) closeReport();
    var bar = $('#tabbar');
    if (bar) {
      bar.hidden = false;
      bar.style.transform = '';
      bar.style.removeProperty('display');
    }
    $$('#tabbar .tab').forEach(function (t) {
      t.classList.toggle('is-active', t.dataset.view === currentView);
    });
    if (currentView === 'feed' && activeCard && activeCard._video) {
      try { activeCard._video.pause(); } catch (e) { }
    }
  }

  var backNav = false;

  // the phone's own back button: whatever is on top closes first, then the screens step back
  window.addEventListener('popstate', function () {
    var open = $$('.scrim.is-on').filter(function (x) { return !x.hidden; })[0];
    if (open) {
      open.click();
      history.pushState({ view: currentView }, '', location.hash);
      return;
    }
    var h = String(location.hash || '').replace(/^#/, '');
    var parts = h.split('/');
    var name = parts[0] || 'feed';
    if (name === 'page' && parts[1]) {
      backNav = true;
      openPage(decodeURIComponent(parts[1]));
      backNav = false;
      return;
    }
    if (name === 'thread' && parts[1]) threadId = decodeURIComponent(parts[1]);
    if (name === 'page') name = 'settings';
    if (!name || name === currentView) return;
    backNav = true;
    showView(name);
    backNav = false;
  });

  function showView(name) {
    // leaving the feed stops the sound with it
    if (name !== 'feed') {
      $$('video').forEach(function (v) {
        // a story video and the recorder's own preview are not feed videos
        if (v.id === 'sv-video' || v.id === 'srec-preview') return;
        try { v.pause(); } catch (e) { }
        v.muted = true;
      });
      if (activeCard && activeCard._player) { try { activeCard._player.pauseVideo(); } catch (e) { } }
    }
    currentView = name;
    var introEl = $('#intro');
    if (name !== 'feed' && introEl && !introEl.hidden) closeIntro();
    $$('.view').forEach(function (v) {
      v.classList.toggle('is-active', v.id === 'view-' + name);
    });
    $$('#tabbar .tab').forEach(function (t) {
      t.classList.toggle('is-active', t.dataset.view === name);
    });
    var wantHash = (name === 'thread' && threadId) ? ('#thread/' + encodeURIComponent(threadId))
      : (name === 'page' && pageKey) ? ('#page/' + pageKey)
      : ('#' + name);
    if (location.hash !== wantHash) {
      // every screen is its own history entry, so the phone's back button steps back
      // through them; going back does not add a second entry
      if (backNav) history.replaceState(null, '', wantHash);
      else history.pushState({ view: name }, '', wantHash);
    }
    if (name === 'profile') renderProfile();
    if (name === 'settings') renderSettings();
    if (name === 'notifications') { renderNotifications(); markNotificationsSeen(); }
    if (name === 'reports') renderReports();
    if (name === 'cleanup') renderCleanup();
    if (name === 'upload') {
      var chIn = $('#up-channel');
      if (chIn && !chIn.value.trim() && me) chIn.value = meHandle();
    }
    if (name === 'search') {
      renderSearch();
      setTimeout(function () { var i = $('#search-input'); if (i) i.focus(); }, 260);
    }
    if (name === 'messages') renderMessages();
    if (name === 'thread') {
      paintThreadHead();
      renderThread();
      setTimeout(function () { var i = $('#msg-input'); if (i) i.focus(); }, 300);
    }
    if (name === 'feed') {
      var feedEl = $('#feed');
      if (feedOwner !== (me ? me.uid : '')) renderFeed();
      if (!activeCard && feedEl) {
        var first = feedEl.querySelector('.card');
        if (first) activate(first);
      }
    }
  }

  function route() {
    var parts = (location.hash || '#feed').replace('#', '').split('/');
    var h = parts[0];
    if (['feed', 'upload', 'profile', 'search', 'channel', 'sound', 'messages', 'thread', 'notifications', 'reports'].indexOf(h) === -1) h = 'feed';
    if (h === 'sound') {
      var sid = '';
      try { sid = decodeURIComponent(parts[1] || ''); } catch (e) { sid = parts[1] || ''; }
      if (sid) { soundId = sid; renderSound(); showView('sound'); return; }
    }
    if (h === 'thread') {
      var cid = '';
      try { cid = decodeURIComponent(parts[1] || ''); } catch (e) { cid = parts[1] || ''; }
      if (cid && me) { openThread(cid); return; }
      h = 'messages';
    }
    showView(h);
  }

  // a profile link opens the app with that handle already searched for
  function deepLinkHandle() {
    var q = new URLSearchParams(location.search || '');
    return (q.get('u') || '').trim();
  }

  // a handle in the link (?u=...) resolves to an account and opens that profile
  function uidForHandle(key) {
    var k = norm(String(key || '').replace(/^@/, ''));
    if (!k) return '';
    var book = usersBook || {};
    var uids = Object.keys(book);
    for (var i = 0; i < uids.length; i++) {
      var u = book[uids[i]] || {};
      var h = norm(u.usernameLower || u.username || '');
      if (h && h === k) return uids[i];
    }
    // the feed knows the channel names even before the user book arrives
    var items = allItems();
    for (var j = 0; j < items.length; j++) {
      if (items[j].authorId && norm(items[j].channel) === k) return items[j].authorId;
    }
    return '';
  }

  async function openDeepLinkProfile() {
    var h = deepLinkHandle();
    if (!h) return false;
    var uid = uidForHandle(h);
    if (!uid) {
      try { await loadUsers(true); } catch (e) { }
      uid = uidForHandle(h);
    }
    if (uid) { openProfileOf(uid); return true; }
    // an unknown handle falls back to search, with the term filled in
    showView('search');
    var input = $('#search-input');
    if (input) {
      input.value = h;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    }
    return true;
  }

  function deepLinkId() {
    var q = new URLSearchParams(location.search || '');
    var v = q.get('v') || q.get('video') || '';
    if (v) return v;
    var m = /(?:^|[?&#])v=([^&#]+)/.exec(location.search + location.hash);
    return m ? decodeURIComponent(m[1]) : '';
  }

  // open the shared video, whoever the visitor is; keep trying while the feed and the
  // shared videos are still arriving, then fall back to the feed rather than a blank screen
  function openDeepLink(tries) {
    var id = deepLinkId();
    if (!id) return false;
    var hit = allItems().filter(function (i) {
      return i.id === id || i.docId === id || ('fb-' + i.docId) === id;
    })[0];
    if (hit) {
      activeCat = 'all';
      renderCats();
      showView('feed');
      renderFeed(hit.id);
      return true;
    }
    if ((tries || 0) < 10) {
      setTimeout(function () { openDeepLink((tries || 0) + 1); }, 700);
    }
    return false;
  }

  /* --------------------------------------------------------------- messages */

  var usersBook = null;        // uid -> { uid, name, photo, username }
  var usersLoaded = false;
  var conversations = [];      // live rows from the conversations listener
  var convReady = false;
  var convError = '';
  var convUnsub = null;
  var threadId = '';
  var threadConv = null;
  var threadRows = null;       // messages from the server, oldest first
  var threadPending = [];      // what this device just sent, before it lands
  var threadUnsub = null;
  var threadError = '';
  var reportTarget = null;
  var reportReason = '';
  var usernameTried = {};
  var myUsername = '';

  // the one call site for the word filter; the list lives in profanity.global.js
  function maskText(t) {
    var f = window.Yanfa3Filter;
    if (f && f.mask) { try { return f.mask(t); } catch (e) { return t || ''; } }
    return t || '';
  }

  function filterHas(t) {
    var f = window.Yanfa3Filter;
    if (f && f.has) { try { return f.has(t); } catch (e) { return false; } }
    return false;
  }

  function clockOf(d) {
    if (!d) return '';
    var h = d.getHours();
    var m = d.getMinutes();
    var h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return h12 + ':' + (m < 10 ? '0' + m : m) + ' ' + (h < 12 ? 'ص' : 'م');
  }

  function asDate(ts) {
    if (!ts) return null;
    if (ts.toDate) { try { return ts.toDate(); } catch (e) { return null; } }
    if (ts instanceof Date) return ts;
    var d = new Date(ts);
    return isNaN(d.getTime()) ? null : d;
  }

  function msgTime(ts) {
    var d = asDate(ts);
    if (!d) return '';
    var now = new Date();
    var day = 86400000;
    var d0 = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    var n0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    var diff = Math.round((n0 - d0) / day);
    if (diff === 0) return clockOf(d);
    if (diff === 1) return 'أمس';
    if (diff > 1 && diff < 7) {
      return ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'][d.getDay()];
    }
    return d.getDate() + '/' + (d.getMonth() + 1) + '/' + String(d.getFullYear()).slice(2);
  }

  function errCode(e) {
    var code = (e && (e.code || e.message)) || 'error';
    return String(code);
  }

  function msgFail(what, e) {
    var code = errCode(e);
    try { console.warn('[yanfa3] ' + what + ' failed:', code, e && e.message); } catch (x) { }
    return code;
  }

  function msgFailLine(what, code) {
    if (code.indexOf('permission-denied') >= 0) return 'مش مسموح دلوقتي — ' + what;
    if (code.indexOf('unavailable') >= 0) return 'النت واقع، جرّب تاني';
    return 'مش راضي يتم دلوقتي — ' + what;
  }

  function msgAvatarEl(photo, letter, extra) {
    var av = document.createElement('span');
    av.className = 'avatar' + (extra ? ' ' + extra : '');
    if (photo) {
      var img = document.createElement('img');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.src = photo;
      av.classList.add('avatar--photo');
      av.appendChild(img);
    } else {
      av.textContent = initial(letter || '');
    }
    return av;
  }

  async function loadUsers(force) {
    if (!fb || !fb.ready) return usersBook || {};
    if (usersLoaded && !force) return usersBook || {};
    usersLoaded = true;
    try {
      var rows = await fb.listUsers(400);
      var book = {};
      rows.forEach(function (r) { if (r && r.uid) book[r.uid] = r; });
      usersBook = book;
      Object.keys(book).forEach(function (uid) {
        var p = { name: book[uid].name || '', photo: book[uid].photo || '' };
        if (p.name || p.photo || p.verified) { profileCache[uid] = p; cacheProfile(uid, p); }
      });
      if (me && book[me.uid]) myUsername = book[me.uid].username || book[me.uid].usernameLower || '';
    } catch (e) { usersBook = usersBook || {}; }
    return usersBook || {};
  }

  function knownUser(uid) {
    var u = usersBook && usersBook[uid];
    if (!u) return false;
    return !!(u.name || u.username || u.usernameLower);
  }

  function personOf(uid) {
    if (!uid) return { name: 'مستخدم', photo: '', handle: '', verified: false };
    if (me && uid === me.uid) {
      return {
        name: myName() || meHandle() || 'مستخدم',
        photo: myPhoto() || '',
        handle: myUsername || '',
        verified: !!(myProfile && myProfile.verified)
      };
    }
    var u = (usersBook && usersBook[uid]) || null;
    var p = profileCache[uid] || null;
    return {
      name: (u && u.name) || (p && p.name) || 'مستخدم',
      photo: (u && u.photo) || (p && p.photo) || '',
      handle: (u && (u.username || u.usernameLower)) || '',
      verified: !!(p && p.verified) || !!(u && u.verified)
    };
  }

  // the badge follows a verified flag on the account's own users document, not a name,
  // so any account can be marked later and the badge appears everywhere it is drawn
  function isVerified(uid) {
    if (!uid) return false;
    if (me && uid === me.uid) return !!(myProfile && myProfile.verified);
    var p = profileCache[uid];
    if (p && p.verified) return true;
    var u = usersBook && usersBook[uid];
    return !!(u && u.verified);
  }

  function verifySvg() {
    return '<svg class="vbadge" viewBox="0 0 24 24" role="img" aria-label="موثّق" focusable="false">' +
      '<path class="vbadge__seal" d="M21.00 12.00Q23.01 14.95 19.79 16.50Q20.06 20.06 16.50 19.79Q14.95 23.01 12.00 21.00Q9.05 23.01 7.50 19.79Q3.94 20.06 4.21 16.50Q0.99 14.95 3.00 12.00Q0.99 9.05 4.21 7.50Q3.94 3.94 7.50 4.21Q9.05 0.99 12.00 3.00Q14.95 0.99 16.50 4.21Q20.06 3.94 19.79 7.50Q23.01 9.05 21.00 12.00Z"/>' +
      '<path class="vbadge__tick" d="M6.6 12.3l3.6 3.6 7.4-7.8"/></svg>';
  }

  function addVerify(el, uid) {
    if (!el) return el;
    var old = el.querySelector('.vbadge-wrap');
    if (old) old.parentNode.removeChild(old);
    if (!isVerified(uid)) return el;
    var holder = document.createElement('span');
    holder.className = 'vbadge-wrap';
    holder.innerHTML = verifySvg();
    el.appendChild(holder);
    return el;
  }

  function convPeer(conv) {
    if (!conv || !conv.participants) return '';
    var mine = me ? me.uid : '';
    var others = conv.participants.filter(function (p) { return p !== mine; });
    return others[0] || '';
  }

  function convTitle(conv) {
    if (!conv) return 'محادثة';
    if (conv.kind === 'group') return conv.name || 'مجموعة';
    return personOf(convPeer(conv)).name;
  }

  function convWhen(conv) {
    return msgTime((conv && (conv.lastAt || conv.createdAt)) || null);
  }

  function byRecent(a, b) {
    var da = asDate(a.lastAt || a.createdAt);
    var db2 = asDate(b.lastAt || b.createdAt);
    var ta = da ? da.getTime() : 0;
    var tb = db2 ? db2.getTime() : 0;
    return tb - ta;
  }

  function sectionLabel(text) {
    var el = document.createElement('div');
    el.className = 'section-label';
    el.textContent = text;
    return el;
  }

  function convRow(conv) {
    var p = conv.kind === 'group'
      ? { name: conv.name || 'مجموعة', photo: conv.photo || '', handle: '' }
      : personOf(convPeer(conv));
    var row = document.createElement('button');
    row.type = 'button';
    row.className = 'crow';
    row.dataset.cid = conv.id;
    row.appendChild(msgAvatarEl(p.photo, p.name, 'avatar--sm'));

    var body = document.createElement('div');
    body.className = 'crow__body';
    var top = document.createElement('div');
    top.className = 'crow__top';
    var name = document.createElement('b');
    name.className = 'crow__name';
    name.setAttribute('dir', 'auto');
    name.textContent = p.name;
    if (conv.kind !== 'group') addVerify(name, convPeer(conv));
    var time = document.createElement('span');
    time.className = 'crow__time';
    time.textContent = convWhen(conv);
    top.appendChild(name);
    top.appendChild(time);

    var last = document.createElement('span');
    last.className = 'crow__last';
    last.setAttribute('dir', 'auto');
    if (conv.lastText) {
      var line = maskText(conv.lastText);
      if (conv.lastUid && me && conv.lastUid === me.uid) line = 'أنت: ' + line;
      last.textContent = line;
    } else {
      last.textContent = 'ابدأ المحادثة';
      last.classList.add('is-empty');
    }

    body.appendChild(top);
    body.appendChild(last);
    row.appendChild(body);
    return row;
  }

  function personRow(uid, p) {
    var row = document.createElement('button');
    row.type = 'button';
    row.className = 'crow prow';
    row.dataset.uid = uid;
    row.appendChild(msgAvatarEl(p.photo, p.name, 'avatar--sm'));
    var body = document.createElement('div');
    body.className = 'crow__body';
    var top = document.createElement('div');
    top.className = 'crow__top';
    var name = document.createElement('b');
    name.className = 'crow__name';
    name.setAttribute('dir', 'auto');
    name.textContent = p.name;
    var hint = document.createElement('span');
    hint.className = 'prow__hint';
    hint.textContent = 'مراسلة';
    top.appendChild(name);
    top.appendChild(hint);
    body.appendChild(top);
    if (p.handle) {
      var handle = document.createElement('span');
      handle.className = 'crow__last';
      handle.setAttribute('dir', 'auto');
      handle.textContent = '@' + p.handle;
      body.appendChild(handle);
    }
    row.appendChild(body);
    return row;
  }

  function renderMessages() {
    var listEl = $('#msgs-list');
    var emptyEl = $('#msgs-empty');
    var gate = $('#msgs-gate');
    if (!listEl || !gate || !emptyEl) return;
    gate.innerHTML = '';
    listEl.innerHTML = '';
    emptyEl.hidden = true;

    if (!me) {
      gate.hidden = false;
      renderGate(gate);
      return;
    }
    gate.hidden = true;
    if (!usersLoaded) {
      loadUsers().then(function () { if (currentView === 'messages') paintConversations(); });
    }
    paintConversations();
  }

  function paintConversations() {
    var listEl = $('#msgs-list');
    var emptyEl = $('#msgs-empty');
    var input = $('#msg-search');
    if (!listEl || !emptyEl) return;
    var q = norm(input ? input.value : '');
    listEl.innerHTML = '';
    emptyEl.hidden = true;

    if (q) { paintSearch(q); return; }

    var rows = conversations.slice().sort(byRecent);
    if (!rows.length) {
      emptyEl.hidden = false;
      var b = emptyEl.querySelector('b');
      var s = emptyEl.querySelector('span');
      if (convError) {
        if (b) b.textContent = 'مش قادر أجيب المحادثات';
        if (s) s.textContent = 'جرّب تقفل الصفحة وتفتحها تاني.';
      } else if (!convReady) {
        if (b) b.textContent = 'لحظة…';
        if (s) s.textContent = 'بنجيب محادثاتك.';
      } else {
        if (b) b.textContent = 'مفيش محادثات لسه';
        if (s) s.textContent = 'دوّر على حد من فوق وابعتله أول رسالة.';
      }
      return;
    }
    rows.forEach(function (c) { listEl.appendChild(convRow(c)); });
  }

  function paintSearch(q) {
    var listEl = $('#msgs-list');
    if (!listEl) return;
    var convs = conversations.filter(function (c) { return norm(convTitle(c)).indexOf(q) !== -1; });

    var people = [];
    var book = usersBook || {};
    Object.keys(book).forEach(function (uid) {
      if (me && uid === me.uid) return;
      if (!knownUser(uid)) return;
      var p = personOf(uid);
      var handle = norm(p.handle);
      var name = norm(p.name);
      if (!name && !handle) return;
      var hitName = name.indexOf(q) !== -1;
      var hitHandle = handle && handle.indexOf(q) !== -1;
      if (!hitName && !hitHandle) return;
      var score = 0;
      if (handle && handle === q) score = 3;
      else if (handle && handle.indexOf(q) === 0) score = 2;
      else if (name.indexOf(q) === 0) score = 1;
      people.push({ uid: uid, p: p, score: score });
    });
    people.sort(function (a, b) { return b.score - a.score || a.p.name.localeCompare(b.p.name); });

    if (!convs.length && !people.length) {
      var none = document.createElement('div');
      none.className = 'crow__none';
      none.textContent = 'مفيش حد بالاسم ده. جرّب اسم تاني أو يوزر.';
      listEl.appendChild(none);
      return;
    }
    if (convs.length) {
      listEl.appendChild(sectionLabel('محادثات'));
      convs.forEach(function (c) { listEl.appendChild(convRow(c)); });
    }
    if (people.length) {
      listEl.appendChild(sectionLabel('الناس'));
      people.slice(0, 40).forEach(function (it) { listEl.appendChild(personRow(it.uid, it.p)); });
    }
  }

  function renderGate(box) {
    var card = document.createElement('div');
    card.className = 'account__card';
    card.innerHTML =
      '<div class="account__body">' +
      '<span class="account__title">الرسائل محتاجة حساب</span>' +
      '<span class="account__note">سجّل دخولك عشان تشوف محادثاتك وتبعت رسائل.</span>' +
      '</div>' +
      ((fb && fb.ready) ? '<button class="account__btn" id="msg-signin" type="button">كمّل بجوجل</button>' : '');
    box.appendChild(card);
    var btn = card.querySelector('#msg-signin');
    if (btn) {
      btn.addEventListener('click', async function () {
        btn.disabled = true;
        var r = await fb.signIn();
        btn.disabled = false;
        if (r && r.redirect) toast('بنكمل تسجيل الدخول…');
        else if (!r || !r.ok) toast('مش قادر أسجّل دخولك دلوقتي');
      });
    }
  }

  /* one username per account, so a person can be found by it; the account's
     own document is the only one these rules let us write */
  async function ensureMyUsername() {
    if (!me || !fb || !fb.ready) return;
    if (usernameTried[me.uid]) return;
    usernameTried[me.uid] = true;
    try {
      var doc = await fb.getProfile(me.uid);
      if (doc && (doc.username || doc.usernameLower)) {
        myUsername = doc.username || doc.usernameLower;
        return;
      }
      var h = (meHandle() || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '');
      if (!h) return;
      await fb.saveProfile(me.uid, { username: h, usernameLower: h });
      myUsername = h;
      if (usersBook && usersBook[me.uid]) {
        usersBook[me.uid].username = h;
        usersBook[me.uid].usernameLower = h;
      }
    } catch (e) { /* rules or offline: search by name still works */ }
  }

  async function startConversation(otherUid) {
    if (!me) { promptSignIn('عشان تبعت رسالة، سجّل دخولك الأول'); return; }
    if (!otherUid) return;
    if (otherUid === me.uid) { toast('ده حسابك أنت'); return; }
    if (!fb || !fb.ready) { toast('الرسائل محتاجة اتصال'); return; }
    var cid = [me.uid, otherUid].sort().join('_');
    var existing = conversations.filter(function (c) { return c.id === cid; })[0] || null;
    if (!existing) {
      try { existing = await fb.getConversation(cid); } catch (e) { existing = null; }
    }
    if (!existing) {
      try {
        await fb.createConversation(cid, { kind: 'direct', ownerUid: me.uid, participants: [me.uid, otherUid] });
      } catch (e) {
        var code = msgFail('create conversation', e);
        var again = null;
        try { again = await fb.getConversation(cid); } catch (e2) { again = null; }
        if (!again) { toast(msgFailLine('فتح محادثة جديدة', code)); return; }
      }
    }
    var search = $('#msg-search');
    if (search) search.value = '';
    var clear = $('#msg-search-clear');
    if (clear) clear.hidden = true;
    openThread(cid);
  }

  async function openThread(cid) {
    if (!me) { showView('messages'); return; }
    threadId = cid;
    threadConv = conversations.filter(function (c) { return c.id === cid; })[0] || null;
    threadRows = null;
    threadPending = [];
    threadError = '';
    showView('thread');
    paintThreadHead();
    renderThread();
    if (!threadConv && fb && fb.ready) {
      try { threadConv = await fb.getConversation(cid); } catch (e) { threadConv = null; }
      if (currentView === 'thread') paintThreadHead();
    }
    if (threadUnsub) { try { threadUnsub(); } catch (e) { } threadUnsub = null; }
    if (!fb || !fb.ready) { threadError = 'offline'; renderThread(); return; }
    threadUnsub = fb.watchMessages(cid, function (rows) {
      threadRows = rows || [];
      settlePending();
      if (currentView === 'thread') renderThread();
    }, function (err) {
      var code = msgFail('watch messages', err);
      threadError = code;
      if (currentView === 'thread') renderThread();
    });
  }

  function closeThread() {
    if (threadUnsub) { try { threadUnsub(); } catch (e) { } threadUnsub = null; }
    threadId = '';
    threadConv = null;
    threadRows = null;
    threadPending = [];
    threadError = '';
  }

  function paintThreadHead() {
    var isGroup = !!(threadConv && threadConv.kind === 'group');
    var p = threadConv
      ? (isGroup
        ? { name: threadConv.name || 'مجموعة', photo: threadConv.photo || '', handle: '' }
        : personOf(convPeer(threadConv)))
      : { name: 'محادثة', photo: '', handle: '' };
    fillAvatar($('#thread-avatar'), p.photo, p.name);
    var nameEl = $('#thread-name');
    if (nameEl) {
      nameEl.textContent = p.name;
      nameEl.setAttribute('dir', 'auto');
      addVerify(nameEl, isGroup ? '' : convPeer(threadConv));
    }
    var handleEl = $('#thread-handle');
    if (handleEl) {
      if (isGroup) {
        var n = (threadConv.participants || []).length;
        handleEl.textContent = n + ' عضو';
        handleEl.hidden = false;
      } else {
        handleEl.textContent = p.handle ? '@' + p.handle : '';
        handleEl.hidden = !p.handle;
      }
    }
    var head = $('.thread__head');
    if (head) head.classList.toggle('is-group', isGroup);
  }

  function settlePending() {
    if (!threadPending.length || !threadRows) return;
    var used = {};
    threadPending = threadPending.filter(function (p) {
      var hit = threadRows.filter(function (m) {
        return !used[m.id] && m.uid === (me ? me.uid : '') && (m.text || '') === p.text;
      })[0];
      if (hit) { used[hit.id] = true; return false; }
      return true;
    });
  }

  function bubbleEl(it) {
    var mine = !!(me && it.uid === me.uid);
    var row = document.createElement('div');
    row.className = 'bub ' + (mine ? 'bub--mine' : 'bub--theirs');

    var text = document.createElement('span');
    text.className = 'bub__text';
    text.setAttribute('dir', 'auto');
    text.textContent = maskText(it.text || '');

    var meta = document.createElement('span');
    meta.className = 'bub__meta';
    var time = document.createElement('span');
    time.className = 'bub__time';
    time.textContent = it.pendingAt ? clockOf(it.pendingAt) : clockOf(asDate(it.at));
    meta.appendChild(time);

    if (mine) {
      var state = document.createElement('span');
      var sending = it.state === 'sending';
      state.className = 'bub__state' + (sending ? ' is-sending' : '');
      state.setAttribute('title', sending ? 'بتبعت' : 'اتبعتت');
      state.innerHTML = '<svg class="icon"><use href="#' + (sending ? 'i-clock' : 'i-check') + '"></use></svg>';
      meta.appendChild(state);
    } else if (it.key) {
      var flag = document.createElement('button');
      flag.type = 'button';
      flag.className = 'bub__flag';
      flag.dataset.mid = it.key;
      flag.setAttribute('aria-label', 'إبلاغ عن الرسالة');
      flag.innerHTML = '<svg class="icon"><use href="#i-flag"></use></svg>';
      meta.appendChild(flag);
    }

    if (it.audioUrl) {
      var voice = document.createElement('div');
      voice.className = 'bub__voice';
      var vplay = document.createElement('button');
      vplay.type = 'button';
      vplay.className = 'bub__vplay';
      vplay.setAttribute('aria-label', 'تشغيل الرسالة الصوتية');
      vplay.innerHTML = '<svg class="icon"><use href="#i-play"></use></svg>';
      var vbar = document.createElement('div');
      vbar.className = 'bub__vbar';
      var vfill = document.createElement('div');
      vfill.className = 'bub__vfill';
      vbar.appendChild(vfill);
      var vtime = document.createElement('span');
      vtime.className = 'bub__vtime';
      vtime.textContent = durLabel(it.audioDur);
      var audio = null;
      vplay.addEventListener('click', function () {
        if (!audio) {
          audio = new Audio(it.audioUrl);
          audio.preload = 'auto';
          audio.addEventListener('timeupdate', function () {
            var total = audio.duration || it.audioDur || 0;
            if (total) vfill.style.width = Math.min(100, (audio.currentTime / total) * 100) + '%';
            vtime.textContent = durLabel(audio.currentTime || 0);
          });
          audio.addEventListener('ended', function () {
            vplay.innerHTML = '<svg class="icon"><use href="#i-play"></use></svg>';
            vfill.style.width = '0%';
            vtime.textContent = durLabel(it.audioDur);
          });
          audio.addEventListener('error', function () { toast('مش قادر أشغّل الرسالة دي'); });
        }
        if (audio.paused) {
          audio.play().then(function () {
            vplay.innerHTML = '<svg class="icon"><use href="#i-pause"></use></svg>';
          }).catch(function () { toast('مش قادر أشغّل الرسالة دي'); });
        } else {
          audio.pause();
          vplay.innerHTML = '<svg class="icon"><use href="#i-play"></use></svg>';
        }
      });
      voice.appendChild(vplay);
      voice.appendChild(vbar);
      voice.appendChild(vtime);
      row.appendChild(voice);
    }

    if (it.videoId) {
      var sent = itemById(it.videoId);
      var wrap = document.createElement('div');
      wrap.className = 'bub__video';
      wrap.dataset.vid = it.videoId;
      if (sent && sent.src) {
        var vid = document.createElement('video');
        vid.className = 'bub__vid';
        vid.setAttribute('playsinline', '');
        vid.playsInline = true;
        vid.preload = 'none';
        vid.loop = true;
        vid.dataset.vid = it.videoId;
        if (sent.poster) vid.poster = sent.poster;
        vid.src = sent.src;
        wrap.appendChild(vid);
      }
      var head = document.createElement('div');
      head.className = 'bub__vtext';
      var titleEl = document.createElement('span');
      titleEl.className = 'bub__vtitle';
      titleEl.setAttribute('dir', 'auto');
      titleEl.textContent = maskText(it.text || 'فيديو');
      head.appendChild(titleEl);
      wrap.appendChild(head);
      var jump = document.createElement('button');
      jump.type = 'button';
      jump.className = 'bub__jump';
      jump.dataset.vid = it.videoId;
      jump.textContent = 'شوفه في الفيد';
      wrap.appendChild(jump);
      row.appendChild(wrap);
      row.classList.add('bub--video');
    } else {
      row.appendChild(text);
    }
    row.appendChild(meta);
    return row;
  }

  function itemById(id) {
    if (!id) return null;
    return allItems().filter(function (i) {
      return i.id === id || i.docId === id || ('fb-' + i.docId) === id;
    })[0] || null;
  }

  function openVideoById(id) {
    if (!id) return;
    var hit = itemById(id);
    if (!hit) { toast('الفيديو مش موجود دلوقتي'); return; }
    activeCat = 'all';
    renderCats();
    showView('feed');
    renderFeed(hit.id);
  }

  function renderThread() {
    var body = $('#thread-body');
    if (!body) return;
    var items = (threadRows || []).map(function (m) {
      return { key: m.id, uid: m.uid || '', text: m.text || '', videoId: m.videoId || '', audioUrl: m.audioUrl || '', audioDur: m.audioDur || 0, at: m.at, state: 'sent' };
    }).concat(threadPending.map(function (p) {
      return { key: '', uid: me ? me.uid : '', text: p.text, videoId: p.videoId || '', audioUrl: p.audioUrl || '', audioDur: p.audioDur || 0, pendingAt: p.at, state: p.state };
    }));

    body.innerHTML = '';
    if (!items.length) {
      var empty = document.createElement('div');
      empty.className = 'thread__empty';
      empty.textContent = threadError
        ? 'مش قادر أجيب الرسائل دلوقتي. جرّب ترجع وتفتح المحادثة تاني.'
        : 'مفيش رسائل لسه — ابدأ بأول رسالة.';
      body.appendChild(empty);
      return;
    }
    items.forEach(function (it) { body.appendChild(bubbleEl(it)); });
    requestAnimationFrame(function () { body.scrollTop = body.scrollHeight; });
  }

  function updateDraft() {
    var input = $('#msg-input');
    var note = $('#msg-preview');
    if (!input || !note) return;
    var raw = input.value;
    var masked = maskText(raw);
    if (raw.trim() && masked !== raw) {
      note.hidden = false;
      note.textContent = 'هيوصل كده: ' + masked;
    } else {
      note.hidden = true;
      note.textContent = '';
    }
  }

  async function sendDraft() {
    var input = $('#msg-input');
    if (!input || !threadId) return;
    var raw = input.value.trim().slice(0, 1000);
    if (!raw) return;
    if (!me) { promptSignIn('عشان تبعت رسالة، سجّل دخولك الأول'); return; }
    if (!fb || !fb.ready) { toast('الرسائل محتاجة اتصال'); return; }

    input.value = '';
    updateDraft();
    var pending = {
      id: 'p' + Date.now() + Math.random().toString(16).slice(2, 6),
      text: raw,
      at: new Date(),
      state: 'sending'
    };
    threadPending.push(pending);
    renderThread();

    try {
      await fb.sendMessage(threadId, { uid: me.uid, text: raw, flagged: filterHas(raw) });
      pending.state = 'sent';
      if (currentView === 'thread') renderThread();
      try {
        await fb.touchConversation(threadId, raw, me.uid);
      } catch (e) { msgFail('touch conversation', e); }
    } catch (e) {
      var code = msgFail('send message', e);
      threadPending = threadPending.filter(function (p) { return p.id !== pending.id; });
      input.value = raw;
      updateDraft();
      renderThread();
      toast(msgFailLine('إرسال الرسالة', code));
    }
  }

  /* -------------------------------------------------------- microphone */

  var mic = null;   // { stream, ctx, analyser, raf, test: {media, chunks, url, audio} }

  function micLabel(id) {
    return store.data.micLabel || (id ? 'ميكروفون' : 'الافتراضي');
  }

  function stopMic() {
    if (!mic) return;
    try { if (mic.test && mic.test.media && mic.test.media.state !== 'inactive') mic.test.media.stop(); } catch (e) { }
    try { if (mic.stream) mic.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { }
    if (mic.raf) cancelAnimationFrame(mic.raf);
    mic = null;
    var lvl = $('#mic-level');
    if (lvl) lvl.style.width = '0%';
  }

  async function micStream() {
    var want = store.data.micId;
    var constraints = { audio: want ? { deviceId: { exact: want } } : true };
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (e) {
      if (want) {
        // the saved device is gone: fall back to whatever the phone offers
        try { return await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e2) { return null; }
      }
      return null;
    }
  }

  async function openMicSheet() {
    var sheet = $('#mic-sheet');
    var scrim = $('#edit-scrim');
    if (!sheet) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('الميكروفون مش متاح في المتصفح ده');
      return;
    }
    sheet.hidden = false;
    if (scrim) scrim.hidden = false;
    requestAnimationFrame(function () {
      if (scrim) scrim.classList.add('is-on');
      sheet.classList.add('is-on');
    });
    var note = $('#mic-note');
    var stream = await micStream();
    if (!stream) {
      if (note) note.textContent = 'الميكروفون مقفول — افتح إذن الميكروفون من إعدادات التليفون وجرب تاني.';
      var list0 = $('#mic-list');
      if (list0) list0.innerHTML = '';
      return;
    }
    mic = { stream: stream, raf: null, test: null };
    if (note) note.textContent = 'اتكلم عادي وشوف المؤشر بيتحرك.';
    // the meter
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      var ctx = new AC();
      var src = ctx.createMediaStreamSource(stream);
      var an = ctx.createAnalyser();
      an.fftSize = 1024;
      src.connect(an);
      mic.ctx = ctx;
      mic.analyser = an;
      var data = new Uint8Array(an.fftSize);
      var level = $('#mic-level');
      mic.startedAt = Date.now();
      mic.peak = 0;
      function tick() {
        if (!mic || !mic.analyser) return;
        mic.analyser.getByteTimeDomainData(data);
        var peak = 0;
        for (var i = 0; i < data.length; i++) {
          var v = Math.abs(data[i] - 128) / 128;
          if (v > peak) peak = v;
        }
        if (peak > mic.peak) mic.peak = peak;
        if (level) level.style.width = Math.min(100, Math.round(peak * 140)) + '%';
        // four seconds of nothing means the device is not delivering sound at all
        if (mic.peak < 0.02 && (Date.now() - mic.startedAt) > 4000 && !mic.warned) {
          mic.warned = true;
          var n2 = $('#mic-note');
          var used = store.data.micLabel || (mic.stream.getAudioTracks()[0] && mic.stream.getAudioTracks()[0].label) || 'الميكروفون الافتراضي';
          if (n2) n2.textContent = 'الميكروفون مش بيوصل صوت (' + used + '). جرّب ميكروفون تاني من القايمة تحت.';
        }
        mic.raf = requestAnimationFrame(tick);
      }
      tick();
    } catch (e) { }
    await renderMicList();
  }

  async function renderMicList() {
    var box = $('#mic-list');
    if (!box) return;
    box.innerHTML = '';
    var devices = [];
    try {
      var all = await navigator.mediaDevices.enumerateDevices();
      devices = all.filter(function (d) { return d.kind === 'audioinput'; });
    } catch (e) { devices = []; }
    var chosen = store.data.micId || '';
    if (!devices.length) {
      var none = document.createElement('p');
      none.className = 'micbody__note';
      none.textContent = 'مفيش ميكروفون ظاهر دلوقتي.';
      box.appendChild(none);
      return;
    }
    devices.forEach(function (d, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'microw' + ((!chosen && i === 0) || d.deviceId === chosen ? ' is-on' : '');
      var txt = document.createElement('span');
      var bb = document.createElement('b');
      bb.textContent = d.label || ('ميكروفون ' + (i + 1));
      var sm = document.createElement('small');
      sm.textContent = (!chosen && i === 0) ? 'المستخدم دلوقتي' : (d.deviceId === chosen ? 'المختار' : '');
      txt.appendChild(bb);
      txt.appendChild(sm);
      b.appendChild(txt);
      b.addEventListener('click', function () {
        store.data.micId = d.deviceId;
        store.data.micLabel = d.label || ('ميكروفون ' + (i + 1));
        store.save();
        var v = $('#set-mic-value');
        if (v) v.textContent = store.data.micLabel;
        renderMicList();
        // switch the live stream to the chosen device
        stopMic();
        openMicSheet();
      });
      box.appendChild(b);
    });
  }

  async function micTestToggle() {
    if (!mic || !mic.stream) { openMicSheet(); return; }
    var btn = $('#mic-test');
    var timeEl = $('#mic-test-time');
    if (mic.test && mic.test.media && mic.test.media.state === 'recording') {
      mic.test.media.stop();
      return;
    }
    if (!window.MediaRecorder) { toast('التسجيل مش متاح في المتصفح ده'); return; }
    var mime = '';
    ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].forEach(function (m) {
      if (!mime && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) mime = m;
    });
    var mr;
    try { mr = mime ? new MediaRecorder(mic.stream, { mimeType: mime }) : new MediaRecorder(mic.stream); }
    catch (e) { toast('التسجيل مش متاح في المتصفح ده'); return; }
    var chunks = [];
    mr.ondataavailable = function (ev) { if (ev.data && ev.data.size) chunks.push(ev.data); };
    mr.onstop = function () {
      var blob = new Blob(chunks, { type: (chunks[0] && chunks[0].type) || mime || 'audio/webm' });
      if (mic && mic.test && mic.test.url) URL.revokeObjectURL(mic.test.url);
      var url = URL.createObjectURL(blob);
      if (mic) mic.test = { media: null, url: url, audio: new Audio(url) };
      var play = $('#mic-play');
      if (play) play.hidden = false;
      if (btn) btn.textContent = 'سجّل تجربة';
      if (timeEl) timeEl.hidden = true;
    };
    mic.test = { media: mr, chunks: chunks };
    mr.start();
    if (btn) btn.textContent = 'وقف';
    if (timeEl) { timeEl.hidden = false; timeEl.textContent = '0:00'; }
    var startedAt = Date.now();
    var iv = setInterval(function () {
      if (!mic || !mic.test || !mic.test.media || mic.test.media.state !== 'recording') { clearInterval(iv); return; }
      if (timeEl) timeEl.textContent = durLabel((Date.now() - startedAt) / 1000);
    }, 250);
  }

  function micPlayTest() {
    if (!mic || !mic.test || !mic.test.audio) return;
    var a = mic.test.audio;
    a.currentTime = 0;
    var p = a.play();
    if (p && p.catch) p.catch(function () { toast('مش قادر أشغّل التسجيل'); });
  }

  /* ------------------------------------------------------------ camera */

  var cam = null;       // { stream, media, chunks, startedAt, tick }
  var camFacing = 'user';

  function camEls() {
    return { box: $('#cap'), video: $('#cap-video'), time: $('#cap-time'), hint: $('#cap-hint'), shoot: $('#cap-shoot') };
  }

  function camPaint() {
    var e = camEls();
    if (!e.box) return;
    var recording = !!(cam && cam.media && cam.media.state === 'recording');
    if (e.shoot) e.shoot.classList.toggle('is-rec', recording);
    if (e.time) {
      e.time.hidden = !recording;
      if (recording) e.time.textContent = durLabel((Date.now() - cam.startedAt) / 1000);
    }
    if (e.hint) e.hint.hidden = recording;
  }

  async function openCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('الكاميرا مش متاحة في المتصفح ده');
      return;
    }
    var stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: camFacing, width: { ideal: 720 }, height: { ideal: 1280 } },
        audio: true
      });
    } catch (e) {
      toast('الكاميرا مقفولة — افتح إذن الكاميرا والميكروفون من إعدادات التليفون وجرب تاني');
      return;
    }
    cam = { stream: stream, media: null, chunks: [], startedAt: 0, tick: null };
    var e = camEls();
    if (e.video) {
      e.video.srcObject = stream;
      var p = e.video.play();
      if (p && p.catch) p.catch(function () { });
    }
    if (e.box) e.box.hidden = false;
    camPaint();
  }

  function closeCamera() {
    var e = camEls();
    if (cam) {
      try { if (cam.media && cam.media.state !== 'inactive') cam.media.stop(); } catch (x) { }
      try { cam.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (x) { }
      if (cam.tick) clearInterval(cam.tick);
    }
    cam = null;
    if (e.video) e.video.srcObject = null;
    if (e.box) e.box.hidden = true;
    camPaint();
  }

  function camStop() {
    if (!cam || !cam.media) return;
    if (cam.media.state !== 'inactive') cam.media.stop();
    if (cam.tick) { clearInterval(cam.tick); cam.tick = null; }
    camPaint();
  }

  function camShoot() {
    if (!cam) return;
    if (cam.media && cam.media.state === 'recording') { camStop(); return; }
    var mime = '';
    ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].forEach(function (m) {
      if (!mime && window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) mime = m;
    });
    if (!window.MediaRecorder) { toast('التسجيل مش متاح في المتصفح ده'); return; }
    var mr;
    try {
      mr = mime ? new MediaRecorder(cam.stream, { mimeType: mime }) : new MediaRecorder(cam.stream);
    } catch (e) {
      toast('التسجيل مش متاح في المتصفح ده');
      return;
    }
    cam.chunks = [];
    cam.startedAt = Date.now();
    mr.ondataavailable = function (ev) { if (ev.data && ev.data.size) cam.chunks.push(ev.data); };
    mr.onstop = function () {
      var type = (cam.chunks[0] && cam.chunks[0].type) || mime || 'video/webm';
      var blob = new Blob(cam.chunks, { type: type });
      var ext = type.indexOf('mp4') > -1 ? 'mp4' : 'webm';
      var file = new File([blob], 'capture-' + Date.now() + '.' + ext, { type: type.indexOf('mp4') > -1 ? 'video/mp4' : 'video/webm' });
      var secs = (Date.now() - cam.startedAt) / 1000;
      closeCamera();
      if (secs < 1.2) { toast('التسجيل قصير أوي'); return; }
      handleFile(file);
    };
    cam.media = mr;
    mr.start();
    cam.tick = setInterval(camPaint, 250);
    camPaint();
  }

  /* ------------------------------------------------------- voice notes */

  var rec = null;   // { media, chunks, startedAt, tick, blob, dur }

  function durLabel(sec) {
    var s = Math.max(0, Math.round(Number(sec) || 0));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + ('0' + r).slice(-2);
  }

  var recPreview = null;   // { audio, url } for the take that is waiting to be sent

  function recEls() {
    return { bar: $('#rec-bar'), time: $('#rec-time'), hint: $('#rec-hint'), mic: $('#mic-btn'), send: $('#rec-send'), cancel: $('#rec-cancel'), play: $('#rec-play') };
  }

  function dropPreview() {
    if (!recPreview) return;
    try { recPreview.audio.pause(); } catch (e) { }
    try { URL.revokeObjectURL(recPreview.url); } catch (e) { }
    recPreview = null;
    var e = recEls();
    if (e.play) { e.play.hidden = true; e.play.innerHTML = '<svg class="icon"><use href="#i-play"></use></svg>'; }
  }

  function makePreview(blob) {
    dropPreview();
    if (!blob) return null;
    try {
      var url = URL.createObjectURL(blob);
      var audio = new Audio(url);
      audio.preload = 'auto';
      audio.addEventListener('timeupdate', recPaint);
      audio.addEventListener('ended', function () {
        recPaint();
        var els = recEls();
        if (els.play) els.play.innerHTML = '<svg class="icon"><use href="#i-play"></use></svg>';
      });
      recPreview = { audio: audio, url: url };
      return recPreview;
    } catch (e) {
      recPreview = null;
      return null;
    }
  }

  function togglePreview() {
    var e = recEls();
    // a take that lost its player gets one built from the blob it still holds
    if (!recPreview && rec && rec.blob) makePreview(rec.blob);
    if (!recPreview) { toast('مش قادر أشغّل التسجيل — جرّب تسجّل تاني'); return; }
    var a = recPreview.audio;
    if (a.paused) {
      var p = a.play();
      if (p && p.then) {
        p.then(function () {
          if (e.play) e.play.innerHTML = '<svg class="icon"><use href="#i-pause"></use></svg>';
        }).catch(function () { toast('مش قادر أشغّل التسجيل — جرّب تسجّل تاني'); });
      } else if (e.play) {
        e.play.innerHTML = '<svg class="icon"><use href="#i-pause"></use></svg>';
      }
    } else {
      a.pause();
      if (e.play) e.play.innerHTML = '<svg class="icon"><use href="#i-play"></use></svg>';
    }
  }

  function recPaint() {
    var e = recEls();
    if (!e.bar) return;
    if (!rec) { e.bar.hidden = true; if (e.mic) e.mic.classList.remove('is-rec'); return; }
    e.bar.hidden = false;
    if (e.mic) e.mic.classList.add('is-rec');
    var elapsed = (Date.now() - rec.startedAt) / 1000;
    e.time.textContent = durLabel(elapsed);
    var fix = $('#rec-fix');
    if (rec.blob && rec.silent) {
      if (e.hint) e.hint.textContent = 'التسجيل طلع من غير صوت، المايك مقفول أو مش مختار صح';
      if (e.send) e.send.hidden = true;
      if (e.play) e.play.hidden = true;
      if (fix) fix.hidden = false;
      return;
    }
    if (fix) fix.hidden = true;
    if (rec.blob) {
      e.hint.textContent = 'اسمعها قبل ما تبعتها';
      if (e.send) e.send.hidden = false;
      if (e.play) e.play.hidden = false;
      if (recPreview) {
        var pos = recPreview.audio.currentTime || 0;
        e.time.textContent = durLabel(pos) + ' / ' + durLabel(rec.dur || 0);
      } else {
        e.time.textContent = durLabel(rec.dur || 0);
      }
    } else {
      e.hint.textContent = 'بتسجل… سيب المايك لما تخلص';
      if (e.send) e.send.hidden = true;
    }
  }

  async function startVoice() {
    if (rec) return;
    if (!me) { promptSignIn('عشان تبعت رسالة صوتية، سجّل دخولك الأول'); return; }
    if (!threadId) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      toast('التسجيل مش متاح في المتصفح ده');
      return;
    }
    var stream = await micStream();
    if (!stream) {
      toast('الميكروفون مقفول — افتح إذن الميكروفون من إعدادات التليفون وجرب تاني');
      return;
    }
    var mime = '';
    ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].forEach(function (m) {
      if (!mime && window.MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) mime = m;
    });
    var mr;
    try {
      mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch (e) {
      try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (x) { }
      toast('التسجيل مش متاح في المتصفح ده');
      return;
    }
    rec = { media: mr, chunks: [], startedAt: Date.now(), tick: null, blob: null, dur: 0, stream: stream, peak: 0 };
    mr.ondataavailable = function (ev) { if (ev.data && ev.data.size) rec.chunks.push(ev.data); };
    mr.onstop = function () {
      var type = (rec.chunks[0] && rec.chunks[0].type) || mime || 'audio/webm';
      rec.blob = new Blob(rec.chunks, { type: type });
      rec.dur = (Date.now() - rec.startedAt) / 1000;
      try { rec.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { }
      rec.silent = !(rec.peak > 0.02);
      makePreview(rec.blob);
      recPaint();
    };
    // watch the actual level: a take with no sound at all has to be caught here,
    // not left for him to find out after sending
    try {
      var AC2 = window.AudioContext || window.webkitAudioContext;
      var ctx2 = new AC2();
      var src2 = ctx2.createMediaStreamSource(stream);
      var an2 = ctx2.createAnalyser();
      an2.fftSize = 1024;
      src2.connect(an2);
      var buf2 = new Uint8Array(an2.fftSize);
      rec.analyser = an2;
      rec.buf = buf2;
      rec.ctx = ctx2;
    } catch (e) { rec.analyser = null; }

    mr.start();
    rec.tick = setInterval(function () {
      if (rec && rec.analyser) {
        rec.analyser.getByteTimeDomainData(rec.buf);
        for (var i = 0; i < rec.buf.length; i++) {
          var v = Math.abs(rec.buf[i] - 128) / 128;
          if (v > rec.peak) rec.peak = v;
        }
      }
      recPaint();
    }, 200);
    recPaint();
  }

  function stopVoice() {
    if (!rec || !rec.media) return;
    if (rec.media.state !== 'inactive') rec.media.stop();
    if (rec.tick) { clearInterval(rec.tick); rec.tick = null; }
    // too short to be a message: drop it
    if (!rec.blob && (Date.now() - rec.startedAt) < 800) { cancelVoice(); return; }
    setTimeout(function () { recPaint(); }, 120);
  }

  function cancelVoice() {
    if (!rec) return;
    if (rec.tick) clearInterval(rec.tick);
    try { if (rec.media && rec.media.state !== 'inactive') rec.media.stop(); } catch (e) { }
    try { if (rec.stream) rec.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { }
    dropPreview();
    rec = null;
    recPaint();
  }

  async function sendVoice() {
    if (!rec || !rec.blob) return;
    if (rec.silent) { toast('التسجيل من غير صوت — افتح إعدادات المايك وجرب تاني'); return; }
    if (!fb || !fb.ready) { toast('الرسائل محتاجة اتصال'); return; }
    var blob = rec.blob;
    var dur = Math.max(1, Math.round(rec.dur || 0));
    var cid = threadId;
    if (recPreview) { try { recPreview.audio.pause(); } catch (e) { } }
    rec = null;
    recPaint();
    var e0 = recEls();
    if (e0.play) { e0.play.hidden = true; e0.play.innerHTML = '<svg class="icon"><use href="#i-play"></use></svg>'; }
    var pending = {
      id: 'p' + Date.now() + Math.random().toString(16).slice(2, 6),
      text: '',
      audioUrl: URL.createObjectURL(blob),
      audioDur: dur,
      at: new Date(),
      state: 'sending'
    };
    threadPending.push(pending);
    renderThread();
    try {
      // the upload path only takes video/*, so the voice file goes up under a video type it
      // already is: webm/opus on Android, mp4 on Safari. Both play in an audio tag.
      var vtype = (blob.type || '').indexOf('mp4') > -1 ? 'video/mp4' : 'video/webm';
      var ext = vtype === 'video/mp4' ? 'm4a' : 'webm';
      var file = new File([blob], 'voice-' + Date.now() + '.' + ext, { type: vtype });
      var up = await upUpload(file, { title: 'رسالة صوتية', category: 'religion' });
      if (!up || !up.url) throw new Error('no-url');
      await fb.sendMessage(cid, { uid: me.uid, kind: 'audio', text: '', audioUrl: up.url, audioDur: dur });
      pending.state = 'sent';
      if (currentView === 'thread') renderThread();
      try { await fb.touchConversation(cid, 'رسالة صوتية', me.uid); } catch (e) { }
    } catch (e) {
      threadPending = threadPending.filter(function (p) { return p.id !== pending.id; });
      renderThread();
      toast('الرسالة الصوتية مش راحت — جرب تاني');
    }
  }

  /* ------------------------------------------------------- find friends */

  // the contact picker hands over only the people he chooses, never the whole book
  async function findFriends() {
    var box = $('#find-results');
    if (!box) return;
    if (!me) { promptSignIn('عشان تلاقي أصحابك، سجّل دخولك الأول'); return; }
    box.hidden = false;
    box.innerHTML = '';
    function note(t) {
      var p = document.createElement('p');
      p.className = 'findres__note';
      p.textContent = t;
      box.appendChild(p);
    }
    if (!navigator.contacts || !navigator.contacts.select) {
      note('اختيار جهات الاتصال مش متاح هنا. افتح التطبيق على الأندرويد وجرب.');
      return;
    }
    var picked = [];
    try {
      picked = await navigator.contacts.select(['name', 'tel'], { multiple: true });
    } catch (e) {
      note('مقدرتش أفتح جهات الاتصال — جرّب تاني.');
      return;
    }
    if (!picked || !picked.length) { box.hidden = true; return; }
    var nameKeys = {};
    var telKeys = {};
    picked.forEach(function (c) {
      (c.name || []).forEach(function (n) { var k = norm(n); if (k) nameKeys[k] = 1; });
    });
    // the numbers never leave the page as numbers: only their hashes are compared
    var numbers = [];
    picked.forEach(function (c) {
      (c.tel || []).forEach(function (t) { if (e164(t)) numbers.push(t); });
    });
    for (var ni = 0; ni < numbers.length; ni++) {
      var hh = await phoneHash(numbers[ni]);
      if (hh) telKeys[hh] = 1;
    }
    // the number itself never leaves the page: each hash is looked up on its own,
    // and only a match comes back
    var phonePeople = {};
    if (fb && fb.findUidByPhoneHash) {
      var hkeys = Object.keys(telKeys);
      for (var hi = 0; hi < hkeys.length; hi++) {
        try {
          var found = await fb.findUidByPhoneHash(hkeys[hi]);
          if (found && found.uid) phonePeople[found.uid] = found;
        } catch (e) { /* ignore */ }
      }
    }
    var people = peopleIndex();
    var hits = [];
    var seen = {};
    people.forEach(function (p) {
      if (!p.uid || (me && p.uid === me.uid)) return;
      var nk = norm(p.name || '');
      var uk = norm(p.username || '');
      var byPhone = !!phonePeople[p.uid];
      var byName = (nk && nameKeys[nk]) || (uk && nameKeys[uk]);
      if ((byPhone || byName) && !seen[p.uid]) { seen[p.uid] = 1; hits.push(p); }
    });
    Object.keys(phonePeople).forEach(function (uid) {
      if (seen[uid] || (me && uid === me.uid)) return;
      var known = people.some(function (p) { return p.uid === uid; });
      if (known) return;
      seen[uid] = 1;
      hits.push({ uid: uid, name: phonePeople[uid].name || '', photo: phonePeople[uid].photo || '' });
    });
    if (!hits.length) {
      note('مفيش حد من اللي اخترتهم موجود على ينفع لسه.');
      return;
    }
    note(hits.length + ' من اللي اخترتهم موجودين هنا:');
    hits.forEach(function (p) {
      var row = document.createElement('div');
      row.className = 'findres__row';
      var av = document.createElement('span');
      av.className = 'avatar';
      fillAvatar(av, p.photo || '', p.name || p.username || '');
      var id = document.createElement('div');
      id.className = 'findres__id';
      var b = document.createElement('b');
      b.setAttribute('dir', 'auto');
      b.textContent = p.name || ('@' + p.username);
      var h = document.createElement('span');
      h.setAttribute('dir', 'auto');
      h.textContent = p.username ? '@' + p.username : '';
      id.appendChild(b);
      id.appendChild(h);
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'findres__follow';
      var on = isFollowing({ uid: p.uid, name: p.username });
      btn.classList.toggle('is-on', on);
      btn.textContent = on ? 'متابَع' : 'متابعة';
      btn.addEventListener('click', async function () {
        await toggleFollow(p.username, p.uid);
        var nowOn = isFollowing({ uid: p.uid, name: p.username });
        btn.classList.toggle('is-on', nowOn);
        btn.textContent = nowOn ? 'متابَع' : 'متابعة';
      });
      row.appendChild(av);
      row.appendChild(id);
      row.appendChild(btn);
      box.appendChild(row);
    });
  }

  function openReport(mid) {
    var msg = (threadRows || []).filter(function (m) { return m.id === mid; })[0];
    if (!msg || !me) return;
    reportTarget = { kind: 'message', id: mid, uid: msg.uid || '', text: msg.text || '', conv: threadId };
    reportReason = '';
    var head = document.querySelector('#report-sheet .sheet__head h2');
    if (head) head.textContent = 'إبلاغ عن الرسالة';
    var box = $('#report-sheet');
    if (box) box.setAttribute('aria-label', 'إبلاغ عن رسالة');
    var quote = $('#report-quote');
    if (quote) quote.textContent = maskText(msg.text || '');
    $$('#report-reasons .chip').forEach(function (c) { c.classList.remove('is-active'); });
    var sheet = $('#report-sheet');
    var scrim = $('#report-scrim');
    if (!sheet || !scrim) return;
    scrim.hidden = false;
    sheet.hidden = false;
    requestAnimationFrame(function () {
      scrim.classList.add('is-on');
      sheet.classList.add('is-on');
    });
  }

  function closeReport() {
    var sheet = $('#report-sheet');
    var scrim = $('#report-scrim');
    if (!sheet || !scrim) return;
    sheet.classList.remove('is-on');
    scrim.classList.remove('is-on');
    setTimeout(function () { sheet.hidden = true; scrim.hidden = true; }, 260);
    reportTarget = null;
    reportReason = '';
  }

  async function submitReport() {
    if (!reportTarget || !me) return;
    if (!reportReason) { toast('اختار سبب الإبلاغ'); return; }
    var btn = $('#report-send');
    if (btn) btn.disabled = true;
    try {
      if (reportTarget.kind === 'video') {
        await fb.addReport({
          byUid: me.uid,
          kind: 'video',
          reason: reportReason,
          videoId: reportTarget.videoId,
          targetUid: reportTarget.uid,
          text: reportTarget.text,
          flagged: false
        });
      } else {
      await fb.addReport({
        byUid: me.uid,
        kind: 'message',
        reason: reportReason,
        conversationId: reportTarget.conv,
        messageId: reportTarget.id,
        targetUid: reportTarget.uid,
        text: reportTarget.text,
        flagged: filterHas(reportTarget.text)
      });
      }
      closeReport();
      toast('وصلنا إبلاغك، شكرًا');
    } catch (e) {
      var code = msgFail('create report', e);
      toast(msgFailLine('تسجيل الإبلاغ', code));
    }
    if (btn) btn.disabled = false;
  }

  // signed in or out: the list follows the account, and stops when it goes
  function messagesOnAuth(u) {
    if (convUnsub) { try { convUnsub(); } catch (e) { } convUnsub = null; }
    conversations = [];
    convReady = false;
    convError = '';
    usersBook = null;
    usersLoaded = false;
    myUsername = '';
    closeThread();
    if (currentView === 'thread') showView('messages');

    if (!u || !fb || !fb.ready) {
      if (currentView === 'messages') renderMessages();
      return;
    }
    loadUsers(true).then(function () {
      if (currentView === 'messages') paintConversations();
    });
    ensureMyUsername();
    convUnsub = fb.watchConversations(u.uid, function (rows) {
      conversations = rows || [];
      convReady = true;
      convError = '';
      if (currentView === 'messages') paintConversations();
      var openSheet = $('#share-sheet');
      if (openSheet && !openSheet.hidden) renderSharePeople();
      if (currentView === 'thread' && threadId) {
        var hit = conversations.filter(function (c) { return c.id === threadId; })[0];
        if (hit) { threadConv = hit; paintThreadHead(); }
        else if (threadConv && threadConv.kind === 'group') {
          closeThread();
          showView('messages');
          toast('المجموعة دي مش متاحة ليك');
        }
      }
    }, function (err) {
      convError = msgFail('watch conversations', err);
      convReady = true;
      if (currentView === 'messages') renderMessages();
    });
    if (currentView === 'messages') renderMessages();
  }

  function wireMessages() {
    var search = $('#msg-search');
    if (search) {
      search.addEventListener('input', function () {
        var clear = $('#msg-search-clear');
        if (clear) clear.hidden = !search.value;
        paintConversations();
      });
    }
    var clearBtn = $('#msg-search-clear');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        var input = $('#msg-search');
        if (input) { input.value = ''; input.focus(); }
        clearBtn.hidden = true;
        paintConversations();
      });
    }
    var listEl = $('#msgs-list');
    if (listEl) {
      listEl.addEventListener('click', function (e) {
        var person = e.target.closest('.prow');
        if (person && person.dataset.uid) { startConversation(person.dataset.uid); return; }
        var conv = e.target.closest('.crow');
        if (conv && conv.dataset.cid) openThread(conv.dataset.cid);
      });
    }
    var back = $('#thread-back');
    if (back) back.addEventListener('click', function () { showView('messages'); });
    var form = $('#msg-form');
    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        sendDraft();
      });
    }
    var input = $('#msg-input');
    if (input) input.addEventListener('input', updateDraft);
    var body = $('#thread-body');
    if (body) {
      body.addEventListener('click', function (e) {
        var flag = e.target.closest('.bub__flag');
        if (flag && flag.dataset.mid) openReport(flag.dataset.mid);
      });
    }
    var reasons = $('#report-reasons');
    if (reasons) {
      reasons.addEventListener('click', function (e) {
        var chip = e.target.closest('.chip');
        if (!chip) return;
        $$('#report-reasons .chip').forEach(function (c) { c.classList.remove('is-active'); });
        chip.classList.add('is-active');
        reportReason = chip.dataset.reason || '';
      });
    }
    var send = $('#report-send');
    if (send) send.addEventListener('click', submitReport);
    var cancel = $('#report-cancel');
    if (cancel) cancel.addEventListener('click', closeReport);
    var scrim = $('#report-scrim');
    if (scrim) scrim.addEventListener('click', closeReport);

    var newGroup = $('#msg-newgroup');
    if (newGroup) newGroup.addEventListener('click', function () { openGroupSheet('new'); });
    var threadHead = $('.thread__head');
    if (threadHead) {
      threadHead.addEventListener('click', function (e) {
        if (!threadConv || threadConv.kind !== 'group') return;
        if (e.target.closest('#thread-back')) return;
        openGroupSheet('info');
      });
    }
    wireGroupSheet();
  }

  /* ----------------------------------------------------------------- groups */

  var groupMode = 'new';       // new | info | add
  var groupPhoto = '';
  var groupPicked = {};
  var groupFilter = '';
  var groupBusy = false;
  var groupConfirm = '';       // a destructive action waiting for a second tap

  function groupMembers() {
    return (threadConv && threadConv.participants) ? threadConv.participants.slice() : [];
  }

  function openGroupSheet(mode) {
    if (!me) { promptSignIn('عشان تعمل مجموعة، سجّل دخولك الأول'); return; }
    var sheet = $('#group-sheet');
    var scrim = $('#group-scrim');
    if (!sheet || !scrim) return;
    groupMode = mode;
    groupPhoto = (mode === 'info' && threadConv) ? (threadConv.photo || '') : '';
    groupPicked = {};
    groupFilter = '';
    groupConfirm = '';
    var title = $('#group-title');
    var nameEl = $('#group-name');
    var searchEl = $('#group-search');
    if (title) title.textContent = mode === 'new' ? 'مجموعة جديدة' : (mode === 'info' ? 'المجموعة' : 'إضافة أعضاء');
    if (nameEl) {
      nameEl.value = (mode === 'info' && threadConv) ? (threadConv.name || '') : '';
      nameEl.readOnly = (mode === 'info');
      nameEl.hidden = (mode === 'add');
      nameEl.placeholder = 'اسم المجموعة';
    }
    if (searchEl) { searchEl.value = ''; searchEl.hidden = (mode === 'info'); }
    fillAvatar($('#group-avatar'), groupPhoto, (nameEl && nameEl.value) || 'م');
    if (!usersLoaded) loadUsers().then(function () { if (!$('#group-sheet').hidden) renderGroupSheet(); });
    renderGroupSheet();
    scrim.hidden = false;
    sheet.hidden = false;
    requestAnimationFrame(function () {
      scrim.classList.add('is-on');
      sheet.classList.add('is-on');
    });
  }

  function closeGroupSheet() {
    var sheet = $('#group-sheet');
    var scrim = $('#group-scrim');
    if (!sheet || !scrim) return;
    sheet.classList.remove('is-on');
    scrim.classList.remove('is-on');
    setTimeout(function () { sheet.hidden = true; scrim.hidden = true; }, 260);
    groupPicked = {};
    groupConfirm = '';
  }

  function actBtn(label, cls, act) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.dataset.act = act;
    b.textContent = label;
    return b;
  }

  function renderGroupSheet() {
    if (!me) return;
    var titleEl = $('#group-title');
    if (titleEl) {
      titleEl.textContent = groupMode === 'new' ? 'مجموعة جديدة' : (groupMode === 'info' ? 'المجموعة' : 'إضافة أعضاء');
    }
    var peopleEl = $('#group-people');
    var actionsEl = $('#group-actions');
    var countEl = $('#group-count');
    if (!peopleEl || !actionsEl) return;
    peopleEl.innerHTML = '';
    actionsEl.innerHTML = '';

    var members = groupMode === 'info' ? groupMembers() : [];
    var owner = (threadConv && threadConv.ownerUid) || '';
    var q = norm(groupFilter);
    var rows = [];
    var book = usersBook || {};

    Object.keys(book).forEach(function (uid) {
      if (uid === me.uid) return;
      if (!knownUser(uid)) return;
      var isMember = members.indexOf(uid) !== -1;
      if (groupMode === 'info' && !isMember) return;
      if (groupMode === 'add' && isMember) return;
      var p = personOf(uid);
      var hay = norm(p.name + ' ' + p.handle);
      if (q && hay.indexOf(q) === -1) return;
      rows.push({ uid: uid, p: p });
    });
    rows.sort(function (a, b) { return a.p.name.localeCompare(b.p.name); });

    if (countEl) {
      if (groupMode === 'new') {
        var n = Object.keys(groupPicked).length;
        countEl.textContent = n ? (n + ' مختار') : 'اختار الأعضاء';
      } else {
        countEl.textContent = members.length + ' عضو';
      }
    }

    if (!rows.length) {
      var none = document.createElement('div');
      none.className = 'crow__none';
      none.textContent = groupMode === 'info'
        ? 'مفيش أعضاء غيرك'
        : (groupMode === 'add' ? 'مفيش حد تاني تضيفه' : 'مفيش حد تطابق');
      peopleEl.appendChild(none);
    }

    rows.forEach(function (r) {
      var row = document.createElement('div');
      row.className = 'grow' + (groupPicked[r.uid] ? ' is-picked' : '');
      row.dataset.uid = r.uid;
      row.appendChild(msgAvatarEl(r.p.photo, r.p.name, 'avatar--sm'));

      var body = document.createElement('span');
      body.className = 'grow__body';
      var name = document.createElement('b');
      name.setAttribute('dir', 'auto');
      name.textContent = r.p.name;
      body.appendChild(name);
      if (r.p.handle) {
        var handle = document.createElement('span');
        handle.className = 'grow__handle';
        handle.textContent = '@' + r.p.handle;
        body.appendChild(handle);
      }
      row.appendChild(body);

      var tail = document.createElement('span');
      tail.className = 'grow__tail';
      if (groupMode === 'info') {
        if (owner === r.uid) {
          tail.classList.add('is-owner');
          tail.textContent = 'المالك';
        } else if (me.uid === owner) {
          tail.classList.add('is-x');
          tail.dataset.remove = r.uid;
          tail.setAttribute('role', 'button');
          tail.setAttribute('aria-label', 'شيل من المجموعة');
          tail.textContent = '×';
        }
      } else {
        tail.classList.add(groupPicked[r.uid] ? 'is-on' : 'is-off');
        tail.textContent = groupPicked[r.uid] ? '✓' : '+';
      }
      row.appendChild(tail);
      peopleEl.appendChild(row);
    });

    if (groupMode === 'new') {
      actionsEl.appendChild(actBtn('اعمل المجموعة', 'btn btn--primary', 'create'));
      actionsEl.appendChild(actBtn('إلغاء', 'btn btn--ghost', 'close'));
    } else if (groupMode === 'add') {
      actionsEl.appendChild(actBtn('إضافة', 'btn btn--primary', 'add'));
      actionsEl.appendChild(actBtn('إلغاء', 'btn btn--ghost', 'close'));
    } else {
      if (me.uid === owner) {
        actionsEl.appendChild(actBtn('إضافة أعضاء', 'btn btn--primary', 'addmode'));
        actionsEl.appendChild(actBtn(groupConfirm === 'delete' ? 'متأكد؟ دوس تاني' : 'حذف المجموعة', 'btn btn--ghost btn--danger', 'delete'));
      } else {
        actionsEl.appendChild(actBtn(groupConfirm === 'leave' ? 'متأكد؟ دوس تاني' : 'الخروج من المجموعة', 'btn btn--ghost btn--danger', 'leave'));
      }
      actionsEl.appendChild(actBtn('إغلاق', 'btn btn--ghost', 'close'));
    }
  }

  async function createGroup() {
    if (!me || groupBusy) return;
    var nameEl = $('#group-name');
    var name = ((nameEl && nameEl.value) || '').trim().slice(0, 40);
    var picked = Object.keys(groupPicked);
    if (name.length < 2) { toast('اكتب اسم للمجموعة'); return; }
    if (!picked.length) { toast('اختار عضو واحد على الأقل'); return; }
    if (!fb || !fb.ready) { toast('الرسائل محتاجة اتصال'); return; }
    groupBusy = true;
    try {
      var cid = await fb.createGroupDoc({
        kind: 'group',
        ownerUid: me.uid,
        name: name,
        photo: groupPhoto || '',
        participants: [me.uid].concat(picked)
      });
      groupBusy = false;
      closeGroupSheet();
      openThread(cid);
    } catch (e) {
      groupBusy = false;
      toast(msgFailLine('عمل المجموعة', msgFail('create group', e)));
    }
  }

  async function addGroupMembers() {
    var picked = Object.keys(groupPicked);
    if (!picked.length) { toast('اختار حد تضيفه'); return; }
    if (!threadId) return;
    var parts = groupMembers().concat(picked).filter(function (v, i, a) { return a.indexOf(v) === i; });
    try {
      await fb.setConversationFields(threadId, { participants: parts });
      if (threadConv) threadConv.participants = parts;
      groupPicked = {};
      groupMode = 'info';
      renderGroupSheet();
      paintThreadHead();
      toast('اتضافوا للمجموعة');
    } catch (e) {
      toast(msgFailLine('إضافة الأعضاء', msgFail('add members', e)));
    }
  }

  async function removeGroupMember(uid) {
    if (!threadId || !uid) return;
    var parts = groupMembers();
    if (parts.length <= 2) { toast('المجموعة محتاجة عضوين على الأقل'); return; }
    var next = parts.filter(function (p) { return p !== uid; });
    try {
      await fb.setConversationFields(threadId, { participants: next });
      if (threadConv) threadConv.participants = next;
      renderGroupSheet();
      paintThreadHead();
      toast('اتشال من المجموعة');
    } catch (e) {
      toast(msgFailLine('شيل العضو', msgFail('remove member', e)));
    }
  }

  async function leaveGroup() {
    if (!threadId || !me) return;
    var next = groupMembers().filter(function (p) { return p !== me.uid; });
    try {
      await fb.setConversationFields(threadId, { participants: next });
      closeGroupSheet();
      closeThread();
      showView('messages');
      toast('خرجت من المجموعة');
    } catch (e) {
      toast(msgFailLine('الخروج من المجموعة', msgFail('leave group', e)));
    }
  }

  async function deleteGroup() {
    if (!threadId) return;
    try {
      await fb.deleteConversation(threadId);
      closeGroupSheet();
      closeThread();
      showView('messages');
      toast('اتحذفت المجموعة');
    } catch (e) {
      toast(msgFailLine('حذف المجموعة', msgFail('delete group', e)));
    }
  }

  function wireGroupSheet() {
    var sheet = $('#group-sheet');
    if (!sheet) return;

    sheet.addEventListener('click', function (e) {
      var removeEl = e.target.closest('[data-remove]');
      if (removeEl) { removeGroupMember(removeEl.dataset.remove); return; }

      var act = e.target.closest('[data-act]');
      if (!act) {
        var row = e.target.closest('.grow');
        if (row && row.dataset.uid && groupMode !== 'info') {
          var uid = row.dataset.uid;
          if (groupPicked[uid]) delete groupPicked[uid];
          else groupPicked[uid] = true;
          renderGroupSheet();
        }
        return;
      }

      var what = act.dataset.act;
      if (what === 'close') { closeGroupSheet(); return; }
      if (what === 'create') { createGroup(); return; }
      if (what === 'add') { addGroupMembers(); return; }
      if (what === 'addmode') { openGroupSheet('add'); return; }
      if (what === 'delete' || what === 'leave') {
        if (groupConfirm !== what) {
          groupConfirm = what;
          renderGroupSheet();
          return;
        }
        if (what === 'delete') deleteGroup();
        else leaveGroup();
      }
    });

    var nameEl = $('#group-name');
    if (nameEl) {
      nameEl.addEventListener('input', function () {
        fillAvatar($('#group-avatar'), groupPhoto, nameEl.value.trim() || 'م');
      });
    }
    var photoBtn = $('#group-photo-btn');
    var photoInput = $('#group-photo-input');
    if (photoBtn && photoInput) {
      photoBtn.addEventListener('click', function () { photoInput.click(); });
      photoInput.addEventListener('change', async function () {
        var f = this.files && this.files[0];
        if (!f) return;
        if (f.type && f.type.indexOf('image/') !== 0) { toast('اختار صورة'); return; }
        try {
          groupPhoto = await shrinkImage(f, 200);
          fillAvatar($('#group-avatar'), groupPhoto, ($('#group-name').value || '').trim() || 'م');
        } catch (e) { toast('الصورة دي مش قابلة للاستخدام'); }
        this.value = '';
      });
    }
    var searchEl = $('#group-search');
    if (searchEl) {
      searchEl.addEventListener('input', function () {
        groupFilter = searchEl.value;
        renderGroupSheet();
      });
    }
    var scrim = $('#group-scrim');
    if (scrim) scrim.addEventListener('click', closeGroupSheet);
    var close = $('#group-close');
    if (close) close.addEventListener('click', closeGroupSheet);
  }

  /* --------------------------------------------------------------- stories */

  var storyGroups = [];      // [{ uid, name, photo, items, rank, newest }]
  var storySeen = {};        // storyId -> true
  var storyQueue = [];       // [{ g, s }] in viewing order
  var storyAt = 0;
  var storyTimer = null;
  var storySoundTimer = null;   // keeps a video story's own sound on while it plays
  var STORY_MS = 5200;

  function storyAlive(s) {
    // a story is a photo, a recorded video, or words on a colour
    if (!s || (!s.photo && !s.video && !String(s.text || '').trim())) return false;
    var exp = asDate(s.expiresAt);
    return !exp || exp.getTime() > Date.now();
  }

  function storyAgo(ts) {
    var d = asDate(ts);
    if (!d) return '';
    var mins = Math.floor((Date.now() - d.getTime()) / 60000);
    if (mins < 1) return 'دلوقتي';
    if (mins < 60) return 'من ' + mins + ' دقيقة';
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) return 'من ' + hrs + ' ساعة';
    return 'من ' + Math.floor(hrs / 24) + ' يوم';
  }

  function followedUids() {
    var out = {};
    allItems().forEach(function (i) {
      if (i.authorId && isFollowing({ name: i.channel, uid: i.authorId })) out[i.authorId] = true;
    });
    return out;
  }

  async function loadStories() {
    if (!fb || !fb.ready) { renderStories(); return; }
    try {
      var rows = await fb.listStories(60);
      var byUid = {};
      var order = [];
      (rows || []).filter(storyAlive).forEach(function (s) {
        if (!s.uid) return;
        if (!byUid[s.uid]) { byUid[s.uid] = { uid: s.uid, items: [] }; order.push(s.uid); }
        byUid[s.uid].items.push(s);
      });
      var followed = followedUids();
      storyGroups = order.map(function (uid) {
        var g = byUid[uid];
        g.items.sort(function (a, b) { return (asDate(b.at) || 0) - (asDate(a.at) || 0); });
        var p = personOf(uid);
        g.name = p.name;
        g.photo = p.photo;
        g.rank = (me && uid === me.uid) ? 0 : (followed[uid] ? 1 : 2);
        g.newest = asDate(g.items[0].at) || 0;
        return g;
      });
      storyGroups.sort(function (a, b) { return a.rank - b.rank || b.newest - a.newest; });
    } catch (e) {
      storyGroups = storyGroups || [];
    }
    renderStories();
    refreshStorySeen();
  }

  // what he has already watched, so a ring only stays lit while something in it is new
  async function refreshStorySeen() {
    if (!me || !fb || !fb.ready) return;
    var todo = [];
    storyGroups.forEach(function (g) {
      g.items.forEach(function (s) { if (s.id && !storySeen[s.id]) todo.push(s); });
    });
    todo = todo.slice(0, 40);
    var changed = false;
    for (var i = 0; i < todo.length; i++) {
      try {
        var ids = await fb.listStoryViews(todo[i].id, 60);
        if (ids && ids.indexOf(me.uid) >= 0) { storySeen[todo[i].id] = true; changed = true; }
      } catch (e) { /* a story he cannot read views for stays lit */ }
    }
    if (changed) renderStories();
  }

  function groupHasNew(g) {
    return g.items.some(function (s) { return !storySeen[s.id]; });
  }

  function storyRing(photo, name, extra) {
    var ring = document.createElement('span');
    ring.className = 'scell__ring' + (extra || '');
    var av = document.createElement('span');
    av.className = 'scell__av';
    if (photo) {
      var img = document.createElement('img');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.src = photo;
      av.appendChild(img);
    } else {
      av.textContent = initial(name || '');
    }
    ring.appendChild(av);
    return ring;
  }

  function storyCell(g) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'scell';
    b.dataset.uid = g.uid;
    var ring = storyRing(g.photo, g.name, groupHasNew(g) ? '' : ' is-seen');
    b.appendChild(ring);
    var n = document.createElement('span');
    n.className = 'scell__name';
    n.setAttribute('dir', 'auto');
    n.textContent = g.name;
    b.appendChild(n);
    return b;
  }

  function storyCellMine(g) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'scell scell--mine';
    if (g) b.dataset.uid = g.uid; else b.dataset.add = '1';
    var ring = storyRing(myPhoto(), myName(), g ? (groupHasNew(g) ? '' : ' is-seen') : ' is-add');
    var plus = document.createElement('span');
    plus.className = 'scell__plus';
    plus.innerHTML = '<svg class="icon"><use href="#i-plus"></use></svg>';
    plus.setAttribute('role', 'button');
    plus.setAttribute('aria-label', 'ستوري جديد');
    // the plus posts a new story even when there is already one of his own
    plus.addEventListener('click', function (e) {
      e.stopPropagation();
      openStoryMenu();
    });
    ring.appendChild(plus);
    b.appendChild(ring);
    var n = document.createElement('span');
    n.className = 'scell__name';
    n.textContent = 'ستوريك';
    b.appendChild(n);
    return b;
  }

  function renderStories() {
    var box = $('#stories');
    var row = $('#stories-row');
    if (!box || !row) return;
    row.innerHTML = '';
    var mine = null;
    storyGroups.forEach(function (g) { if (me && g.uid === me.uid) mine = g; });
    if (me) row.appendChild(storyCellMine(mine));
    storyGroups.forEach(function (g) {
      if (me && g.uid === me.uid) return;
      row.appendChild(storyCell(g));
    });
    box.hidden = !(me || storyGroups.length);
  }

  function openStories(uid) {
    var start = 0;
    for (var i = 0; i < storyGroups.length; i++) {
      if (storyGroups[i].uid === uid) { start = i; break; }
    }
    storyQueue = [];
    for (var k = 0; k < storyGroups.length; k++) {
      var g = storyGroups[(start + k) % storyGroups.length];
      g.items.forEach(function (s) { storyQueue.push({ g: g, s: s }); });
    }
    if (!storyQueue.length) return;
    var view = $('#story-view');
    if (!view) return;
    view.hidden = false;
    requestAnimationFrame(function () { view.classList.add('is-on'); });
    showStory(0);
  }

  function showStory(i) {
    if (i < 0 || i >= storyQueue.length) { closeStories(); return; }
    storyAt = i;
    var cell = storyQueue[i];
    var s = cell.s;
    var g = cell.g;
    var img = $('#sv-img');
    var vid = $('#sv-video');
    var isVideo = !!(s.video);
    if (isVideo) {
      if (img) { img.hidden = true; img.removeAttribute('src'); }
      if (vid) {
        vid.hidden = false;
        vid.muted = false;
        vid.volume = 1;
        vid.src = s.video;
        try { vid.currentTime = 0; } catch (e) { }
        var pr = vid.play();
        if (pr && pr.catch) pr.catch(function () { });
      }
    } else {
      if (vid) {
        try { vid.pause(); } catch (e) { }
        vid.hidden = true;
        vid.onended = null;
        vid.removeAttribute('src');
      }
      if (img) {
        if (s.photo) { img.hidden = false; img.src = s.photo; }
        else { img.hidden = true; img.removeAttribute('src'); }
      }
      if (storySoundTimer) { clearInterval(storySoundTimer); storySoundTimer = null; }
    }
    var txtEl = $('#sv-text');
    if (txtEl) {
      var words = String(s.text || '').trim();
      if (!isVideo && !s.photo && words) {
        txtEl.hidden = false;
        txtEl.textContent = words;
        txtEl.style.background = s.color || STORY_COLORS[0].bg;
        txtEl.style.color = s.ink || STORY_COLORS[0].ink;
      } else {
        txtEl.hidden = true;
        txtEl.textContent = '';
      }
    }
    var nameEl = $('#sv-name');
    if (nameEl) nameEl.textContent = g.name;
    var timeEl = $('#sv-time');
    if (timeEl) timeEl.textContent = storyAgo(s.at);
    fillAvatar($('#sv-avatar'), g.photo, g.name);

    // your own story tells you how many people watched it; someone else's does not
    var viewsEl = $('#sv-views');
    if (viewsEl) {
      viewsEl.hidden = true;
      viewsEl.textContent = '';
      if (me && g.uid === me.uid && fb && fb.ready && fb.listStoryViews && s.id) {
        (function (sid) {
          fb.listStoryViews(sid, 200).then(function (ids) {
            var cur = storyQueue[storyAt];
            if (!cur || !cur.s || cur.s.id !== sid) return;
            var n = (ids || []).length;
            viewsEl.textContent = n === 1 ? 'مشاهدة واحدة' : (fmt(n) + ' مشاهدة');
            viewsEl.hidden = false;
          }).catch(function () { });
        })(s.id);
      }
    }

    var bars = $('#sv-bars');
    if (bars) {
      bars.innerHTML = '';
      var cur = -1;
      g.items.forEach(function (item, idx) { if (item.id === s.id) cur = idx; });
      g.items.forEach(function (item, idx) {
        var bar = document.createElement('span');
        bar.className = 'sv__bar';
        var fill = document.createElement('span');
        fill.className = 'sv__fill';
        if (idx < cur) fill.style.width = '100%';
        else if (idx === cur) {
          fill.classList.add('is-running');
          fill.style.animationDuration = STORY_MS + 'ms';
        }
        bar.appendChild(fill);
        bars.appendChild(bar);
      });
    }
    markStorySeen(s);
    clearTimeout(storyTimer);
    storyTimer = null;
    if (isVideo && vid) {
      // a video story runs to its own end, and the bar fills over that same length
      var stretch = function () {
        var ms = Math.min(30000, Math.max(1500, (vid.duration || 5) * 1000));
        var fill = bars ? bars.querySelector('.sv__fill.is-running') : null;
        if (fill) fill.style.animationDuration = ms + 'ms';
      };
      vid.onloadedmetadata = stretch;
      vid.onended = function () { showStory(storyAt + 1); };
      // the story's own sound: nothing else in the app may leave it silent
      vid.onloadeddata = function () { vid.muted = false; vid.volume = 1; };
      vid.oncanplay = function () { vid.muted = false; vid.volume = 1; if (vid.paused) { var r = vid.play(); if (r && r.catch) r.catch(function () { }); } };
      // a story is his own voice: while it is open, nothing leaves it silent
      if (storySoundTimer) clearInterval(storySoundTimer);
      storySoundTimer = setInterval(function () {
        var v = $('#sv-video');
        if (!v || v.hidden) { clearInterval(storySoundTimer); storySoundTimer = null; return; }
        if (v.muted) v.muted = false;
        if (v.volume !== 1) v.volume = 1;
        if (v.paused && v.readyState >= 2) { var p2 = v.play(); if (p2 && p2.catch) p2.catch(function () { }); }
      }, 500);
      if (vid.readyState >= 1) stretch();
    } else {
      storyTimer = setTimeout(function () { showStory(storyAt + 1); }, STORY_MS);
    }
  }

  function markStorySeen(s) {
    if (!me || !s || !s.id || storySeen[s.id]) return;
    storySeen[s.id] = true;
    if (fb && fb.ready) {
      try { fb.markStorySeen(s.id, me.uid).catch(function () { }); } catch (e) { }
    }
    renderStories();
  }

  function closeStories() {
    clearTimeout(storyTimer);
    storyTimer = null;
    if (storySoundTimer) { clearInterval(storySoundTimer); storySoundTimer = null; }
    var view = $('#story-view');
    if (!view) return;
    view.classList.remove('is-on');
    setTimeout(function () {
      view.hidden = true;
      var img = $('#sv-img');
      if (img) img.removeAttribute('src');
      var vid = $('#sv-video');
      if (vid) {
        try { vid.pause(); } catch (e) { }
        vid.onended = null;
        vid.onloadedmetadata = null;
        vid.removeAttribute('src');
      }
    }, 220);
  }

  // a story photo only needs to be phone-sized; long edge capped, JPEG, well under the rule's limit
  function shrinkStory(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var max = 1080;
        var scale = Math.min(1, max / Math.max(img.width || 1, img.height || 1));
        var w = Math.max(1, Math.round((img.width || max) * scale));
        var h = Math.max(1, Math.round((img.height || max) * scale));
        var c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        try { URL.revokeObjectURL(url); } catch (e) { }
        var q = 0.74;
        var out = c.toDataURL('image/jpeg', q);
        while (out.length > 700000 && q > 0.4) {
          q -= 0.1;
          out = c.toDataURL('image/jpeg', q);
        }
        if (out.length > 860000) {
          var c2 = document.createElement('canvas');
          var s2 = 720 / Math.max(w, h);
          c2.width = Math.max(1, Math.round(w * s2));
          c2.height = Math.max(1, Math.round(h * s2));
          c2.getContext('2d').drawImage(c, 0, 0, c2.width, c2.height);
          out = c2.toDataURL('image/jpeg', 0.6);
        }
        if (!out || out.length < 200) { reject(new Error('empty')); return; }
        resolve(out);
      };
      img.onerror = function () {
        try { URL.revokeObjectURL(url); } catch (e) { }
        reject(new Error('decode'));
      };
      img.src = url;
    });
  }

  // the plus on the stories rail asks what kind of story, the way a status composer does
  function openStoryMenu() {
    if (!me) { promptSignIn('عشان تنشر ستوري، سجّل دخولك الأول'); return; }
    openPicker('ستوري جديد', [
      { id: 'photo', label: 'صورة من المعرض' },
      { id: 'video', label: 'فيديو من المعرض' },
      { id: 'text', label: 'كلام من غير صورة' },
      { id: 'record', label: 'سجّل فيديو بصوتك' }
    ], '', function (id) {
      if (id === 'photo') { var i = $('#story-input'); if (i) i.click(); return; }
      if (id === 'video') { var v = $('#story-video-input'); if (v) v.click(); return; }
      if (id === 'text') { openStoryPreview({ kind: 'text' }); return; }
      startStoryRec();
    });
  }

  /* ------------------------------------------------ story preview + publish */

  // six backgrounds a words-only story can sit on, each with the ink that reads on it
  var STORY_COLORS = [
    { bg: 'linear-gradient(150deg,#d9b25f,#c1973f)', ink: '#0a0d11' },
    { bg: 'linear-gradient(150deg,#1f6feb,#0b3d91)', ink: '#f5f1e8' },
    { bg: 'linear-gradient(150deg,#16a34a,#0f5132)', ink: '#f5f1e8' },
    { bg: 'linear-gradient(150deg,#e11d48,#7f1d3a)', ink: '#f5f1e8' },
    { bg: 'linear-gradient(150deg,#7c3aed,#4c1d95)', ink: '#f5f1e8' },
    { bg: 'linear-gradient(150deg,#f5f1e8,#d8d2c4)', ink: '#0a0d11' }
  ];

  var storyPreview = null;      // { kind, photo, file, videoUrl, color, ink }

  function renderStoryColors() {
    var box = $('#sp-colors');
    if (!box) return;
    box.innerHTML = '';
    var chosen = (storyPreview && storyPreview.color) || STORY_COLORS[0].bg;
    STORY_COLORS.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'sprev__swatch' + (c.bg === chosen ? ' is-on' : '');
      b.style.background = c.bg;
      b.setAttribute('aria-label', 'لون الخلفية');
      b.addEventListener('click', function () {
        if (!storyPreview) return;
        storyPreview.color = c.bg;
        storyPreview.ink = c.ink;
        var tw = $('#sp-textwrap');
        if (tw) { tw.style.background = c.bg; tw.style.color = c.ink; }
        $$('#sp-colors .sprev__swatch').forEach(function (x) { x.classList.remove('is-on'); });
        b.classList.add('is-on');
      });
      box.appendChild(b);
    });
  }

  function openStoryPreview(p) {
    storyPreview = Object.assign({ kind: 'photo' }, p || {});
    if (storyPreview.kind === 'text') {
      storyPreview.color = storyPreview.color || STORY_COLORS[0].bg;
      storyPreview.ink = storyPreview.ink || STORY_COLORS[0].ink;
    }
    var box = $('#story-preview');
    if (!box) return;
    var img = $('#sp-img'), vid = $('#sp-video'), tw = $('#sp-textwrap');
    if (img) {
      img.hidden = storyPreview.kind !== 'photo';
      if (storyPreview.kind === 'photo') img.src = storyPreview.photo || ''; else img.removeAttribute('src');
    }
    if (vid) {
      vid.hidden = storyPreview.kind !== 'video';
      if (storyPreview.kind === 'video' && storyPreview.videoUrl) { vid.src = storyPreview.videoUrl; try { vid.play(); } catch (e) { } }
      else { try { vid.pause(); } catch (e) { } vid.removeAttribute('src'); }
    }
    if (tw) {
      tw.hidden = storyPreview.kind !== 'text';
      tw.style.background = storyPreview.color || '';
      tw.style.color = storyPreview.ink || '';
    }
    if (storyPreview.kind === 'text') {
      var ta = $('#sp-text');
      if (ta) { ta.value = ''; ta.style.color = storyPreview.ink || ''; setTimeout(function () { try { ta.focus(); } catch (e) { } }, 120); }
      renderStoryColors();
    }
    box.hidden = false;
    requestAnimationFrame(function () { box.classList.add('is-on'); });
  }

  function closeStoryPreview() {
    var box = $('#story-preview');
    var vid = $('#sp-video');
    if (vid) { try { vid.pause(); } catch (e) { } vid.removeAttribute('src'); }
    if (storyPreview && storyPreview.videoUrl) { try { URL.revokeObjectURL(storyPreview.videoUrl); } catch (e) { } }
    storyPreview = null;
    if (!box) return;
    box.classList.remove('is-on');
    setTimeout(function () { box.hidden = true; }, 200);
  }

  async function publishStoryPreview() {
    var p = storyPreview;
    if (!p || !me) return;
    var btn = $('#sp-publish');
    if (btn) btn.disabled = true;
    try {
      if (p.kind === 'text') {
        var ta = $('#sp-text');
        var words = String(ta ? ta.value : '').trim().slice(0, 200);
        if (!words) { toast('اكتب حاجة الأول'); return; }
        await fb.createStory({
          uid: me.uid,
          name: myName() || '',
          text: words,
          color: p.color,
          ink: p.ink,
          expiresAt: fb.storyExpiry(24)
        });
      } else if (p.kind === 'video') {
        if (!p.file) return;
        toast('بنرفع الفيديو...');
        var up = await upUpload(p.file, { title: 'ستوري', category: 'religion' }, function (n) {
          toast('بنرفع الفيديو... ' + n + '%');
        });
        await fb.createStory({
          uid: me.uid,
          name: myName() || '',
          video: up.url,
          poster: up.poster_url || '',
          expiresAt: fb.storyExpiry(24)
        });
      } else {
        if (!p.photo) return;
        await fb.createStory({
          uid: me.uid,
          name: myName() || '',
          photo: p.photo,
          expiresAt: fb.storyExpiry(24)
        });
      }
      closeStoryPreview();
      toast('الستوري اتنشر — هيختفي بعد ٢٤ ساعة');
      await storyPosted();
    } catch (e) {
      toast(msgFailLine('نشر الستوري', msgFail('story', e)));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function storyPosted() {
    return loadStories().then(function () {
      var mine = null;
      storyGroups.forEach(function (g) { if (me && g.uid === me.uid) mine = g; });
      if (mine) openStories(mine.uid);
    });
  }

  async function addStoryFile(file) {
    if (!me) { promptSignIn('عشان تنشر ستوري، سجّل دخولك الأول'); return; }
    if (!file) return;
    if (file.type && file.type.indexOf('image/') !== 0) { toast('ده مش صورة — اختار صورة أو فيديو'); return; }
    if (!fb || !fb.ready) { toast('الستوري محتاج اتصال'); return; }
    toast('بنجهز الستوري...');
    try {
      var photo = await shrinkStory(file);
      openStoryPreview({ kind: 'photo', photo: photo });
    } catch (e) {
      toast(msgFailLine('قراءة الصورة', msgFail('story', e)));
    }
  }

  // a story video is bytes, so it goes to the same place the app already puts video bytes:
  // the upload worker. only the returned url and poster live in the story document.
  async function addStoryVideo(file) {
    if (!me) { promptSignIn('عشان تنشر ستوري، سجّل دخولك الأول'); return; }
    if (!file) return;
    if (!fb || !fb.ready) { toast('الستوري محتاج اتصال'); return; }
    if (file.size > 40 * 1024 * 1024) { toast('الفيديو كبير — سجّل واحد أقصر'); return; }
    var url = '';
    try { url = URL.createObjectURL(file); } catch (e) { url = ''; }
    openStoryPreview({ kind: 'video', file: file, videoUrl: url });
  }

  /* -------------------------------------------------- story recorder (camera + mic) */

  var STORY_REC_MAX = 20000;   // twenty seconds, short like a status
  var rec = null;

  function storyRecSupported() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  }

  function recMimeType() {
    var tries = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4',
      'video/webm;codecs=vp8,opus', 'video/webm'];
    for (var i = 0; i < tries.length; i++) {
      try { if (window.MediaRecorder.isTypeSupported(tries[i])) return tries[i]; } catch (e) { }
    }
    return '';
  }

  function recClock(ms) {
    var total = Math.max(0, Math.round(ms / 1000));
    var m = Math.floor(total / 60);
    var sec = total % 60;
    return m + ':' + (sec < 10 ? '0' : '') + sec;
  }

  function recReset() {
    if (!rec) return;
    if (rec.tick) clearInterval(rec.tick);
    if (rec.mr && rec.mr.state !== 'inactive') { try { rec.mr.stop(); } catch (e) { } }
    if (rec.stream) rec.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { } });
    if (rec.url) { try { URL.revokeObjectURL(rec.url); } catch (e) { } }
    rec = null;
  }

  async function startStoryRec() {
    if (!me) { promptSignIn('عشان تنشر ستوري، سجّل دخولك الأول'); return; }
    if (!storyRecSupported()) { toast('المتصفح ده مش بيسجّل فيديو — اختار فيديو من المعرض'); return; }
    var box = $('#story-rec');
    var prev = $('#srec-preview');
    if (!box || !prev) return;
    recReset();
    box.hidden = false;
    requestAnimationFrame(function () { box.classList.add('is-on'); });
    $('#srec-review').hidden = true;
    $('#srec-foot').hidden = false;
    $('#srec-bar').hidden = true;
    $('#srec-fill').style.width = '0%';
    $('#srec-start').hidden = false;
    $('#srec-stop').hidden = true;
    $('#srec-hint').hidden = false;
    $('#srec-time').textContent = '0:00 / 0:20';
    prev.classList.remove('is-review');
    prev.loop = false;
    prev.muted = true;
    prev.removeAttribute('src');
    var stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 1280 } },
        audio: { echoCancellation: true, noiseSuppression: true }
      });
    } catch (e) {
      closeStoryRec();
      toast('محتاج إذن الكاميرا والميكروفون عشان تسجّل');
      return;
    }
    if (box.hidden) {   // he closed it while the browser was asking
      stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { } });
      return;
    }
    rec = { stream: stream, mr: null, chunks: [], startedAt: 0, tick: null, url: null, blob: null };
    prev.srcObject = stream;
    var p = prev.play();
    if (p && p.catch) p.catch(function () { });
  }

  function storyRecStart() {
    if (!rec || rec.mr) return;
    var mime = recMimeType();
    var opts = { videoBitsPerSecond: 1200000, audioBitsPerSecond: 64000 };
    if (mime) opts.mimeType = mime;
    var mr = null;
    try { mr = new MediaRecorder(rec.stream, opts); } catch (e) {
      try { mr = new MediaRecorder(rec.stream); } catch (e2) { mr = null; }
    }
    if (!mr) { toast('التسجيل مش شغال على الجهاز ده'); return; }
    rec.mr = mr;
    rec.chunks = [];
    mr.ondataavailable = function (ev) { if (ev.data && ev.data.size) rec.chunks.push(ev.data); };
    mr.onstop = storyRecDone;
    try { mr.start(); } catch (e) { toast('التسجيل مش شغال على الجهاز ده'); rec.mr = null; return; }
    rec.startedAt = Date.now();
    $('#srec-start').hidden = true;
    $('#srec-stop').hidden = false;
    $('#srec-bar').hidden = false;
    $('#srec-hint').hidden = true;
    rec.tick = setInterval(function () {
      if (!rec) return;
      var ms = Date.now() - rec.startedAt;
      $('#srec-fill').style.width = Math.min(100, (ms / STORY_REC_MAX) * 100) + '%';
      $('#srec-time').textContent = recClock(ms) + ' / 0:20';
      if (ms >= STORY_REC_MAX) storyRecStop();
    }, 120);
  }

  function storyRecStop() {
    if (!rec || !rec.mr) return;
    if (rec.tick) { clearInterval(rec.tick); rec.tick = null; }
    try { rec.mr.stop(); } catch (e) { }
  }

  function storyRecDone() {
    if (!rec) return;
    var type = (rec.mr && rec.mr.mimeType) || 'video/webm';
    var blob = new Blob(rec.chunks, { type: type });
    if (rec.stream) {
      rec.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { } });
      rec.stream = null;
    }
    var prev = $('#srec-preview');
    if (!blob.size) {
      toast('التسجيل طلع فاضي — جرّب تاني');
      closeStoryRec();
      return;
    }
    rec.blob = blob;
    if (rec.url) { try { URL.revokeObjectURL(rec.url); } catch (e) { } }
    rec.url = URL.createObjectURL(blob);
    if (prev) {
      try { prev.pause(); } catch (e) { }
      prev.srcObject = null;
      prev.classList.add('is-review');
      prev.muted = false;
      prev.volume = 1;
      prev.loop = true;
      prev.src = rec.url;
      var p = prev.play();
      if (p && p.catch) p.catch(function () { });
    }
    $('#srec-foot').hidden = true;
    $('#srec-bar').hidden = true;
    $('#srec-review').hidden = false;
    $('#srec-hint').hidden = true;
    $('#srec-time').textContent = recClock((Date.now() - rec.startedAt)) + ' / 0:20';
  }

  function closeStoryRec() {
    var box = $('#story-rec');
    if (box && !box.hidden) {
      box.classList.remove('is-on');
      setTimeout(function () { box.hidden = true; }, 200);
    }
    var prev = $('#srec-preview');
    if (prev) {
      try { prev.pause(); } catch (e) { }
      prev.srcObject = null;
      prev.removeAttribute('src');
      prev.classList.remove('is-review');
      prev.loop = false;
    }
    recReset();
  }

  function storyRecPost() {
    if (!rec || !rec.blob) return;
    var blob = rec.blob;
    closeStoryRec();
    addStoryVideo(blob);
  }

  /* --------------------------------------------------------------- settings */

  // the three plain pages: real documents, laid out as headings and paragraphs so they
  // read properly on a phone instead of one long block
  var PAGES = {
    about: {
      title: 'عن ينفع',
      titleEn: 'About Yanfa3',
      blocks: [
        { h: 'ينفع إيه', p: [
          'ينفع تطبيق فيديوهات قصيرة للمحتوى اللي بيفيد: دين، علم، مهارات، وحاجات تتعلمها في دقيقة.',
          'الفيديو بيطلع لكل الناس في الفيد، والتفاعل بيبقى على حسابك. تقدر تحفظ، تعمل ريبوست، تتابع اللي بتحبه، وتبعت فيديو لحد في رسالة.'
        ] },
        { h: 'اللي شغال دلوقتي', p: [
          'فيد للفيديوهات، ورفع من التليفون بغلاف وعنوان وقسم، وخاصية الفيديو الخاص اللي بيقعد على جهازك.',
          'حساب باسم وصورة ونبذة، ومتابعة، وإعجاب، وتعليقات، وريبوست، ومحفوظات.',
          'رسائل بين شخصين، ومجموعات، وستوريز بتختفي بعد يوم.',
          'إشعارات لما حد يتابعك أو يعمل إعجاب أو تعليق، وعدّاد مشاهدات على كل فيديو.',
          'عربي وإنجليزي، وثيمات، ووضع ليلي.'
        ] },
        { h: 'اللي لسه بنشتغل عليه', p: [
          'تحسينات في السرعة، وتجربة أول فتحة للحساب، وتنظيم أفضل للإشعارات، وحاجات تانية جاية.',
          'التطبيق لسه في أول طريقه، وكل حاجة بتتحسن على طول.'
        ] },
        { h: 'مين بيعمله', p: [
          'ينفع بيتم تطويره بواسطة د. محمد سعد عثمان، من Eto Group، Eto.education.'
        ] }
      ],
      blocksEn: [
        { h: 'What Yanfa3 is for', p: [
          'Yanfa3 is a short-video app for content that benefits you: faith, knowledge, skills, things you learn in a minute.',
          'Videos go out to everyone in the feed, and your activity lives on your account. You can save, repost, follow whoever you like, and send a video to someone as a message.'
        ] },
        { h: 'What works today', p: [
          'A video feed, uploading from your phone with a cover, a title and a category, and private videos that stay on your device.',
          'An account with a name, a photo and a bio, following, likes, comments, reposts and saves.',
          'Messages between two people, groups, and stories that disappear after a day.',
          'Notifications when someone follows you, likes or comments, and a view count on every video.',
          'Arabic and English, themes, and a dark mode.'
        ] },
        { h: 'What is still being built', p: [
          'Speed work, a better first-run experience, tidier notifications, and more after that.',
          'The app is young, and it improves all the time.'
        ] },
        { h: 'Who makes it', p: [
          'Yanfa3 is being developed by Dr. Mohammed Saad Osman, by Eto Group, Eto.education.'
        ] }
      ]
    },

    privacy: {
      title: 'الخصوصية',
      titleEn: 'Privacy',
      blocks: [
        { h: 'إيه اللي بنجمعه', p: [
          'بيانات الحساب: الاسم اللي بتكتبه، اسم المستخدم، الصورة، والنيذة والتفاصيل واللينك لو كتبتهم.',
          'المحتوى بتاعك: الفيديوهات اللي بترفعها، والتعليقات، والإعجابات، والمتابعات، والريبوستات، والرسائل اللي بتبعتها.',
          'بيانات الجهاز والاستخدام: نوع الجهاز والمتصفح، وأوقات الاستخدام، وأي مشاكل بتظهر، عشان نقدر نصلّح.'
        ] },
        { h: 'ليه بنجمعها', p: [
          'عشان التطبيق يشتغل: حسابك يظهر، وفيديوهاتك توصل، والتفاعل يتسجّل، والرسائل توصل لصاحبها.',
          'وعشان نعرف نصلّح المشاكل ونحسّن التطبيق.'
        ] },
        { h: 'فين بتتخزن', p: [
          'البيانات بتتخزن على Firebase من Google Cloud، في مراكز بيانات في أوروبا.',
          'مفيش بيع للبيانات ولا مشاركة مع أطراف تالتة غير مزوّد الاستضافة اللي بيشغّل الخدمة.'
        ] },
        { h: 'مين بيشوف إيه', p: [
          'بياناتك العامة — الاسم، اسم المستخدم، الصورة، النبذة، والفيديوهات — أي حد في التطبيق يقدر يشوفها.',
          'الرسائل بينك وبين اللي بتحادثه بس.',
          'المحفوظات والإعجابات بتفضل على جهازك، وبتتزامن مع حسابك وانت داخل.',
          'الإبلاغات بيقراها صاحب التطبيق عشان يراجعها.'
        ] },
        { h: 'مدة الاحتفاظ', p: [
          'البيانات بتفضل موجودة طول ما حسابك مفتوح. الستوريز بتختفي بعد يوم.',
          'لو طلبت حذف حسابك، بنشيل بياناتك وحسابك.'
        ] },
        { h: 'الحذف والتحكم', p: [
          'تقدر تمسح أي فيديو من حسابك في أي وقت، وتقدر تخرج من الحساب.',
          'لو عايز حسابك يتمسح بالكامل، ابعت طلب من صفحة الإعدادات وهننفذه.'
        ] },
        { h: 'تغييرات', p: [
          'لو الصفحة دي اتغيرت، هنوضح التغيير في التطبيق.'
        ] }
      ],
      blocksEn: [
        { h: 'What we collect', p: [
          'Account details: the name you write, your username, your photo, and your bio, details and link if you add them.',
          'Your content: the videos you upload, comments, likes, follows, reposts and the messages you send.',
          'Device and usage data: device and browser type, when you use the app, and errors that show up, so we can fix them.'
        ] },
        { h: 'Why we collect it', p: [
          'So the app works: your account shows, your videos reach people, activity is recorded, and messages arrive where they should.',
          'And so we can find problems and improve the app.'
        ] },
        { h: 'Where it is stored', p: [
          'Data is stored on Firebase from Google Cloud, in data centres in Europe.',
          'We do not sell data and we do not share it with third parties beyond the hosting provider that runs the service.'
        ] },
        { h: 'Who can see what', p: [
          'Your public details — name, username, photo, bio and your videos — can be seen by anyone in the app.',
          'Messages are between you and the person you are talking to.',
          'Saves and likes stay on your device, and sync to your account while you are signed in.',
          'Reports are read by the owner of the app so they can be reviewed.'
        ] },
        { h: 'How long we keep it', p: [
          'Data stays while your account is open. Stories disappear after a day.',
          'If you ask for your account to be deleted, we remove your data and your account.'
        ] },
        { h: 'Deleting and control', p: [
          'You can delete any of your videos at any time, and you can sign out.',
          'If you want your account deleted completely, send a request from the settings page and we will do it.'
        ] },
        { h: 'Changes', p: [
          'If this page changes, we will say so in the app.'
        ] }
      ]
    },

    terms: {
      title: 'شروط الاستخدام',
      titleEn: 'Terms of use',
      blocks: [
        { h: 'ينفع إيه', p: [
          'ينفع تطبيق فيديوهات قصيرة بيعرض محتوى بيفيد الناس. استخدامك للتطبيق معناه إنك موافق على الشروط دي.'
        ] },
        { h: 'مين يقدر يستخدمه', p: [
          'أي حد عنده ١٣ سنة أو أكتر. لو سنك تحت ١٨، لازم تكون واخد إذن من والدك أو والدتك.',
          'لازم يكون عندك حساب واحد حقيقي، وممنوع تعمل حساب لحد تاني من غير إذنه.'
        ] },
        { h: 'اللي ممنوع تنشره', p: [
          'ممنوع: التحرش، الإساءة، التهديد، التنمّر، خطاب الكراهية، المحتوى اللي يضر حد، المحتوى الجنسي، انتحال شخصية حد، وانتهاك حقوق حد تانية.',
          'وممنوع أي حاجة مخالفة للقانون، أو سبام، أو محاولة تخريب التطبيق.'
        ] },
        { h: 'الفلتر والإبلاغ', p: [
          'فيه فلتر بيمنع الكلام الخارج على التطبيق، والكلام بيتخزن زي ما هو عشان المراجعة، وبيتم إخفاءه في العرض.',
          'لو شفت حاجة مخالفة، استخدم زر الإبلاغ. الإبلاغات بيقراها صاحب التطبيق.'
        ] },
        { h: 'المحتوى بتاعك والترخيص', p: [
          'اللي بترفعه بيفضل ملكك. إنت المسؤول عنه، وبتأكد إنك صاحب الحق فيه.',
          'لما ترفع فيديو، إنت بتدّي التطبيق حق يعرضه جوه التطبيق للناس، وده بس. الحق ده بيقف لما تمسح الفيديو.'
        ] },
        { h: 'حذف الفيديوهات والحساب', p: [
          'تقدر تمسح أي فيديو من حسابك في أي وقت.',
          'لو عايز حسابك يتمسح، ابعت طلب من الإعدادات.'
        ] },
        { h: 'إيقاف الحسابات', p: [
          'لينا الحق نشيل أي فيديو أو نوقف أي حساب يخالف الشروط دي، وإحنا بنحاول نوضح السبب.'
        ] },
        { h: 'تغيير الخدمة', p: [
          'التطبيق بيتطور، وممكن نضيف أو نغيّر أو نوقف أي جزء منه في أي وقت.'
        ] },
        { h: 'الخدمة كما هي', p: [
          'التطبيق بيتم تقديمه كما هو، من غير أي ضمانات. إحنا بنحاول نخليه شغال ومفيد، بس مش بنضمن إنه هيبقى من غير أخطاء أو إنه هيشتغل على طول.'
        ] }
      ],
      blocksEn: [
        { h: 'What Yanfa3 is', p: [
          'Yanfa3 is a short-video app that shows content which benefits people. Using the app means you agree to these terms.'
        ] },
        { h: 'Who can use it', p: [
          'Anyone aged 13 or older. If you are under 18, you need a parent or guardian\'s permission.',
          'You need one real account, and you may not create an account for someone else without their permission.'
        ] },
        { h: 'What you may not post', p: [
          'Not allowed: harassment, abuse, threats, bullying, hate speech, content that harms someone, sexual content, impersonating another person, and infringing someone else\'s rights.',
          'Also not allowed: anything against the law, spam, or attempts to break the app.'
        ] },
        { h: 'The filter and reports', p: [
          'A filter blocks foul language in the app. The words are stored as written so they can be reviewed, and hidden when shown.',
          'If you see something wrong, use the report button. Reports are read by the owner of the app.'
        ] },
        { h: 'Your content and the licence', p: [
          'What you upload stays yours. You are responsible for it, and you confirm you have the right to post it.',
          'When you upload a video, you give the app permission to show it inside the app to other people, and nothing more. That permission ends when you delete the video.'
        ] },
        { h: 'Deleting videos and your account', p: [
          'You can delete any of your videos at any time.',
          'If you want your account deleted, send a request from settings.'
        ] },
        { h: 'Suspending accounts', p: [
          'We may remove any video or suspend any account that breaks these terms, and we try to explain why.'
        ] },
        { h: 'The service can change', p: [
          'The app is being built, and we may add, change or stop any part of it at any time.'
        ] },
        { h: 'Provided as is', p: [
          'The app is provided as is, without warranties. We try to keep it working and useful, but we cannot promise it will be free of errors or available at all times.'
        ] }
      ]
    }
  };

  function renderPageBlocks(host, blocks) {
    host.innerHTML = '';
    (blocks || []).forEach(function (b) {
      if (b.h) {
        var h = document.createElement('h2');
        h.className = 'plainpage__h';
        h.textContent = b.h;
        host.appendChild(h);
      }
      (b.p || []).forEach(function (t) {
        var el = document.createElement('p');
        el.className = 'plainpage__p';
        el.textContent = t;
        host.appendChild(el);
      });
    });
  }

  // ten themes, each a full set of the same variables, so every screen picks it up
  var THEMES = [
    { id: 'night', name: 'ليلي', ink: '#0a0d11', gold: '#d9b25f' },
    { id: 'ivory', name: 'عاجي', ink: '#f7f2e7', gold: '#a8791f' },
    { id: 'midnight', name: 'أزرق ليلي', ink: '#08101f', gold: '#7fb0ff' },
    { id: 'forest', name: 'أخضر', ink: '#06120e', gold: '#6fd6a8' },
    { id: 'burgundy', name: 'نبيتي', ink: '#140609', gold: '#e79f9f' },
    { id: 'sand', name: 'رملي', ink: '#f3e7d3', gold: '#9a6a1f' },
    { id: 'slate', name: 'رمادي', ink: '#1b2027', gold: '#c9cfd6' },
    { id: 'rose', name: 'وردي', ink: '#fdf1f2', gold: '#b34b62' },
    { id: 'violet', name: 'بنفسجي', ink: '#0d0916', gold: '#b79bff' },
    { id: 'neon', name: 'نيون', ink: '#04060a', gold: '#39ffd0' }
  ];

  function themeById(id) {
    for (var i = 0; i < THEMES.length; i++) { if (THEMES[i].id === id) return THEMES[i]; }
    return THEMES[0];
  }

  function applyTheme(animate) {
    var id = themeById(store.data.theme).id;
    if (animate) {
      document.documentElement.classList.add('theming');
      setTimeout(function () { document.documentElement.classList.remove('theming'); }, 460);
    }
    document.documentElement.setAttribute('data-theme', id);
  }

  function applyLang() {
    var en = store.data.lang === 'en';
    window.Yanfa3Lang = en ? 'en' : 'ar';
    document.documentElement.setAttribute('lang', en ? 'en' : 'ar');
    document.documentElement.setAttribute('dir', en ? 'ltr' : 'rtl');
    if (window.Yanfa3I18n) {
      if (window.Yanfa3I18n.setLang) window.Yanfa3I18n.setLang(window.Yanfa3Lang);
      else if (window.Yanfa3I18n.watch) window.Yanfa3I18n.watch();
    }
    // anything the script wrote itself comes back through a re-render
    try {
      renderSettings();
      if (currentView === 'profile') renderProfile();
      if (currentView === 'notifications') renderNotifications();
      if (currentView === 'messages') renderMessages();
      if (currentView === 'feed') renderFeed();
    } catch (e) { /* the switch itself must still land */ }
  }

  /* --------------------------------------------------------- notifications */

  var notifRows = [];
  var notifBusy = false;
  var notifAudio = null;

  function notifSeen() { return Number(store.data.notifSeen || 0); }

  function notifUnread() {
    var seen = notifSeen();
    var n = 0;
    notifRows.forEach(function (r) { if ((r.at || 0) > seen) n++; });
    return n;
  }

  function renderNotifDot() {
    var dot = $('#notif-dot');
    if (!dot) return;
    dot.hidden = !(me && notifUnread() > 0);
  }

  function timeAgo(ms) {
    if (!ms) return '';
    var d = Date.now() - ms;
    if (d < 60000) return T('الآن');
    if (d < 3600000) return fmt(Math.floor(d / 60000)) + ' ' + T('د');
    if (d < 86400000) return fmt(Math.floor(d / 3600000)) + ' ' + T('س');
    var dt = new Date(ms);
    return fmt(dt.getDate()) + '/' + fmt(dt.getMonth() + 1);
  }

  function notifLine(r) {
    if (r.kind === 'follow') return T('بدأ يتابعك');
    if (r.kind === 'like') return T('عمل إعجاب على فيديو');
    return T('كتب تعليق على فيديو') + (r.text ? ': ' + r.text : '');
  }

  function renderNotifications() {
    var list = $('#notif-list');
    var empty = $('#notif-empty');
    if (!list) return;
    list.innerHTML = '';
    if (!notifRows.length) {
      list.hidden = true;
      if (empty) empty.hidden = false;
      renderNotifDot();
      return;
    }
    list.hidden = false;
    if (empty) empty.hidden = true;
    var seen = notifSeen();
    // a blocked person's activity is not for him either
    notifRows.filter(function (r) { return !isBlocked(r.uid); }).forEach(function (r) {
      var who = (r.kind === 'comment' && r.name) ? r.name : personOf(r.uid).name;
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'notifrow' + ((r.at || 0) > seen ? ' is-new' : '');
      var av = document.createElement('span');
      av.className = 'avatar avatar--sm notifrow__av';
      fillAvatar(av, r.kind === 'comment' ? '' : personOf(r.uid).photo, who);
      var txt = document.createElement('span');
      txt.className = 'notifrow__txt';
      var b = document.createElement('b');
      b.setAttribute('dir', 'auto');
      b.textContent = who;
      var line = document.createElement('span');
      line.className = 'notifrow__line';
      line.textContent = notifLine(r);
      txt.appendChild(b);
      txt.appendChild(line);
      var when = document.createElement('span');
      when.className = 'notifrow__time';
      when.textContent = timeAgo(r.at);
      row.appendChild(av);
      row.appendChild(txt);
      row.appendChild(when);
      row.addEventListener('click', function () {
        if (r.kind === 'follow') { if (r.uid) openProfileOf(r.uid); return; }
        if (r.videoId) {
          var hit = itemById('fb-' + r.videoId) || itemById(r.videoId);
          if (hit) openItem(hit.id);
          else toast('الفيديو مش موجود دلوقتي');
        }
      });
      list.appendChild(row);
    });
    renderNotifDot();
  }

  // a soft two-note chime, only when the tab is in front and something new landed
  function chime() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!notifAudio) notifAudio = new AC();
      var ctx = notifAudio;
      if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) { } }
      var t0 = ctx.currentTime;
      [880, 1174.7].forEach(function (f, i) {
        var o = ctx.createOscillator();
        var g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        var start = t0 + i * 0.13;
        g.gain.setValueAtTime(0, start);
        g.gain.linearRampToValueAtTime(0.05, start + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(start);
        o.stop(start + 0.32);
      });
    } catch (e) { /* no audio here */ }
  }

  async function loadNotifications(silent) {
    if (!me || !fb || !fb.ready || !fb.collectNotifications) {
      notifRows = [];
      renderNotifications();
      return;
    }
    if (notifBusy) return;
    notifBusy = true;
    var before = notifUnread();
    try {
      var rows = await fb.collectNotifications(me.uid, 60);
      notifRows = rows || [];
      if (fb.getProfiles) {
        try {
          var profs = (await fb.getProfiles(notifRows.map(function (r) { return r.uid; }))) || {};
          Object.keys(profs).forEach(function (u) {
            var p = profs[u] || {};
            if (!profileCache[u]) profileCache[u] = { name: p.name || '', photo: p.photo || '', verified: !!p.verified };
          });
        } catch (e) { /* names fall back to the id */ }
      }
    } catch (e) {
      notifRows = [];
    }
    notifBusy = false;
    renderNotifications();
    var after = notifUnread();
    if (!silent && after > before && document.visibilityState === 'visible') chime();
  }

  function openNotifications() {
    showView('notifications');
    loadNotifications(true);
  }

  function markNotificationsSeen() {
    store.data.notifSeen = Date.now();
    store.save();
    $$('#notif-list .notifrow.is-new').forEach(function (n) { n.classList.remove('is-new'); });
    renderNotifDot();
  }

  function renderSettings() {
    var signedIn = !!me;
    var name = signedIn ? (myName() || 'حسابك') : 'زائر';
    var av = $('#settings-avatar');
    if (av) fillAvatar(av, signedIn ? myPhoto() : '', name);
    var nm = $('#settings-name');
    if (nm) { nm.textContent = name; nm.setAttribute('dir', 'auto'); }
    var hd = $('#settings-handle');
    if (hd) {
      var h = signedIn ? meHandle() : '';
      hd.textContent = signedIn ? (h ? '@' + h : 'من غير يوزر') : 'مش داخل بحساب';
    }
    var edit = $('#settings-edit');
    if (edit) edit.hidden = !signedIn;
    var sin = $('#settings-signin');
    // signed out means the button shows: it is the only way in from this screen, and the
    // tap itself handles a client that is not ready yet
    if (sin) sin.hidden = signedIn;
    var card = $('#settings-card') || (sin ? sin.closest('.setcard') : null);
    if (card) card.classList.toggle('is-guest', !signedIn);
    var out = $('#set-signout');
    if (out) out.hidden = !signedIn;
    // no "download the app" row inside the installed app: it is already here
    var installed = isStandalone();
    var dlRow = $('#set-download');
    if (dlRow) dlRow.hidden = installed;
    var appGroup = $('#set-app-group');
    if (appGroup) appGroup.hidden = installed;

    var lang = $('#set-lang-value');
    if (lang) lang.textContent = store.data.lang === 'en' ? 'English' : 'العربية';
    var snd = $('#set-sound-value');
    if (snd) snd.textContent = store.data.muted ? 'مكتوم' : 'مفتوح';
    var thm = $('#set-theme-value');
    if (thm) thm.textContent = T(themeById(store.data.theme).name);
    var admin = $('#set-admin');
    if (admin) admin.hidden = !isOwner();
    var micVal = $('#set-mic-value');
    if (micVal) micVal.textContent = store.data.micLabel || 'الافتراضي';
    var adhanVal = $('#set-adhan-value');
    if (adhanVal) adhanVal.textContent = adhanOn() ? 'مفتوح' : 'مقفول';
    var pushVal = $('#set-push-value');
    if (pushVal) {
      var st = (fb && fb.ready && fb.pushPermission) ? fb.pushPermission() : 'unsupported';
      var who = signedIn ? (myName() || 'حسابك') : '';
      pushVal.textContent = st === 'granted' ? (who ? ('مفتوحة لحساب ' + who) : 'مفتوحة') : (st === 'denied' ? 'مقفولة من المتصفح' : (st === 'unsupported' ? 'مش متاحة هنا' : 'مقفولة'));
    }
    var blkGroup = $('#set-blocked-group');
    var blkCount = $('#set-blocked-count');
    var blockedN = Object.keys(blockedMap()).length;
    if (blkGroup) blkGroup.hidden = !blockedN;
    if (blkCount) blkCount.textContent = blockedN ? fmt(blockedN) : '';
    var repCount = $('#set-reports-count');
    if (repCount) repCount.textContent = reportRows.length ? fmt(reportRows.length) : '';
  
    // the rows' values are written by this function, after the language walk has run:
    // translate them here so English mode covers them too
    try { if (window.Yanfa3I18n && window.Yanfa3I18n.apply) window.Yanfa3I18n.apply(); } catch (e) { }
  }

  function toggleLang() {
    store.data.lang = store.data.lang === 'en' ? 'ar' : 'en';
    store.save();
    applyLang();          // the whole interface changes on the spot, no reload
  }

  function toggleTheme() {
    store.data.theme = store.data.theme === 'light' ? 'dark' : 'light';
    store.save();
    applyTheme();
    renderSettings();
  }

  /* ---------------------------------------------------------- reports inbox */

  // the admin account. The uid is a fallback: the account document itself can carry
  // admin: true, so a new sign-in (a new uid) does not need a code change to stay admin.
  var OWNER_UID = 'f9yTz2s2EiXMsOYeltcjnjCSe9v2';
  var reportRows = [];

  function isOwner() {
    if (!me) return false;
    if (me.uid === OWNER_UID) return true;
    return !!(myProfile && myProfile.admin === true);
  }

  function reportKindLabel(r) {
    if (r.kind === 'message') return T('رسالة');
    return T('فيديو');
  }

  function reportReasonLabel(r) {
    var k = String(r.reason || '');
    if (k === 'video') return T('بلاغ على فيديو');
    if (k === 'spam') return T('سبام');
    if (k === 'abuse') return T('إساءة');
    if (k === 'other') return T('سبب تاني');
    return T('بلاغ');
  }

  function timeAgoShort(ms) {
    if (!ms) return '';
    var d = Date.now() - ms;
    if (d < 60000) return T('الآن');
    if (d < 3600000) return fmt(Math.floor(d / 60000)) + ' ' + T('د');
    if (d < 86400000) return fmt(Math.floor(d / 3600000)) + ' ' + T('س');
    var dt = new Date(ms);
    return fmt(dt.getDate()) + '/' + fmt(dt.getMonth() + 1);
  }

  function renderReports() {
    var list = $('#reports-list');
    var empty = $('#reports-empty');
    if (!list) return;
    list.innerHTML = '';
    if (!reportRows.length) {
      list.hidden = true;
      if (empty) empty.hidden = false;
      return;
    }
    list.hidden = false;
    if (empty) empty.hidden = true;
    reportRows.forEach(function (r) {
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'notifrow';
      var av = document.createElement('span');
      av.className = 'avatar avatar--sm notifrow__av';
      fillAvatar(av, personOf(r.byUid).photo, personOf(r.byUid).name);
      var txt = document.createElement('span');
      txt.className = 'notifrow__txt';
      var b = document.createElement('b');
      b.setAttribute('dir', 'auto');
      b.textContent = reportKindLabel(r) + ' — ' + reportReasonLabel(r);
      var line = document.createElement('span');
      line.className = 'notifrow__line';
      line.setAttribute('dir', 'auto');
      line.textContent = String(r.text || '').trim() || T('من غير نص');
      var by = document.createElement('span');
      by.className = 'notifrow__line';
      by.setAttribute('dir', 'auto');
      by.textContent = T('بلّغ') + ': ' + (personOf(r.byUid).name || r.byUid || '—') + (r.flagged ? ' · ' + T('اتفلتر') : '');
      txt.appendChild(b);
      txt.appendChild(line);
      txt.appendChild(by);
      var when = document.createElement('span');
      when.className = 'notifrow__time';
      when.textContent = timeAgoShort(r.at || 0);
      row.appendChild(av);
      row.appendChild(txt);
      row.appendChild(when);
      row.addEventListener('click', function () {
        if (r.kind === 'message' && r.conversationId) { openThread(r.conversationId); return; }
        if (r.videoId) {
          var hit = itemById('fb-' + r.videoId) || itemById(r.videoId);
          if (hit) openItem(hit.id);
          else toast('الفيديو مش موجود دلوقتي');
        }
      });
      // the inbox is the owner's: a report has to be clearable, or it stays for ever
      var wrap = document.createElement('div');
      wrap.className = 'reprow';
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'reprow__del';
      del.setAttribute('aria-label', 'مسح البلاغ');
      del.textContent = '✕';
      del.addEventListener('click', function (ev) {
        ev.stopPropagation();
        deleteReportRow(r.id);
      });
      wrap.appendChild(row);
      wrap.appendChild(del);
      list.appendChild(wrap);
    });
  }

  async function deleteReportRow(id) {
    if (!id) return;
    if (!fb || !fb.ready || !fb.deleteReport) { toast('مش قادر أمسح البلاغ دلوقتي'); return; }
    try { await fb.deleteReport(id); }
    catch (e) { toast(msgFailLine('مسح البلاغ', msgFail('delete report', e))); return; }
    reportRows = reportRows.filter(function (r) { return r.id !== id; });
    renderReports();
    var c = $('#set-reports-count');
    if (c) c.textContent = reportRows.length ? fmt(reportRows.length) : '';
    toast('البلاغ اتشال');
  }

  async function loadReports() {
    if (!isOwner() || !fb || !fb.ready || !fb.listReports) {
      reportRows = [];
      renderReports();
      return;
    }
    try {
      var rows = await fb.listReports(80);
      reportRows = (rows || []).map(function (r) {
        var at = r.at;
        var ms = 0;
        if (at && at.toMillis) ms = at.toMillis();
        else if (at && at.seconds) ms = at.seconds * 1000;
        else if (typeof at === 'number') ms = at;
        return Object.assign({}, r, { at: ms });
      });
      // name the people who reported: a reporter with no videos is not in the cache yet
      var who = [];
      reportRows.forEach(function (r) { if (r.byUid && who.indexOf(r.byUid) < 0) who.push(r.byUid); });
      if (who.length && fb.getProfiles) {
        try {
          var profs = await fb.getProfiles(who);
          Object.keys(profs || {}).forEach(function (u) {
            var p = profs[u] || {};
            profileCache[u] = { name: p.name || '', photo: p.photo || '', verified: !!p.verified };
          });
        } catch (e) { /* offline: the row shows the id */ }
      }
    } catch (e) {
      reportRows = [];
    }
    renderReports();
  }

  function openReports() {
    showView('reports');
    loadReports();
  }

  /* -------------------------------------------------- test data the owner can clear */

  // only the throwaway accounts I made while building. nothing of his, and nothing of
  // anyone real, is ever in this list.
  var TEST_UIDS = [
    'hcKvlFq6hGdl2i27g8WLWEhsHnC3',
    'HnG0VjOFBRROuQbqMHk4wr8mIkZ2',
    'MenX3PLae5Nsx9af7VT0j7mMB1N2'
  ];
  var cleanupRows = { reports: [], stories: [], follows: [] };

  function isTestUid(uid) { return !!uid && TEST_UIDS.indexOf(uid) !== -1; }

  function openCleanup() {
    showView('cleanup');
    loadCleanup();
  }

  async function loadCleanup() {
    var list = $('#cleanup-list');
    if (!list) return;
    cleanupRows = { reports: [], stories: [], follows: [] };
    if (isOwner() && fb && fb.ready) {
      try {
        var reps = await fb.listReports(80);
        cleanupRows.reports = (reps || []).filter(function (r) { return isTestUid(r.byUid); });
      } catch (e) { cleanupRows.reports = []; }
      try {
        var stories = await fb.listStories(60);
        cleanupRows.stories = (stories || []).filter(function (x) { return isTestUid(x.uid); });
      } catch (e) { cleanupRows.stories = []; }
      try {
        var follows = await fb.listFollowerRows(me.uid);
        cleanupRows.follows = (follows || []).filter(function (f) { return isTestUid(f.follower); });
      } catch (e) { cleanupRows.follows = []; }
    }
    renderCleanup();
  }

  function renderCleanup() {
    var list = $('#cleanup-list');
    var empty = $('#cleanup-empty');
    if (!list) return;
    var total = cleanupRows.reports.length + cleanupRows.stories.length + cleanupRows.follows.length;
    var countEl = $('#set-cleanup-count');
    if (countEl) countEl.textContent = total ? String(total) : '';
    if (empty) empty.hidden = total > 0;
    list.innerHTML = '';
    var groups = [
      { key: 'reports', label: 'بلاغات', one: 'بلاغ' },
      { key: 'stories', label: 'ستوريهات', one: 'ستوري' },
      { key: 'follows', label: 'متابعات', one: 'متابعة' }
    ];
    groups.forEach(function (g) {
      var rows = cleanupRows[g.key];
      if (!rows.length) return;
      var box = document.createElement('div');
      box.className = 'cleanup__group';
      var head = document.createElement('div');
      head.className = 'cleanup__head';
      head.textContent = g.label + ' — ' + rows.length;
      box.appendChild(head);
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn--ghost btn--sm cleanup__btn';
      btn.textContent = 'امسح ' + rows.length + ' ' + g.one;
      btn.addEventListener('click', function () { runCleanup(g.key, rows); });
      box.appendChild(btn);
      list.appendChild(box);
    });
  }

  async function runCleanup(key, rows) {
    if (!isOwner() || !me) return;
    askConfirm('تنظيف بيانات التجربة', 'هيمسح ' + rows.length + ' صف من حسابات التجربة بس. متأكد؟', 'امسح', async function () {
      var ok = 0, no = 0;
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        try {
          if (key === 'reports') await fb.deleteReport(r.id);
          else if (key === 'stories') await fb.deleteStory(r.id);
          else if (key === 'follows') await fb.setFollow(r.follower, me.uid, false);
          ok++;
        } catch (e) {
          no++;
          try { console.warn('[yanfa3] test row delete refused', key, r.id, e && (e.code || e.message)); } catch (x) { }
        }
      }
      toast(no
        ? ('اتمسح ' + ok + ' — و' + no + ' القواعد رفضت تمسحهم، محتاجين الكونسول')
        : ('اتمسح ' + ok + ' صف من بيانات التجربة'));
      loadCleanup();
      loadReports();
    });
  }

  /* ------------------------------------------------------------ first open */

  var obStep = 1;
  var obActive = false;
  var obUsername = '';
  var obName = '';
  var obPhoto = null;

  function obShow(step) {
    obStep = step;
    var box = $('#onboard');
    if (!box) return;
    // the intro is drawn later in the page and would sit on top of this overlay, eating
    // every tap on the consent links: close it first
    var introEl = $('#intro');
    if (introEl && !introEl.hidden) closeIntro();
    box.hidden = false;
    obActive = true;
    document.documentElement.classList.add('onboarding');
    $$('#onboard .onboard__step').forEach(function (el) {
      el.hidden = Number(el.dataset.step) !== step;
    });
    var dots = $$('#ob-dots span');
    dots.forEach(function (d, i) { d.classList.toggle('is-on', i < step); });
    var first = $('#onboard .onboard__step:not([hidden]) input');
    if (first && step !== 3) { try { first.focus(); } catch (e) { } }
  }

  function obClose() {
    var box = $('#onboard');
    if (box) box.hidden = true;
    obActive = false;
    document.documentElement.classList.remove('onboarding');
  }

  function obSetUsernameHint(msg, ok) {
    var hint = $('#ob-username-hint');
    var next = $('#ob-username-next');
    if (hint) {
      hint.textContent = msg || '';
      hint.className = 'onboard__hint' + (msg ? (ok ? ' is-ok' : ' is-bad') : '');
    }
    if (next) next.disabled = !ok;
  }

  function obValidUsername(raw) {
    var h = String(raw || '').trim().toLowerCase();
    if (!h) return { ok: false, msg: 'اكتب اسم المستخدم' };
    if (/\s/.test(h)) return { ok: false, msg: 'من غير مسافات' };
    if (!/^[a-z0-9._-]+$/.test(h)) return { ok: false, msg: 'حروف إنجليزي وأرقام ونقطة وشرطة بس' };
    if (h.length < 3) return { ok: false, msg: '٣ حروف على الأقل' };
    if (h.length > 20) return { ok: false, msg: '٢٠ حرف على الأكثر' };
    return { ok: true, msg: '', value: h };
  }

  async function obUsernameFree(h) {
    var taken = false;
    try {
      if (fb && fb.ready && fb.listUsers) {
        var rows = await fb.listUsers(400);
        (rows || []).forEach(function (u) {
          var other = String((u && (u.usernameLower || u.username)) || '').toLowerCase();
          if (other && other === h && (!me || u.uid !== me.uid)) taken = true;
        });
      }
    } catch (e) { /* offline: the local book is the fallback */ }
    if (!taken && usersBook) {
      Object.keys(usersBook).forEach(function (uid) {
        var u = usersBook[uid] || {};
        var other = String(u.usernameLower || u.username || '').toLowerCase();
        if (other && other === h && (!me || uid !== me.uid)) taken = true;
      });
    }
    return !taken;
  }

  async function obCheckUsername() {
    var input = $('#ob-username');
    var v = obValidUsername(input ? input.value : '');
    if (!v.ok) { obSetUsernameHint(v.msg, false); return; }
    obSetUsernameHint('بنتأكد من الاسم…', false);
    var free = await obUsernameFree(v.value);
    if (free) {
      obUsername = v.value;
      obSetUsernameHint('الاسم متاح', true);
    } else {
      obSetUsernameHint('الاسم محجوز لحساب تاني، جرّب غيره', false);
    }
  }

  async function obFinish() {
    if (!me) return;
    if (!obUsername) { obShow(3); return; }   // the username is the one thing that cannot be skipped
    var name = obName || myName() || obUsername;
    var payload = {
      name: name,
      username: obUsername,
      usernameLower: obUsername,
      onboarded: true
    };
    if (obPhoto) payload.photo = obPhoto;
    var saved = false;
    try {
      if (fb && fb.ready && fb.saveProfile) { await fb.saveProfile(me.uid, payload); saved = true; }
    } catch (e) { saved = false; }
    // the account is marked as done by its username, which the rules already allow;
    // the rest is remembered on this device as a fallback
    myUsername = obUsername;
    myProfile = { name: name, photo: obPhoto || myPhoto() || '', bio: (myProfile && myProfile.bio) || '' };
    if (usersBook && usersBook[me.uid]) {
      usersBook[me.uid].name = name;
      usersBook[me.uid].username = obUsername;
      usersBook[me.uid].usernameLower = obUsername;
    }
    try { localStorage.setItem('yanfa3.onboarded.' + me.uid, '1'); } catch (e) { }
    obClose();
    renderProfileId();
    refreshAuthors();
    renderFeed();
    if (!saved) toast('اتحفظ على الجهاز — مش راضي يتسجّل على حسابك دلوقتي');
    else toast('أهلاً بيك في ينفع');
  }

  async function maybeOnboard() {
    if (!me || !fb || !fb.ready) return false;
    if (obActive) return true;          // already mid-flow: never restart it under the person
    if (pageBackToOnboard) return true; // he is reading privacy or the terms from that flow
    var doc = null;
    try { doc = await fb.getProfile(me.uid); } catch (e) { doc = null; }
    var hasUsername = !!(doc && (doc.username || doc.usernameLower));
    var flagged = !!(doc && doc.onboarded);
    var local = false;
    try { local = localStorage.getItem('yanfa3.onboarded.' + me.uid) === '1'; } catch (e) { local = false; }
    if (hasUsername || flagged || local) {
      if (hasUsername) myUsername = doc.username || doc.usernameLower;
      return false;
    }
    usernameTried[me.uid] = true;   // do not let the automatic handle-to-username step run first
    obUsername = '';
    obName = (doc && doc.name) || '';
    obPhoto = null;
    var av = $('#ob-avatar');
    if (av) fillAvatar(av, (doc && doc.photo) || '', obName || 'ينفع');
    var nameInput = $('#ob-name');
    if (nameInput) nameInput.value = obName;
    var userInput = $('#ob-username');
    if (userInput) userInput.value = '';
    var agree = $('#ob-agree');
    if (agree) agree.checked = false;
    var accept = $('#ob-accept');
    if (accept) accept.disabled = true;
    obSetUsernameHint('', false);
    var nameNext = $('#ob-name-next');
    if (nameNext) nameNext.disabled = !obName;
    showView('feed');
    obShow(1);
    return true;
  }

  function wireOnboard() {
    var box = $('#onboard');
    if (!box) return;
    box.addEventListener('click', function (e) {
      var page = e.target.closest('[data-ob-page]');
      if (page) { openPage(page.dataset.obPage, true); return; }
    });
    $$('#onboard [data-ob-next]').forEach(function (b) {
      b.addEventListener('click', function () { obShow(Number(b.dataset.obNext) + 1); });
    });
    var agree = $('#ob-agree');
    if (agree) agree.addEventListener('change', function () {
      var accept = $('#ob-accept');
      if (accept) accept.disabled = !agree.checked;
    });
    var accept = $('#ob-accept');
    if (accept) accept.addEventListener('click', function () {
      if (!agree || !agree.checked) return;
      obShow(3);
    });
    var decline = $('#ob-decline');
    if (decline) decline.addEventListener('click', function () {
      var warn = $('#ob-declined');
      if (warn) warn.hidden = false;
    });
    var uInput = $('#ob-username');
    if (uInput) {
      var timer = null;
      uInput.addEventListener('input', function () {
        var v = obValidUsername(uInput.value);
        obSetUsernameHint(v.ok ? '' : v.msg, false);
        if (timer) clearTimeout(timer);
        if (v.ok) timer = setTimeout(obCheckUsername, 420);
      });
      uInput.addEventListener('blur', function () { if (uInput.value) obCheckUsername(); });
    }
    var uNext = $('#ob-username-next');
    if (uNext) uNext.addEventListener('click', function () { if (!uNext.disabled) obShow(4); });
    var nInput = $('#ob-name');
    if (nInput) nInput.addEventListener('input', function () {
      obName = nInput.value.trim();
      var nNext = $('#ob-name-next');
      if (nNext) nNext.disabled = obName.length < 2;
    });
    var nNext = $('#ob-name-next');
    if (nNext) nNext.addEventListener('click', function () { if (!nNext.disabled) obShow(5); });
    var pBtn = $('#ob-photo-btn');
    if (pBtn) pBtn.addEventListener('click', function () { $('#ob-photo-input').click(); });
    var pInput = $('#ob-photo-input');
    if (pInput) pInput.addEventListener('change', async function () {
      var f = this.files && this.files[0];
      if (!f) return;
      if (f.type && f.type.indexOf('image/') !== 0) { toast('اختار صورة'); return; }
      openCrop(f, function (dataUrl) {
        if (!dataUrl) { toast('الصورة مش راضية تتقرا'); return; }
        obPhoto = dataUrl;
        fillAvatar($('#ob-avatar'), obPhoto, obName || 'ينفع');
      });
    });
    var fin = $('#ob-finish');
    if (fin) fin.addEventListener('click', obFinish);
    var skip = $('#ob-skip-photo');
    if (skip) skip.addEventListener('click', function () { obPhoto = null; obFinish(); });
  }

  /* ------------------------------------------------------- picker + confirm */

  function openPicker(title, options, currentId, onPick) {
    var sheet = $('#pick-sheet');
    var scrim = $('#pick-scrim');
    var list = $('#pick-list');
    var head = $('#pick-title');
    if (!sheet || !list) return;
    if (head) head.textContent = title;
    list.innerHTML = '';
    options.forEach(function (o) {
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'pickrow' + (o.id === currentId ? ' is-on' : '');
      row.dataset.id = o.id;
      if (o.swatch) {
        var sw = document.createElement('span');
        sw.className = 'pickrow__swatch';
        sw.style.background = o.swatch;
        row.appendChild(sw);
      }
      var label = document.createElement('span');
      label.className = 'pickrow__label';
      label.textContent = o.label;
      row.appendChild(label);
      var tick = document.createElement('span');
      tick.className = 'pickrow__tick';
      tick.innerHTML = '<svg class="icon"><use href="#i-check"></use></svg>';
      row.appendChild(tick);
      row.addEventListener('click', function () {
        closePicker();
        if (onPick) onPick(o.id);
      });
      list.appendChild(row);
    });
    scrim.hidden = false;
    sheet.hidden = false;
    requestAnimationFrame(function () {
      scrim.classList.add('is-on');
      sheet.classList.add('is-on');
    });
  }

  function closePicker() {
    var sheet = $('#pick-sheet');
    var scrim = $('#pick-scrim');
    if (!sheet || sheet.hidden) return;
    sheet.classList.remove('is-on');
    scrim.classList.remove('is-on');
    setTimeout(function () { sheet.hidden = true; scrim.hidden = true; }, 260);
  }

  function askConfirm(title, text, yesLabel, onYes) {
    var box = $('#confirm-box');
    var scrim = $('#confirm-scrim');
    if (!box) return;
    $('#confirm-title').textContent = title;
    $('#confirm-text').textContent = text;
    $('#confirm-yes').textContent = yesLabel;
    scrim.hidden = false;
    box.hidden = false;
    requestAnimationFrame(function () {
      scrim.classList.add('is-on');
      box.classList.add('is-on');
    });
    var yes = $('#confirm-yes');
    var no = $('#confirm-no');
    function done(run) {
      box.classList.remove('is-on');
      scrim.classList.remove('is-on');
      setTimeout(function () { box.hidden = true; scrim.hidden = true; }, 240);
      yes.removeEventListener('click', onYesClick);
      no.removeEventListener('click', onNoClick);
      if (run) onYes();
    }
    function onYesClick() { done(true); }
    function onNoClick() { done(false); }
    yes.addEventListener('click', onYesClick);
    no.addEventListener('click', onNoClick);
  }

  function pickLang() {
    openPicker('اللغة', [
      { id: 'ar', label: 'العربية' },
      { id: 'en', label: 'English' }
    ], store.data.lang === 'en' ? 'en' : 'ar', function (id) {
      // the choice is saved now and takes effect on the next start, so nothing
      // changes under the person's finger mid-session
      store.data.lang = id;
      store.save();
      renderSettings();
      toast('اللغة هتتغير لما تقفل التطبيق وتفتحه تاني');
    });
  }

  function pickSound() {
    openPicker('الصوت', [
      { id: 'on', label: 'مفتوح' },
      { id: 'off', label: 'مكتوم' }
    ], store.data.muted ? 'off' : 'on', function (id) {
      store.data.muted = id === 'off';
      store.save();
      var pill = $('#btn-sound');
      if (pill) pill.textContent = store.data.muted ? 'اضغط للصوت' : 'الصوت شغال';
      $$('video').forEach(function (v) { v.muted = !!store.data.muted; });
      renderSettings();
    });
  }

  function pickTheme() {
    var opts = THEMES.map(function (t) {
      return { id: t.id, label: t.name, swatch: 'linear-gradient(135deg, ' + t.ink + ' 0 52%, ' + t.gold + ' 52% 100%)' };
    });
    openPicker('المظهر', opts, themeById(store.data.theme).id, function (id) {
      store.data.theme = id;
      store.save();
      applyTheme(true);
      renderSettings();
    });
  }

  function askSignOut() {
    askConfirm('خروج من الحساب', 'متأكد إنك عايز تخرج من الحساب؟ هترجع تاني في أي وقت لما تسجّل دخول.', 'خروج', async function () {
      try { await fb.signOutUser(); } catch (e) { }
      // the device forgets this account's slice the moment he signs out
      loadAcctSlice('');
      resetAccountMemory();
      renderAccount();
      renderFeed();
      toast('خرجت من الحساب');
      showView('feed');
    });
  }

  var pageBackToOnboard = false;

  var pageKey = '';

  function openPage(key, fromOnboard) {
    var page = PAGES[key];
    if (!page) return;
    pageKey = key;
    // the consent step sits above every view, so a page opened from it would be hidden
    // behind the overlay: step aside, and come back when he taps back
    pageBackToOnboard = !!fromOnboard;
    var obBox = $('#onboard');
    if (obBox) obBox.style.display = pageBackToOnboard ? 'none' : '';
    var en = store.data.lang === 'en';
    var t = $('#page-title');
    if (t) t.textContent = (en && page.titleEn) ? page.titleEn : page.title;
    var b = $('#page-body');
    if (b) {
      renderPageBlocks(b, (en && page.blocksEn) ? page.blocksEn : page.blocks);
      b.setAttribute('data-no-i18n', '1');
    }
    showView('page');
  }

  function wireSettings() {
    var back = $('#settings-back');
    if (back) back.addEventListener('click', openOwnProfile);
    var pback = $('#page-back');
    if (pback) pback.addEventListener('click', function () {
      if (pageBackToOnboard) {
        pageBackToOnboard = false;
        var obBox = $('#onboard');
        if (obBox) obBox.style.display = '';
        showView('feed');      // the first-open overlay is still up, on the consent step
        return;
      }
      showView('settings');
    });
    var edit = $('#settings-edit');
    if (edit) edit.addEventListener('click', openEditSheet);
    var sin = $('#settings-signin');
    if (sin) sin.addEventListener('click', async function () {
      sin.disabled = true;
      var r = await fb.signIn();
      sin.disabled = false;
      if (r && r.redirect) toast('بنكمل تسجيل الدخول…');
      else if (!r || !r.ok) toast('مش قادر أسجّل دخولك دلوقتي');
    });
    var lang = $('#set-lang');
    if (lang) lang.addEventListener('click', pickLang);
    var sound = $('#set-sound');
    if (sound) sound.addEventListener('click', pickSound);
    var theme = $('#set-theme');
    if (theme) theme.addEventListener('click', pickTheme);
    var pickScrim = $('#pick-scrim');
    if (pickScrim) pickScrim.addEventListener('click', closePicker);
    var pages = $('#view-settings');
    if (pages) pages.addEventListener('click', function (e) {
      var row = e.target.closest('[data-page]');
      if (row) openPage(row.dataset.page);
    });
    var pushRow = $('#set-push');
    if (pushRow) pushRow.addEventListener('click', async function () {
      if (!fb || !fb.ready || !fb.enablePush) { toast('الإشعارات مش متاحة هنا'); return; }
      var st = fb.pushPermission ? fb.pushPermission() : 'unsupported';
      if (st === 'unsupported') { toast('المتصفح ده مش بيدعم الإشعارات'); return; }
      if (st === 'denied') { toast('الإشعارات مقفولة من إعدادات المتصفح — افتحها من هناك'); return; }
      toast('بنجهز الإشعارات...');
      try {
        var r = await fb.enablePush();
        if (r && r.ok) { toast('الإشعارات اتفتحت — هيوصلك لما حد يعمل لايك أو تعليق أو متابعة'); renderSettings(); }
        else if (r && r.why === 'denied') { toast('مش هينفع من غير إذن الإشعارات'); renderSettings(); }
        else { toast('مش قادر أفعّل الإشعارات دلوقتي'); }
      } catch (e) { toast('مش قادر أفعّل الإشعارات دلوقتي'); }
    });
    var adhanRow = $('#set-adhan');
    if (adhanRow) adhanRow.addEventListener('click', function () {
      var was = adhanOn();
      if (!store.data.adhan) store.data.adhan = {};
      store.data.adhan.on = !was;
      store.save();
      renderSettings();
      if (adhanOn()) { scheduleAdhan(); toast('الأذان اتفتح'); }
      else { hideAdhan(); toast('الأذان اتقفل'); }
      if (adhanOn() !== was) tellAppAdhan(adhanOn());
    });
    var adhanStop = $('#adhan-stop');
    if (adhanStop) adhanStop.addEventListener('click', hideAdhan);
    var adhanBox = $('#adhan');
    if (adhanBox) adhanBox.addEventListener('click', function (ev) {
      if (ev.target === adhanStop) return;
      if (adhanNeedsTap) { adhanNeedsTap = false; playAdhanAudio($('#adhan-prayer') ? $('#adhan-prayer').textContent.replace('صلاة ', '') : 'الفجر'); }
    });
    var blkRow = $('#set-blocked');
    if (blkRow) blkRow.addEventListener('click', function () {
      var uids = Object.keys(blockedMap());
      if (!uids.length) { toast('مفيش حسابات محظورة'); return; }
      openPicker('الحسابات المحظورة', uids.map(function (u) {
        var p = personOf(u);
        return { id: u, label: (p.name || 'حساب') + (p.handle ? '  @' + p.handle : '') + ' — دوس تشيل الحظر' };
      }), '', function (uid) {
        if (uid) toggleBlock(uid, personOf(uid).handle || '');
        setTimeout(function () { renderSettings(); }, 100);
      });
    });
    var rep = $('#set-reports');
    if (rep) rep.addEventListener('click', openReports);
    var clean = $('#set-cleanup');
    if (clean) clean.addEventListener('click', openCleanup);
    var cleanBack = $('#cleanup-back');
    if (cleanBack) cleanBack.addEventListener('click', function () { showView('settings'); });
    var rback = $('#reports-back');
    if (rback) rback.addEventListener('click', function () { showView('settings'); });
    var out = $('#set-signout');
    if (out) out.addEventListener('click', askSignOut);
  }

  /* ---------------------------------------------------------------- wiring */

  function wire() {
    // messages
    wireMessages();
    wireSettings();
    wireOnboard();
    wireCrop();

    // channel
    $('#chan-back').addEventListener('click', function () { showView('feed'); });
    $('#chan-follow').addEventListener('click', function () {
      if (!channelName) return;
      toggleFollow(channelName);
      $('#chan-meta').textContent = (channels().filter(function (c) { return c.name === channelName; })[0] || { items: [] }).items.length + ' فيديو' + (isFollowing({ name: channelName, uid: channelUid(channelName) }) ? ' · متابَع' : '');
    });
    $('#chan-grid').addEventListener('click', function (e) {
      var tile = e.target.closest('.tile');
      if (tile) openItem(tile.dataset.id);
    });

    // search
    $('#btn-search').addEventListener('click', function () { showView('search'); });
    var bell = $('#btn-notif');
    if (bell) bell.addEventListener('click', openNotifications);
    var nback = $('#notif-back');
    if (nback) nback.addEventListener('click', function () { showView('feed'); });
    // look for new activity while the app is open, and chime once when it lands
    setInterval(function () {
      if (!me || !fb || !fb.ready) return;
      if (currentView === 'notifications') return;
      if (document.visibilityState !== 'visible') return;
      loadNotifications(false);
    }, 90000);
    $('#search-back').addEventListener('click', function () { showView('feed'); });
    $('#search-input').addEventListener('input', renderSearch);
    $('#search-clear').addEventListener('click', function () {
      $('#search-input').value = '';
      renderSearch();
      $('#search-input').focus();
    });
    $('#search-results').addEventListener('click', function (e) {
      var row = e.target.closest('.res');
      if (!row) return;
      // a people row opens that person's profile; a video row opens the video
      if (row.dataset.uid) { openProfileOf(row.dataset.uid); return; }
      if (row.dataset.id) openItem(row.dataset.id);
    });

    // first run
    $('#intro-start').addEventListener('click', closeIntro);

    var apkLink = $('#apk-download');
    if (apkLink) {
      // one attribute to fill in: data-apk holds the file address, href follows it
      var apkUrl = apkLink.getAttribute('data-apk');
      if (apkUrl) apkLink.setAttribute('href', apkUrl);
      apkLink.addEventListener('click', function (e) {
        // the file address goes in data-apk; until it is set the button says so instead of 404ing
        if (!apkLink.getAttribute('data-apk')) {
          e.preventDefault();
          toast('رابط التحميل لسه مش جاهز — هيبقى هنا قريب');
        }
      });
    }
    if (window.matchMedia) {
      ['standalone', 'fullscreen', 'minimal-ui'].forEach(function (m) {
        var mq = window.matchMedia('(display-mode: ' + m + ')');
        if (mq.addEventListener) mq.addEventListener('change', renderApkCard);
      });
    }
    renderApkCard();

    // category tabs
    var searchCats = $('#search-cats');
    if (searchCats) searchCats.addEventListener('click', function (e) {
      var b = e.target.closest('.cat');
      if (!b) return;
      setCategory(b.dataset.cat);
    });

    // feed interactions
    var feedEl = $('#feed');
    feedEl.addEventListener('click', function (e) {
      var ownerTap = e.target.closest('[data-act="owner"]');
      if (ownerTap) {
        e.preventDefault();
        e.stopPropagation();
        var card = ownerTap.closest('.card');
        var it = card && card._item;
        if (!it) return;
        if (e.target.closest('.rail__plus')) {
          if (me && it.authorId && it.authorId === me.uid) { toast('مش هتقدر تتابع نفسك'); return; }
          ownerTap.classList.add('is-pop');
          setTimeout(function () { ownerTap.classList.remove('is-pop'); }, 320);
          toggleFollow(it.channel, it.authorId).then(function (on) {
            ownerTap.classList.toggle('is-following', !!on);
          });
          return;
        }
        if (it.authorId) openProfileOf(it.authorId); else openChannel(it.channel);
        return;
      }
      var endBtn = e.target.closest('[data-end]');
      if (endBtn) {
        var act2 = endBtn.dataset.end;
        if (act2 === 'top') feedEl.scrollTo({ top: 0, behavior: 'smooth' });
        else if (act2 === 'upload') showView('upload');
        else if (act2 === 'all') { activeCat = 'all'; renderCats(); renderFeed(); }
        else if (act2 === 'saves') {
          // the end card's المحفوظات button has to land on the saved tab, not on uploads
          openOwnProfile();
          profileTab = 'saves';
          renderProfile();
        } else openOwnProfile();
        return;
      }
      var card = e.target.closest('.card');
      if (!card) return;

      var snd = e.target.closest('.card__sound');
      if (snd) {
        setMuted(!store.data.muted);
        if (!store.data.muted) toast('الصوت شغال');
        return;
      }

      var act = e.target.closest('.act');
      if (act) {
        var item = card._item;
        var kind = act.dataset.act;
        if (kind === 'like') {
          toggleLike(card);
        } else if (kind === 'repost') {
          toggleRepost(card);
        } else if (kind === 'save') {
          var saved = store.toggle('saves', item.id);
          syncRail(card);
          haptic();
          toast(saved ? 'اتحفظ — هتلاقيه في المحفوظات' : 'اتشال من المحفوظات');
        } else if (kind === 'comments') {
          openSheet(item);
        } else if (kind === 'share') {
          openShareSheet(item);
        } else if (kind === 'open') {
          var url = item.url || ('https://www.youtube.com/watch?v=' + item.youtubeId);
          window.open(url, '_blank', 'noopener');
        }
        return;
      }

      // tap on the video: one tap pauses / plays, two taps like
      if (e.target.closest('.card__tap') || e.target.closest('.card__media') || e.target.closest('.card__scrim')) {
        if (tapTimer) {
          clearTimeout(tapTimer);
          tapTimer = null;
          likeBurst(card, e);
          return;
        }
        tapTimer = setTimeout(function () {
          tapTimer = null;
          togglePause(card);
        }, 250);
      }
    });

    // hide the swipe hint on first scroll
    feedEl.addEventListener('scroll', function () {
      var hint = $('#swipe-hint');
      if (hint && !hint.classList.contains('is-hidden')) {
        hint.classList.add('is-hidden');
        store.data.hintSeen = true;
        store.save();
      }
    }, { passive: true });

    // sound button
    var soundBtn = $('#btn-sound');
    if (soundBtn) soundBtn.addEventListener('click', function () { setMuted(!store.data.muted); });

    // the feed header: لك and متابَعين only
    var feedTabs = $('#feed-tabs');
    if (feedTabs) {
      feedTabs.addEventListener('click', function (e) {
        var t = e.target.closest('.ftab');
        if (!t) return;
        var cat = t.dataset.cat;
        if (cat === activeCat) return;
        activeCat = cat;
        $$('#feed-tabs .ftab').forEach(function (b) { b.classList.toggle('is-active', b.dataset.cat === cat); });
        renderFeed();
      });
    }

    // stories
    var storiesRow = $('#stories-row');
    if (storiesRow) {
      storiesRow.addEventListener('click', function (e) {
        var cell = e.target.closest('.scell');
        if (!cell) return;
        if (cell.dataset.add || (cell.classList.contains('scell--mine') && !cell.dataset.uid)) {
          openStoryMenu();
          return;
        }
        if (cell.dataset.uid) openStories(cell.dataset.uid);
      });
    }
    var storyInput = $('#story-input');
    if (storyInput) {
      storyInput.addEventListener('change', async function () {
        var f = this.files && this.files[0];
        this.value = '';
        if (f) await addStoryFile(f);
      });
    }
    var storyVideoInput = $('#story-video-input');
    if (storyVideoInput) {
      storyVideoInput.addEventListener('change', async function () {
        var f = this.files && this.files[0];
        this.value = '';
        if (f) await addStoryVideo(f);
      });
    }
    var srecStart = $('#srec-start');
    if (srecStart) srecStart.addEventListener('click', storyRecStart);
    var srecStop = $('#srec-stop');
    if (srecStop) srecStop.addEventListener('click', storyRecStop);
    var srecClose = $('#srec-close');
    if (srecClose) srecClose.addEventListener('click', closeStoryRec);
    var srecPost = $('#srec-post');
    if (srecPost) srecPost.addEventListener('click', storyRecPost);
    var srecRetry = $('#srec-retry');
    if (srecRetry) srecRetry.addEventListener('click', function () { startStoryRec(); });
    var spPublish = $('#sp-publish');
    if (spPublish) spPublish.addEventListener('click', publishStoryPreview);
    var spCancel = $('#sp-cancel');
    if (spCancel) spCancel.addEventListener('click', closeStoryPreview);
    var svClose = $('#sv-close');
    if (svClose) svClose.addEventListener('click', closeStories);
    var svNext = $('#sv-next');
    if (svNext) svNext.addEventListener('click', function () { showStory(storyAt + 1); });
    var svPrev = $('#sv-prev');
    if (svPrev) svPrev.addEventListener('click', function () { showStory(storyAt - 1); });

    // tabbar
    $('#tabbar').addEventListener('click', function (e) {
      var t = e.target.closest('.tab');
      if (!t) return;
      if (!me && (t.dataset.view === 'profile' || t.dataset.view === 'settings')) {
        promptSignIn('سجّل دخولك الأول عشان تشوف حسابك وإعداداتك');
        return;
      }
      if (t.dataset.view === 'profile') profileOwner = '';
      showView(t.dataset.view);
      if (t.dataset.view === 'messages') loadStories();
      if (t.dataset.view === 'upload') { /* keep editor state */ }
    });

    // comments sheet
    $('#sheet-close').addEventListener('click', closeSheet);
    $('#sheet-scrim').addEventListener('click', closeSheet);

    // share sheet: share, copy the link, repost
    var shareScrim = $('#share-scrim');
    if (shareScrim) shareScrim.addEventListener('click', closeShareSheet);
    var shareNow = $('#share-now');
    if (shareNow) {
      shareNow.addEventListener('click', function () {
        var it = shareSheetItem;
        closeShareSheet();
        if (it) shareItem(it);
      });
    }
    var shareCopy = $('#share-copy');
    if (shareCopy) {
      shareCopy.addEventListener('click', function () {
        var it = shareSheetItem;
        if (!it) return;
        var link = shareLink(it);
        closeShareSheet();
        if (link) copyLink(link);
      });
    }
    var threadBody = $('#thread-body');
    if (threadBody) {
      threadBody.addEventListener('click', function (e) {
        var jump = e.target.closest('.bub__jump');
        if (jump && jump.dataset.vid) { openVideoById(jump.dataset.vid); return; }
        var vid = e.target.closest('.bub__vid');
        if (!vid) return;
        try {
          if (vid.paused) {
            vid.muted = false;
            $$('.bub__vid').forEach(function (other) { if (other !== vid) { try { other.pause(); } catch (x) { } } });
            var p = vid.play();
            if (p && p.catch) p.catch(function () { toast('مش قادر يشغّل الفيديو هنا'); });
          } else {
            vid.pause();
          }
        } catch (err) { toast('مش قادر يشغّل الفيديو هنا'); }
      });
    }

    var shareClose = $('#share-close');
    if (shareClose) shareClose.addEventListener('click', closeShareSheet);
    var sharePeopleBox = $('#share-people');
    if (sharePeopleBox) {
      sharePeopleBox.addEventListener('click', function (e) {
        var person = e.target.closest('.sperson');
        if (person && person.dataset.uid) sendItemTo(person.dataset.uid);
      });
    }
    var shareReport = $('#share-report');
    if (shareReport) shareReport.addEventListener('click', reportItem);
    var shareHide = $('#share-hide');
    if (shareHide) shareHide.addEventListener('click', hideItem);

    var replyCancel = $('#reply-cancel');
    if (replyCancel) replyCancel.addEventListener('click', function () {
      replyTo = null;
      paintReplyBar();
    });
    var shareEdit = $('#share-edit');
    if (shareEdit) shareEdit.addEventListener('click', function () {
      var it = shareSheetItem;
      closeShareSheet();
      if (it) setTimeout(function () { openEditVideo(it); }, 200);
    });
    var shareDelete = $('#share-delete');
    if (shareDelete) shareDelete.addEventListener('click', function () {
      var it = shareSheetItem;
      if (it) deleteOwnVideo(it);
    });
    var evClose = $('#editvideo-close');
    if (evClose) evClose.addEventListener('click', closeEditVideo);
    var evCancel = $('#editvideo-cancel');
    if (evCancel) evCancel.addEventListener('click', closeEditVideo);
    var evSave = $('#editvideo-save');
    if (evSave) evSave.addEventListener('click', saveVideoEdit);
    var evCoverBtn = $('#editvideo-cover-btn');
    var evCoverInput = $('#editvideo-cover-input');
    if (evCoverBtn && evCoverInput) evCoverBtn.addEventListener('click', function () { evCoverInput.click(); });
    if (evCoverInput) evCoverInput.addEventListener('change', function () {
      var f = evCoverInput.files && evCoverInput.files[0];
      evCoverInput.value = '';
      if (!f) return;
      shrinkCover(f, function (dataUrl) {
        if (!dataUrl) { toast('الصورة مش مقروءة'); return; }
        editVideoPoster = dataUrl;
        var img = $('#editvideo-cover-img');
        if (img) { img.src = dataUrl; img.hidden = false; }
      });
    });
    var evPriv = $('#editvideo-privacy');
    if (evPriv) evPriv.addEventListener('click', function (e) {
      var chip = e.target.closest('[data-privacy]');
      if (!chip) return;
      editVideoPrivacy = chip.dataset.privacy === 'private' ? 'private' : 'public';
      paintEditPrivacy();
    });
    var evScrim = $('#editvideo-scrim');
    if (evScrim) evScrim.addEventListener('click', closeEditVideo);

    var shareRepost = $('#share-repost');
    if (shareRepost) {
      shareRepost.addEventListener('click', async function () {
        var it = shareSheetItem;
        if (!it) return;
        var card = $('#feed').querySelector('.card[data-id="' + it.id + '"]');
        if (!card || card._item !== it) {
          var hit = allItems().filter(function (x) { return x.id === it.id; })[0];
          if (hit) {
            card = document.createElement('article');
            card.className = 'card';
            card._item = hit;
          }
        }
        if (!card) return;
        await toggleRepost(card);
        var st = socialFor(it);
        var span = shareRepost.querySelector('.shareact__label');
        if (span) span.textContent = st.reposted ? 'شيل الريبوست' : 'ريبوست';
        shareRepost.classList.toggle('is-on', !!st.reposted);
        var hint = $('#share-hint');
        if (hint) hint.textContent = st.reposts ? (fmt(st.reposts) + ' ريبوست') : '';
      });
    }

    // name and photo
    $('#up-vis').addEventListener('click', function (e) {
      var b = e.target.closest('.chip');
      if (!b) return;
      setVisibility(b.dataset.vis);
    });
    $('#pub-close').addEventListener('click', closePublished);
    $('#pub-scrim').addEventListener('click', closePublished);
    $('#pub-copy').addEventListener('click', async function () {
      try {
        await navigator.clipboard.writeText(lastPublished);
        toast('اللينك اتنسخ');
      } catch (e) {
        toast(lastPublished);
      }
    });
    $('#pub-share').addEventListener('click', async function () {
      if (navigator.share) {
        try { await navigator.share({ title: 'ينفع', url: lastPublished }); return; }
        catch (e) { if (e && e.name === 'AbortError') return; }
      }
      try { await navigator.clipboard.writeText(lastPublished); toast('اللينك اتنسخ'); }
      catch (e) { toast(lastPublished); }
    });
    $('#profile-edit').addEventListener('click', openEditSheet);
    var avaBtn = $('#profile-avatar-btn');
    if (avaBtn) avaBtn.addEventListener('click', function () {
      if (!isOwnProfile()) return;                       // someone else's photo is not an edit button
      if (me) openEditSheet(); else promptSignIn('سجّل دخولك عشان تعدّل حسابك');
    });
    var shareBtn = $('#profile-share');
    if (shareBtn) shareBtn.addEventListener('click', openProfileLink);
    var blockBtn = $('#profile-block');
    if (blockBtn) blockBtn.addEventListener('click', function () {
      var uid = blockBtn.dataset.uid || profileOwner || '';
      if (!uid) return;
      toggleBlock(uid, personOf(uid).handle || '');
    });
    var followBtn = $('#profile-follow');
    if (followBtn) followBtn.addEventListener('click', async function () {
      var ch = followBtn.dataset.channel;
      var puid = followBtn.dataset.uid || profileOwner || '';
      if (!ch && !puid) { toast('مش لاقي القناة دي'); return; }
      var on = await toggleFollow(ch, puid);
      if (on === false) return;
      followBtn.textContent = T(on ? 'إلغاء المتابعة' : 'متابعة');
      followBtn.classList.toggle('is-on', !!on);
    });
    var linkClose = $('#link-close');
    if (linkClose) linkClose.addEventListener('click', closeProfileLink);
    var linkScrim = $('#link-scrim');
    if (linkScrim) linkScrim.addEventListener('click', closeProfileLink);
    var linkCopy = $('#link-copy');
    if (linkCopy) linkCopy.addEventListener('click', function () {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(lastProfileLink).then(function () { toast('اللينك اتنسخ'); }, function () { toast(lastProfileLink); });
      } else { toast(lastProfileLink); }
    });
    var linkShare = $('#link-share');
    if (linkShare) linkShare.addEventListener('click', async function () {
      if (navigator.share) {
        try { await navigator.share({ title: 'حسابي على ينفع', url: lastProfileLink }); return; }
        catch (e) { if (e && e.name === 'AbortError') return; }
      }
      toast(lastProfileLink);
    });
    $('#edit-cancel').addEventListener('click', closeEditSheet);
    $('#edit-scrim').addEventListener('click', closeEditSheet);
    $('#edit-save').addEventListener('click', saveProfileEdit);
    $('#edit-photo-btn').addEventListener('click', function () { $('#edit-photo-input').click(); });
    $('#edit-photo-input').addEventListener('change', async function () {
      var f = this.files && this.files[0];
      if (!f) return;
      if (f.type && f.type.indexOf('image/') !== 0) { toast('اختار صورة'); return; }
      try {
        openCrop(f, function (dataUrl) {
          if (!dataUrl) { toast('الصورة مش راضية تتقرا'); return; }
          editPhoto = dataUrl;
          fillAvatar($('#edit-avatar'), editPhoto, ($('#edit-name').value || '').trim() || myName());
        });
      } catch (e) {
        toast('الصورة دي مش قابلة للاستخدام — جرّب صورة تانية من المعرض');
      }
      this.value = '';
    });
    $('#edit-name').addEventListener('input', function () {
      fillAvatar($('#edit-avatar'), editPhoto, this.value.trim() || myName());
    });
    $('#comment-form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var input = $('#comment-input');
      var text = input.value.trim().slice(0, 1000);
      if (!text || !sheetItem) return;
      if (!me) { promptSignIn('عشان تكتب تعليق، سجّل دخولك الأول'); return; }
      var item = sheetItem;
      input.value = '';
      var mine = { name: myName() || meHandle() || 'مستخدم', photo: myPhoto(), text: text, uid: me.uid };
      if (fb && fb.ready && fb.addComment) {
        try {
          await fb.addComment(vkey(item), {
            authorId: me.uid,
            uid: me.uid,
            name: mine.name,
            photo: mine.photo,
            text: text.slice(0, 1000),
            parentId: replyTo ? replyTo.id : ''
          });
        } catch (err) {
          input.value = text;
          var code = (err && (err.code || err.message)) || '';
          try { console.warn('[yanfa3] comment write failed', code, err); } catch (e) { }
          toast(code ? ('التعليق مش راضي ينزل — ' + code) : 'التعليق مش راضي ينزل دلوقتي');
          return;
        }
        if (item.authorId && fb.notifyUser) {
          fb.notifyUser(item.authorId, 'ينفع', (mine.name || 'حد') + ' كتب تعليق: ' + text.slice(0, 60), location.origin + '/yanfa3/')
            .catch(function () { });
        }
      } else {
        store.addComment(item.id, text);
      }
      mine.parentId = replyTo ? replyTo.id : '';
      sheetComments = [mine].concat(sheetComments || []);
      replyTo = null;
      paintReplyBar();
      renderComments();
      var card = $('#feed').querySelector('[data-id="' + item.id + '"]');
      if (card) syncRail(card);
      toast('اتضاف تعليقك');
    });

    // upload
    $('#dropzone').addEventListener('click', function () { $('#file-input').click(); });
    $('#file-input').addEventListener('change', function (e) {
      handleFile(e.target.files && e.target.files[0]);
    });
    var scrubEl = $('#poster-scrub');
    if (scrubEl) {
      scrubEl.addEventListener('input', function () {
        var v = $('#preview');
        if (!pending || !v || !pending.duration) return;
        var t = Math.min(pending.duration, Math.max(0, parseFloat(scrubEl.value) || 0));
        $('#poster-time').textContent = formatDur(t);
        try { v.currentTime = t; } catch (e) { }
      });
      scrubEl.addEventListener('change', function () {
        var v = $('#preview');
        if (!pending || !v || !pending.duration) return;
        pickPoster(v, Math.min(pending.duration, Math.max(0, parseFloat(scrubEl.value) || 0)));
      });
    }

    $('#preview-toggle').addEventListener('click', function () {
      var v = $('#preview');
      var btn = $('#preview-toggle');
      if (!v) return;
      if (v.paused) { v.play().catch(function () { }); btn.classList.add('is-playing'); }
      else { v.pause(); btn.classList.remove('is-playing'); }
    });
    $('#preview').addEventListener('play', function () { $('#preview-toggle').classList.add('is-playing'); });
    $('#preview').addEventListener('pause', function () { $('#preview-toggle').classList.remove('is-playing'); });

    var soundPick = $('#sound-pick');
    function closeSoundPicker() { if (soundPick) soundPick.hidden = true; }
    function openSoundPicker() {
      var list = $('#sound-pick-list');
      if (!soundPick || !list) return;
      list.innerHTML = '';
      function row(title, sub, photo, on, pick) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'picker__row' + (on ? ' is-on' : '');
        var d = document.createElement('span');
        d.className = 'disc';
        if (photo) {
          var im = document.createElement('img');
          im.alt = '';
          im.referrerPolicy = 'no-referrer';
          im.src = photo;
          d.appendChild(im);
        }
        var txt = document.createElement('span');
        var bb = document.createElement('b');
        bb.setAttribute('dir', 'auto');
        bb.textContent = title;
        var sm = document.createElement('small');
        sm.textContent = sub || '';
        txt.appendChild(bb);
        txt.appendChild(sm);
        b.appendChild(d);
        b.appendChild(txt);
        b.addEventListener('click', function () { pick(); closeSoundPicker(); });
        list.appendChild(b);
      }
      row('الصوت الأصلي', 'التسجيل اللي في الفيديو نفسه', myPhoto() || '', !uploadSound, function () {
        uploadSound = null;
        var sv = $('#up-sound-value');
        if (sv) sv.textContent = 'الصوت الأصلي';
      });
      soundsInApp().forEach(function (entry) {
        var snd = entry.sound;
        row(snd.title || 'صوت', (snd.authorName ? snd.authorName + ' · ' : '') + entry.uses + ' فيديو', snd.authorPhoto, !!(uploadSound && uploadSound.id === snd.id), function () {
          uploadSound = { id: snd.id, title: snd.title, authorId: snd.authorId, authorName: snd.authorName, authorPhoto: snd.authorPhoto };
          var sv = $('#up-sound-value');
          if (sv) sv.textContent = snd.title || 'صوت';
        });
      });
      soundPick.hidden = false;
    }
    var upSoundRow = $('#up-sound');
    if (upSoundRow) upSoundRow.addEventListener('click', openSoundPicker);
    var soundPickClose = $('#sound-pick-close');
    if (soundPickClose) soundPickClose.addEventListener('click', closeSoundPicker);
    if (soundPick) soundPick.addEventListener('click', function (ev) { if (ev.target === soundPick) closeSoundPicker(); });
    var soundBack = $('#sound-back');
    if (soundBack) soundBack.addEventListener('click', function () { history.back(); });
    var micRow = $('#set-mic');
    if (micRow) micRow.addEventListener('click', openMicSheet);
    var micClose = $('#mic-close');
    if (micClose) micClose.addEventListener('click', function () {
      stopMic();
      var sheet = $('#mic-sheet');
      var scrim = $('#edit-scrim');
      if (sheet) {
        sheet.classList.remove('is-on');
        setTimeout(function () { sheet.hidden = true; }, 240);
      }
      if (scrim && $('#edit-sheet') && $('#edit-sheet').hidden) {
        scrim.classList.remove('is-on');
        setTimeout(function () { scrim.hidden = true; }, 240);
      }
    });
    var recFix = $('#rec-fix');
    if (recFix) recFix.addEventListener('click', function () { cancelVoice(); openMicSheet(); });
    var micTest = $('#mic-test');
    if (micTest) micTest.addEventListener('click', micTestToggle);
    var micPlay = $('#mic-play');
    if (micPlay) micPlay.addEventListener('click', micPlayTest);
    var findBtn = $('#find-friends');
    if (findBtn) findBtn.addEventListener('click', findFriends);
    var recBtn = $('#btn-record');
    if (recBtn) recBtn.addEventListener('click', openCamera);
    var capShoot = $('#cap-shoot');
    if (capShoot) capShoot.addEventListener('click', camShoot);
    var capClose = $('#cap-close');
    if (capClose) capClose.addEventListener('click', closeCamera);
    var capFlip = $('#cap-flip');
    if (capFlip) capFlip.addEventListener('click', function () {
      camFacing = camFacing === 'user' ? 'environment' : 'user';
      closeCamera();
      openCamera();
    });

    var micBtn = $('#mic-btn');
    if (micBtn) {
      micBtn.addEventListener('pointerdown', function (ev) {
        ev.preventDefault();
        try { micBtn.setPointerCapture(ev.pointerId); } catch (e) { }
        startVoice();
      });
      micBtn.addEventListener('pointerup', function () { stopVoice(); });
      micBtn.addEventListener('pointercancel', function () { cancelVoice(); });
      // a keyboard or a browser without pointer events still gets a way in
      micBtn.addEventListener('click', function () { if (!rec) startVoice(); });
    }
    var recPlay = $('#rec-play');
    if (recPlay) recPlay.addEventListener('click', togglePreview);
    var recSend = $('#rec-send');
    if (recSend) recSend.addEventListener('click', sendVoice);
    var recCancel = $('#rec-cancel');
    if (recCancel) recCancel.addEventListener('click', cancelVoice);
    $('#btn-publish').addEventListener('click', publish);
    $('#btn-cancel').addEventListener('click', function () { resetEditor(); toast('اتلغى'); });
    $('#up-cats').addEventListener('click', function (e) {
      var chip = e.target.closest('.chip');
      if (!chip) return;
      $$('#up-cats .chip').forEach(function (c) { c.classList.remove('is-active'); });
      chip.classList.add('is-active');
    });

    // profile tabs
    $('#profile-tabs').addEventListener('click', function (e) {
      var b = e.target.closest('.seg');
      if (!b) return;
      profileTab = b.dataset.tab;
      $$('#profile-tabs .seg').forEach(function (s) { s.classList.toggle('is-active', s === b); });
      renderProfile();
    });
    $('#profile-grid').addEventListener('click', function (e) {
      var tile = e.target.closest('.tile');
      if (!tile) return;
      openItem(tile.dataset.id);
    });
    $('#empty-cta').addEventListener('click', function () {
      if (profileTab === 'uploads') showView('upload');
      else showView('feed');
    });

    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', function () { setTimeout(syncViewport, 260); });
    window.addEventListener('pageshow', onResume);
    window.addEventListener('focus', onResume);
    if (window.visualViewport) {
      try { window.visualViewport.addEventListener('resize', syncViewport); } catch (e) { }
    }
    syncViewport();

    // keep playback honest when the tab is backgrounded
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) onResume();
      if (document.hidden) {
        $$('video').forEach(function (v) { try { v.pause(); } catch (e) { } });
        if (activeCard && activeCard._player) { try { activeCard._player.pauseVideo(); } catch (e) { } }
      } else if (activeCard) {
        if (activeCard._player) { try { activeCard._player.playVideo(); } catch (e) { } }
        else if (activeCard._video) { try { activeCard._video.play(); } catch (e) { } }
      }
    });

    window.addEventListener('hashchange', route);
  }

  function buildUploadChips() {
    var box = $('#up-cats');
    box.innerHTML = '';
    FEED.categories.filter(function (c) { return c.id !== 'all' && c.id !== 'following'; }).forEach(function (c, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (i === 0 ? ' is-active' : '');
      b.dataset.cat = c.id;
      b.textContent = c.label;
      box.appendChild(b);
    });
  }

  /* ------------------------------------------------------------------ boot */

  async function boot() {
    store.load();          // saved theme and language have to be in place before they are applied
    applyTheme();
    applyLang();
    setMuted(store.data.muted);
    if (store.data.hintSeen) {
      var hint = $('#swipe-hint');
      if (hint) hint.classList.add('is-hidden');
    }

    try {
      var res = await fetch('data/feed.json', { cache: 'no-cache' });
      FEED = await res.json();
    } catch (e) {
      FEED = { categories: [{ id: 'all', label: 'الكل' }], items: [] };
    }

    if (!FEED.categories.some(function (c) { return c.id === 'following'; })) {
      FEED.categories.splice(1, 0, { id: 'following', label: 'متابَعين' });
    }
    FEED.categories.forEach(function (c) { CATS[c.id] = c; });

    await DB.open();
    await hydrateUploads();

    renderCats();
    buildUploadChips();
    renderFeed();
    try { if (window.Yanfa3I18n && window.Yanfa3I18n.apply) window.Yanfa3I18n.apply(); } catch (e) { }
    wire();
    route();
    if (deepLinkHandle()) { setTimeout(function () { openDeepLinkProfile(); }, 400); }
    if (deepLinkId()) { setTimeout(function () { openDeepLink(0); }, 400); }

    // preload the YouTube API only when a YouTube card first needs it
    loadYT();

    initFB();

    if (!store.data.introSeen) showIntro();

    if ('serviceWorker' in navigator) {
      var hadWorker = !!navigator.serviceWorker.controller;
      var reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        // a newer worker took over: run the fresh code instead of the one already in memory
        if (!hadWorker || reloading) return;
        reloading = true;
        location.reload();
      });
      // the load event can fire while boot is still awaiting, so start now if it already did
      function startSW() {
        navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
          .then(function (reg) {
            reg.update().catch(function () { });
            document.addEventListener('visibilitychange', function () {
              if (document.visibilityState === 'visible') reg.update().catch(function () { });
            });
          })
          .catch(function () { });
      }
      if (document.readyState === 'complete') startSW();
      else window.addEventListener('load', startSW, { once: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
