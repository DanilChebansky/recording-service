"""Integration checks for external sessions and migration of an existing database."""
import http.client, json, os, socket, sqlite3, subprocess, tempfile, time
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]

def req(port, method, path, body=None, token=None):
    c = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
    headers = {'Content-Type': 'application/json'}
    if token: headers['Authorization'] = 'Bearer ' + token
    c.request(method, path, json.dumps(body) if body is not None else None, headers)
    r = c.getresponse(); result = (r.status, json.loads(r.read())); c.close(); return result

def start(env):
    s = socket.socket(); s.bind(('127.0.0.1', 0)); env['PORT'] = str(s.getsockname()[1]); s.close()
    p = subprocess.Popen(['node', str(ROOT/'server/src/server.js')], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    for _ in range(100):
        if p.poll() is not None: raise RuntimeError(p.stderr.read().decode())
        try:
            if req(int(env['PORT']), 'GET', '/api/health')[0] == 200: return p, int(env['PORT'])
        except OSError: time.sleep(.1)
    raise RuntimeError('server did not start')

with tempfile.TemporaryDirectory() as temp:
    dbpath = Path(temp)/'test.sqlite'
    db = sqlite3.connect(dbpath)
    for migration in sorted((ROOT/'server/migrations').glob('*.sql')):
        if migration.name.startswith('007'): break
        db.executescript(migration.read_text(encoding='utf-8'))
    db.execute('CREATE TABLE schema_migrations(filename TEXT PRIMARY KEY, applied_at TEXT NOT NULL)')
    db.executemany('INSERT INTO schema_migrations VALUES(?,?)', [(p.name,'2025-01-01') for p in sorted((ROOT/'server/migrations').glob('*.sql')) if p.name < '007'])
    db.execute("INSERT INTO people VALUES(1,'Existing','User',NULL,'2025','2025')")
    db.execute("INSERT INTO users VALUES(1,1,'admin@example.test','old-hash',1,'2025','2025')")
    db.execute("INSERT INTO user_roles VALUES(1,'admin')")
    db.execute("INSERT INTO user_roles VALUES(1,'client')")
    db.execute("INSERT INTO auth_sessions(user_id,token_hash,expires_at,created_at) VALUES(1,'existing','2099','2025')")
    db.commit(); db.close()
    env = dict(os.environ, DATABASE_PATH=str(dbpath), NODE_ENV='test', YANDEX_AUTH_STUB='true', YANDEX_STUB_EMAIL='admin@example.test', YANDEX_STUB_NAME='Test', YANDEX_STUB_ID='stub-1')
    subprocess.run(['node',str(ROOT/'server/src/db/migrate.js')],env=env,check=True,stdout=subprocess.DEVNULL)
    db=sqlite3.connect(dbpath)
    assert db.execute('PRAGMA foreign_key_check').fetchall()==[]
    assert db.execute('SELECT password_hash FROM users WHERE id=1').fetchone()==('old-hash',)
    assert db.execute('SELECT user_id,client_only FROM auth_sessions').fetchone()==(1,0)
    db.close()
    p,port=start(env)
    try:
        status, result=req(port,'POST','/api/auth/yandex',{'email':'attacker@example.test','role':'admin'})
        assert status==200 and result['user']['email']=='admin@example.test' and set(result['user']['roles'])=={'admin','client'},result
        token=result['token']
        assert req(port,'GET','/api/admin/bookings',token=token)[0]==200
        assert set(req(port,'GET','/api/me',token=token)[1]['user']['roles'])=={'admin','client'}
        c = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
        c.request('POST', '/api/auth/yandex', '{}', {'Content-Type': 'application/json'})
        response = c.getresponse()
        cookie = response.getheader('Set-Cookie').split(';')[0]
        assert response.status == 200 and cookie.startswith('admin_session=') and len(cookie) > len('admin_session=')
        response.read(); c.close()
        c = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
        c.request('GET', '/admin', headers={'Cookie': cookie})
        response = c.getresponse()
        assert response.status == 200
        response.read(); c.close()
        assert req(port,'POST','/api/auth/yandex',{})[1]['user']['id']==1
        db=sqlite3.connect(dbpath)
        assert db.execute('SELECT COUNT(*),max(password_hash),max(provider_id) FROM users').fetchone()==(1,'old-hash','stub-1')
        db.close()
    finally: p.terminate(); p.wait()
    env.update(YANDEX_STUB_EMAIL='new@example.test',YANDEX_STUB_ID='stub-2')
    p,port=start(env)
    try:
        status,result=req(port,'POST','/api/auth/yandex',{})
        assert status==200 and result['user']['roles']==['client']
        assert req(port,'GET','/api/admin/bookings',token=result['token'])[0]==403
        c = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
        c.request('GET', '/admin', headers={'Cookie': 'admin_session=' + result['token']})
        response = c.getresponse()
        assert response.status == 403
        response.read(); c.close()
        assert 'Яндекс' in req(port,'POST','/api/auth/recovery-info',{'email':'new@example.test'})[1]['message']
        assert req(port,'POST','/api/auth/login',{'email':'new@example.test','password':'long-password-123'})[0]==401
        db=sqlite3.connect(dbpath)
        assert db.execute("SELECT password_hash,provider,provider_id FROM users WHERE email='new@example.test'").fetchone()==(None,'yandex','stub-2')
        assert db.execute('PRAGMA foreign_key_check').fetchall()==[]
        db.close()
    finally: p.terminate(); p.wait()
    for mode, stub in [('test','false'),('production','true')]:
        env.update(NODE_ENV=mode,YANDEX_AUTH_STUB=stub)
        p,port=start(env)
        try: assert req(port,'POST','/api/auth/yandex',{})[0]==503
        finally: p.terminate(); p.wait()
print('External login integration checks passed.')
