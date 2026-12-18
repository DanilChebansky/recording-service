import { apiRequest, clearBearerToken, getBearerToken } from './api.js';

const status = document.querySelector('#account-status');
const bookingsNode = document.querySelector('#bookings');

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function formatDate(value) {
  return new Date(value).toLocaleString('ru-RU', { dateStyle: 'long', timeStyle: 'short' });
}

function showStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle('error', isError);
}

window.addEventListener('client-auth-changed', (event) => {
  if (event.detail?.authenticated === false) {
    bookingsNode.replaceChildren();
    bookingsNode.setAttribute('aria-busy', 'false');
    showStatus('Войдите или создайте аккаунт, чтобы посмотреть свои записи.');
  }
});

async function loadBookings() {
  if (!getBearerToken()) {
    clearBearerToken();
    bookingsNode.replaceChildren();
    showStatus('Войдите или создайте аккаунт, чтобы посмотреть свои записи.');
    bookingsNode.setAttribute('aria-busy', 'false');
    return;
  }
  try {
    const result = await apiRequest('/bookings');
    bookingsNode.replaceChildren();
    if (!result.bookings?.length) {
      showStatus('Записей пока нет. Выберите услугу, чтобы записаться.');
    } else {
      showStatus('Ваши записи:');
      for (const booking of result.bookings) {
        const card = node('article', 'booking-card');
        card.append(node('h3', '', booking.public_code || `Запись №${booking.id}`));
        card.append(node('p', '', `${formatDate(booking.starts_at)} · ${booking.master?.firstName || ''} ${booking.master?.lastName || ''}`.trim()));
        card.append(node('p', '', (booking.services || []).map((service) => service.name).join(', ')));
        card.append(node('p', '', `Статус: ${booking.status}`));
        bookingsNode.append(card);
      }
    }
    bookingsNode.setAttribute('aria-busy', 'false');
  } catch (error) {
    if (error.status === 401) {
      clearBearerToken();
      bookingsNode.replaceChildren();
      showStatus('Сеанс завершён. Войдите или создайте аккаунт, чтобы посмотреть свои записи.');
    } else {
      showStatus(error.message, true);
    }
    bookingsNode.setAttribute('aria-busy', 'false');
  }
}

loadBookings();
