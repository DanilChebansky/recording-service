import { clearBearerToken, login, setBearerToken } from './api.js';
import { bindPasswordToggles, bookingReturnLinks, clearFieldErrors, setBusy, setFieldError, showApiError } from './auth-common.js';

const form = document.querySelector('#login-form');
const email = document.querySelector('#email');
const password = document.querySelector('#password');
const submit = document.querySelector('#submit');
const status = document.querySelector('#form-status');
const fields = { email, password };
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

bindPasswordToggles();
const returnToBooking = bookingReturnLinks();

function validate() {
  let valid = true;
  const cleanEmail = email.value.trim();
  if (!cleanEmail) { setFieldError(email, 'Введите e-mail.'); valid = false; }
  else if (cleanEmail.length > 254 || !emailPattern.test(cleanEmail)) { setFieldError(email, 'Проверьте формат e-mail.'); valid = false; }
  else setFieldError(email, '');

  if (!password.value) { setFieldError(password, 'Введите пароль.'); valid = false; }
  else if (password.value.length < 12 || password.value.length > 200) { setFieldError(password, 'Пароль должен содержать от 12 до 200 символов.'); valid = false; }
  else setFieldError(password, '');
  return valid;
}

for (const input of Object.values(fields)) {
  input.addEventListener('input', () => {
    if (input.getAttribute('aria-invalid') === 'true') validate();
  });
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  status.hidden = true;
  clearFieldErrors(fields);
  if (!validate()) {
    form.querySelector('[aria-invalid="true"]')?.focus();
    return;
  }

  setBusy(submit, true, 'Войти');
  clearBearerToken();
  try {
    const result = await login({ email: email.value.trim(), password: password.value });
    if (typeof result.token !== 'string' || !result.token) throw new Error('Сервер не вернул токен авторизации. Попробуйте ещё раз.');
    if (!result.user?.roles?.includes('client')) throw new Error('Этот экран предназначен для входа в аккаунт клиента.');
    setBearerToken(result.token);
    window.location.assign(returnToBooking ? 'booking-review.html' : 'client-account.html');
  } catch (error) {
    showApiError(error, fields, status);
    setBusy(submit, false, 'Войти');
  }
});
