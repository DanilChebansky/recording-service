import { clearBearerToken, register, setBearerToken } from './api.js';
import { bindPasswordToggles, bindYandexLogin, bookingReturnLinks, clearFieldErrors, setBusy, setFieldError, showApiError } from './auth-common.js';

const form = document.querySelector('#registration-form');
const returnToBooking = bookingReturnLinks();
bindYandexLogin(returnToBooking);
const fields = {
  firstName: document.querySelector('#firstName'),
  lastName: document.querySelector('#lastName'),
  phone: document.querySelector('#phone'),
  email: document.querySelector('#email'),
  password: document.querySelector('#password'),
  repeat: document.querySelector('#password-repeat'),
};
const submit = document.querySelector('#submit');
const status = document.querySelector('#form-status');
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

bindPasswordToggles();

function validate() {
  let valid = true;
  for (const key of ['firstName', 'lastName']) {
    const input = fields[key];
    const value = input.value.trim();
    if (!value) { setFieldError(input, 'Заполните это поле.'); valid = false; }
    else if (value.length > 100) { setFieldError(input, 'Не более 100 символов.'); valid = false; }
    else setFieldError(input, '');
  }

  if (fields.phone.value.length > 32) { setFieldError(fields.phone, 'Не более 32 символов.'); valid = false; }
  else setFieldError(fields.phone, '');

  const email = fields.email.value.trim();
  if (!email) { setFieldError(fields.email, 'Введите e-mail.'); valid = false; }
  else if (email.length > 254 || !emailPattern.test(email)) { setFieldError(fields.email, 'Проверьте формат e-mail.'); valid = false; }
  else setFieldError(fields.email, '');

  if (!fields.password.value) { setFieldError(fields.password, 'Введите пароль.'); valid = false; }
  else if (fields.password.value.length < 12 || fields.password.value.length > 200) { setFieldError(fields.password, 'Пароль должен содержать от 12 до 200 символов.'); valid = false; }
  else setFieldError(fields.password, '');

  if (!fields.repeat.value) { setFieldError(fields.repeat, 'Повторите пароль.'); valid = false; }
  else if (fields.repeat.value !== fields.password.value) { setFieldError(fields.repeat, 'Пароли не совпадают.'); valid = false; }
  else setFieldError(fields.repeat, '');
  return valid;
}

for (const input of Object.values(fields)) {
  input.addEventListener('input', () => {
    if (input.getAttribute('aria-invalid') === 'true') validate();
  });
}

document.querySelector('#policy-toggle').addEventListener('click', (event) => {
  const details = document.querySelector('#policy-placeholder');
  details.hidden = !details.hidden;
  event.currentTarget.setAttribute('aria-expanded', String(!details.hidden));
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  status.hidden = true;
  clearFieldErrors(fields);
  if (!validate()) {
    form.querySelector('[aria-invalid="true"]')?.focus();
    return;
  }

  setBusy(submit, true, 'Создать аккаунт');
  clearBearerToken();
  const body = {
    firstName: fields.firstName.value.trim(),
    lastName: fields.lastName.value.trim(),
    email: fields.email.value.trim(),
    password: fields.password.value,
    phone: fields.phone.value.trim() || null,
  };
  try {
    const result = await register(body);
    if (typeof result.token !== 'string' || !result.token) throw new Error('Сервер не вернул токен авторизации. Попробуйте ещё раз.');
    setBearerToken(result.token);
    window.location.assign(returnToBooking ? 'booking-review.html' : 'client-account.html');
  } catch (error) {
    showApiError(error, fields, status);
    setBusy(submit, false, 'Создать аккаунт');
  } finally {
    fields.password.value = '';
    fields.repeat.value = '';
  }
});
