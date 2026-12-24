import { clearBearerToken, loginYandex, setBearerToken } from './api.js';

export function bindPasswordToggles() {
  document.querySelectorAll('[data-toggle-password]').forEach((button) => {
    button.addEventListener('click', () => {
      const input = document.getElementById(button.dataset.togglePassword);
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      button.textContent = show ? 'Скрыть' : 'Показать';
      button.setAttribute('aria-label', `${show ? 'Скрыть' : 'Показать'} пароль`);
      button.setAttribute('aria-pressed', String(show));
    });
  });
}

export function setFieldError(input, message) {
  const error = document.getElementById(input.dataset.errorTarget || `${input.id}-error`);
  input.classList.toggle('invalid', Boolean(message));
  input.setAttribute('aria-invalid', String(Boolean(message)));
  if (error) error.textContent = message || '';
}

export function clearFieldErrors(fields) {
  for (const input of Object.values(fields)) setFieldError(input, '');
}

export function showApiError(error, fields, statusNode) {
  clearFieldErrors(fields);
  const data = error?.data || {};
  const fieldErrors = data.fieldErrors || data.errors || data.fields || {};
  if (Array.isArray(fieldErrors)) {
    for (const item of fieldErrors) {
      const input = fields[item?.field];
      if (input && item.message) setFieldError(input, item.message);
    }
  } else {
    for (const [name, message] of Object.entries(fieldErrors)) {
      const input = fields[name];
      if (input && typeof message === 'string') setFieldError(input, message);
    }
  }
  if (typeof data.field === 'string' && fields[data.field] && typeof data.fieldMessage === 'string') {
    setFieldError(fields[data.field], data.fieldMessage);
  }
  statusNode.textContent = error.message || 'Не удалось выполнить запрос. Попробуйте ещё раз.';
  statusNode.hidden = false;
  const firstInvalid = Object.values(fields).find((input) => input.getAttribute('aria-invalid') === 'true');
  if (firstInvalid) firstInvalid.focus();
}

export function showLocalError(statusNode, message) {
  statusNode.textContent = message;
  statusNode.hidden = false;
}

export function setBusy(button, busy, label) {
  button.disabled = busy;
  button.textContent = busy ? 'Отправляем…' : label;
}
export function bookingReturnLinks() {
  if (new URLSearchParams(window.location.search).get('returnTo') !== 'booking-review.html') return false;
  const otherPage = document.querySelector('.below a');
  if (otherPage) otherPage.href = `${otherPage.getAttribute('href')}?returnTo=booking-review.html`;
  return true;
}


export function bindYandexLogin(returnToBooking) {
  const button = document.querySelector('#yandex-login');
  const status = document.querySelector('#form-status');
  button.addEventListener('click', async () => {
    status.hidden = true;
    setBusy(button, true, 'Войти через Яндекс');
    try {
      const result = await loginYandex();
      clearBearerToken();
      setBearerToken(result.token);
      if (result.user?.roles?.includes('admin')) window.location.assign('/admin');
      else if (result.user?.roles?.includes('client')) window.location.assign(returnToBooking ? 'booking-review.html' : 'client-account.html');
      else throw new Error('Для этой учётной записи нет доступного раздела.');
    } catch (error) {
      status.textContent = error.message || 'Не удалось войти. Попробуйте ещё раз.';
      status.hidden = false;
      setBusy(button, false, 'Войти через Яндекс');
    }
  });
}
