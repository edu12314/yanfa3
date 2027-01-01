const VIDEOS = [
  { id: 'pC961rJGpS8', title: 'December 7, 2026', cat: 'دين' },
  { id: 'uF7MDdImCS8', title: 'December 8, 2026', cat: 'دين' },
  { id: 'ImRzT-XrWT8', title: '#صلوا_على_النبي', cat: 'دين' },
  { id: 'InfDeqB_pR0', title: 'سورة الكهف (1-13)', cat: 'دين' },
  { id: 'oTokFHM9_9Q', title: 'آية الكرسي [سورة البقرة]', cat: 'دين' },
  { id: 'Uuyh5Kpn9F4', title: 'سورة الفلق | محمد اللحيدان', cat: 'دين' },
  { id: 'bcf-rBG-Urk', title: 'ولا تيأسوا من روح الله', cat: 'دين' },
  { id: 'WBfUQ67tUQA', title: 'يارب', cat: 'دين' },
  { id: 'd3iKRoUEOTQ', title: 'الحمد لله', cat: 'دين' }
];
const CHANNEL = 'Eto-Edu';
const K = 'yanfa3.v1';

const store = JSON.parse(localStorage.getItem(K) || '{"likes":{},"saves":{},"comments":{}}');
const save = () => localStorage.setItem(K, JSON.stringify(store));

const feed = document.getElementById('feed');
const unmuteHint = document.getElementById('unmute');
const sheet = document.getElementById('sheet');
const cBody = document.getElementById('cBody');
const cCount = document.getElementById('cCount');
const cForm = document.getElementById('cForm');
const cInput = document.getElementById('cInput');
let currentCat = 'all';
let currentComments = null;

const ICON = {
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.35-7-9.5A3.9 3.9 0 0 1 12 7a3.9 3.9 0 0 1 7 3.5C19 15.65 12 20 12 20z"/></svg>',
  comment: '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>',
  save: '<svg viewBox="0 0 24 24"><path d="M6 4h12v16l-6-4.5L6 20z"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M4 12v7h16v-7"/><path d="M12 15V4"/><path d="M8 8l4-4 4 4"/></svg>'
};

function fmt(n){ return n > 0 ? String(n) : ''; }

function build(){
  feed.innerHTML = '';
  const list = VIDEOS.filter(v => currentCat === 'all' || v.cat === currentCat);
  list.forEach((v, i) => {
    const el = document.createElement('article');
    el.className = 'card';
    el.dataset.id = v.id;
    const likes = store.likes[v.id] ? 1 : 0;
    const saves = store.saves[v.id] ? 1 : 0;
    el.innerHTML = `
      <div class="media"><div class="poster" style="background-image:url(https://i.ytimg.com/vi/${v.id}/hqdefault.jpg)"></div></div>
      <div class="tap"></div>
      <div class="grad"></div>
      <div class="rail">
        <button class="act like ${likes ? 'on' : ''}"><span class="ico">${ICON.heart}</span><span class="n">${fmt(likes)}</span></button>
        <button class="act cmt"><span class="ico">${ICON.comment}</span><span class="n">${fmt((store.comments[v.id] || []).length)}</span></button>
        <button class="act save ${saves ? 'on' : ''}"><span class="ico">${ICON.save}</span><span class="n"></span></button>
        <button class="act share"><span class="ico">${ICON.share}</span><span class="n"></span></button>
      </div>
      <div class="meta">
        <div class="who"><span class="av">${CHANNEL.slice(0,1)}</span><b>@${CHANNEL}</b><button class="fol">متابعة</button></div>
        <p class="title">${v.title}</p>
        <div class="snd"><span class="eq"><i></i><i></i><i></i></span><span>صوت أصلي · ${CHANNEL}</span></div>
      </div>`;
    feed.appendChild(el);

    el.querySelector('.like').addEventListener('click', e => {
      e.stopPropagation();
      const on = !store.likes[v.id];
      if (on) store.likes[v.id] = 1; else delete store.likes[v.id];
      save();
      const b = el.querySelector('.like');
      b.classList.toggle('on', on);
      b.querySelector('.n').textContent = on ? '1' : '';
    });
    el.querySelector('.save').addEventListener('click', e => {
      e.stopPropagation();
      const on = !store.saves[v.id];
      if (on) store.saves[v.id] = 1; else delete store.saves[v.id];
      save();
      el.querySelector('.save').classList.toggle('on', on);
    });
    el.querySelector('.cmt').addEventListener('click', e => { e.stopPropagation(); openComments(v, el); });
    el.querySelector('.share').addEventListener('click', e => {
      e.stopPropagation();
      const url = 'https://youtube.com/shorts/' + v.id;
      if (navigator.share) navigator.share({ title: v.title, url }).catch(()=>{});
      else navigator.clipboard && navigator.clipboard.writeText(url);
    });
  });

  const end = document.createElement('section');
  end.className = 'end';
  end.innerHTML = `<div class="in"><div class="seal">✓</div><h2>خلصت كل الفيديوهات</h2><p>شوفت ${list.length} فيديو. ارجع من الأول وقت ما تحب.</p><button>من الأول</button></div>`;
  end.querySelector('button').addEventListener('click', () => feed.scrollTo({ top: 0, behavior: 'smooth' }));
  feed.appendChild(end);
}

