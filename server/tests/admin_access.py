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
from datetime import datetime, timedelta, timezone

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
            db = sqlite3.connect(db_path)
            db.execute("INSERT INTO salon_settings(id,name,timezone,slot_step_minutes,created_at,updated_at) VALUES(1,'Test','UTC',15,?,?)",(stamp,stamp))
            db.execute("INSERT INTO master_working_intervals(master_id,weekday,start_time,end_time,valid_from,created_at,updated_at) VALUES(?,1,'09:00','18:00','2020-01-01',?,?)",(mid,stamp,stamp))
            db.commit(); db.close()
            db = sqlite3.connect(db_path)
            current_time = datetime.now(timezone.utc)
            iso = lambda t: t.strftime('%Y-%m-%dT%H:%M:%SZ')
            for code, begin, end in [
                ('STARTED', current_time - timedelta(minutes=5), current_time + timedelta(minutes=55)),
                ('FINISHED', current_time - timedelta(days=1, hours=1), current_time - timedelta(days=1)),
            ]:
                db.execute("INSERT INTO bookings(public_code,client_person_id,master_id,starts_at,ends_at,status,created_at,updated_at) VALUES(?,?,?,?,?,'confirmed',?,?)", (code,person,mid,iso(begin),iso(end),stamp,stamp))
                old_id = db.execute('SELECT id FROM bookings WHERE public_code=?',(code,)).fetchone()[0]
                db.execute('INSERT INTO booking_services(booking_id,service_version_id,position) VALUES(?,?,1)',(old_id,version))
            db.commit()
            ids = [row[0] for row in db.execute("SELECT id FROM bookings WHERE public_code IN ('STARTED','FINISHED')")]
            db.close()
            for old_id in ids:
                assert request(port,'POST',f'/api/admin/bookings/{old_id}/cancel',{'reason':'Тест'},auth)[0] == 409
                assert request(port,'PATCH',f'/api/admin/bookings/{old_id}',{'startsAt':'2030-01-01T16:00:00Z'},auth)[0] == 409
            db = sqlite3.connect(db_path)
            assert db.execute("SELECT count(*) FROM bookings WHERE public_code IN ('STARTED','FINISHED') AND status='confirmed'").fetchone()[0] == 2
            assert db.execute("SELECT count(*) FROM booking_reschedules WHERE booking_id IN (SELECT id FROM bookings WHERE public_code IN ('STARTED','FINISHED'))").fetchone()[0] == 0
            db.close()
            create = {'masterId':mid,'clientPersonId':person,'startsAt':stamp,'serviceIds':[sid]}
            status, _, body = request(port,'POST','/api/admin/bookings',create,auth)
            assert status == 409 and json.loads(body)['overlap'], body
            assert request(port,'POST','/api/admin/bookings',{**create,'intentionalOverlap':True},{'Authorization':'Bearer '+client})[0] == 403
            status, _, body = request(port,'POST','/api/admin/bookings',{**create,'intentionalOverlap':True},auth)
            assert status == 201, body
            second = json.loads(body)['booking']['id']
            assert request(port,'POST','/api/bookings/'+str(bid)+'/reschedule',{'startsAt':'2030-01-01T12:10:00Z'},{'Authorization':'Bearer '+client})[0] == 409
            status, _, body = request(port,'PATCH','/api/admin/bookings/'+str(bid),{'startsAt':'2030-01-01T12:10:00Z'},auth)
            assert status == 200 and json.loads(body)['booking']['id'] == bid, body
            db=sqlite3.connect(db_path)
            assert db.execute('SELECT from_starts_at,to_starts_at,changed_by_user_id FROM booking_reschedules WHERE booking_id=?',(bid,)).fetchone()[:2] == (stamp,'2030-01-01T12:10:00Z')
            assert db.execute("SELECT count(*) FROM notifications WHERE booking_id=? AND type='booking_changed'",(bid,)).fetchone()[0] == 1
            db.close()
            status, _, body=request(port,'POST','/api/admin/bookings/'+str(second)+'/cancel',{'reason':'Изменились планы'},auth)
            assert status == 200 and json.loads(body)['booking']['status']=='cancelled' and json.loads(body)['booking']['cancelledByRole']=='admin', body
            db=sqlite3.connect(db_path)
            assert db.execute('SELECT cancel_reason,cancelled_by_user_id FROM bookings WHERE id=?',(second,)).fetchone()[0]=='Изменились планы'
            db.close()
            client_bookings=json.loads(request(port,'GET','/api/bookings',headers={'Authorization':'Bearer '+client})[2])['bookings']
            assert any(x['id']==second and x['status']=='cancelled' and x['cancelledByRole']=='admin' for x in client_bookings)
            current_time = datetime.now(timezone.utc)
            for begin, end in [
                (current_time - timedelta(days=2), current_time - timedelta(days=2, hours=-1)),
                (current_time - timedelta(minutes=5), current_time + timedelta(minutes=5)),
            ]:
                invalid_block = {'masterId':mid,'startsAt':iso(begin),'endsAt':iso(end),'kind':'break'}
                status, _, body = request(port,'POST','/api/admin/schedule/blocks',invalid_block,auth)
                assert status == 400 and 'Начало блокировки должно быть в будущем' in json.loads(body)['error'], body
            db = sqlite3.connect(db_path)
            assert db.execute('SELECT count(*) FROM schedule_blocks').fetchone()[0] == 0
            db.close()
            block={'masterId':mid,'startsAt':'2030-01-01T14:00:00Z','endsAt':'2030-01-01T15:00:00Z','kind':'break'}
            assert request(port,'POST','/api/admin/schedule/blocks',block,auth)[0]==201
            available=json.loads(request(port,'GET',f'/api/availability?masterId={mid}&date=2030-01-01&serviceId={sid}')[2])['available']
            times=[x['startsAt'] for x in available]
            assert stamp in times and '2030-01-01T14:00:00Z' not in times
            off_grid = {**create, 'startsAt':'2030-01-01T16:10:00Z'}
            status, _, body = request(port,'POST','/api/admin/bookings',off_grid,auth)
            assert status == 201 and json.loads(body)['booking']['starts_at'] == off_grid['startsAt'], body
            assert request(port,'POST','/api/admin/bookings',{**create,'startsAt':'2030-01-01T16:20:00Z'},auth)[0] == 409
            assert request(port,'POST','/api/admin/bookings',{**create,'startsAt':'2030-01-01T14:10:00Z'},auth)[0] == 409
            assert request(port,'POST','/api/admin/bookings',{**create,'startsAt':'2030-01-01T17:10:00Z'},auth)[0] == 409
            off_grid_id = json.loads(body)['booking']['id']
            status, _, result = request(port,'POST',f'/api/bookings/{off_grid_id}/cancel',{}, {'Authorization':'Bearer '+client})
            assert status == 200 and json.loads(result)['booking']['cancelledByRole']=='client', result
            admin_bookings = json.loads(request(port,'GET','/api/admin/bookings',headers=auth)[2])['bookings']
            assert next(x for x in admin_bookings if x['id']==off_grid_id)['cancelledByRole']=='client'


            assert request(port, 'PATCH', '/api/admin/services/'+str(sid), {**service, 'priceMinor':20000, 'durationMinutes':90, 'isActive':True}, auth)[0] == 200
            status, _, body = request(port, 'GET', '/api/admin/bookings', headers=auth)
            booking = next(x for x in json.loads(body)['bookings'] if x['id']==bid)
            assert booking['totalPriceMinor'] == 10000 and booking['totalDurationMinutes'] == 60
            status, _, body = request(port, 'DELETE', '/api/admin/services/'+str(sid), headers=auth)
            assert status == 200 and not json.loads(body)['deleted']
            assert not json.loads(request(port, 'GET', '/api/services')[2])['services']
            assert next(x for x in json.loads(request(port, 'GET', '/api/admin/bookings', headers=auth)[2])['bookings'] if x['id']==bid)['totalPriceMinor'] == 10000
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
