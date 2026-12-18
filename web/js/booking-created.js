import { getAvailability, getBearerToken, getBooking } from './api.js';
import { dateInZone, formatDate, formatDuration, formatMoney, formatTime, renderServiceRows } from './booking-format.js';
import { getBookingResult } from './store.js';

const $ = (selector) => document.querySelector(selector);
const id = Number(new URLSearchParams(window.location.search).get('id'));

async function showResult() {
  try {
    const token = getBearerToken();
    if (!token) throw new Error('Требуется вход');
    if (!Number.isSafeInteger(id) || id < 1) throw new Error('В ссылке нет номера созданной записи. Проверьте личный кабинет.');
    const saved = getBookingResult();
    let booking = (await getBooking(id)).booking;
    let timezone = saved?.booking?.id === id ? saved.timezone : null;
    if (!timezone) {
      if (!booking) throw new Error('Сервер не вернул данные записи.');
      try {
        const availability = await getAvailability(booking.master_id, booking.starts_at.slice(0, 10), booking.services.map((service) => service.serviceId));
        timezone = availability.timezone;
      } catch {
        timezone = 'UTC';
      }
    }
    if (getBearerToken() !== token) throw new Error('Требуется вход');
    timezone ||= 'Asia/Yekaterinburg';
    renderServiceRows($('#result-services'), booking.services || []);
    $('#result-duration').textContent = formatDuration(booking.totalDurationMinutes);
    $('#result-price').textContent = formatMoney(booking.totalPriceMinor);
    $('#result-master').textContent = [booking.master?.firstName, booking.master?.lastName].filter(Boolean).join(' ');
    const end = booking.ends_at ? `–${formatTime(booking.ends_at, timezone)}` : '';
    $('#result-date').textContent = `${formatDate(dateInZone(booking.starts_at, timezone))} · ${formatTime(booking.starts_at, timezone)}${end} (${timezone})`;
    $('#result-code').textContent = booking.public_code || String(booking.id);
    $('#result-loading').hidden = true;
    $('#result-content').hidden = false;
  } catch (error) {
    $('#result-loading').hidden = true;
    $('#result-error-text').textContent = error.message || 'Не удалось загрузить данные записи.';
    $('#result-error').hidden = false;
  }
}

window.addEventListener('client-auth-changed', (event) => {
  if (event.detail?.authenticated) return;
  $('#result-content').hidden = true;
  for (const selector of ['#result-services', '#result-duration', '#result-price', '#result-master', '#result-date', '#result-code']) $(selector).replaceChildren();
  $('#result-loading').hidden = true;
  $('#result-error-text').textContent = 'Требуется вход';
  $('#result-error').hidden = false;
});

showResult();
