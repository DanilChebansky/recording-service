import { cancelBooking, getBearerToken, getBooking } from './api.js';
import { bookingStatus, detailUrl, isUpcoming, masterName, visitDate, visitTime } from './client-booking.js';
import { formatDuration, formatMoney, renderServiceRows } from './booking-format.js';

const $ = (selector) => document.querySelector(selector);
const id = new URLSearchParams(location.search).get('id');
let booking = null;
let sending = false;

function unavailable(message, login = false) {
  booking = null;
  $('#cancel-content').hidden = true;
  $('#cancel-success').hidden = true;
  $('#cancel-load').hidden = true;
  $('#unavailable-text').textContent = message;
  $('#unavailable-link').href = login ? 'login.html' : 'client-account.html';
  $('#unavailable-link').textContent = login ? 'Войти' : 'В личный кабинет';
  $('#cancel-unavailable').hidden = false;
}

async function load() {
  if (!getBearerToken()) { unavailable('Требуется вход', true); return; }
  if (!/^\d+$/.test(id || '') || Number(id) < 1) { unavailable('В ссылке нет номера записи.'); return; }
  const detail = detailUrl(id);
  $('#back-detail').href = $('#leave-booking').href = detail;
  try {
    booking = (await getBooking(id)).booking;
    if (!booking || !isUpcoming(booking)) { unavailable('Эту запись уже нельзя отменить.'); return; }
    $('#cancel-title').textContent = `Запись · № ${booking.public_code || booking.id}`;
    $('#cancel-badge').className = `booking-badge ${booking.status}`;
    $('#cancel-badge').textContent = $('#cancel-status').textContent = bookingStatus(booking);
    renderServiceRows($('#cancel-services'), booking.services || []);
    $('#cancel-duration').textContent = formatDuration(booking.totalDurationMinutes);
    $('#cancel-price').textContent = formatMoney(booking.totalPriceMinor);
    $('#cancel-master').textContent = masterName(booking);
    $('#cancel-date').textContent = visitDate(booking.starts_at);
    $('#cancel-time').textContent = `${visitTime(booking.starts_at)}–${visitTime(booking.ends_at)}`;
    $('#cancel-warning').hidden = Date.parse(booking.starts_at) - Date.now() >= 24 * 60 * 60 * 1000;
    $('#cancel-load').hidden = true;
    $('#cancel-content').hidden = false;
  } catch (error) {
    unavailable(error.message, error.status === 401);
  }
}

$('#confirm-cancel').addEventListener('click', async () => {
  if (!booking || sending) return;
  sending = true;
  $('#confirm-cancel').disabled = true;
  $('#cancel-sending').hidden = false;
  $('#cancel-error').hidden = true;
  try {
    await cancelBooking(booking.id);
    booking = null;
    $('#cancel-content').hidden = true;
    $('#cancel-success').hidden = false;
  } catch (error) {
    if (error.status === 401) unavailable('Требуется вход', true);
    else {
      $('#cancel-error').textContent = error.message;
      $('#cancel-error').hidden = false;
    }
  } finally {
    sending = false;
    $('#confirm-cancel').disabled = false;
    $('#cancel-sending').hidden = true;
  }
});

window.addEventListener('client-auth-changed', (event) => {
  if (!event.detail?.authenticated) {
    $('#cancel-services').replaceChildren();
    for (const selector of ['#cancel-title', '#cancel-duration', '#cancel-price', '#cancel-master', '#cancel-date', '#cancel-time', '#cancel-status', '#cancel-badge']) $(selector).textContent = '';
    unavailable('Требуется вход', true);
  }
});

load();
