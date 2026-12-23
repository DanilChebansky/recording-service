import { adminBookings, adminClients, adminMasters, adminServices, adminSchedule, adminLocalTime, adminCreateBooking, adminMoveBooking, adminCancelBooking } from './api.js';
import { dateInZone, formatDuration, formatTime, shiftDate } from './booking-format.js';
import { bookingStatus } from './client-booking.js';

const $ = s => document.querySelector(s);
const date=$('#record-date'), master=$('#record-master'), list=$('#record-list'), message=$('#record-message');
const dialog=$('#record-dialog'), form=$('#record-form'), fields=$('#record-fields'), error=$('#record-error');
let bookings=[], masters=[], clients=[], services=[], timezone='UTC', mode='', selected=null, refreshTimer; 
const labels={pending:'Ожидает',confirmed:'Подтверждена',cancelled:'Отменена',completed:'Завершена'};
function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n}
function action(text,fn){const b=el('button',text);b.type='button';b.addEventListener('click',fn);return b}
function input(label,name,type,value,required=true){const wrap=el('label',undefined,'catalog-field');wrap.append(el('span',label));const n=el('input');n.name=name;n.type=type;n.value=value||'';n.required=required;wrap.append(n);fields.append(wrap);return n}
function select(label,name,items){const wrap=el('label',undefined,'catalog-field'),n=el('select');n.name=name;n.required=true;const empty=el('option','Выберите');empty.value='';n.append(empty);for(const [id,title] of items){const o=el('option',title);o.value=id;n.append(o)}wrap.append(el('span',label),n);fields.append(wrap);return n}
function active(b){return ['pending','confirmed'].includes(b.status)}
function canManage(b){return active(b)&&Date.parse(b.starts_at)>Date.now()}
function overlaps(b){return active(b)&&bookings.some(x=>x.id!==b.id&&active(x)&&x.master_id===b.master_id&&x.starts_at<b.ends_at&&x.ends_at>b.starts_at)}
function render(){clearTimeout(refreshTimer);const next=bookings.filter(canManage).reduce((min,b)=>Math.min(min,Date.parse(b.starts_at)),Infinity);if(Number.isFinite(next))refreshTimer=setTimeout(render,Math.min(Math.max(0,next-Date.now()+1),2147483647));list.replaceChildren();const visible=bookings.filter(b=>dateInZone(b.starts_at,timezone)===date.value&&(!master.value||String(b.master_id)===master.value)).sort((a,b)=>a.starts_at.localeCompare(b.starts_at));if(!visible.length)list.append(el('p','Записей на выбранный день нет.'));for(const b of visible){const card=el('article',undefined,'catalog-card');card.append(el('h3',`${formatTime(b.starts_at,timezone)}–${formatTime(b.ends_at,timezone)} · ${b.client.clientFirstName} ${b.client.clientLastName}`));card.append(el('p',`Мастер: ${b.master.firstName} ${b.master.lastName}`),el('p',`Услуги: ${b.services.map(x=>x.name).join(', ')}`),el('p',b.status==='cancelled'?bookingStatus(b):(labels[b.status]||b.status)));if(overlaps(b))card.append(el('p','На это время назначено несколько визитов.','catalog-inactive'));if(canManage(b)){const buttons=el('div',undefined,'catalog-actions');buttons.append(action('Перенести',()=>open('move',b)),action('Отменить запись',()=>open('cancel',b)));card.append(buttons)}list.append(card)}}
async function load(){try{const [schedule,b,m,c,s]=await Promise.all([adminSchedule(date.value),adminBookings(),adminMasters(),adminClients(),adminServices()]);timezone=schedule.timezone;bookings=b.bookings;masters=m.masters;clients=c.clients;services=s.services;const old=master.value;master.replaceChildren(new Option('Все мастера',''));for(const x of masters)master.append(new Option(`${x.firstName} ${x.lastName}`,x.id));master.value=old;$('#record-zone').textContent=`Время салона: ${timezone}`;render()}catch(e){message.textContent=e.message}}
async function init(){try{const schedule=await adminSchedule('2000-01-01');timezone=schedule.timezone;date.value=dateInZone(new Date().toISOString(),timezone);await load()}catch(e){message.textContent=e.message}}
function open(next, b = null) {
  mode = next;
  selected = b;
  fields.replaceChildren();
  error.textContent = '';
  $('#record-dialog-title').textContent = ({move: 'Перенести запись', cancel: 'Отменить запись', create: 'Создать запись'})[mode];
  if (mode === 'cancel') {
    input('Причина отмены', 'reason', 'text', '');
  } else {
    if (mode === 'create') {
      const masterSelect = select('Мастер', 'masterId', masters.filter(m => m.isActive && m.isBookable).map(m => [m.id, `${m.firstName} ${m.lastName}`]));
      select('Клиент', 'clientPersonId', clients.map(c => [c.id, `${c.firstName} ${c.lastName}`]));
      const box = el('fieldset');
      box.append(el('legend', 'Услуги'));
      const hint = el('p', 'Сначала выберите мастера.', 'record-service-hint');
      box.append(hint);
      const entries = services.filter(service => service.isActive).map(service => {
        const label = el('label', undefined, 'catalog-check');
        const check = el('input');
        check.type = 'checkbox';
        check.name = 'serviceIds';
        check.value = service.id;
        label.append(check, document.createTextNode(` ${service.name} · ${formatDuration(service.durationMinutes)}`));
        box.append(label);
        return {service, check, label};
      });
      const total = el('p', '', 'record-service-total');
      total.setAttribute('aria-live', 'polite');
      box.append(total);
      fields.append(box);
      function updateServices() {
        const chosen = masters.find(item => String(item.id) === masterSelect.value);
        let totalMinutes = 0;
        let availableCount = 0;
        for (const {service, check, label} of entries) {
          const available = !!chosen && chosen.serviceIds.includes(service.id);
          check.disabled = !available;
          if (!available) check.checked = false;
          else availableCount++;
          if (check.checked) totalMinutes += service.durationMinutes;
          label.classList.toggle('record-service-unavailable', !available);
        }
        hint.textContent = !chosen ? 'Сначала выберите мастера.' : availableCount ? 'Доступны услуги выбранного мастера.' : 'У выбранного мастера нет доступных услуг.';
        total.textContent = `Общая длительность: ${formatDuration(totalMinutes)}`;
      }
      masterSelect.addEventListener('change', updateServices);
      for (const {check} of entries) check.addEventListener('change', updateServices);
      updateServices();
    }
    input('Дата начала', 'startDate', 'date', date.value);
    input('Время начала', 'startTime', 'time', '');
  }
  dialog.showModal();
}
form.addEventListener('submit',async e=>{e.preventDefault();error.textContent='';if(!form.reportValidity())return;const submit=form.querySelector('[type=submit]');submit.disabled=true;const data=new FormData(form);try{if(mode==='cancel')await adminCancelBooking(selected.id,String(data.get('reason')).trim());else{const startsAt=(await adminLocalTime(data.get('startDate'),data.get('startTime'))).utc;if(mode==='move')await adminMoveBooking(selected.id,startsAt);if(mode==='create'){const serviceIds=data.getAll('serviceIds').map(Number);if(!serviceIds.length)throw new Error('Выберите хотя бы одну услугу.');const body={masterId:Number(data.get('masterId')),clientPersonId:Number(data.get('clientPersonId')),startsAt,serviceIds};try{await adminCreateBooking(body)}catch(err){if(err.status!==409||!err.data?.overlap||!window.confirm('Это время уже занято. Создать ещё одну запись?'))throw err;await adminCreateBooking({...body,intentionalOverlap:true})}}}dialog.close();message.textContent='Изменения сохранены.';await load()}catch(e){error.textContent=e.message}finally{submit.disabled=false}});
$('#record-close').addEventListener('click',()=>dialog.close());$('#record-create').addEventListener('click',()=>open('create'));date.addEventListener('change',load);master.addEventListener('change',render);$('#previous-day').addEventListener('click',()=>{date.value=shiftDate(date.value,-1);load()});$('#next-day').addEventListener('click',()=>{date.value=shiftDate(date.value,1);load()});init();
