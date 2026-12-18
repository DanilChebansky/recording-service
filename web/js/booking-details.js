import { getBearerToken, getBooking } from './api.js';
import { bookingStatus, cancelUrl, deviceTimezone, isUpcoming, masterName, rescheduleUrl, visitDate, visitTime } from './client-booking.js';
import { formatDuration, formatMoney, renderServiceRows } from './booking-format.js';

const $ = (selector) => document.querySelector(selector);
const id = new URLSearchParams(location.search).get('id');
let booking = null;

function render() {
  $('#detail-code').textContent = booking.public_code || `Запись №${booking.id}`;
  const badge = $('#detail-badge');
  badge.className = `booking-badge ${booking.status}`;
  badge.textContent = bookingStatus(booking);
  renderServiceRows($('#detail-services'), booking.services || []);
  $('#detail-duration').textContent = formatDuration(booking.totalDurationMinutes);
  $('#detail-price').textContent = formatMoney(booking.totalPriceMinor);
  $('#detail-master').textContent = masterName(booking);
  $('#detail-date').textContent = visitDate(booking.starts_at);
  $('#detail-time').textContent = `${visitTime(booking.starts_at)}–${visitTime(booking.ends_at)}`;
  $('#detail-zone').textContent = `Время показано в часовом поясе устройства (${deviceTimezone}).`;
  $('#detail-note').textContent = booking.client_note ? `Примечание · ${booking.client_note}` : '';
  $('#detail-note').hidden = !booking.client_note;
  $('#detail-actions').hidden = !isUpcoming(booking);
  $('#detail-reschedule').href = rescheduleUrl(booking.id);
  $('#detail-cancel').href = cancelUrl(booking.id);
  $('#detail-content').hidden = false;
}

async function load() {
  if (!getBearerToken()) { requireLogin(); return; }
  $('#detail-retry').hidden = true;
  $('#detail-status').textContent = 'Загружаем запись…';
  $('#detail-status').classList.remove('error');
  try {
    if (!/^\d+$/.test(id || '') || Number(id) < 1) throw new Error('В ссылке нет номера записи.');
    booking = (await getBooking(id)).booking;
    render();
    $('#detail-status').textContent = '';
  } catch (error) {
    if (error.status === 401) { requireLogin(); return; }
    $('#detail-status').textContent = error.message;
    $('#detail-status').classList.add('error');
    $('#detail-retry').hidden = false;
    $('#detail-content').hidden = true;
  }
}

function requireLogin() {
  booking = null;
  $('#detail-content').hidden = true;
  for (const selector of ['#detail-code', '#detail-badge', '#detail-services', '#detail-duration', '#detail-price', '#detail-master', '#detail-date', '#detail-time', '#detail-zone', '#detail-note']) $(selector).replaceChildren();
  $('#detail-status').textContent = 'Требуется вход';
  $('#detail-status').classList.remove('error');
  $('#detail-retry').hidden = true;
  $('#detail-login').hidden = false;
}

window.addEventListener('client-auth-changed', (event) => { if (!event.detail?.authenticated) requireLogin(); });

$('#detail-retry').addEventListener('click', load);
load();
