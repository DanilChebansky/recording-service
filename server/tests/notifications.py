"""Integration checks for notification ownership and booking events."""
import json, os, socket, sqlite3, subprocess, tempfile, time
from pathlib import Path
from admin_access import request, PASSWORD

ROOT = Path(__file__).resolve().parents[2]
def main():
    with tempfile.TemporaryDirectory() as temp:
        db_path=Path(temp)/'test.sqlite'
        db=sqlite3.connect(db_path)
        for migration in sorted((ROOT/'server/migrations').glob('*.sql')): db.executescript(migration.read_text(encoding='utf-8'))
        db.close()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0)); port=sock.getsockname()[1]
        env=dict(os.environ,DATABASE_PATH=str(db_path),PORT=str(port),NODE_ENV='test')
        process=subprocess.Popen(['node',str(ROOT/'server/src/server.js')],cwd=ROOT,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
        try:
            for _ in range(100):
                if process.poll() is not None: raise RuntimeError(process.stderr.read().decode(errors='replace'))
                try:
                    if request(port,'GET','/api/health')[0]==200: break
                except OSError: time.sleep(.1)
            else: raise RuntimeError('Server did not start')
            def register(email):
                status,_,body=request(port,'POST','/api/auth/register',{'firstName':'Тест','lastName':'Клиент','email':email,'password':PASSWORD})
                assert status==201,body
                return json.loads(body)['token']
            a=register('a@example.test'); b=register('b@example.test'); admin=register('admin@example.test')
            db=sqlite3.connect(db_path)
            db.execute("INSERT INTO user_roles(user_id,role) SELECT id,'admin' FROM users WHERE email='admin@example.test'")
            people={email:pid for email,pid in db.execute('SELECT email,person_id FROM users')}
            stamp='2029-01-01T00:00:00Z'
            db.execute("INSERT INTO salon_settings(id,name,timezone,slot_step_minutes,created_at,updated_at) VALUES(1,'Test','UTC',15,?,?)",(stamp,stamp))
            db.commit(); db.close()
            ah={'Authorization':'Bearer '+admin}; ch={'Authorization':'Bearer '+a}; bh={'Authorization':'Bearer '+b}
            def getnotes(headers):
                status,_,body=request(port,'GET','/api/notifications',headers=headers); assert status==200,body; return json.loads(body)
            status,_,body=request(port,'POST','/api/admin/services',{'name':'Услуга','category':'other','durationMinutes':60,'priceMinor':10000},ah); assert status==201,body; sid=json.loads(body)['id']
            status,_,body=request(port,'POST','/api/admin/masters',{'firstName':'Мастер','lastName':'Тест','specialization':'Услуги','serviceIds':[sid]},ah); assert status==201,body; mid=json.loads(body)['id']
            db=sqlite3.connect(db_path)
            db.execute("INSERT INTO master_working_intervals(master_id,weekday,start_time,end_time,valid_from,created_at,updated_at) VALUES(?,1,'09:00','18:00','2020-01-01',?,?)",(mid,stamp,stamp))
            db.commit(); db.close()
            def client_create(start):
                status,_,body=request(port,'POST','/api/bookings',{'masterId':mid,'startsAt':start,'serviceIds':[sid]},ch); assert status==201,body; return json.loads(body)['booking']['id']
            own=client_create('2030-01-01T09:00:00Z')
            assert request(port,'POST',f'/api/bookings/{own}/reschedule',{'startsAt':'2030-01-01T10:00:00Z'},ch)[0]==200
            assert request(port,'POST',f'/api/bookings/{own}/cancel',{},ch)[0]==200
            assert getnotes(ch)['unreadCount']==0 and not getnotes(ch)['notifications']
            def admin_create(person,start,overlap=False):
                status,_,body=request(port,'POST','/api/admin/bookings',{'masterId':mid,'clientPersonId':person,'startsAt':start,'serviceIds':[sid],'intentionalOverlap':overlap},ah); assert status==201,body; return json.loads(body)['booking']['id']
            booking=admin_create(people['a@example.test'],'2030-01-01T10:00:00Z')
            assert getnotes(ch)['unreadCount']==0
            assert request(port,'PATCH',f'/api/admin/bookings/{booking}',{'startsAt':'2030-01-01T11:00:00Z'},ah)[0]==200
            notes=getnotes(ch); assert notes['unreadCount']==1 and notes['notifications'][0]['bookingId']==booking
            assert '10:00' in notes['notifications'][0]['message'] and '11:00' in notes['notifications'][0]['message']
            assert request(port,'POST',f'/api/admin/bookings/{booking}/cancel',{'reason':'Изменения'},ah)[0]==200
            notes=getnotes(ch); assert notes['unreadCount']==2 and '11:00' in notes['notifications'][0]['message']
            base=admin_create(people['a@example.test'],'2030-01-01T12:00:00Z')
            overlap=admin_create(people['b@example.test'],'2030-01-01T12:10:00Z',True)
            notes=getnotes(ch); assert notes['unreadCount']==3
            notice=next(n for n in notes['notifications'] if n['type']=='general')
            assert notice['bookingId']==base and '12:00' in notice['message'] and '12:10' in notice['message']
            assert getnotes(bh)['unreadCount']==0
            assert request(port,'POST',f"/api/notifications/{notice['id']}/read",{},bh)[0]==404
            assert request(port,'POST',f"/api/notifications/{notice['id']}/read",{},ch)[0]==200
            assert request(port,'POST',f"/api/notifications/{notice['id']}/read",{},ch)[0]==200
            assert getnotes(ch)['unreadCount']==2
            self_booking=admin_create(people['admin@example.test'],'2030-01-01T15:00:00Z')
            assert request(port,'PATCH',f'/api/admin/bookings/{self_booking}',{'startsAt':'2030-01-01T16:00:00Z'},ah)[0]==200
            assert request(port,'POST',f'/api/admin/bookings/{self_booking}/cancel',{'reason':'Тест'},ah)[0]==200
            assert getnotes(ah)['unreadCount']==0
            db=sqlite3.connect(db_path)
            b_user=db.execute("SELECT id FROM users WHERE email='b@example.test'").fetchone()[0]
            db.executemany("INSERT INTO notifications(user_id,type,title,message,created_at) VALUES(?,'general','Тест','Тест',?)",[(b_user,stamp)]*105)
            db.commit(); db.close()
            all_b=getnotes(bh)
            assert all_b['unreadCount']==105 and len(all_b['notifications'])==105
            print('Notification integration checks passed.')
        finally:
            process.terminate()
            try: process.wait(timeout=5)
            except subprocess.TimeoutExpired: process.kill(); process.wait()
if __name__=='__main__': main()
