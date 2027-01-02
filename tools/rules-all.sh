#!/bin/bash
set -e
cat > /tmp/rp.py <<'PYEOF'
import json, subprocess, sys, hashlib, urllib.request, urllib.error, difflib

P = 'yanfa3-3ebe1'
REL = 'https://firebaserules.googleapis.com/v1/projects/%s/releases/cloud.firestore' % P

def tok():
    return subprocess.check_output(['gcloud', 'auth', 'print-access-token']).decode().strip()

def api(url, method='GET', body=None, token=None):
    data = json.dumps(body).encode() if body is not None else None
    headers = {'Authorization': 'Bearer ' + (token or tok())}
    if data:
        headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=60) as r:
        raw = r.read().decode()
    return json.loads(raw) if raw.strip() else {}

def fetch():
    t = tok()
    rel = api(REL, token=t)
    print('RELEASE', rel.get('name'))
    print('RULESET', rel.get('rulesetName'))
    print('UPDATED', rel.get('updateTime'))
    rs = api('https://firebaserules.googleapis.com/v1/' + rel['rulesetName'], token=t)
    src = rs['source']['files'][0]['content']
    open('/tmp/before.rules', 'w').write(src)
    print('BEFORE_BYTES', len(src))
    print('BEFORE_LINES', src.count('\n') + 1)
    i = src.find('match /videos/')
    print('---- current videos block ----')
    print(src[i:i + 800] if i > -1 else 'NO_VIDEOS_BLOCK')

def backfill():
    t = tok()
    base = 'https://firestore.googleapis.com/v1/projects/%s/databases/(default)/documents/videos' % P
    url = base + '?pageSize=100'
    seen = 0
    fixed = 0
    while url:
        d = api(url, token=t)
        for doc in d.get('documents', []):
            seen += 1
            if 'privacy' in (doc.get('fields') or {}):
                continue
            body = {'fields': {'privacy': {'stringValue': 'public'}}}
            api('https://firestore.googleapis.com/v1/' + doc['name'] + '?updateMask.fieldPaths=privacy', 'PATCH', body, t)
            fixed += 1
        url = (base + '?pageSize=100&pageToken=' + d['nextPageToken']) if d.get('nextPageToken') else None
    print('BACKFILL_SEEN', seen, 'BACKFILL_FIXED', fixed)

NEW = [
    "allow get: if resource.data.privacy != 'private' || (request.auth != null && resource.data.authorId == request.auth.uid);",
    "allow list: if resource.data.privacy == 'public';",
    "allow create: if request.auth != null && request.resource.data.authorId == request.auth.uid;",
    "allow update, delete: if request.auth != null && resource.data.authorId == request.auth.uid;",
]

def transform(src):
    lines = src.splitlines()
    start = None
    for i, l in enumerate(lines):
        if 'match /videos/' in l:
            start = i
            break
    if start is None:
        print('TRANSFORM_FAIL no videos block')
        sys.exit(2)
    indent = lines[start][:len(lines[start]) - len(lines[start].lstrip())] + '  '
    depth = 0
    end = None
    for i in range(start, len(lines)):
        depth += lines[i].count('{') - lines[i].count('}')
        if depth == 0 and i > start:
            end = i
            break
    if end is None:
        print('TRANSFORM_FAIL unbalanced videos block')
        sys.exit(2)
    out = [lines[start]]
    d = lines[start].count('{') - lines[start].count('}')
    inserted = False
    for i in range(start + 1, end + 1):
        line = lines[i]
        if d == 1 and line.strip().startswith('allow '):
            if not inserted:
                for r in NEW:
                    out.append(indent + r)
                inserted = True
            continue
        out.append(line)
        d += line.count('{') - line.count('}')
    if not inserted:
        print('TRANSFORM_FAIL no top-level allow line in the videos block')
        sys.exit(2)
    return '\n'.join(out) + '\n'

def write():
    before = open('/tmp/before.rules').read()
    after = transform(before)
    open('/tmp/after.rules', 'w').write(after)
    print('AFTER_BYTES', len(after))
    diff = list(difflib.unified_diff(before.splitlines(), after.splitlines(),
                                     fromfile='before.rules', tofile='after.rules', lineterm='', n=4))
    print('---- DIFF ----')
    print('\n'.join(diff) if diff else 'NO_CHANGE')
    print('---- END DIFF ----')

def deploy():
    t = tok()
    src = open('/tmp/after.rules').read()
    rs = api('https://firebaserules.googleapis.com/v1/projects/%s/rulesets' % P, 'POST',
             {'source': {'files': [{'name': 'firestore.rules', 'content': src}]}}, t)
    print('NEW_RULESET', rs.get('name'))
    body = {'release': {'name': 'projects/%s/releases/cloud.firestore' % P, 'rulesetName': rs['name']}}
    out = api(REL + '?updateMask=rulesetName', 'PATCH', body, t)
    print('DEPLOYED_RULESET', out.get('rulesetName'))

def verify():
    t = tok()
    rel = api(REL, token=t)
    rs = api('https://firebaserules.googleapis.com/v1/' + rel['rulesetName'], token=t)
    src = rs['source']['files'][0]['content']
    print('LIVE_RULESET', rel['rulesetName'])
    print('LIVE_SHA256', hashlib.sha256(src.encode()).hexdigest())
    print('LIVE_BYTES', len(src))
    print('LIVE_HAS_PRIVATE_RULE', "privacy == 'public'" in src)

if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    {'fetch': fetch, 'backfill': backfill, 'write': write, 'deploy': deploy, 'verify': verify}.get(cmd, lambda: print('USAGE fetch|backfill|write|deploy|verify'))()

PYEOF
echo "STEP 1 FETCH_BEFORE"
python3 /tmp/rp.py fetch
echo "STEP 2 BACKFILL"
python3 /tmp/rp.py backfill
echo "STEP 3 DIFF"
python3 /tmp/rp.py write
echo "STEP 4 DEPLOY"
python3 /tmp/rp.py deploy
echo "STEP 5 VERIFY"
python3 /tmp/rp.py verify
echo "ALL_DONE"
