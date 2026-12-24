import { adminMasters, adminSchedule, adminLocalTime, adminBlockTime, adminDeleteBlock } from './api.js';
import { dateInZone, shiftDate } from './booking-format.js';

const $ = selector => document.querySelector(selector);
const date = $('#blocks-date'), list = $('#blocks-list'), message = $('#blocks-message');
const editor = $('#blocks-editor'), form = $('#blocks-form'), error = $('#blocks-error');
const confirmDialog = $('#blocks-confirm'), deleteError = $('#blocks-delete-error');
const masterSelect = $('#blocks-master');
let masters = [], timezone = 'UTC', requestNumber = 0, selectedId = null, selectedEnd = null, deleteTrigger = null, endTimer = null;
const reasons = {break: 'Перерыв', time_off: 'Выходной или отпуск', other: 'Другое'};

function node(tag, text, className) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}
function dateTime(iso) {
  return new Intl.DateTimeFormat('ru-RU', {timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(new Date(iso));
}
function render(blocks) {
  clearTimeout(endTimer);
  const nextEnd = blocks.reduce((nearest, block) => {
    const end = Date.parse(block.endsAt);
    return end > Date.now() ? Math.min(nearest, end) : nearest;
  }, Infinity);
  if (Number.isFinite(nextEnd)) endTimer = setTimeout(() => render(blocks), Math.min(Math.max(0, nextEnd - Date.now() + 1), 2147483647));
  list.replaceChildren();
  if (!blocks.length) { list.append(node('p', 'На выбранный день блокировок нет.')); return; }
  blocks.sort((a,b) => a.startsAt.localeCompare(b.startsAt) || a.id-b.id);
  for (const block of blocks) {
    const card = node('article', undefined, 'catalog-card');
    const master = masters.find(item => item.id === block.masterId);
    card.append(node('h3', master ? `${master.firstName} ${master.lastName}` : 'Мастер недоступен'));
    card.append(node('p', `Причина: ${reasons[block.kind] || block.kind}`));
    card.append(node('p', `Начало: ${dateTime(block.startsAt)}`));
    card.append(node('p', `Окончание: ${dateTime(block.endsAt)}`));
    card.append(node('p', `Комментарий: ${block.note || '—'}`));
    if (Date.parse(block.endsAt) > Date.now()) {
      const actions = node('div', undefined, 'catalog-actions');
      const button = node('button', 'Удалить'); button.type = 'button';
      button.addEventListener('click', () => { selectedId = block.id; selectedEnd = block.endsAt; deleteTrigger = button; deleteError.textContent = ''; confirmDialog.showModal(); });
      actions.append(button); card.append(actions);
    }
    list.append(card);
  }
}
async function load() {
  clearTimeout(endTimer);
  if (!date.value) { ++requestNumber; list.replaceChildren(); message.textContent = 'Выберите дату.'; return false; }
  const current = ++requestNumber;
  message.textContent = 'Загружаем блокировки…';
  list.replaceChildren();
  try {
    const response = await adminMasters();
    const newMasters = response.masters || [];
    const schedules = await Promise.all(newMasters.map(master => adminSchedule(date.value, master.id)));
    if (current !== requestNumber) return false;
    masters = newMasters;
    if (schedules.length) timezone = schedules[0].timezone;
    const blocks = schedules.flatMap(result => result.schedule.flatMap(item => item.blocks.map(block => ({...block, masterId: item.masterId}))));
    $('#blocks-zone').textContent = `Время салона: ${timezone}`;
    message.textContent = '';
    render(blocks);
    return true;
  } catch (e) {
    if (current === requestNumber) message.textContent = e.message;
    return false;
  }
}
async function init() {
  try {
    const result = await adminSchedule('2000-01-01');
    timezone = result.timezone;
    date.value = dateInZone(new Date().toISOString(), timezone);
    await load();
  } catch (e) { message.textContent = e.message; }
}
$('#blocks-create').addEventListener('click', () => {
  form.reset(); error.textContent = '';
  masterSelect.replaceChildren(new Option('Выберите мастера', ''));
  for (const master of masters) masterSelect.add(new Option(`${master.firstName} ${master.lastName}${master.isActive ? '' : ' (отключён)'}`, master.id));
  form.elements.startDate.value = date.value; form.elements.endDate.value = date.value;
  editor.showModal();
});
$('#blocks-cancel').addEventListener('click', () => editor.close());
form.addEventListener('submit', async event => {
  event.preventDefault(); error.textContent = '';
  if (!form.reportValidity()) return;
  const data = new FormData(form), submit = form.querySelector('[type=submit]');
  submit.disabled = true;
  try {
    const [start, end] = await Promise.all([
      adminLocalTime(data.get('startDate'), data.get('startTime')),
      adminLocalTime(data.get('endDate'), data.get('endTime')),
    ]);
    if (Date.parse(end.utc) <= Date.parse(start.utc)) throw new Error('Время окончания должно быть позже начала.');
    if (Date.parse(start.utc) <= Date.now()) throw new Error('Начало блокировки должно быть в будущем.');
    await adminBlockTime({masterId: Number(data.get('masterId')), startsAt: start.utc, endsAt: end.utc, kind: data.get('kind'), note: data.get('note').trim() || null});
    editor.close(); if (await load()) message.textContent = 'Блокировка создана.';
  } catch (e) { error.textContent = e.message; }
  finally { submit.disabled = false; }
});
$('#blocks-keep').addEventListener('click', () => confirmDialog.close());
$('#blocks-delete').addEventListener('click', async event => {
  event.currentTarget.disabled = true; deleteError.textContent = '';
  try {
    if (Date.parse(selectedEnd) <= Date.now()) throw new Error('Время блокировки уже закончилось, удалить её нельзя.');
    await adminDeleteBlock(selectedId); confirmDialog.close(); if (await load()) message.textContent = 'Блокировка удалена.';
  } catch (e) { deleteError.textContent = e.message; }
  finally { event.currentTarget.disabled = false; }
});
confirmDialog.addEventListener('close', () => { if (deleteTrigger?.isConnected) deleteTrigger.focus(); });
date.addEventListener('change', load);
$('#blocks-prev').addEventListener('click', () => { if (date.value) { date.value = shiftDate(date.value, -1); load(); } });
$('#blocks-next').addEventListener('click', () => { if (date.value) { date.value = shiftDate(date.value, 1); load(); } });
init();