/* playback */
let player = null, activeIdx = -1, muted = true;

function mount(card){
  const media = card.querySelector('.media');
  if (media.querySelector('iframe')) return;
  const id = card.dataset.id;
  const f = document.createElement('iframe');
  f.src = `https://www.youtube.com/embed/${id}?autoplay=1&mute=1&controls=0&playsinline=1&loop=1&playlist=${id}&rel=0&modestbranding=1&iv_load_policy=3&disablekb=1&fs=0&enablejsapi=1`;
  f.allow = 'autoplay; encrypted-media; picture-in-picture';
  f.setAttribute('allowfullscreen', '');
  media.appendChild(f);
  setTimeout(() => card.querySelector('.poster').classList.add('gone'), 900);
}
function unmount(card){
  const media = card.querySelector('.media');
  const f = media.querySelector('iframe');
  if (f) f.remove();
  card.querySelector('.poster').classList.remove('gone');
}

const io = new IntersectionObserver(entries => {
  entries.forEach(en => {
    const card = en.target;
    if (en.isIntersecting && en.intersectionRatio > 0.6) {
      if (activeIdx !== -1) {
        const prev = feed.querySelectorAll('.card')[activeIdx];
        if (prev && prev !== card) unmount(prev);
      }
      activeIdx = [...feed.querySelectorAll('.card')].indexOf(card);
      mount(card);
    }
  });
}, { threshold: [0.6] });

function observe(){ feed.querySelectorAll('.card').forEach(c => io.observe(c)); }

feed.addEventListener('click', e => {
  const card = e.target.closest('.card');
  if (!card) return;
  if (e.target.closest('.act') || e.target.closest('.meta')) return;
  const f = card.querySelector('iframe');
  if (!f) return;
  muted = !muted;
  f.contentWindow.postMessage(JSON.stringify({ event: 'command', func: muted ? 'mute' : 'unMute', args: [] }), '*');
  if (!muted) f.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
  unmuteHint.classList.toggle('show', !muted);
  clearTimeout(window.__h);
  window.__h = setTimeout(() => unmuteHint.classList.remove('show'), 1400);
});

/* comments */
function openComments(v, el){
  currentComments = v.id;
  const list = store.comments[v.id] || [];
  cCount.textContent = list.length ? `التعليقات (${list.length})` : 'التعليقات';
  cBody.innerHTML = list.length
    ? list.map(c => `<div class="cm"><div class="av">${(c.n || 'أ').slice(0,1)}</div><div class="t"><b>${c.n || 'مستخدم'}</b><span>${c.t}</span></div></div>`).join('')
    : '<p style="color:#9DB0A6;text-align:center;margin-top:24px">مفيش تعليقات لسه. اكتب أول واحد.</p>';
  sheet.classList.add('open');
  sheet.setAttribute('aria-hidden','false');
}
document.getElementById('cClose').addEventListener('click', () => {
  sheet.classList.remove('open'); sheet.setAttribute('aria-hidden','true');
});
sheet.addEventListener('click', e => { if (e.target === sheet) { sheet.classList.remove('open'); sheet.setAttribute('aria-hidden','true'); } });
cForm.addEventListener('submit', e => {
  e.preventDefault();
  const t = cInput.value.trim();
  if (!t || !currentComments) return;
  store.comments[currentComments] = store.comments[currentComments] || [];
  store.comments[currentComments].push({ n: 'أنت', t });
  save(); cInput.value = '';
  const card = feed.querySelector(`.card[data-id="${currentComments}"]`);
  if (card) card.querySelector('.cmt .n').textContent = store.comments[currentComments].length;
  openComments({ id: currentComments }, card);
});

/* tabs */
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.remove('is-on'));
  t.classList.add('is-on');
  currentCat = t.dataset.cat;
  activeIdx = -1;
  build(); observe();
  feed.scrollTo({ top: 0 });
}));

build(); observe();
