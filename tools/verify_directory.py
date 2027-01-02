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
        return e.code, {}
def anon():
    st,j=call('https://identitytoolkit.googleapis.com/v1/accounts:signUp?key='+KEY,{'returnSecureToken':True})
    return j['localId'], j['idToken']
a_uid,a_tok=anon(); b_uid,b_tok=anon()
h='ttest_%d'%int(time.time())
st,_=call(BASE+'/directory/'+a_uid,{'fields':{'uid':{'stringValue':a_uid},'name':{'stringValue':'Dir Test'},'username':{'stringValue':'dirtest'}}},a_tok,'PATCH'); print('WRITE_OWN_DIRECTORY',st)
st,_=call(BASE+'/directory/'+a_uid,None,b_tok); print('READ_OTHER_DIRECTORY',st)
st,_=call(BASE+'/users/'+a_uid,None,b_tok); print('READ_OTHER_USER_DOC_NOW',st)
st,_=call(BASE+'/phoneIndex/'+h,{'fields':{'uid':{'stringValue':a_uid},'name':{'stringValue':'Dir Test'}}},a_tok,'PATCH'); print('WRITE_PHONE_INDEX',st)
st,_=call(BASE+'/phoneIndex/'+h,None,b_tok); print('GET_PHONE_INDEX',st)
st,_=call(BASE+'/phoneIndex?pageSize=5',None,b_tok); print('LIST_PHONE_INDEX',st)
st,_=call(BASE+'/phoneIndex/'+h,{'fields':{'uid':{'stringValue':b_uid}}},b_tok,'PATCH'); print('OVERWRITE_SOMEONE_ELSE',st)
st,_=call(BASE+'/phoneIndex/'+h,None,a_tok,'DELETE'); print('DELETE_PHONE_INDEX',st)
st,_=call(BASE+'/directory/'+a_uid,None,a_tok,'DELETE'); print('DELETE_DIRECTORY',st)
print('VERIFY_DONE')
