"""HTTP integration checks for administrator access using an isolated temporary database."""
import http.client
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
PASSWORD = 'Test-password-12345'

def request(port, method, path, body=None, headers=None):
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
    headers = dict(headers or {})
    if body is not None:
        body = json.dumps(body)
        headers['Content-Type'] = 'application/json'
    conn.request(method, path, body, headers)
    response = conn.getresponse()
    result = (response.status, dict(response.getheaders()), response.read().decode('utf-8'))
    conn.close()
    return result

def main():
    with tempfile.TemporaryDirectory() as temp:
        db_path = Path(temp) / 'test.sqlite'
        db = sqlite3.connect(db_path)
        for migration in sorted((ROOT / 'server/migrations').glob('*.sql')):
            db.executescript(migration.read_text(encoding='utf-8'))
        db.close()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        env = dict(os.environ, DATABASE_PATH=str(db_path), PORT=str(port), NODE_ENV='test')
        process = subprocess.Popen(['node', str(ROOT / 'server/src/server.js')], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        try:
            for _ in range(100):
                if process.poll() is not None:
                    raise RuntimeError(process.stderr.read().decode(errors='replace'))
                try:
                    if request(port, 'GET', '/api/health')[0] == 200:
                        break
                except OSError:
                    time.sleep(.1)
            else:
                raise RuntimeError('Server did not start')
            assert request(port, 'GET', '/admin')[0] == 401
            def register(email):
                status, headers, body = request(port, 'POST', '/api/auth/register', {'firstName':'Test', 'lastName':'User', 'email':email, 'password':PASSWORD})
                assert status == 201, body
                return json.loads(body)['token'], headers['Set-Cookie'].split(';')[0]
            client, client_cookie = register('client@example.test')
            admin, admin_cookie = register('admin@example.test')
            db = sqlite3.connect(db_path)
            db.execute("INSERT INTO user_roles(user_id,role) SELECT id,'admin' FROM users WHERE email=?", ('admin@example.test',))
            db.commit()
            db.close()
            status, headers, body = request(port, 'POST', '/api/auth/login', {'email':'admin@example.test', 'password':PASSWORD})
            assert status == 200 and set(json.loads(body)['user']['roles']) == {'admin', 'client'}
            assert 'HttpOnly' in headers['Set-Cookie'] and 'SameSite=Strict' in headers['Set-Cookie']
            admin = json.loads(body)['token']
            admin_cookie = headers['Set-Cookie'].split(';')[0]
            for path in ['/admin', '/admin/records', '/admin/services', '/admin/masters', '/admin/records.html', '/ADMIN/services']:
                status, _, text = request(port, 'GET', path, headers={'Cookie': client_cookie})
                assert status == 403 and 'Этот раздел только для администраторов' in text, (path,status)
                assert request(port, 'GET', path, headers={'Cookie': admin_cookie})[0] == 200, path
            for path in ['/api/admin/bookings', '/api/admin/services', '/api/admin/masters']:
                assert request(port, 'GET', path, headers={'Authorization': 'Bearer '+client})[0] == 403
                assert request(port, 'GET', path, headers={'Authorization': 'Bearer '+admin})[0] == 200
            auth = {'Authorization': 'Bearer '+admin}
            service = {'name':'Маникюр', 'category':'manicure', 'durationMinutes':60, 'priceMinor':10000}
            assert request(port, 'POST', '/api/admin/services', {**service, 'priceMinor':0}, auth)[0] == 400
            status, _, body = request(port, 'POST', '/api/admin/services', service, auth)
            assert status == 201, body
            sid = json.loads(body)['id']
            status, _, body = request(port, 'POST', '/api/admin/masters', {'firstName':'Мастер', 'lastName':'Тест', 'specialization':'Маникюр', 'serviceIds':[sid]}, auth)
            assert status == 201, body
            mid = json.loads(body)['id']
            assert len(json.loads(request(port, 'GET', '/api/masters?serviceId='+str(sid))[2])['masters']) == 1
            db = sqlite3.connect(db_path)
            person = db.execute("SELECT person_id FROM users WHERE email='client@example.test'").fetchone()[0]
            version = db.execute('SELECT id FROM service_versions WHERE service_id=?', (sid,)).fetchone()[0]
            stamp = '2030-01-01T10:00:00Z'
            db.execute("INSERT INTO bookings(public_code,client_person_id,master_id,starts_at,ends_at,status,created_at,updated_at) VALUES('TEST',?,?,?,'2030-01-01T11:00:00Z','confirmed',?,?)", (person,mid,stamp,stamp,stamp))
            bid = db.execute("SELECT id FROM bookings WHERE public_code='TEST'").fetchone()[0]
            db.execute('INSERT INTO booking_services(booking_id,service_version_id,position) VALUES(?,?,1)', (bid,version))
            db.commit(); db.close()
            assert request(port, 'PATCH', '/api/admin/services/'+str(sid), {**service, 'priceMinor':20000, 'durationMinutes':90, 'isActive':True}, auth)[0] == 200
            status, _, body = request(port, 'GET', '/api/admin/bookings', headers=auth)
            booking = json.loads(body)['bookings'][0]
            assert booking['totalPriceMinor'] == 10000 and booking['totalDurationMinutes'] == 60
            status, _, body = request(port, 'DELETE', '/api/admin/services/'+str(sid), headers=auth)
            assert status == 200 and not json.loads(body)['deleted']
            assert not json.loads(request(port, 'GET', '/api/services')[2])['services']
            assert json.loads(request(port, 'GET', '/api/admin/bookings', headers=auth)[2])['bookings'][0]['totalPriceMinor'] == 10000
            status, _, body = request(port, 'DELETE', '/api/admin/masters/'+str(mid), headers=auth)
            assert status == 200 and not json.loads(body)['deleted']
            assert not json.loads(request(port, 'GET', '/api/masters')[2])['masters']
            status, _, body = request(port, 'POST', '/api/admin/services', service, auth)
            unused = json.loads(body)['id']
            assert json.loads(request(port, 'DELETE', '/api/admin/services/'+str(unused), headers=auth)[2])['deleted']
            status, _, body = request(port, 'GET', '/api/me', headers={'Authorization':'Bearer '+admin})
            assert status == 200 and set(json.loads(body)['user']['roles']) == {'admin', 'client'}
            assert request(port, 'POST', '/api/auth/logout', {}, {'Authorization':'Bearer '+admin})[0] == 200
            assert request(port, 'GET', '/admin', headers={'Cookie':admin_cookie})[0] == 401
            assert request(port, 'GET', '/login.html')[0] == 200
            print('Administrator access checks passed.')
        finally:
            process.terminate()
            try: process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()

if __name__ == '__main__':
    main()
