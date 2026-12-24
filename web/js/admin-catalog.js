import { adminServices, adminMasters, saveAdminService, saveAdminMaster, deleteAdminService, deleteAdminMaster } from './api.js';

const root = document.querySelector('#catalog');
const kind = root.dataset.kind;
const list = document.querySelector('#catalog-list');
const message = document.querySelector('#catalog-message');
const dialog = document.querySelector('#editor');
const form = document.querySelector('#editor-form');
const fields = document.querySelector('#editor-fields');
const error = document.querySelector('#editor-error');
const disabledPrefix = kind === 'services' ? 'service' : 'master';
const disabledDialog = document.querySelector(`#${disabledPrefix}-disabled-dialog`);
if (disabledDialog) {
  disabledDialog.addEventListener('cancel', (event) => event.preventDefault());
  document.querySelector(`#${disabledPrefix}-disabled-ok`).addEventListener('click', () => disabledDialog.close());
}
let services = [], masters = [], current = null;

function el(tag, text, cls) { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; }
function field(label, name, value, type = 'text') {
  const wrap = el('label', undefined, 'catalog-field'); wrap.append(el('span', label));
  const input = el('input'); input.name = name; input.type = type; input.value = value ?? ''; input.required = true;
  if (type === 'number') { input.min = '1'; input.step = '1'; }
  wrap.append(input); fields.append(wrap); return input;
}
function button(text, fn) { const b = el('button', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
async function refresh() {
  try { const [s, m] = await Promise.all([adminServices(), adminMasters()]); services = s.services; masters = m.masters; render(); }
  catch (e) { message.textContent = e.message; }
}
function render() {
  list.replaceChildren();
  const items = kind === 'services' ? services : masters;
  if (!items.length) list.append(el('p', 'Список пока пуст.'));
  for (const item of items) {
    const card = el('article', undefined, 'catalog-card');
    const active = Boolean(item.isActive) && (kind === 'services' || Boolean(item.isBookable));
    card.append(el('h3', kind === 'services' ? item.name : `${item.firstName} ${item.lastName}`));
    card.append(el('p', kind === 'services' ? (active ? 'Активна' : 'Отключена') : (active ? 'Активен' : 'Отключён'), active ? 'catalog-active' : 'catalog-inactive'));
    if (kind === 'services') card.append(el('p', `${item.durationMinutes} мин · ${(item.priceMinor / 100).toLocaleString('ru-RU')} ₽`));
    else { card.append(el('p', item.specialization)); card.append(el('p', 'Услуги: ' + (item.serviceIds.map(id => services.find(s => s.id === id)?.name).filter(Boolean).join(', ') || 'не назначены'))); }
    const actions = el('div', undefined, 'catalog-actions');
    actions.append(button('Редактировать', () => open(item)));
    actions.append(button(active ? 'Отключить' : 'Включить', () => toggle(item, active)));
    actions.append(button('Удалить', () => remove(item)));
    card.append(actions); list.append(card);
  }
}
function open(item = null) {
  current = item; fields.replaceChildren(); error.textContent = '';
  document.querySelector('#editor-title').textContent = `${item ? 'Редактировать' : 'Добавить'} ${kind === 'services' ? 'услугу' : 'мастера'}`;
  if (kind === 'services') {
    field('Название', 'name', item?.name);
    const label = el('label', undefined, 'catalog-field'); label.append(el('span', 'Категория')); const select = el('select'); select.name = 'category';
    for (const [v, text] of [['manicure','Маникюр'],['brows','Брови'],['other','Другое']]) { const o=el('option',text); o.value=v; select.append(o); } select.value=item?.category || 'manicure'; label.append(select); fields.append(label);
    field('Длительность, минут', 'durationMinutes', item?.durationMinutes, 'number'); field('Цена, копеек', 'priceMinor', item?.priceMinor, 'number');
    const d = field('Описание', 'description', item?.description); d.required = false;
  } else {
    field('Имя', 'firstName', item?.firstName); field('Фамилия', 'lastName', item?.lastName); field('Специализация', 'specialization', item?.specialization);
    const group=el('fieldset'); group.append(el('legend','Услуги мастера'));
    for (const service of services) { const label=el('label',undefined,'catalog-check'); const input=el('input'); input.type='checkbox'; input.name='serviceIds'; input.value=service.id; input.checked=item?.serviceIds.includes(service.id) || false; label.append(input,document.createTextNode(`${service.name}${service.isActive ? '' : ' (отключена)'}`)); group.append(label); } fields.append(group);
  }
  dialog.showModal();
}
async function toggle(item, active) {
  try {
    if (kind === 'services') await saveAdminService(item.id, {isActive:!active});
    else await saveAdminMaster(item.id, {isActive:!active, isBookable:!active});
    message.textContent = 'Состояние изменено.'; await refresh();
  } catch (e) { message.textContent = e.message; }
}
async function remove(item) {
  if (!window.confirm('Удалить выбранную строку?')) return;
  try {
    const result = await (kind === 'services' ? deleteAdminService(item.id) : deleteAdminMaster(item.id));
    if (result.deleted === false && disabledDialog) {
      message.textContent = '';
      document.querySelector(`#${disabledPrefix}-disabled-message`).textContent = result.message;
      disabledDialog.showModal();
    } else {
      message.textContent = result.message;
    }
    await refresh();
  }
  catch (e) { message.textContent = e.message; }
}
form.addEventListener('submit', async e => {
  e.preventDefault(); error.textContent = '';
  if (!form.reportValidity()) return;
  const data = new FormData(form);
  try {
    if (kind === 'services') await saveAdminService(current?.id, {name:data.get('name').trim(), category:data.get('category'), durationMinutes:Number(data.get('durationMinutes')), priceMinor:Number(data.get('priceMinor')), description:data.get('description').trim(), ...(current ? {isActive:Boolean(current.isActive)} : {})});
    else await saveAdminMaster(current?.id, {firstName:data.get('firstName').trim(), lastName:data.get('lastName').trim(), specialization:data.get('specialization').trim(), serviceIds:data.getAll('serviceIds').map(Number)});
    dialog.close(); message.textContent = 'Изменения сохранены.'; await refresh();
  } catch (e) { error.textContent = e.message; }
});
document.querySelector('#add-item').addEventListener('click', () => open());
document.querySelector('#editor-cancel').addEventListener('click', () => dialog.close());
refresh();
