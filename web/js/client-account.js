import { clearBearerToken, getBearerToken, getBookings } from './api.js';
import { bookingStatus, cancelUrl, detailUrl, deviceTimezone, element, isUpcoming, masterName, rescheduleUrl, serviceNames, visitDate, visitTime } from './client-booking.js';
import { formatMoney } from './booking-format.js';

const $ = (selector) => document.querySelector(selector);
const status = $('#account-status');
const tabs = [$('#tab-active'), $('#tab-history')];
let bookings = [];

function showStatus(message, error = false) {
  status.textContent = message;
  status.classList.toggle('error', error);
  status.hidden = !message;
}

function selectTab(index, focus = false) {
  tabs.forEach((tab, i) => {
    tab.setAttribute('aria-selected', String(i === index));
    tab.tabIndex = i === index ? 0 : -1;
  });
  $('#active-panel').hidden = index !== 0;
  $('#history-panel').hidden = index !== 1;
  if (focus) tabs[index].focus();
}

tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => selectTab(index));
  tab.addEventListener('keydown', (event) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      selectTab(event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index, true);
    }
  });
});

function link(text, href, className = 'btn btn-secondary') {
  const node = element('a', className, text);
  node.href = href;
  return node;
}

function card(booking, nearest) {
  const node = element('article', `booking-card${nearest ? ' nearest-card' : ''}`);
  if (nearest) node.append(element('div', 'nearest-label', 'Ближайший визит'));
  const head = element('div', 'booking-card-head');
  const title = element('div');
  title.append(element('h3', '', serviceNames(booking)), element('p', '', `Мастер: ${masterName(booking)}`));
  head.append(title, element('span', `booking-badge ${booking.status}`, bookingStatus(booking)));
  node.append(head);
  const details = element('div', 'booking-facts');
  for (const [label, value] of [['Дата', visitDate(booking.starts_at)], ['Время', `${visitTime(booking.starts_at)}–${visitTime(booking.ends_at)}`], ['Стоимость', formatMoney(booking.totalPriceMinor)]]) {
    const item = element('div');
    item.append(element('span', 'detail-label', label), element('strong', '', value));
    details.append(item);
  }
  node.append(details);
  const actions = element('div', 'client-actions');
  actions.append(link('Подробнее', detailUrl(booking.id)));
  if (isUpcoming(booking)) {
    actions.append(link('Перенести', rescheduleUrl(booking.id)));
    actions.append(link('Отменить', cancelUrl(booking.id), 'btn btn-danger'));
  }
  node.append(actions);
  return node;
}

function render() {
  const active = bookings.filter(isUpcoming).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const history = bookings.filter((item) => !isUpcoming(item)).sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at));
  $('#new-booking').hidden = active.length === 0;
  $('#active-list').replaceChildren(...active.map((item, index) => card(item, index === 0)));
  $('#history-list').replaceChildren(...history.map((item) => card(item, false)));
  $('#active-empty').hidden = active.length > 0;
  $('#history-empty').hidden = history.length > 0;
  $('#timezone-note').textContent = `Время показано в часовом поясе устройства (${deviceTimezone}).`;
  $('#account-content').hidden = false;
}

async function load() {
  $('#new-booking').hidden = true;
  $('#retry-bookings').hidden = true;
  $('#account-login').hidden = true;
  $('#account-content').hidden = true;
  bookings = [];
  $('#active-list').replaceChildren();
  $('#history-list').replaceChildren();
  showStatus('Загружаем записи…');
  if (!getBearerToken()) {
    showStatus('Войдите в аккаунт, чтобы посмотреть свои записи.');
    $('#account-login').hidden = false;
    return;
  }
  try {
    bookings = (await getBookings()).bookings || [];
    render();
    showStatus('');
  } catch (error) {
    showStatus(error.status === 401 ? 'Требуется вход' : error.message, true);
    if (error.status === 401) { clearBearerToken(); $('#account-login').hidden = false; }
    else $('#retry-bookings').hidden = false;
  }
}

window.addEventListener('client-auth-changed', (event) => { if (!event.detail?.authenticated) load(); });
$('#retry-bookings').addEventListener('click', load);
if (new URLSearchParams(location.search).get('tab') === 'history') selectTab(1);
load();
