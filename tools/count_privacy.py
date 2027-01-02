import json, urllib.request, urllib.error
KEY = 'AIzaSyCpVDYvfG3V0WIDzLrOLCtTf-BOz89yslA'
BASE = 'https://firestore.googleapis.com/v1/projects/yanfa3-3ebe1/databases/(default)/documents'

def call(url, body=None, token=None, method=None):
    data = json.dumps(body).encode() if body is not None else None
    h = {'Content-Type': 'application/json'}
    if token: h['Authorization'] = 'Bearer ' + token
    req = urllib.request.Request(url, data=data, headers=h, method=method or ('POST' if data else 'GET'))
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read().decode()
            return r.status, (json.loads(raw) if raw.strip() else {})
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode() or '{}')

st, j = call('https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=' + KEY, {'returnSecureToken': True})
tok = j['idToken']
total = withp = private = nopriv = 0
url = BASE + '/videos?pageSize=300'
while url:
    st, d = call(url, None, tok)
    if st != 200:
        print('LIST_FAIL', st, json.dumps(d)[:200]); break
    for doc in d.get('documents', []):
        total += 1
        f = doc.get('fields') or {}
        if 'privacy' in f:
            withp += 1
            if (f['privacy'].get('stringValue') or '') == 'private':
                private += 1
        else:
            nopriv += 1
    nt = d.get('nextPageToken')
    url = (BASE + '/videos?pageSize=300&pageToken=' + nt) if nt else None
print('TOTAL', total, 'HAS_PRIVACY', withp, 'PRIVATE', private, 'NO_PRIVACY_FIELD', nopriv)
print('DONE')
