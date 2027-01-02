/* Yanfa3 — the send half of push notifications.
   This is the code that goes into the yanfa3-upload Cloudflare Worker. It is kept
   here so the change is versioned, and it is not part of the site bundle.

   What it needs on the Worker:
     FCM_SA  — the service account JSON, stored as a secret (never in the repo)
     FIREBASE_PROJECT — yanfa3-3ebe1

   POST /push  { to: "<uid>", title, body, url }
   It looks the account's tokens up in Firestore with the service account, then
   sends one message per token. Nothing is ever broadcast: no `to` means no send. */

const PROJECT = 'yanfa3-3ebe1';

function b64url(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToPkcs8(pem) {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const raw = atob(body);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer;
}


// the public web API key (already in the site bundle); used only to ask Google
// whether the caller's ID token is real, so a stranger cannot make the app push
const API_KEY = 'AIzaSyCpVDYvfG3V0WIDzLrOLCtTf-BOz89yslA';

async function callerUid(request) {
  const h = request.headers.get('authorization') || '';
  const idToken = h.replace(/^Bearer\s+/i, '');
  if (!idToken) return '';
  try {
    const res = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ idToken })
    });
    if (!res.ok) return '';
    const data = await res.json();
    const u = data && data.users && data.users[0];
    return (u && u.localId) || '';
  } catch (e) { return ''; }
}

async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claim = b64url(new TextEncoder().encode(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  })));
  const input = header + '.' + claim;
  const key = await crypto.subtle.importKey(
    'pkcs8', pemToPkcs8(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(input));
  const jwt = input + '.' + b64url(sig);

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=' + encodeURIComponent(jwt)
  });
  const data = await res.json();
  if (!data.access_token) throw new Error('token-' + (data.error || 'failed'));
  return data.access_token;
}

// the tokens of one account, read straight from Firestore with the service account
async function tokensFor(uid, token) {
  const url = 'https://firestore.googleapis.com/v1/projects/' + PROJECT +
    '/databases/(default)/documents:runQuery';
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'tokens' }],
        where: { fieldFilter: { field: { fieldPath: 'uid' }, op: 'EQUAL', value: { stringValue: uid } } }
      }
    })
  });
  const rows = await res.json();
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r) => r && r.document && r.document.fields)
    .filter(Boolean)
    .map((f) => ({
      token: (f.token && f.token.stringValue) || '',
      platform: (f.platform && f.platform.stringValue) || 'web'
    }))
    .filter((t) => t.token);
}

async function sendOne(saToken, t, title, body, url) {
  const res = await fetch('https://fcm.googleapis.com/v1/projects/' + PROJECT + '/messages:send', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + saToken, 'content-type': 'application/json' },
    body: JSON.stringify({
      message: {
        token: t.token,
        notification: { title, body },
        data: { url: url || '/yanfa3/' },
        android: { priority: 'high', notification: { channelId: 'yanfa3_high_v1', sound: 'default' } },
        webpush: {
          notification: { icon: '/yanfa3/assets/icon-192.png', dir: 'rtl', lang: 'ar' },
          fcmOptions: { link: url || '/yanfa3/' }
        }
      }
    })
  });
  return res.ok ? { ok: true } : { ok: false, status: res.status, body: (await res.text()).slice(0, 200) };
}

export async function handlePush(request, env) {
  if (request.method !== 'POST') return new Response('method', { status: 405 });
  let body = {};
  try { body = await request.json(); } catch (e) { return new Response('bad-json', { status: 400 }); }
  const to = String(body.to || '');
  if (!to) return new Response('no-target', { status: 400 });   // never a broadcast
  const from = await callerUid(request);
  if (!from) return new Response('not-signed-in', { status: 401 });
  if (from === to) return Response.json({ sent: 0, reason: 'self' });
  const sa = JSON.parse(env.FCM_SA || '{}');
  if (!sa.client_email || !sa.private_key) return new Response('no-service-account', { status: 503 });

  const token = await accessToken(sa);
  const targets = await tokensFor(to, token);
  if (!targets.length) return Response.json({ sent: 0, reason: 'no-tokens' });
  const results = [];
  for (const t of targets) {
    results.push(Object.assign({ platform: t.platform }, await sendOne(token, t, String(body.title || 'ينفع').slice(0, 80), String(body.body || '').slice(0, 180), String(body.url || ''))));
  }
  return Response.json({ sent: results.filter((r) => r.ok).length, results });
}

/* Pasted on its own into a dedicated worker (yanfa3-push), so the upload worker is
   never touched. POST /push only; everything else is refused. */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/push') return new Response('not-found', { status: 404 });
    return handlePush(request, env);
  }
};
