import json, sys, time, urllib.request, urllib.error
KEY='AIzaSyCpVDYvfG3V0WIDzLrOLCtTf-BOz89yslA'
BASE='https://firestore.googleapis.com/v1/projects/yanfa3-3ebe1/databases/(default)/documents'
def call(url, body=None, token=None, method=None):
    data=json.dumps(body).encode() if body is not None else None
    h={'Content-Type':'application/json'}
    if token: h['Authorization']='Bearer '+token
    req=urllib.request.Request(url,data=data,headers=h,method=method or ('POST' if data else 'GET'))
    try:
        with urllib.request.urlopen(req,timeout=60) as r:
            raw=r.read().decode(); return r.status,(json.loads(raw) if raw.strip() else {})
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode() or '{}')
st,j=call('https://identitytoolkit.googleapis.com/v1/accounts:signUp?key='+KEY,{'returnSecureToken':True})
uid,tok=j['localId'],j['idToken']
mode=sys.argv[1] if len(sys.argv)>1 else 'make'
if mode=='make':
    docid='pubcheck_%d'%int(time.time())
    body={'fields':{'authorId':{'stringValue':uid},'privacy':{'stringValue':'public'},
        'title':{'stringValue':'feed check'},'src':{'stringValue':'https://example.invalid/feedcheck.mp4'}}}
    st,j=call(BASE+'/videos/'+docid,body,tok,'PATCH')
    print('MAKE',st,docid,uid)
else:
    docid=sys.argv[2]
    st,j=call(BASE+'/videos/'+docid,None,tok,'GET')
    print('READ',st)
    st2,j2=call(BASE+'/videos/'+docid,None,tok,'DELETE')
    print('DELETE',st2)
print('DONE')
