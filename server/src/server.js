import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { openDatabase } from './db/connection.js';
import { writeBooking } from './db/booking-write.js';
import { hashPassword, verifyPassword } from './security/password.js';

const db = openDatabase();
const holds = new Map();
const DUMMY_PASSWORD_HASH = hashPassword(randomBytes(32).toString('base64url'));
const port = Number(process.env.PORT ?? 3000);
const tokenTtlMinutes = Number(process.env.AUTH_TOKEN_TTL_MINUTES ?? 480);
if (!Number.isSafeInteger(tokenTtlMinutes) || tokenTtlMinutes < 5 || tokenTtlMinutes > 10_080) throw new Error('AUTH_TOKEN_TTL_MINUTES must be an integer from 5 to 10080.');
// Replace this boundary with verified Yandex OAuth profile retrieval after deployment.
async function getVerifiedYandexProfile(req) {
  if (process.env.NODE_ENV === 'production' || process.env.YANDEX_AUTH_STUB !== 'true')
    throw new HttpError(503, 'Вход через Яндекс пока недоступен.');
  return {email:process.env.YANDEX_STUB_EMAIL, name:process.env.YANDEX_STUB_NAME, id:process.env.YANDEX_STUB_ID};
}
const rateLimits = new Map();
const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const cleanHolds = () => { const t = Date.now(); for (const [k, h] of holds) if (h.expires <= t) holds.delete(k); };
const json = (res, status, data) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
class HttpError extends Error { constructor(status, message, data={}) { super(message); this.status = status; this.data=data; } }
function requireValue(ok, message) { if (!ok) throw new HttpError(400, message); }
function requireRole(user, role, message='Недостаточно прав.') { if (!user) throw new HttpError(401,'Требуется авторизация.'); if (!user.roles.includes(role)) throw new HttpError(403,message); }
function tokenHash(token) { return createHash('sha256').update(token).digest('hex'); }
function issueToken(userId, clientOnly=false) {
  const token=randomBytes(32).toString('base64url'), created=Date.now(), expires=new Date(created+tokenTtlMinutes*60_000).toISOString().replace(/\.\d{3}Z$/,'Z');
  const stamp=now();
  db.prepare('DELETE FROM auth_sessions WHERE expires_at<=? OR (revoked_at IS NOT NULL AND revoked_at<=?)').run(stamp,new Date(Date.now()-30*86400_000).toISOString().replace(/\.\d{3}Z$/,'Z'));
  db.prepare('INSERT INTO auth_sessions(user_id,token_hash,expires_at,created_at,client_only) VALUES(?,?,?,?,?)').run(userId,tokenHash(token),expires,stamp,clientOnly ? 1 : 0);
  return {token,expiresAt:expires};
}
function setAdminCookie(res, token) {
  const secure=process.env.NODE_ENV==='production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `admin_session=${token}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${token ? tokenTtlMinutes*60 : 0}${secure}`);
}
function limitRequests(req, name, maximum, windowMs) {
  const key=`${name}:${req.socket.remoteAddress??'unknown'}`, stamp=Date.now();
  let state=rateLimits.get(key);
  if(!state||stamp-state.start>=windowMs)state={start:stamp,count:0};
  state.count+=1; rateLimits.set(key,state);
  if(rateLimits.size>10_000){for(const [k,v] of rateLimits)if(stamp-v.start>=windowMs)rateLimits.delete(k);while(rateLimits.size>10_000)rateLimits.delete(rateLimits.keys().next().value);}
  if(state.count>maximum)throw new HttpError(429,'Слишком много попыток. Попробуйте позже.');
}
function safeError(error) {
  if (error instanceof HttpError) return { status:error.status, message:error.message, data:error.data };
  const code=String(error?.code??''), message=String(error?.message??'');
  if (error instanceof URIError) return {status:400,message:'Некорректное кодирование параметра URL.',data:{}};
  if (message.includes('booking_overlap')) return {status:409,message:'Это время уже занято. Выберите другое время.',data:{}};
  if (code.includes('SQLITE_BUSY')||code.includes('SQLITE_LOCKED')||/database is locked|database is busy/i.test(message)) return {status:409,message:'Данные изменились одновременно. Повторите запрос.',data:{}};
  if (code.includes('SQLITE_CONSTRAINT_UNIQUE')||code.includes('SQLITE_CONSTRAINT_PRIMARYKEY')||/UNIQUE constraint failed|PRIMARY KEY constraint failed/i.test(message)) return {status:409,message:'Запись конфликтует с уже существующими данными.',data:{}};
  if (code.includes('SQLITE_CONSTRAINT')||/constraint failed/i.test(message)) return {status:400,message:'Переданные данные не прошли проверку.',data:{}};
  return {status:500,message:'Внутренняя ошибка сервера.',data:{}};
}
function int(v) { return Number.isSafeInteger(v) && v > 0; }
function shortText(v, maxLength) { return typeof v==='string'&&v.trim().length>0&&v.length<=maxLength; }
function validPhotoUrl(v) { if(v===null)return true; if(typeof v!=='string'||v.length>2048)return false; try { const u=new URL(v); return u.protocol==='https:'||u.protocol==='http:'; } catch { return false; } }
function validDate(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0,10) === v; }
function validUtc(v) { return typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().replace('.000Z','Z') === v; }
function localToUtc(date, time, zone) {
  const [y,m,d] = date.split('-').map(Number), [hh,mm] = time.split(':').map(Number); const target = Date.UTC(y,m-1,d,hh,mm); let guess = target;
  for (let i=0;i<4;i++) { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(guess)).map(x=>[x.type,x.value])); guess = target - (Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)-Math.floor(guess/1000)*1000); }
  return new Date(guess).toISOString().replace('.000Z','Z');
}
function localDate(utc, zone) { return new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(utc)); }
function readToken(req, allowAdminCookie=false) {
  const bearer=(req.headers.authorization??'').match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  const cookie=allowAdminCookie ? (req.headers.cookie??'').match(/(?:^|;\s*)admin_session=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1] : null;
  const token=bearer || cookie;
  if(!token)throw new HttpError(401,'Требуется действующий bearer-токен.');
  const user=db.prepare(`SELECT u.id,u.person_id,u.is_active,s.client_only FROM auth_sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>?`).get(tokenHash(token),now());
  if(!user||!user.is_active)throw new HttpError(401,'Токен недействителен или срок его действия истёк.');
  return {...user,roles:user.client_only ? ['client'] : db.prepare('SELECT role FROM user_roles WHERE user_id=?').all(user.id).map(x=>x.role)};
}
const MAX_BODY_BYTES = 1_000_000;
function bodyOf(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const contentLength = Number(req.headers['content-length']);
    let bytes = 0;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      reject(error);
    };

    req.on('error', () => fail(new HttpError(400, 'Не удалось прочитать тело запроса.')));
    req.on('aborted', () => fail(new HttpError(400, 'Запрос был прерван.')));

    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      fail(new HttpError(413, 'Слишком большой запрос.'));
      req.resume();
      return;
    }

    req.on('data', (chunk) => {
      if (settled) return;
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        fail(new HttpError(413, 'Слишком большой запрос.'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const value = text ? JSON.parse(text) : {};
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          throw new Error('body must be an object');
        }
        resolve(value);
      } catch {
        reject(new HttpError(400, 'Ожидается JSON-объект с полями запроса.'));
      }
    });
  });
}
const settings=()=>db.prepare('SELECT timezone,slot_step_minutes FROM salon_settings WHERE id=1').get() ?? {timezone:'Asia/Yekaterinburg',slot_step_minutes:15};
function serviceRows(ids) { if(!Array.isArray(ids)||!ids.length||ids.length>20||ids.some(x=>!int(x))||new Set(ids).size!==ids.length)throw new HttpError(400,'Укажите от 1 до 20 неповторяющихся serviceIds.'); const q=ids.map(()=>'?').join(','); const rows=db.prepare(`SELECT s.id service_id,sv.id version_id,sv.duration_minutes,sv.price_minor FROM services s JOIN service_versions sv ON sv.service_id=s.id AND sv.version_no=(SELECT max(x.version_no) FROM service_versions x WHERE x.service_id=s.id) WHERE s.is_active=1 AND s.id IN (${q})`).all(...ids); if(rows.length!==ids.length)throw new HttpError(400,'Одна или несколько услуг недоступны.'); return rows; }
function masterOk(masterId, rows) { const m=db.prepare('SELECT id FROM masters WHERE id=? AND is_active=1 AND is_bookable=1').get(masterId); if(!m)throw new HttpError(400,'Мастер недоступен для записи.'); const ids=db.prepare('SELECT service_id FROM master_services WHERE master_id=?').all(masterId).map(x=>x.service_id); if(rows.some(r=>!ids.includes(r.service_id)))throw new HttpError(400,'Мастер не оказывает выбранные услуги.'); }
function availability(masterId,date,rows,excludeBooking=null,excludeHoldToken=null,ignoreBookings=false,requestedStart=null) {
  const st=settings(), dow=(new Date(`${date}T00:00:00Z`).getUTCDay()+6)%7;
  const override=db.prepare('SELECT 1 FROM master_schedule_overrides WHERE master_id=? AND work_date=?').get(masterId,date);
  const intervals=override?db.prepare('SELECT start_time,end_time FROM master_schedule_override_intervals WHERE master_id=? AND work_date=? ORDER BY start_time').all(masterId,date):db.prepare('SELECT start_time,end_time FROM master_working_intervals WHERE master_id=? AND weekday=? AND valid_from<=? AND (valid_until IS NULL OR valid_until>=?) ORDER BY start_time').all(masterId,dow,date,date);
  const dur=rows.reduce((n,x)=>n+x.duration_minutes,0)*60000, dayStart=localToUtc(date,'00:00',st.timezone), dayEnd=localToUtc(new Date(Date.parse(`${date}T00:00:00Z`)+86400000).toISOString().slice(0,10),'00:00',st.timezone);
  const busy=ignoreBookings?[]:db.prepare("SELECT starts_at,ends_at FROM bookings WHERE master_id=? AND status IN ('pending','confirmed') AND starts_at<? AND ends_at>? AND (? IS NULL OR id<>?)").all(masterId,dayEnd,dayStart,excludeBooking,excludeBooking).map(x=>[Date.parse(x.starts_at),Date.parse(x.ends_at)]);
  busy.push(...db.prepare('SELECT starts_at,ends_at FROM schedule_blocks WHERE master_id=? AND starts_at<? AND ends_at>?').all(masterId,dayEnd,dayStart).map(x=>[Date.parse(x.starts_at),Date.parse(x.ends_at)]));
  cleanHolds(); for(const [token,h] of holds) if(token!==excludeHoldToken&&h.masterId===masterId&&h.expires>Date.now()&&h.bookingId!==excludeBooking)busy.push([Date.parse(h.startsAt),Date.parse(h.endsAt)]);
  const result=[]; for(const it of intervals){const begin=localToUtc(date,it.start_time,st.timezone),end=localToUtc(date,it.end_time,st.timezone); for(let t=Date.parse(begin);t+dur<=Date.parse(end);t+=st.slot_step_minutes*60000){if(t<Date.now())continue;if(!busy.some(([a,b])=>t<b&&a<t+dur))result.push({startsAt:new Date(t).toISOString().replace('.000Z','Z'),endsAt:new Date(t+dur).toISOString().replace('.000Z','Z')})}}
  if(requestedStart){const start=Date.parse(requestedStart),finish=start+dur,within=Number.isFinite(start)&&start>=Date.now()&&intervals.some(it=>start>=Date.parse(localToUtc(date,it.start_time,st.timezone))&&finish<=Date.parse(localToUtc(date,it.end_time,st.timezone)));if(within&&!busy.some(([a,b])=>start<b&&a<finish)){const startsAt=new Date(start).toISOString().replace('.000Z','Z');if(!result.some(x=>x.startsAt===startsAt))result.push({startsAt,endsAt:new Date(finish).toISOString().replace('.000Z','Z')})}}
  return result;
}
function bookingDetail(id, personId=null) { const b=db.prepare(`SELECT b.id,b.public_code,b.master_id,b.starts_at,b.ends_at,b.status,CASE WHEN b.status <> 'cancelled' OR b.cancelled_by_user_id IS NULL THEN NULL WHEN b.cancel_reason IS NOT NULL THEN 'admin' WHEN EXISTS(SELECT 1 FROM users actor WHERE actor.id=b.cancelled_by_user_id AND actor.person_id=b.client_person_id) THEN 'client' WHEN EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=b.cancelled_by_user_id AND r.role='admin') THEN 'admin' ELSE NULL END cancelledByRole,b.intentional_overlap intentionalOverlap,b.client_note,b.created_at,m.person_id master_person_id,p.first_name master_first_name,p.last_name master_last_name,m.specialization,m.photo_url FROM bookings b JOIN masters m ON m.id=b.master_id JOIN people p ON p.id=m.person_id WHERE b.id=?`).get(id); if(!b||(personId!==null&&db.prepare('SELECT 1 FROM bookings WHERE id=? AND client_person_id=?').get(id,personId)===undefined))return null; const services=db.prepare(`SELECT sv.service_id serviceId,sv.name,sv.duration_minutes,sv.price_minor,bs.position FROM booking_services bs JOIN service_versions sv ON sv.id=bs.service_version_id WHERE bs.booking_id=? ORDER BY bs.position`).all(id); const {master_person_id,...safe}=b; return {...safe,master:{id:b.master_id,firstName:b.master_first_name,lastName:b.master_last_name,specialization:b.specialization,photoUrl:b.photo_url},services,totalDurationMinutes:services.reduce((a,x)=>a+x.duration_minutes,0),totalPriceMinor:services.reduce((a,x)=>a+x.price_minor,0)}; }
function notificationWhen(instant) {
  return new Intl.DateTimeFormat('ru-RU', {timeZone:settings().timezone, weekday:'long', day:'numeric', month:'long', year:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23'}).format(new Date(instant));
}
function notifyBookingChange(recipientPersonId, actorUserId, bookingId, type, title, message, stamp) {
  const recipient=db.prepare('SELECT id FROM users WHERE person_id=? AND is_active=1').get(recipientPersonId);
  if(recipient && recipient.id!==actorUserId) db.prepare('INSERT INTO notifications(user_id,booking_id,type,title,message,created_at) VALUES(?,?,?,?,?,?)').run(recipient.id,bookingId,type,title,message,stamp);
}
function saveBooking(user, masterId, startsAt, rows, note, existingId=null, holdToken=null, intentionalOverlap=false, clientPersonId=user.person_id, restrictStarted=false, allowOffGrid=false, adminAction=false) {
  const date=localDate(startsAt,settings().timezone),endsAt=new Date(Date.parse(startsAt)+rows.reduce((a,x)=>a+x.duration_minutes,0)*60000).toISOString().replace('.000Z','Z'),stamp=now();
  db.exec('BEGIN IMMEDIATE');
  try {
    const previous=existingId===null?null:db.prepare('SELECT * FROM bookings WHERE id=?').get(existingId);
    if(existingId!==null&&(!previous||!['pending','confirmed'].includes(previous.status)))throw new HttpError(409,'Изменить можно только активную запись.');
    if(restrictStarted&&previous&&Date.parse(previous.starts_at)<=Date.now())throw new HttpError(409,'Запись уже началась: перенос недоступен.');
    masterOk(masterId,rows);
    const available=availability(masterId,date,rows,existingId,holdToken,intentionalOverlap,(allowOffGrid||intentionalOverlap)?startsAt:null);
    if(!available.some(x=>x.startsAt===startsAt)){const overlap=!!db.prepare("SELECT 1 FROM bookings WHERE master_id=? AND status IN ('pending','confirmed') AND starts_at<? AND ends_at>? AND (? IS NULL OR id<>?) LIMIT 1").get(masterId,endsAt,startsAt,existingId,existingId);throw new HttpError(409,intentionalOverlap?'Время вне рабочего интервала или занято блокировкой.':'Это время недоступно. Выберите один из ближайших свободных слотов.',{availableSlots:available.slice(0,5),overlap});}
    const wasExisting=existingId!==null;
    const affected=adminAction&&!wasExisting&&intentionalOverlap ? db.prepare("SELECT id,client_person_id,starts_at FROM bookings WHERE master_id=? AND status IN ('pending','confirmed') AND starts_at<? AND ends_at>?").all(masterId,endsAt,startsAt) : [];
    existingId=writeBooking(db,{id:existingId,publicCode:existingId?undefined:`NG-${randomBytes(6).toString('hex').toUpperCase()}`,clientPersonId,masterId,startsAt,endsAt,status:previous?.status??'confirmed',intentionalOverlap,clientNote:note??null,createdAt:stamp,updatedAt:stamp,serviceVersionIds:rows.map(r=>r.version_id)});
    if(previous&&previous.starts_at!==startsAt)db.prepare('INSERT INTO booking_reschedules(booking_id,from_starts_at,from_ends_at,to_starts_at,to_ends_at,changed_by_user_id,created_at) VALUES(?,?,?,?,?,?,?)').run(existingId,previous.starts_at,previous.ends_at,startsAt,endsAt,user.id,stamp);
    if(adminAction&&previous&&previous.starts_at!==startsAt) notifyBookingChange(clientPersonId,user.id,existingId,'booking_changed','Запись перенесена',`Запись на ${notificationWhen(previous.starts_at)} перенесена на ${notificationWhen(startsAt)}.`,stamp);
    for(const affectedBooking of affected) notifyBookingChange(affectedBooking.client_person_id,user.id,affectedBooking.id,'general','Совпадение записей',`На время вашей записи ${notificationWhen(affectedBooking.starts_at)} администратор добавил другой визит с началом ${notificationWhen(startsAt)}.`,stamp);
    db.exec('COMMIT');
  }catch(e){
    db.exec('ROLLBACK');
    if(String(e.message).includes('booking_overlap'))throw new HttpError(409,'Это время уже занято. Выберите один из ближайших свободных слотов.',{availableSlots:availability(masterId,date,rows,existingId,holdToken).slice(0,5)});
    throw e;
  }
  if(holdToken)holds.delete(holdToken);
  return bookingDetail(existingId,clientPersonId);
}
async function route(req,res){const url=new URL(req.url,'http://localhost'),path=url.pathname,method=req.method;const numericSegment=path.match(/\/(\d+)(?:\/|$)/);if(numericSegment&&!int(Number(numericSegment[1])))throw new HttpError(400,'Некорректный идентификатор ресурса.');let user=null; if(path!='/api/health'&&path!='/api/auth/register'&&path!='/api/auth/login'&&path!='/api/auth/yandex'&&path!='/api/auth/recovery-info'&&path!='/api/services'&&path!='/api/masters'&&!path.startsWith('/api/masters/')&&!path.startsWith('/api/availability'))user=readToken(req); const admin=()=>requireRole(user,'admin','Этот раздел только для администраторов'); if(path.startsWith('/api/admin/'))admin(); const b=['POST','PUT','PATCH'].includes(method)?await bodyOf(req):{};
 if(method==='GET'&&path==='/api/health')return json(res,200,{ok:true});
 if(method==='POST'&&path==='/api/auth/yandex'){
  limitRequests(req,'yandex',10,15*60_000);
  const profile=await getVerifiedYandexProfile(req);
  requireValue(typeof profile.email==='string'&&profile.email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email.trim())&&shortText(profile.name,100)&&shortText(profile.id,200),'Некорректные данные внешнего профиля.');
  const email=profile.email.trim().toLowerCase(), stamp=now();
  db.exec('BEGIN IMMEDIATE');
  try {
    let account=db.prepare('SELECT * FROM users WHERE email=? COLLATE NOCASE').get(email);
    const linked=db.prepare('SELECT id FROM users WHERE provider=? AND provider_id=?').get('yandex',profile.id);
    if(linked && (!account || linked.id!==account.id)) throw new HttpError(409,'Внешний аккаунт уже привязан к другой учётной записи.');
    if(account){
      if(!account.is_active) throw new HttpError(403,'Аккаунт недоступен.');
      if(account.provider && (account.provider!=='yandex'||account.provider_id!==profile.id)) throw new HttpError(409,'К этому аккаунту уже привязан другой внешний профиль.');
      db.prepare('UPDATE users SET provider=?,provider_id=?,updated_at=? WHERE id=?').run('yandex',profile.id,stamp,account.id);
    } else {
      const person=db.prepare('INSERT INTO people(first_name,last_name,created_at,updated_at) VALUES(?,?,?,?)').run(profile.name.trim(),'',stamp,stamp);
      const uid=Number(db.prepare('INSERT INTO users(person_id,email,password_hash,provider,provider_id,created_at,updated_at) VALUES(?,?,NULL,?,?,?,?)').run(Number(person.lastInsertRowid),email,'yandex',profile.id,stamp,stamp).lastInsertRowid);
      db.prepare("INSERT INTO user_roles(user_id,role) VALUES(?,'client')").run(uid);
      account=db.prepare('SELECT * FROM users WHERE id=?').get(uid);
    }
    const person=db.prepare('SELECT first_name,last_name FROM people WHERE id=?').get(account.person_id);
    const session=issueToken(account.id,true);
    db.exec('COMMIT');
    setAdminCookie(res,'');
    return json(res,200,{...session,user:{id:account.id,email:account.email,firstName:person.first_name,lastName:person.last_name,roles:['client']}});
  } catch(e) { db.exec('ROLLBACK'); throw e; }
 }
 if(method==='POST'&&path==='/api/auth/recovery-info'){
  limitRequests(req,'recovery',5,15*60_000);
  requireValue(typeof b.email==='string'&&b.email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email.trim()),'Укажите корректный e-mail.');
  const account=db.prepare('SELECT password_hash,provider FROM users WHERE email=? COLLATE NOCASE').get(b.email.trim());
  return json(res,200,{message:account && !account.password_hash && account.provider==='yandex' ? 'Вход в этот аккаунт выполняется через Яндекс.' : 'Восстановление пароля пока недоступно. Обратитесь в салон, чтобы восстановить доступ.'});
 }
 if(method==='POST'&&path==='/api/auth/register'){
  setAdminCookie(res,'');
  limitRequests(req,'register',5,60*60_000);
  requireValue(typeof b.email==='string'&&b.email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)&&typeof b.password==='string'&&b.password.length>=12&&b.password.length<=200&&shortText(b.firstName,100)&&shortText(b.lastName,100)&&(b.phone===undefined||b.phone===null||typeof b.phone==='string'&&b.phone.length<=32),'Проверьте имя, фамилию, телефон, e-mail и пароль длиной от 12 до 200 символов.');
  const stamp=now();db.exec('BEGIN IMMEDIATE');try{const person=db.prepare('INSERT INTO people(first_name,last_name,phone,created_at,updated_at) VALUES(?,?,?,?,?)').run(b.firstName.trim(),b.lastName.trim(),b.phone?.trim()||null,stamp,stamp);const uid=Number(db.prepare('INSERT INTO users(person_id,email,password_hash,is_active,created_at,updated_at) VALUES(?,?,?,1,?,?)').run(Number(person.lastInsertRowid),b.email.trim().toLowerCase(),hashPassword(b.password),stamp,stamp).lastInsertRowid);db.prepare("INSERT INTO user_roles(user_id,role) VALUES(?,'client')").run(uid);const roles=db.prepare('SELECT role FROM user_roles WHERE user_id=?').all(uid).map(x=>x.role);const session=issueToken(uid);db.exec('COMMIT');setAdminCookie(res,session.token);return json(res,201,{...session,user:{id:uid,email:b.email.trim().toLowerCase(),firstName:b.firstName.trim(),lastName:b.lastName.trim(),roles}})}catch(e){db.exec('ROLLBACK');if(String(e.message).includes('UNIQUE'))throw new HttpError(409,'Аккаунт с таким e-mail уже существует.');throw e}
 }
 if(method==='POST'&&path==='/api/auth/login'){
  setAdminCookie(res,'');
  limitRequests(req,'login',5,15*60_000);
  requireValue(typeof b.email==='string'&&b.email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)&&typeof b.password==='string'&&b.password.length>=12&&b.password.length<=200,'Укажите корректный e-mail и пароль длиной от 12 до 200 символов.');
  const account=db.prepare('SELECT id,person_id,email,password_hash,is_active FROM users WHERE email=? COLLATE NOCASE').get(b.email.trim());const passwordMatches=verifyPassword(b.password,account?.password_hash??DUMMY_PASSWORD_HASH);if(!account||!account.is_active||!passwordMatches)throw new HttpError(401,'Неверный e-mail или пароль.');const person=db.prepare('SELECT first_name,last_name FROM people WHERE id=?').get(account.person_id),roles=db.prepare('SELECT role FROM user_roles WHERE user_id=?').all(account.id).map(x=>x.role),session=issueToken(account.id);setAdminCookie(res,session.token);return json(res,200,{...session,user:{id:account.id,email:account.email,firstName:person.first_name,lastName:person.last_name,roles}})
 }
 if(method==='POST'&&path==='/api/auth/logout'){const bearer=(req.headers.authorization??'').match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];db.prepare('UPDATE auth_sessions SET revoked_at=? WHERE token_hash=? AND user_id=? AND revoked_at IS NULL').run(now(),tokenHash(bearer),user.id);for(const [key,h] of holds)if(h.userId===user.id)holds.delete(key);setAdminCookie(res,'');return json(res,200,{ok:true})}
 if(method==='GET'&&path==='/api/me'){const p=db.prepare('SELECT first_name firstName,last_name lastName,phone FROM people WHERE id=?').get(user.person_id),u=db.prepare('SELECT email FROM users WHERE id=?').get(user.id);return json(res,200,{user:{id:user.id,email:u.email,...p,roles:user.roles}})}if(method==='PATCH'&&path==='/api/me'){requireValue((b.firstName===undefined||shortText(b.firstName,100))&&(b.lastName===undefined||shortText(b.lastName,100))&&(b.phone===undefined||b.phone===null||typeof b.phone==='string'&&b.phone.length<=32)&&(b.email===undefined||typeof b.email==='string'&&b.email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)),'Проверьте имя, фамилию, телефон и e-mail.');const stamp=now();db.exec('BEGIN IMMEDIATE');try{db.prepare('UPDATE people SET first_name=COALESCE(?,first_name),last_name=COALESCE(?,last_name),phone=CASE WHEN ? THEN ? ELSE phone END,updated_at=? WHERE id=?').run(b.firstName?.trim()??null,b.lastName?.trim()??null,b.phone!==undefined?1:0,b.phone?.trim()||null,stamp,user.person_id);if(b.email!==undefined)db.prepare('UPDATE users SET email=?,updated_at=? WHERE id=?').run(b.email.trim().toLowerCase(),stamp,user.id);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}const p=db.prepare('SELECT first_name firstName,last_name lastName,phone FROM people WHERE id=?').get(user.person_id),u=db.prepare('SELECT email FROM users WHERE id=?').get(user.id);return json(res,200,{user:{id:user.id,email:u.email,...p,roles:user.roles}})}if(method==='GET'&&path==='/api/notifications'){return json(res,200,{notifications:db.prepare('SELECT id,booking_id bookingId,type,title,message,created_at createdAt,read_at readAt FROM notifications WHERE user_id=? ORDER BY created_at DESC,id DESC').all(user.id),unreadCount:db.prepare('SELECT count(*) n FROM notifications WHERE user_id=? AND read_at IS NULL').get(user.id).n})}let noteMatch=path.match(/^\/api\/notifications\/(\d+)\/read$/);if(method==='POST'&&noteMatch){const id=Number(noteMatch[1]),r=db.prepare('UPDATE notifications SET read_at=? WHERE id=? AND user_id=? AND read_at IS NULL').run(now(),id,user.id);if(!r.changes&&!db.prepare('SELECT 1 FROM notifications WHERE id=? AND user_id=?').get(id,user.id))throw new HttpError(404,'Уведомление не найдено.');return json(res,200,{ok:true})}if(method==='GET'&&path==='/api/services'){const rows=db.prepare(`SELECT s.id,s.category,sv.name,sv.description,sv.duration_minutes durationMinutes,sv.price_minor priceMinor FROM services s JOIN service_versions sv ON sv.service_id=s.id AND sv.version_no=(SELECT max(x.version_no) FROM service_versions x WHERE x.service_id=s.id) WHERE s.is_active=1 ORDER BY s.category,sv.name`).all();return json(res,200,{services:rows})}
 if(method==='GET'&&path==='/api/masters'){const services=url.searchParams.getAll('serviceId').map(Number);if(services.length>20||services.some(x=>!int(x))||new Set(services).size!==services.length)throw new HttpError(400,'Укажите не более 20 неповторяющихся serviceId.');if(services.length&&db.prepare(`SELECT id FROM services WHERE is_active=1 AND id IN (${services.map(()=>'?').join(',')})`).all(...services).length!==new Set(services).size)throw new HttpError(400,'Одна или несколько услуг недоступны.');const sql=`SELECT m.id,p.first_name firstName,p.last_name lastName,m.specialization,m.photo_url photoUrl FROM masters m JOIN people p ON p.id=m.person_id WHERE m.is_active=1 AND m.is_bookable=1 ${services.length?`AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM master_services ms WHERE ms.master_id=m.id AND ms.service_id=j.value))`:''} ORDER BY p.first_name`;const result=db.prepare(sql).all(...(services.length?[JSON.stringify(services)]:[]));return json(res,200,{masters:result})}
 if(method==='GET'&&path==='/api/availability'){const masterId=Number(url.searchParams.get('masterId')),date=url.searchParams.get('date'),ids=url.searchParams.getAll('serviceId').map(Number),excludeText=url.searchParams.get('excludeBookingId');requireValue(int(masterId)&&validDate(date),'Нужны корректные masterId и date (YYYY-MM-DD).');const rows=serviceRows(ids);masterOk(masterId,rows);let excludeBookingId=null;if(excludeText!==null){excludeBookingId=Number(excludeText);requireValue(int(excludeBookingId),'Некорректный excludeBookingId.');const caller=readToken(req);requireRole(caller,'client','Исключать запись из проверки времени может только её клиент.');const own=db.prepare("SELECT master_id FROM bookings WHERE id=? AND client_person_id=? AND status IN ('pending','confirmed')").get(excludeBookingId,caller.person_id);if(!own)throw new HttpError(404,'Активная запись не найдена.');if(own.master_id!==masterId)throw new HttpError(400,'Мастер не совпадает с переносимой записью.');const originalIds=db.prepare('SELECT sv.service_id FROM booking_services bs JOIN service_versions sv ON sv.id=bs.service_version_id WHERE bs.booking_id=? ORDER BY sv.service_id').all(excludeBookingId).map(x=>x.service_id),requestedIds=[...ids].sort((a,b)=>a-b);if(JSON.stringify(originalIds)!==JSON.stringify(requestedIds))throw new HttpError(400,'Услуги не совпадают с переносимой записью.')}return json(res,200,{date,timezone:settings().timezone,available:availability(masterId,date,rows,excludeBookingId)})}
 if(method==='POST'&&path==='/api/holds'){requireRole(user,'client','Удерживать время может только клиент.');requireValue(int(b.masterId)&&validDate(b.date)&&typeof b.startsAt==='string'&&validUtc(b.startsAt)&&Array.isArray(b.serviceIds),'Неверные данные удержания.');const rows=serviceRows(b.serviceIds);masterOk(b.masterId,rows);if(!availability(b.masterId,b.date,rows).some(x=>x.startsAt===b.startsAt))throw new HttpError(409,'Время уже недоступно.');const token=randomBytes(24).toString('base64url'),duration=Number(process.env.HOLD_MINUTES??5);requireValue(Number.isInteger(duration)&&duration>=1&&duration<=15,'Некорректная длительность удержания.');const endsAt=new Date(Date.parse(b.startsAt)+rows.reduce((a,x)=>a+x.duration_minutes,0)*60000).toISOString().replace('.000Z','Z');holds.set(token,{userId:user.id,masterId:b.masterId,startsAt:b.startsAt,endsAt,expires:Date.now()+duration*60000,serviceIds:b.serviceIds});return json(res,201,{holdToken:token,expiresAt:new Date(Date.now()+duration*60000).toISOString().replace('.000Z','Z')})}
 if(method==='DELETE'&&path.startsWith('/api/holds/')){let token;try{token=decodeURIComponent(path.split('/').pop())}catch{throw new HttpError(400,'Некорректный токен удержания.')}requireValue(/^[A-Za-z0-9_-]{32}$/.test(token),'Некорректный токен удержания.');const h=holds.get(token);if(!h)throw new HttpError(404,'Удержание не найдено.');if(h.userId!==user.id)throw new HttpError(403,'Нельзя снять чужое удержание.');holds.delete(token);return json(res,200,{ok:true})}
 if(method==='POST'&&path==='/api/bookings'){if(!user.roles.includes('client'))throw new HttpError(403,'Клиентская роль не назначена.');requireValue(int(b.masterId)&&validUtc(b.startsAt)&&Array.isArray(b.serviceIds)&&(b.clientNote===undefined||b.clientNote===null||typeof b.clientNote==='string'&&b.clientNote.length<=1000)&&(b.holdToken===undefined||typeof b.holdToken==='string'),'Неверные данные записи.');if(b.clientNote?.length>1000)throw new HttpError(400,'Примечание слишком длинное.');const rows=serviceRows(b.serviceIds),token=b.holdToken;if(token){const h=holds.get(token);cleanHolds();if(!h||h.userId!==user.id||h.masterId!==b.masterId||h.startsAt!==b.startsAt||JSON.stringify(h.serviceIds)!==JSON.stringify(b.serviceIds))throw new HttpError(409,'Удержание истекло или не соответствует записи.')}const detail=saveBooking(user,b.masterId,b.startsAt,rows,b.clientNote,null,token??null);return json(res,201,{booking:detail})}
 if(path.startsWith('/api/master/')){if(!user.roles.includes('master'))throw new HttpError(403,'Роль мастера не назначена.');const ownMaster=db.prepare('SELECT id FROM masters WHERE person_id=? AND is_active=1').get(user.person_id);if(!ownMaster)throw new HttpError(403,'Профиль мастера недоступен.');if(method==='GET'&&path==='/api/master/bookings'){const items=db.prepare('SELECT id FROM bookings WHERE master_id=? ORDER BY starts_at DESC').all(ownMaster.id).map(x=>{const c=db.prepare('SELECT first_name firstName,last_name lastName,phone FROM people WHERE id=(SELECT client_person_id FROM bookings WHERE id=?)').get(x.id);return {...bookingDetail(x.id),client:c}});return json(res,200,{bookings:items})}let ownBooking=path.match(/^\/api\/master\/bookings\/(\d+)$/);if(method==='GET'&&ownBooking){const id=Number(ownBooking[1]);if(!db.prepare('SELECT 1 FROM bookings WHERE id=? AND master_id=?').get(id,ownMaster.id))throw new HttpError(404,'Запись не найдена.');const c=db.prepare('SELECT first_name firstName,last_name lastName,phone FROM people WHERE id=(SELECT client_person_id FROM bookings WHERE id=?)').get(id);return json(res,200,{booking:{...bookingDetail(id),client:c}})}if(method==='POST'&&path==='/api/master/bookings'){requireValue(int(b.clientPersonId)&&validUtc(b.startsAt)&&Array.isArray(b.serviceIds)&&b.serviceIds.length>0&&b.serviceIds.every(int)&&new Set(b.serviceIds).size===b.serviceIds.length&&(b.clientNote===undefined||b.clientNote===null||typeof b.clientNote==='string'&&b.clientNote.length<=1000),'Неверные данные записи мастера.');if(b.clientNote?.length>1000)throw new HttpError(400,'Примечание слишком длинное.');const master=db.prepare('SELECT id FROM masters WHERE person_id=? AND is_active=1 AND is_bookable=1').get(user.person_id);if(!master)throw new HttpError(403,'Профиль мастера недоступен.');if(!db.prepare('SELECT 1 FROM people WHERE id=?').get(b.clientPersonId))throw new HttpError(400,'Профиль клиента не найден.');const rows=serviceRows(b.serviceIds);const booking=saveBooking(user,master.id,b.startsAt,rows,b.clientNote,null,null,false,b.clientPersonId);return json(res,201,{booking})}}
 if(method==='GET'&&path==='/api/bookings'){requireRole(user,'client','Личный список доступен только клиенту.');const items=db.prepare('SELECT id FROM bookings WHERE client_person_id=? ORDER BY starts_at DESC').all(user.person_id).map(x=>bookingDetail(x.id,user.person_id));return json(res,200,{bookings:items})}
 let match=path.match(/^\/api\/bookings\/(\d+)$/);if(method==='GET'&&match){requireRole(user,'client','Личные записи доступны только клиенту.');const item=bookingDetail(Number(match[1]),user.person_id);if(!item)throw new HttpError(404,'Запись не найдена.');return json(res,200,{booking:item})}
 match=path.match(/^\/api\/bookings\/(\d+)\/(reschedule|cancel)$/);if(match){requireRole(user,'client','Управлять личной записью может только клиент.');if(match[2]==='reschedule'&&method==='POST')requireValue(validUtc(b.startsAt),'startsAt должен быть временем UTC.');const id=Number(match[1]),current=db.prepare('SELECT * FROM bookings WHERE id=? AND client_person_id=?').get(id,user.person_id);if(!current)throw new HttpError(404,'Запись не найдена.');if(match[2]==='cancel'&&method==='POST'){if(current.status==='cancelled')throw new HttpError(409,'Запись уже отменена.');if(current.status==='completed')throw new HttpError(409,'Завершённую запись отменить нельзя.');db.prepare("UPDATE bookings SET status='cancelled',cancelled_at=?,cancelled_by_user_id=?,updated_at=? WHERE id=?").run(now(),user.id,now(),id);return json(res,200,{booking:bookingDetail(id,user.person_id)})}if(match[2]==='reschedule'&&method==='POST'){const services=db.prepare('SELECT service_version_id version_id,sv.service_id,duration_minutes,price_minor FROM booking_services bs JOIN service_versions sv ON sv.id=bs.service_version_id WHERE booking_id=? ORDER BY position').all(id);return json(res,200,{booking:saveBooking(user,current.master_id,b.startsAt,services,current.client_note,id)})}}
 if(path.startsWith('/api/admin/')){admin();
 let cancelAdmin=path.match(/^\/api\/admin\/bookings\/(\d+)\/cancel$/);
 if(method==='POST'&&cancelAdmin){requireValue(shortText(b.reason,500),'Укажите причину отмены.');const id=Number(cancelAdmin[1]);db.exec('BEGIN IMMEDIATE');try{const current=db.prepare('SELECT * FROM bookings WHERE id=?').get(id);if(!current)throw new HttpError(404,'Запись не найдена.');if(!['pending','confirmed'].includes(current.status))throw new HttpError(409,'Отменить можно только активную запись.');if(Date.parse(current.starts_at)<=Date.now())throw new HttpError(409,'Запись уже началась: отмена недоступна.');const stamp=now();db.prepare("UPDATE bookings SET status='cancelled',cancelled_at=?,cancelled_by_user_id=?,cancel_reason=?,updated_at=? WHERE id=?").run(stamp,user.id,b.reason.trim(),stamp,id);notifyBookingChange(current.client_person_id,user.id,id,'booking_cancelled','Запись отменена',`Администратор отменил вашу запись на ${notificationWhen(current.starts_at)}.`,stamp);db.exec('COMMIT');return json(res,200,{booking:bookingDetail(id)})}catch(e){db.exec('ROLLBACK');throw e}}
 if(method==='GET'&&path==='/api/admin/local-time'){const date=url.searchParams.get('date'),time=url.searchParams.get('time');requireValue(validDate(date)&&typeof time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(time),'Укажите дату и время.');const zone=settings().timezone;const utc=localToUtc(date,time,zone);return json(res,200,{utc,timezone:zone})}
if(method==='GET'&&path==='/api/admin/schedule'){const mid=url.searchParams.has('masterId')?Number(url.searchParams.get('masterId')):null,date=url.searchParams.get('date');requireValue((mid===null||int(mid))&&(date===null||validDate(date)),'Неверные параметры расписания.');if(mid&&!db.prepare('SELECT 1 FROM masters WHERE id=?').get(mid))throw new HttpError(404,'Мастер не найден.');const masters=mid?[mid]:db.prepare('SELECT id FROM masters WHERE is_active=1').all().map(x=>x.id),zone=settings().timezone;const schedule=masters.map(masterId=>{const override=date?db.prepare('SELECT note FROM master_schedule_overrides WHERE master_id=? AND work_date=?').get(masterId,date):null,weekday=date?(new Date(date+'T00:00:00Z').getUTCDay()+6)%7:null;const intervals=date?(override?db.prepare('SELECT start_time startTime,end_time endTime FROM master_schedule_override_intervals WHERE master_id=? AND work_date=? ORDER BY start_time').all(masterId,date):db.prepare('SELECT start_time startTime,end_time endTime FROM master_working_intervals WHERE master_id=? AND weekday=? AND valid_from<=? AND (valid_until IS NULL OR valid_until>=?) ORDER BY start_time').all(masterId,weekday,date,date)):db.prepare('SELECT weekday,start_time startTime,end_time endTime,valid_from validFrom,valid_until validUntil FROM master_working_intervals WHERE master_id=? ORDER BY weekday,start_time').all(masterId);const start=date?localToUtc(date,'00:00',zone):null,end=date?localToUtc(new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10),'00:00',zone):null;const blocks=date?db.prepare('SELECT id,starts_at startsAt,ends_at endsAt,kind,note FROM schedule_blocks WHERE master_id=? AND starts_at<? AND ends_at>? ORDER BY starts_at').all(masterId,end,start):[];const bookings=date?db.prepare("SELECT id,public_code publicCode,starts_at startsAt,ends_at endsAt,status FROM bookings WHERE master_id=? AND status IN ('pending','confirmed') AND starts_at<? AND ends_at>? ORDER BY starts_at").all(masterId,end,start):[];return {masterId,date,override:!!override,intervals,blocks,bookings}});return json(res,200,{timezone:zone,schedule})}if(method==='PUT'&&path==='/api/admin/schedule/overrides'){requireValue(int(b.masterId)&&validDate(b.date)&&Array.isArray(b.intervals)&&b.intervals.length<=20&&b.intervals.every(x=>x&&typeof x.startTime==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x.startTime)&&typeof x.endTime==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x.endTime)&&x.startTime<x.endTime)&&(b.note===undefined||b.note===null||typeof b.note==='string'&&b.note.length<=500),'Неверные данные исключения графика.');if(!db.prepare('SELECT 1 FROM masters WHERE id=?').get(b.masterId))throw new HttpError(404,'Мастер не найден.');const windows=[...b.intervals].sort((a,c)=>a.startTime.localeCompare(c.startTime));for(let i=1;i<windows.length;i++)if(windows[i].startTime<windows[i-1].endTime)throw new HttpError(400,'Рабочие интервалы не должны пересекаться.');const zone=settings().timezone,dayStart=localToUtc(b.date,'00:00',zone),dayEnd=localToUtc(new Date(Date.parse(b.date+'T00:00:00Z')+86400000).toISOString().slice(0,10),'00:00',zone),bounds=windows.map(x=>[Date.parse(localToUtc(b.date,x.startTime,zone)),Date.parse(localToUtc(b.date,x.endTime,zone))]),existing=db.prepare("SELECT starts_at,ends_at FROM bookings WHERE master_id=? AND status IN ('pending','confirmed') AND starts_at<? AND ends_at>?").all(b.masterId,dayEnd,dayStart);if(existing.some(x=>!bounds.some(([a,z])=>a<=Date.parse(x.starts_at)&&z>=Date.parse(x.ends_at))))throw new HttpError(409,'Новый график исключит время существующей записи.');const stamp=now();db.exec('BEGIN IMMEDIATE');try{db.prepare('INSERT INTO master_schedule_overrides(master_id,work_date,note,created_by_user_id,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(master_id,work_date) DO UPDATE SET note=excluded.note,created_by_user_id=excluded.created_by_user_id,updated_at=excluded.updated_at').run(b.masterId,b.date,b.note??null,user.id,stamp,stamp);db.prepare('DELETE FROM master_schedule_override_intervals WHERE master_id=? AND work_date=?').run(b.masterId,b.date);for(const x of windows)db.prepare('INSERT INTO master_schedule_override_intervals(master_id,work_date,start_time,end_time) VALUES(?,?,?,?)').run(b.masterId,b.date,x.startTime,x.endTime);db.exec('COMMIT');return json(res,200,{masterId:b.masterId,date:b.date,intervals:windows})}catch(e){db.exec('ROLLBACK');throw e}}if(method==='POST'&&path==='/api/admin/schedule/blocks'){requireValue(int(b.masterId)&&validUtc(b.startsAt)&&validUtc(b.endsAt)&&Date.parse(b.endsAt)>Date.parse(b.startsAt)&&['break','time_off','other'].includes(b.kind)&&(b.note===undefined||b.note===null||typeof b.note==='string'&&b.note.length<=500),'Неверные данные блокировки.');if(!db.prepare('SELECT 1 FROM masters WHERE id=?').get(b.masterId))throw new HttpError(400,'Мастер не найден.');db.exec('BEGIN IMMEDIATE');try{if(db.prepare("SELECT 1 FROM bookings WHERE master_id=? AND status IN ('pending','confirmed') AND starts_at<? AND ends_at>? LIMIT 1").get(b.masterId,b.endsAt,b.startsAt))throw new HttpError(409,'В этот период уже есть запись.');const r=db.prepare('INSERT INTO schedule_blocks(master_id,starts_at,ends_at,kind,note,created_by_user_id,created_at) VALUES(?,?,?,?,?,?,?)').run(b.masterId,b.startsAt,b.endsAt,b.kind,b.note??null,user.id,now());db.exec('COMMIT');return json(res,201,{id:Number(r.lastInsertRowid)})}catch(e){db.exec('ROLLBACK');throw e}}let blockMatch=path.match(/^\/api\/admin\/schedule\/blocks\/(\d+)$/);if(method==='DELETE'&&blockMatch){const id=Number(blockMatch[1]),r=db.prepare('DELETE FROM schedule_blocks WHERE id=? AND ends_at>?').run(id,now());if(!r.changes){if(!db.prepare('SELECT 1 FROM schedule_blocks WHERE id=?').get(id))throw new HttpError(404,'Блокировка не найдена.');throw new HttpError(409,'Время блокировки уже закончилось, удалить её нельзя.')}return json(res,200,{ok:true})}let editMatch=path.match(/^\/api\/admin\/bookings\/(\d+)$/);if(method==='PATCH'&&editMatch){const id=Number(editMatch[1]);requireValue((b.masterId===undefined||int(b.masterId))&&(b.clientPersonId===undefined||int(b.clientPersonId))&&(b.startsAt===undefined||validUtc(b.startsAt))&&(b.serviceIds===undefined||Array.isArray(b.serviceIds)&&b.serviceIds.length>0&&b.serviceIds.every(int)&&new Set(b.serviceIds).size===b.serviceIds.length)&&(b.clientNote===undefined||b.clientNote===null||typeof b.clientNote==='string'&&b.clientNote.length<=1000)&&(b.intentionalOverlap===undefined||typeof b.intentionalOverlap==='boolean'),'Проверьте поля записи.');const current=db.prepare('SELECT * FROM bookings WHERE id=?').get(id);if(!current)throw new HttpError(404,'Запись не найдена.');const personId=b.clientPersonId??current.client_person_id;if(!db.prepare('SELECT 1 FROM people WHERE id=?').get(personId))throw new HttpError(400,'Профиль клиента не найден.');const rows=b.serviceIds?serviceRows(b.serviceIds):db.prepare('SELECT sv.id version_id,sv.service_id,sv.duration_minutes,sv.price_minor FROM booking_services bs JOIN service_versions sv ON sv.id=bs.service_version_id WHERE bs.booking_id=? ORDER BY bs.position').all(id);const allow=b.intentionalOverlap===undefined?(b.startsAt!==undefined&&b.startsAt!==current.starts_at?false:current.intentional_overlap===1):b.intentionalOverlap;const booking=saveBooking(user,b.masterId??current.master_id,b.startsAt??current.starts_at,rows,b.clientNote===undefined?current.client_note:b.clientNote,id,null,allow,personId,b.startsAt!==undefined&&b.startsAt!==current.starts_at,true,true);return json(res,200,{booking})}if(method==='POST'&&path==='/api/admin/bookings'){requireValue(int(b.masterId)&&int(b.clientPersonId)&&validUtc(b.startsAt)&&Array.isArray(b.serviceIds)&&b.serviceIds.length>0&&b.serviceIds.every(int)&&new Set(b.serviceIds).size===b.serviceIds.length&&(b.clientNote===undefined||b.clientNote===null||typeof b.clientNote==='string'&&b.clientNote.length<=1000)&&(b.intentionalOverlap===undefined||typeof b.intentionalOverlap==='boolean'),'Неверные данные записи администратора.');if(b.clientNote?.length>1000)throw new HttpError(400,'Примечание слишком длинное.');if(!db.prepare('SELECT 1 FROM people WHERE id=?').get(b.clientPersonId))throw new HttpError(400,'Профиль клиента не найден.');const rows=serviceRows(b.serviceIds);const booking=saveBooking(user,b.masterId,b.startsAt,rows,b.clientNote,null,null,b.intentionalOverlap===true,b.clientPersonId,false,true,true);return json(res,201,{booking})}if(method==='GET'&&path==='/api/admin/clients'){const clients=db.prepare('SELECT DISTINCT p.id,p.first_name firstName,p.last_name lastName,p.phone FROM people p JOIN users u ON u.person_id=p.id JOIN user_roles ur ON ur.user_id=u.id WHERE ur.role=? ORDER BY p.last_name,p.first_name').all('client');return json(res,200,{clients})}if(method==='GET'&&path==='/api/admin/bookings'){const list=db.prepare('SELECT b.id,p.first_name clientFirstName,p.last_name clientLastName,p.phone clientPhone FROM bookings b JOIN people p ON p.id=b.client_person_id ORDER BY b.starts_at DESC').all().map(({id,...client})=>({...bookingDetail(id),client}));return json(res,200,{bookings:list})}
 if(method==='GET'&&path==='/api/admin/services'){const services=db.prepare(`SELECT s.id,s.category,s.is_active isActive,sv.name,sv.description,sv.duration_minutes durationMinutes,sv.price_minor priceMinor FROM services s JOIN service_versions sv ON sv.service_id=s.id AND sv.version_no=(SELECT max(x.version_no) FROM service_versions x WHERE x.service_id=s.id) ORDER BY s.id`).all();return json(res,200,{services})}
 if(method==='GET'&&path==='/api/admin/masters'){const masters=db.prepare('SELECT m.id,m.person_id,p.first_name firstName,p.last_name lastName,p.phone,m.specialization,m.photo_url photoUrl,m.is_active isActive,m.is_bookable isBookable FROM masters m JOIN people p ON p.id=m.person_id ORDER BY p.first_name').all().map(m=>({...m,serviceIds:db.prepare('SELECT service_id FROM master_services WHERE master_id=? ORDER BY service_id').all(m.id).map(x=>x.service_id)}));return json(res,200,{masters})}
 let deleteService=path.match(/^\/api\/admin\/services\/(\d+)$/);
 if(method==='DELETE'&&deleteService){const id=Number(deleteService[1]);db.exec('BEGIN IMMEDIATE');try{if(!db.prepare('SELECT 1 FROM services WHERE id=?').get(id))throw new HttpError(404,'Услуга не найдена.');if(db.prepare('SELECT 1 FROM booking_services bs JOIN service_versions sv ON sv.id=bs.service_version_id WHERE sv.service_id=? LIMIT 1').get(id)){db.prepare('UPDATE services SET is_active=0,updated_at=? WHERE id=?').run(now(),id);db.exec('COMMIT');return json(res,200,{deleted:false,message:'У услуги есть записи, поэтому она отключена, а не удалена.'})}if(db.prepare('SELECT 1 FROM master_services WHERE service_id=?').get(id))throw new HttpError(409,'Услуга назначена мастерам и не может быть удалена.');db.prepare('DELETE FROM service_versions WHERE service_id=?').run(id);db.prepare('DELETE FROM services WHERE id=?').run(id);db.exec('COMMIT');return json(res,200,{deleted:true,message:'Услуга удалена.'})}catch(e){db.exec('ROLLBACK');throw e}}
 let deleteMaster=path.match(/^\/api\/admin\/masters\/(\d+)$/);
 if(method==='DELETE'&&deleteMaster){const id=Number(deleteMaster[1]);db.exec('BEGIN IMMEDIATE');try{if(!db.prepare('SELECT 1 FROM masters WHERE id=?').get(id))throw new HttpError(404,'Мастер не найден.');if(db.prepare('SELECT 1 FROM bookings WHERE master_id=? LIMIT 1').get(id)){db.prepare('UPDATE masters SET is_active=0,is_bookable=0,updated_at=? WHERE id=?').run(now(),id);db.exec('COMMIT');return json(res,200,{deleted:false,message:'У мастера есть записи, поэтому он отключён, а не удалён.'})}if(db.prepare('SELECT 1 FROM master_services WHERE master_id=?').get(id)||db.prepare('SELECT 1 FROM master_working_intervals WHERE master_id=?').get(id)||db.prepare('SELECT 1 FROM master_schedule_overrides WHERE master_id=?').get(id)||db.prepare('SELECT 1 FROM schedule_blocks WHERE master_id=?').get(id))throw new HttpError(409,'С мастером связаны услуги или график, поэтому он не может быть удалён.');db.prepare('DELETE FROM masters WHERE id=?').run(id);db.exec('COMMIT');return json(res,200,{deleted:true,message:'Мастер удалён.'})}catch(e){db.exec('ROLLBACK');throw e}}
 if(method==='POST'&&path==='/api/admin/services'){requireValue(['manicure','brows','other'].includes(b.category)&&shortText(b.name,120)&&Number.isInteger(b.durationMinutes)&&b.durationMinutes>0&&b.durationMinutes<=1440&&Number.isSafeInteger(b.priceMinor)&&b.priceMinor>0&&(b.description===undefined||b.description===null||typeof b.description==='string'&&b.description.length<=2000),'Неверные данные услуги.');const stamp=now();db.exec('BEGIN IMMEDIATE');try{const id=Number(db.prepare('INSERT INTO services(category,is_active,created_at,updated_at) VALUES(?,1,?,?)').run(b.category,stamp,stamp).lastInsertRowid);db.prepare('INSERT INTO service_versions(service_id,version_no,name,description,duration_minutes,price_minor,created_at) VALUES(?,1,?,?,?,?,?)').run(id,b.name.trim(),b.description??null,b.durationMinutes,b.priceMinor,stamp);db.exec('COMMIT');return json(res,201,{id})}catch(e){db.exec('ROLLBACK');throw e}}
 match=path.match(/^\/api\/admin\/services\/(\d+)$/);if(method==='PATCH'&&match&&Object.keys(b).length===1&&typeof b.isActive==='boolean'){const result=db.prepare('UPDATE services SET is_active=?,updated_at=? WHERE id=?').run(+b.isActive,now(),Number(match[1]));if(!result.changes)throw new HttpError(404,'Услуга не найдена.');return json(res,200,{id:Number(match[1])})}if(method==='PATCH'&&match){const id=Number(match[1]);requireValue(int(id)&&['manicure','brows','other'].includes(b.category)&&shortText(b.name,120)&&Number.isInteger(b.durationMinutes)&&b.durationMinutes>0&&b.durationMinutes<=1440&&Number.isSafeInteger(b.priceMinor)&&b.priceMinor>0&&typeof b.isActive==='boolean'&&(b.description===undefined||b.description===null||typeof b.description==='string'&&b.description.length<=2000),'Нужны корректные category, name, description, durationMinutes, priceMinor и isActive.');if(!db.prepare('SELECT 1 FROM services WHERE id=?').get(id))throw new HttpError(404,'Услуга не найдена.');db.exec('BEGIN IMMEDIATE');try{const n=(db.prepare('SELECT max(version_no) n FROM service_versions WHERE service_id=?').get(id).n??0)+1;const stamp=now();db.prepare('UPDATE services SET category=?,is_active=?,updated_at=? WHERE id=?').run(b.category,+b.isActive,stamp,id);db.prepare('INSERT INTO service_versions(service_id,version_no,name,description,duration_minutes,price_minor,created_at) VALUES(?,?,?,?,?,?,?)').run(id,n,b.name.trim(),b.description??null,b.durationMinutes,b.priceMinor,stamp);db.exec('COMMIT');return json(res,200,{id,version:n})}catch(e){db.exec('ROLLBACK');throw e}}
 if(method==='POST'&&path==='/api/admin/masters'){requireValue(shortText(b.firstName,100)&&shortText(b.lastName,100)&&shortText(b.specialization,160)&&(b.photoUrl===undefined||validPhotoUrl(b.photoUrl))&&(b.serviceIds===undefined||Array.isArray(b.serviceIds)&&b.serviceIds.length<=20&&b.serviceIds.every(int)&&new Set(b.serviceIds).size===b.serviceIds.length),'Неверные данные мастера.');if(b.serviceIds?.length&&db.prepare(`SELECT count(*) n FROM services WHERE id IN (${b.serviceIds.map(()=>'?').join(',')})`).get(...b.serviceIds).n!==b.serviceIds.length)throw new HttpError(400,'Услуга не найдена.');const stamp=now();db.exec('BEGIN IMMEDIATE');try{const pid=Number(db.prepare('INSERT INTO people(first_name,last_name,created_at,updated_at) VALUES(?,?,?,?)').run(b.firstName.trim(),b.lastName.trim(),stamp,stamp).lastInsertRowid);const mid=Number(db.prepare('INSERT INTO masters(person_id,specialization,photo_url,is_bookable,is_active,created_at,updated_at) VALUES(?,?,?,1,1,?,?)').run(pid,b.specialization.trim(),b.photoUrl??null,stamp,stamp).lastInsertRowid);for(const sid of b.serviceIds??[])db.prepare('INSERT INTO master_services(master_id,service_id,created_at) VALUES(?,?,?)').run(mid,sid,stamp);db.exec('COMMIT');return json(res,201,{id:mid})}catch(e){db.exec('ROLLBACK');throw e}}
 match=path.match(/^\/api\/admin\/masters\/(\d+)$/);if(method==='PATCH'&&match){const id=Number(match[1]);requireValue(int(id)&&(b.firstName===undefined||shortText(b.firstName,100))&&(b.lastName===undefined||shortText(b.lastName,100))&&(b.specialization===undefined||shortText(b.specialization,160))&&(b.isActive===undefined||typeof b.isActive==='boolean')&&(b.isBookable===undefined||typeof b.isBookable==='boolean')&&(b.photoUrl===undefined||validPhotoUrl(b.photoUrl))&&(b.serviceIds===undefined||Array.isArray(b.serviceIds)&&b.serviceIds.length<=20&&b.serviceIds.every(int)&&new Set(b.serviceIds).size===b.serviceIds.length),'Неверные данные мастера.');const m=db.prepare('SELECT person_id FROM masters WHERE id=?').get(id);if(!m)throw new HttpError(404,'Мастер не найден.');if(b.serviceIds?.length&&db.prepare(`SELECT count(*) n FROM services WHERE id IN (${b.serviceIds.map(()=>'?').join(',')})`).get(...b.serviceIds).n!==b.serviceIds.length)throw new HttpError(400,'Услуга не найдена.');const stamp=now();db.exec('BEGIN IMMEDIATE');try{if(b.firstName!==undefined||b.lastName!==undefined)db.prepare('UPDATE people SET first_name=COALESCE(?,first_name),last_name=COALESCE(?,last_name),updated_at=? WHERE id=?').run(b.firstName?.trim()??null,b.lastName?.trim()??null,stamp,m.person_id);db.prepare('UPDATE masters SET specialization=COALESCE(?,specialization),photo_url=CASE WHEN ? THEN ? ELSE photo_url END,is_active=COALESCE(?,is_active),is_bookable=COALESCE(?,is_bookable),updated_at=? WHERE id=?').run(b.specialization?.trim()??null,b.photoUrl!==undefined?1:0,b.photoUrl??null,b.isActive===undefined?null:+b.isActive,b.isBookable===undefined?null:+b.isBookable,stamp,id);if(b.serviceIds){db.prepare('DELETE FROM master_services WHERE master_id=?').run(id);for(const sid of b.serviceIds)db.prepare('INSERT INTO master_services(master_id,service_id,created_at) VALUES(?,?,?)').run(id,sid,stamp)}db.exec('COMMIT');return json(res,200,{id})}catch(e){db.exec('ROLLBACK');throw e}}
 }
 if(/^\/api\/bookings\/[^/]+(?:\/(?:reschedule|cancel))?$/.test(path)||/^\/api\/admin\/(?:bookings|services|masters)\/[^/]+$/.test(path)||/^\/api\/admin\/schedule\/blocks\/[^/]+$/.test(path))throw new HttpError(400,'Некорректный идентификатор ресурса.');
 throw new HttpError(404,'Эндпоинт не найден.');
}
const webRoot=join(import.meta.dirname,'../../web');
const legacyRoot=join(import.meta.dirname,'../public');
const adminPages = new Map([
  ['/admin', 'admin/records.html'], ['/admin/', 'admin/records.html'],
  ['/admin/records', 'admin/records.html'], ['/admin/records.html', 'admin/records.html'],
  ['/admin/blocks', 'admin/blocks.html'], ['/admin/blocks.html', 'admin/blocks.html'],
  ['/admin/services', 'admin/services.html'], ['/admin/services.html', 'admin/services.html'],
  ['/admin/masters', 'admin/masters.html'], ['/admin/masters.html', 'admin/masters.html'],
]);
const server=createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost');
    if(url.pathname.startsWith('/api/')) return await route(req,res);
    const pathname=decodeURIComponent(url.pathname);
    if(pathname.split(/[/\\]/).some(part => /[. ]$/.test(part) || part.includes(':'))) throw new HttpError(404,'Страница не найдена.');
    const relative=normalize(pathname).replace(/^[/\\]+/,'');
    if(relative.includes('..')) throw new HttpError(404,'Страница не найдена.');
    const normalizedPath='/'+relative.replace(/\\/g,'/');
    const isAdmin=normalizedPath.toLowerCase()==='/admin' || normalizedPath.toLowerCase().startsWith('/admin/');
    if(isAdmin) {
      try { requireRole(readToken(req,true),'admin','Этот раздел только для администраторов'); }
      catch(error) {
        if(error instanceof HttpError && (error.status===401 || error.status===403)) {
          const denied=readFileSync(join(webRoot,error.status===403?'admin-denied.html':'admin-login-required.html'));
          res.writeHead(error.status,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}); return res.end(denied);
        }
        throw error;
      }
      const page=adminPages.get(normalizedPath.toLowerCase());
      if(!page) throw new HttpError(404,'Страница не найдена.');
      const data=readFileSync(join(webRoot,page));
      res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}); return res.end(data);
    }
    const file=pathname==='/' ? 'index.html' : relative;
    let data;
    try { data=readFileSync(join(pathname==='/'?legacyRoot:webRoot,file)); }
    catch { try { data=readFileSync(join(legacyRoot,file)); } catch { throw new HttpError(404,'Страница не найдена.'); } }
    const type=extname(file)==='.html'?'text/html; charset=utf-8':extname(file)==='.js'?'text/javascript; charset=utf-8':extname(file)==='.css'?'text/css; charset=utf-8':'application/octet-stream';
    res.writeHead(200,{'content-type':type,'cache-control':'no-store'}); res.end(data);
  } catch(e) {const mapped=safeError(e);json(res,mapped.status,{error:mapped.message,...mapped.data});if(mapped.status===500)console.error(e)}
});
server.listen(port,()=>console.log(`Booking API listening on http://localhost:${port}`));
setInterval(cleanHolds,30000).unref();
