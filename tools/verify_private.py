import json, sys, time, urllib.request, urllib.error

KEY = 'AIzaSyCpVDYvfG3V0WIDzLrOLCtTf-BOz89yslA'
PROJ = 'yanfa3-3ebe1'
BASE = 'https://firestore.googleapis.com/v1/projects/%s/databases/(default)/documents' % PROJ

def call(url, body=None, token=None, method=None):
    data = json.dumps(body).encode() if body is not None else None
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    req = urllib.request.Request(url, data=data, headers=headers, method=method or ('POST' if data else 'GET'))
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read().decode()
            return r.status, (json.loads(raw) if raw.strip() else {})
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            j = json.loads(raw)
        except Exception:
            j = {'raw': raw[:300]}
        return e.code, j

def anon(label):
    st, j = call('https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=' + KEY, {'returnSecureToken': True})
    if st != 200:
        print('ANON_FAIL', label, st, json.dumps(j)[:200]); sys.exit(1)
    print('ANON', label, j['localId'])
    return j['localId'], j['idToken']

def write_doc(docid, uid, token, privacy):
    body = {'fields': {
        'authorId': {'stringValue': uid},
        'privacy': {'stringValue': privacy},
        'title': {'stringValue': 'rules test'},
        'src': {'stringValue': 'https://example.invalid/x.mp4'},
    }}
    return call(BASE + '/videos/' + docid, body, token, 'PATCH')

def read_doc(docid, token):
    return call(BASE + '/videos/' + docid, None, token)

def delete_doc(docid, token):
    return call(BASE + '/videos/' + docid, None, token, 'DELETE')

a_uid, a_tok = anon('A')
b_uid, b_tok = anon('B')
stamp = str(int(time.time()))
priv = 'ruletest_priv_' + stamp
pub = 'ruletest_pub_' + stamp

st, j = write_doc(priv, a_uid, a_tok, 'private')
print('CREATE_PRIVATE', st)
st, j = write_doc(pub, a_uid, a_tok, 'public')
print('CREATE_PUBLIC', st)

st, j = read_doc(priv, b_tok)
print('READ_PRIVATE_OTHER_USER', st, j.get('error', {}).get('status', ''))
st, j = read_doc(priv, None)
print('READ_PRIVATE_SIGNED_OUT', st, j.get('error', {}).get('status', ''))
st, j = read_doc(priv, a_tok)
print('READ_PRIVATE_OWNER', st)
st, j = read_doc(pub, b_tok)
print('READ_PUBLIC_OTHER_USER', st)
st, j = read_doc(pub, None)
print('READ_PUBLIC_SIGNED_OUT', st)

st, j = delete_doc(priv, a_tok)
print('DELETE_PRIVATE_OWNER', st)
st, j = delete_doc(pub, a_tok)
print('DELETE_PUBLIC_OWNER', st)
st, j = read_doc(priv, a_tok)
print('READ_PRIVATE_AFTER_DELETE', st)
print('VERIFY_DONE')
