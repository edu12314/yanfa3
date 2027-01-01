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
  var list = [];
  var activeCat = 'all';
  var activeCard = null;
  var observer = null;
  var progressTimer = null;
  var ytReady = null;

  /* ------------------------------------------------------------------ store */

  var store = {
    data: {
      likes: {}, saves: {}, comments: {}, uploads: [],
      muted: true, hintSeen: false, introSeen: false, installDismissed: false, installSeen: false,
      channel: 'Mohammed-Saad'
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
    del: async function (id) {
      var d = await this.open();
      if (!d) return;
      return new Promise(function (resolve) {
        var tx = d.transaction('clips', 'readwrite');
        tx.objectStore('clips').delete(id);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
      });
    }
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
          }
        },
        onStateChange: function (e) {
          if (e.data === 0) { try { e.target.seekTo(0); e.target.playVideo(); } catch (err) { } }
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
      v.preload = 'metadata';
      if (item.poster) v.poster = item.poster;
      v.src = item.src;
      v.addEventListener('error', function () {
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
    err.innerHTML =
      '<span>مش متاح يتشغّل جوه التطبيق</span>' +
      '<a target="_blank" rel="noopener" href="' + (item.url || ('https://www.youtube.com/watch?v=' + item.youtubeId)) + '">افتح على يوتيوب</a>';
    el.appendChild(err);

    var play = document.createElement('div');
    play.className = 'card__play';
    play.innerHTML = '<span><svg class="icon"><use href="#i-play"></use></svg></span>';
    el.appendChild(play);

    // meta
    var meta = document.createElement('div');
    meta.className = 'card__meta';

    var chan = document.createElement('div');
    chan.className = 'card__channel';
    var av = document.createElement('span');
    av.className = 'avatar';
    av.textContent = item.avatar || initial(item.channel);
    var cname = document.createElement('span');
    cname.setAttribute('dir', 'auto');
    cname.textContent = '@' + item.channel;
    chan.appendChild(av);
    chan.appendChild(cname);

    var title = document.createElement('p');
    title.className = 'card__title';
    title.textContent = item.title;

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

    var audio = document.createElement('div');
    audio.className = 'card__audio';
    audio.innerHTML = '<svg class="icon"><use href="#i-music"></use></svg><span></span>';
    audio.querySelector('span').textContent = item.audio || ('الصوت الأصلي — ' + item.channel);

    meta.appendChild(chan);
    meta.appendChild(title);
    meta.appendChild(audio);
    meta.appendChild(tags);
    el.appendChild(meta);

    // rail
    var rail = document.createElement('div');
    rail.className = 'rail';

    rail.appendChild(railBtn('like', 'i-heart', 'أعجبني', item));
    rail.appendChild(railBtn('comments', 'i-comment', 'تعليقات', item));
    rail.appendChild(railBtn('save', 'i-bookmark', 'حفظ', item));
    rail.appendChild(railBtn('share', 'i-share', 'مشاركة', item));
    if (item.type === 'youtube') rail.appendChild(railBtn('open', 'i-link', 'يوتيوب', item));
    el.appendChild(rail);

    el._rail = {
      like: rail.querySelector('[data-act="like"]'),
      comments: rail.querySelector('[data-act="comments"]'),
      save: rail.querySelector('[data-act="save"]')
    };
    syncRail(el);

    return el;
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
    var liked = store.has('likes', item.id);
    var saved = store.has('saves', item.id);
    card._rail.like.classList.toggle('is-liked', liked);
    card._rail.save.classList.toggle('is-saved', saved);

    var lc = card._rail.like.querySelector('.act__count');
    lc.textContent = liked ? 'أعجبني' : 'إعجاب';

    var n = commentsFor(item).length;
    card._rail.comments.querySelector('.act__count').textContent = n ? fmt(n) : 'تعليقات';
    card._rail.save.querySelector('.act__count').textContent = saved ? 'محفوظ' : 'حفظ';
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

  function activate(card) {
    if (!card || card === activeCard) return;
    if (activeCard) deactivate(activeCard, true);
    activeCard = card;
    card.classList.add('is-active');
    var playOv = card.querySelector('.card__play');
    if (playOv) playOv.classList.remove('is-on');
    syncSound(card);
    prefetchNext(card);
    var item = card._item;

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
      card._video.muted = store.data.muted;
      var p = card._video.play();
      if (p && p.catch) {
        p.catch(function () { card.querySelector('.card__play').classList.add('is-on'); });
      }
    }
    startProgress();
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
      try { card._video.pause(); card._video.currentTime = 0; } catch (e) { }
    }
    paintScrub(card, 0);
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
    }, 180);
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
    if (isPlaying(card)) {
      if (card._video) { try { card._video.pause(); } catch (e) { } }
      if (card._player) { try { card._player.pauseVideo(); } catch (e) { } }
      if (ov) ov.classList.add('is-on');
    } else {
      if (card._video) { card._video.play().catch(function () { }); }
      if (card._player) { try { card._player.playVideo(); } catch (e) { } }
      if (ov) ov.classList.remove('is-on');
    }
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
    if (!store.has('likes', card._item.id)) {
      store.toggle('likes', card._item.id);
      syncRail(card);
    }
    haptic();
  }

  function setMuted(muted) {
    store.data.muted = muted;
    store.save();
    var use = $('#sound-use');
    if (use) use.setAttribute('href', muted ? '#i-mute' : '#i-sound');
    $('#btn-sound').classList.toggle('is-on', !muted);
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

  function allItems() { return uploadItems.concat(FEED.items); }

  function itemsFor(cat) {
    var all = allItems();
    return cat === 'all' ? all : all.filter(function (i) { return i.category === cat; });
  }

  function renderCats() {
    var box = $('#cats');
    box.innerHTML = '';
    FEED.categories.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat' + (c.id === activeCat ? ' is-active' : '');
      b.dataset.cat = c.id;
      b.textContent = c.label;
      box.appendChild(b);
    });
  }

  function renderFeed(scrollToId) {
    var feedEl = $('#feed');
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
    if (cat === activeCat) return;
    activeCat = cat;
    $$('#cats .cat').forEach(function (b) { b.classList.toggle('is-active', b.dataset.cat === cat); });
    renderFeed();
    var active = $('#cats .cat.is-active');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }

  /* -------------------------------------------------------------- comments */

  var sheetItem = null;

  function openSheet(item) {
    sheetItem = item;
    var sheet = $('#sheet');
    var scrim = $('#sheet-scrim');
    renderComments();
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
    sheet.classList.remove('is-on');
    scrim.classList.remove('is-on');
    setTimeout(function () {
      sheet.hidden = true;
      scrim.hidden = true;
    }, 300);
    sheetItem = null;
  }

  function renderComments() {
    if (!sheetItem) return;
    var listEl = $('#sheet-list');
    var all = commentsFor(sheetItem);
    $('#sheet-count').textContent = all.length ? '(' + fmt(all.length) + ')' : '';
    listEl.innerHTML = '';
    if (!all.length) {
      var empty = document.createElement('div');
      empty.className = 'cmt cmt--empty';
      empty.textContent = 'مفيش تعليقات لسه — كن أول واحد يكتب حاجة مفيدة.';
      listEl.appendChild(empty);
      return;
    }
    all.forEach(function (c) {
      var row = document.createElement('div');
      row.className = 'cmt';
      var av = document.createElement('span');
      av.className = 'cmt__av';
      av.textContent = initial(c.name);
      var body = document.createElement('div');
      body.className = 'cmt__body';
      var name = document.createElement('span');
      name.className = 'cmt__name';
      name.textContent = c.name;
      var text = document.createElement('span');
      text.className = 'cmt__text';
      text.textContent = c.text;
      body.appendChild(name);
      body.appendChild(text);
      row.appendChild(av);
      row.appendChild(body);
      listEl.appendChild(row);
    });
    listEl.scrollTop = listEl.scrollHeight;
  }

  /* ----------------------------------------------------------------- share */

  function shareItem(item) {
    var url = item.type === 'youtube'
      ? (item.url || 'https://www.youtube.com/watch?v=' + item.youtubeId)
      : location.href.split('#')[0] + '#feed';
    var data = { title: item.title, text: item.title + ' — ينفع', url: url };
    if (navigator.share) {
      navigator.share(data).catch(function () { });
      return;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { toast('اللينك اتنسخ'); },
        function () { toast(url); });
    } else {
      toast(url);
    }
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
    $('#btn-publish').disabled = false;
    $('#file-input').value = '';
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

  function grabPoster(video) {
    return new Promise(function (resolve) {
      try {
        var c = document.createElement('canvas');
        c.width = 360; c.height = 640;
        var ctx = c.getContext('2d');
        var t = Math.min(0.4, (video.duration || 1) / 4);
        function draw() {
          try {
            ctx.drawImage(video, 0, 0, c.width, c.height);
            resolve(c.toDataURL('image/jpeg', 0.7));
          } catch (e) { resolve(''); }
        }
        video.currentTime = t;
        video.addEventListener('seeked', draw, { once: true });
        setTimeout(draw, 1200);
      } catch (e) { resolve(''); }
    });
  }

  async function handleFile(file) {
    if (!file) return;
    if (file.type && file.type.indexOf('video/') !== 0) { toast('اختار ملف فيديو'); return; }
    if (file.size > 400 * 1024 * 1024) { toast('الفيديو كبير أوي (أكبر من ٤٠٠ ميجا)'); return; }

    var url = URL.createObjectURL(file);
    var preview = $('#preview');
    preview.src = url;
    pending = { file: file, url: url, duration: 0, poster: '' };

    $('#dropzone').hidden = true;
    $('#editor').hidden = false;

    await readMeta(preview);
    pending.duration = preview.duration || 0;
    $('#preview-dur').textContent = pending.duration ? formatDur(pending.duration) : '';
    if (pending.duration > 180) {
      toast('الفيديو أطول من ٣ دقايق — ممكن ترفعه بس الأفضل تقصّه');
    }
    pending.poster = await grabPoster(preview);
    try { preview.play().catch(function () { }); } catch (e) { }
  }

  function formatDur(s) {
    s = Math.round(s || 0);
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  async function publish() {
    if (!pending) { toast('اختار فيديو الأول'); return; }
    var title = $('#up-title').value.trim();
    if (!title) { $('#up-title').focus(); toast('اكتب عنوان للفيديو'); return; }
    var channel = ($('#up-channel').value.trim() || store.data.channel).replace(/^@/, '');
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

    $('#btn-publish').disabled = true;
    try {
      await DB.put(rec);
    } catch (e) {
      $('#btn-publish').disabled = false;
      toast('مش قادر أحفظ الفيديو على الجهاز');
      return;
    }

    store.data.uploads.unshift({
      id: id, title: title, channel: channel, category: cat,
      duration: rec.duration, ts: rec.ts
    });
    store.data.channel = channel;
    store.save();
    await hydrateUploads();

    resetEditor();
    activeCat = 'all';
    renderCats();
    showView('feed');
    renderFeed(id);
    toast('الفيديو اتنشر في الفيد');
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
      uploadItems.push({
        id: meta.id,
        type: 'upload',
        title: meta.title,
        channel: meta.channel || store.data.channel,
        category: meta.category || 'religion',
        duration: meta.duration || 0,
        ts: meta.ts,
        poster: rec.poster || '',
        src: URL.createObjectURL(rec.blob),
        comments: []
      });
    });
  }

  async function deleteUpload(id) {
    if (!confirm('تحذف الفيديو ده من جهازك؟')) return;
    await DB.del(id);
    store.data.uploads = store.data.uploads.filter(function (u) { return u.id !== id; });
    delete store.data.likes[id];
    delete store.data.saves[id];
    delete store.data.comments[id];
    store.save();
    await hydrateUploads();
    renderProfile();
    renderFeed();
    toast('الفيديو اتحذف');
  }

  /* ---------------------------------------------------------------- profile */

  var profileTab = 'saves';

  function renderProfile() {
    $('#stat-uploads').textContent = store.data.uploads.length;
    $('#stat-saves').textContent = store.count('saves');
    $('#stat-likes').textContent = store.count('likes');
    var ph = $('#profile-handle');
    ph.textContent = '@' + (store.data.channel || 'Mohammed-Saad');
    ph.setAttribute('dir', 'auto');

    var items = profileTab === 'saves'
      ? allItems().filter(function (i) { return store.has('saves', i.id); })
      : uploadItems.slice();

    var grid = $('#profile-grid');
    var empty = $('#profile-empty');
    grid.innerHTML = '';

    if (!items.length) {
      grid.hidden = true;
      empty.hidden = false;
      $('#empty-title').textContent = profileTab === 'saves' ? 'مفيش محفوظات لسه' : 'مفيش فيديوهات رفعتها لسه';
      $('#empty-text').textContent = profileTab === 'saves'
        ? 'دوس على أيقونة الحفظ في أي فيديو، وهتلاقيه هنا.'
        : 'ارفع فيديو من جهازك وهيتحفظ هنا ويظهر في الفيد.';
      $('#empty-cta').textContent = profileTab === 'saves' ? 'روح للفيد' : 'ارفع فيديو';
      return;
    }

    grid.hidden = false;
    empty.hidden = true;

    items.forEach(function (item) {
      var tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'tile';
      tile.dataset.id = item.id;
      var img = document.createElement('img');
      img.alt = item.title;
      img.loading = 'lazy';
      img.src = item.poster || 'assets/icon.svg';
      var shade = document.createElement('span');
      shade.className = 'tile__shade';
      shade.textContent = item.title;
      var badge = document.createElement('span');
      badge.className = 'tile__badge';
      badge.textContent = catLabel(item.category);
      var play = document.createElement('span');
      play.className = 'tile__play';
      play.innerHTML = '<svg class="icon"><use href="#i-play"></use></svg>';
      tile.appendChild(img);
      tile.appendChild(badge);
      tile.appendChild(play);
      tile.appendChild(shade);
      if (profileTab === 'uploads') {
        var del = document.createElement('span');
        del.className = 'tile__play';
        del.style.insetInlineEnd = 'auto';
        del.style.insetInlineStart = 'auto';
        del.style.top = '34px';
        del.style.insetInlineStart = '6px';
        del.innerHTML = '<svg class="icon"><use href="#i-trash"></use></svg>';
        del.addEventListener('click', function (e) { e.stopPropagation(); deleteUpload(item.id); });
        tile.appendChild(del);
      }
      grid.appendChild(tile);
    });
  }

  function openItem(id) {
    activeCat = 'all';
    renderCats();
    showView('feed');
    renderFeed(id);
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
    return norm([item.title, item.channel, (item.tags || []).join(' '), catLabel(item.category)].join(' '));
  }

  function renderSearch() {
    var input = $('#search-input');
    var q = norm(input.value);
    var box = $('#search-results');
    var empty = $('#search-empty');
    var hint = $('#search-hint');
    $('#search-clear').hidden = !input.value;

    box.innerHTML = '';

    if (!q) {
      hint.hidden = false;
      empty.hidden = true;
      return;
    }

    var hits = allItems().filter(function (item) {
      return haystack(item).indexOf(q) !== -1;
    });

    hint.hidden = true;

    if (!hits.length) {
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
      img.src = item.poster || 'assets/icon.svg';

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
    setTimeout(maybeOfferInstall, 1200);
  }

  /* ---------------------------------------------------------------- install */

  var deferredPrompt = null;

  function maybeOfferInstall() {
    if (store.data.installDismissed || store.data.installSeen) return;
    var el = $('#install');
    if (!el || !el.hidden) return;

    var ua = navigator.userAgent || '';
    var isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var standalone = window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    if (standalone) return;

    if (deferredPrompt) {
      $('#install-text').textContent = 'تفتحه من الشاشة الرئيسية زي أي تطبيق.';
      $('#install-btn').hidden = false;
      el.hidden = false;
      store.data.installSeen = true;
      store.save();
    } else if (isIOS) {
      $('#install-text').innerHTML = '<svg class="icon"><use href="#i-share-ios"></use></svg>دوس على المشاركة تحت، وبعدها "أضف إلى الشاشة الرئيسية".';
      $('#install-btn').hidden = true;
      el.hidden = false;
      store.data.installSeen = true;
      store.save();
    }
  }

  function dismissInstall() {
    store.data.installDismissed = true;
    store.save();
    var el = $('#install');
    el.classList.add('is-out');
    setTimeout(function () { el.hidden = true; }, 260);
  }

  /* ----------------------------------------------------------------- views */

  var currentView = 'feed';

  function showView(name) {
    currentView = name;
    var introEl = $('#intro');
    if (name !== 'feed' && introEl && !introEl.hidden) closeIntro();
    $$('.view').forEach(function (v) {
      v.classList.toggle('is-active', v.id === 'view-' + name);
    });
    $$('#tabbar .tab').forEach(function (t) {
      t.classList.toggle('is-active', t.dataset.view === name);
    });
    if (location.hash !== '#' + name) {
      history.replaceState(null, '', '#' + name);
    }
    if (name === 'profile') renderProfile();
    if (name === 'search') {
      renderSearch();
      setTimeout(function () { var i = $('#search-input'); if (i) i.focus(); }, 260);
    }
    if (name === 'feed') {
      var feedEl = $('#feed');
      if (!activeCard && feedEl) {
        var first = feedEl.querySelector('.card');
        if (first) activate(first);
      }
    }
  }

  function route() {
    var h = (location.hash || '#feed').replace('#', '').split('/')[0];
    if (['feed', 'upload', 'profile', 'search'].indexOf(h) === -1) h = 'feed';
    showView(h);
  }

  /* ---------------------------------------------------------------- wiring */

  function wire() {
    // search
    $('#btn-search').addEventListener('click', function () { showView('search'); });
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
      openItem(row.dataset.id);
    });

    // first run + install
    $('#intro-start').addEventListener('click', closeIntro);
    $('#install-btn').addEventListener('click', function () {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        deferredPrompt = null;
      }
      dismissInstall();
    });
    $('#install-close').addEventListener('click', dismissInstall);
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredPrompt = e;
      if (store.data.introSeen) maybeOfferInstall();
    });
    window.addEventListener('appinstalled', function () { dismissInstall(); });

    // category tabs
    $('#cats').addEventListener('click', function (e) {
      var b = e.target.closest('.cat');
      if (!b) return;
      setCategory(b.dataset.cat);
    });

    // feed interactions
    var feedEl = $('#feed');
    feedEl.addEventListener('click', function (e) {
      var endBtn = e.target.closest('[data-end]');
      if (endBtn) {
        var act2 = endBtn.dataset.end;
        if (act2 === 'top') feedEl.scrollTo({ top: 0, behavior: 'smooth' });
        else if (act2 === 'upload') showView('upload');
        else if (act2 === 'all') { activeCat = 'all'; renderCats(); renderFeed(); }
        else showView('profile');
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
          var liked = store.toggle('likes', item.id);
          syncRail(card);
          haptic();
          if (liked) toast('اتضاف لإعجاباتك');
        } else if (kind === 'save') {
          var saved = store.toggle('saves', item.id);
          syncRail(card);
          haptic();
          toast(saved ? 'اتحفظ — هتلاقيه في حسابي' : 'اتشال من المحفوظات');
        } else if (kind === 'comments') {
          openSheet(item);
        } else if (kind === 'share') {
          shareItem(item);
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
    $('#btn-sound').addEventListener('click', function () { setMuted(!store.data.muted); });

    // tabbar
    $('#tabbar').addEventListener('click', function (e) {
      var t = e.target.closest('.tab');
      if (!t) return;
      showView(t.dataset.view);
      if (t.dataset.view === 'upload') { /* keep editor state */ }
    });

    // comments sheet
    $('#sheet-close').addEventListener('click', closeSheet);
    $('#sheet-scrim').addEventListener('click', closeSheet);
    $('#comment-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var input = $('#comment-input');
      var text = input.value.trim();
      if (!text || !sheetItem) return;
      store.addComment(sheetItem.id, text);
      input.value = '';
      renderComments();
      var card = $('#feed').querySelector('[data-id="' + sheetItem.id + '"]');
      if (card) syncRail(card);
      toast('التعليق اتنشر');
    });

    // upload
    $('#dropzone').addEventListener('click', function () { $('#file-input').click(); });
    $('#file-input').addEventListener('change', function (e) {
      handleFile(e.target.files && e.target.files[0]);
    });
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
      if (profileTab === 'saves') showView('feed');
      else showView('upload');
    });

    // keep playback honest when the tab is backgrounded
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (activeCard && activeCard._player) { try { activeCard._player.pauseVideo(); } catch (e) { } }
        else if (activeCard && activeCard._video) { try { activeCard._video.pause(); } catch (e) { } }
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
    FEED.categories.filter(function (c) { return c.id !== 'all'; }).forEach(function (c, i) {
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
    store.load();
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

    FEED.categories.forEach(function (c) { CATS[c.id] = c; });

    await DB.open();
    await hydrateUploads();

    renderCats();
    buildUploadChips();
    renderFeed();
    wire();
    route();

    // preload the YouTube API only when a YouTube card first needs it
    loadYT();

    if (!store.data.introSeen) showIntro();

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function () { });
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
