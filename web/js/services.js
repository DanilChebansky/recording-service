import { getServices } from './api.js';
import { getServiceIds, setServiceIds } from './store.js';

const list = document.querySelector('#service-list');
const errorBox = document.querySelector('#service-error');
const errorText = document.querySelector('#service-error-text');
const selectedList = document.querySelector('#selected-list');
const summaryEmpty = document.querySelector('#summary-empty');
const totals = document.querySelector('#totals');
const next = document.querySelector('#next');
const nextHelp = document.querySelector('#next-help');
const count = document.querySelector('#service-count');
const filterButtons = [...document.querySelectorAll('[data-filter]')];
const categoryLabels = { manicure: 'Маникюр', brows: 'Брови', other: 'Другое' };
let services = [];
let selectedIds = getServiceIds();
let activeFilter = 'all';

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function money(minor) {
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format(minor / 100);
}

function duration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours && rest) return `${hours} ч ${rest} мин`;
  if (hours) return `${hours} ч`;
  return `${rest} мин`;
}

function render() {
  list.replaceChildren();
  const shown = services.filter((service) => activeFilter === 'all' || service.category === activeFilter);
  count.textContent = `${services.length} ${services.length === 1 ? 'услуга' : 'услуг'}`;
  if (!shown.length) {
    list.append(node('p', 'empty-inline', 'В этой категории пока нет услуг.'));
  }
  for (const service of shown) {
    const chosen = selectedIds.includes(service.id);
    const card = node('article', `service-card${chosen ? ' is-selected' : ''}`);
    const info = node('div');
    info.append(node('div', 'service-category', categoryLabels[service.category] || service.category));
    info.append(node('h3', '', service.name));
    if (service.description) info.append(node('p', 'service-desc', service.description));
    const meta = node('div', 'service-meta');
    meta.append(node('span', 'duration', duration(service.durationMinutes)));
    meta.append(node('strong', 'price', money(service.priceMinor)));
    info.append(meta);
    const side = node('div', 'service-side');
    const button = node('button', 'add-btn', chosen ? 'Выбрано' : 'Добавить');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(chosen));
    button.addEventListener('click', () => toggle(service.id));
    side.append(button);
    card.append(info, side);
    list.append(card);
  }
  const selected = services.filter((service) => selectedIds.includes(service.id));
  const sumPrice = selected.reduce((total, service) => total + service.priceMinor, 0);
  const sumDuration = selected.reduce((total, service) => total + service.durationMinutes, 0);
  summaryEmpty.hidden = selected.length > 0;
  selectedList.hidden = selected.length === 0;
  totals.hidden = selected.length === 0;
  selectedList.replaceChildren();
  for (const service of selected) {
    const row = node('div', 'selected-row');
    const info = node('div');
    info.append(node('div', 'selected-name', service.name));
    info.append(node('div', 'selected-details', `${duration(service.durationMinutes)} · ${money(service.priceMinor)}`));
    const remove = node('button', 'remove-btn', 'Убрать');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Убрать услугу «${service.name}»`);
    remove.addEventListener('click', () => toggle(service.id));
    row.append(info, remove);
    selectedList.append(row);
  }
  document.querySelector('#total-duration').textContent = duration(sumDuration);
  document.querySelector('#total-price').textContent = money(sumPrice);
  next.disabled = selected.length === 0;
  nextHelp.textContent = selected.length ? 'Далее выберите мастера.' : 'Выберите хотя бы одну услугу.';
}

function toggle(id) {
  selectedIds = selectedIds.includes(id) ? selectedIds.filter((value) => value !== id) : [...selectedIds, id];
  setServiceIds(selectedIds);
  render();
}

filterButtons.forEach((button) => button.addEventListener('click', () => {
  activeFilter = button.dataset.filter;
  filterButtons.forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
  render();
}));

document.querySelector('#retry-services').addEventListener('click', load);
next.addEventListener('click', () => {
  if (!selectedIds.length) return;
  const query = encodeURIComponent(selectedIds.join(','));
  window.location.href = `master-selection.html?services=${query}`;
});

async function load() {
  errorBox.hidden = true;
  list.setAttribute('aria-busy', 'true');
  try {
    const result = await getServices();
    services = result.services || [];
    const valid = new Set(services.map((service) => service.id));
    selectedIds = selectedIds.filter((id) => valid.has(id));
    setServiceIds(selectedIds);
    render();
    if (!services.length) {
      list.replaceChildren(node('p', 'empty-inline', 'Пока нет доступных услуг.'));
    }
  } catch (error) {
    list.replaceChildren();
    errorText.textContent = error.message || 'Не удалось загрузить услуги.';
    errorBox.hidden = false;
  } finally {
    list.setAttribute('aria-busy', 'false');
  }
}

load();
