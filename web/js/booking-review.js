import {
  clearBearerToken, createBooking, createHold, getAvailability, getBearerToken,
  getCurrentClient, getMasters, getServices, releaseHold, updateCurrentClient,
} from './api.js';
import { clearFieldErrors, setFieldError, showApiError } from './auth-common.js';
import { dateInZone, formatDate, formatDuration, formatMoney, formatTime, renderServiceRows, shiftDate } from './booking-format.js';
import {
  clearBookingSelection, getBookingDate, getBookingTime, getMasterId, getServiceIds,
  getStoredHold, setBookingDate, setBookingResult, setBookingTime, setMasterId, setServiceIds, setStoredHold,
} from './store.js';

const $ = (selector) => document.querySelector(selector);
const serviceIds = getServiceIds();
const masterId = getMasterId();
let date = getBookingDate();
let startsAt = getBookingTime();
let timezone = 'Asia/Yekaterinburg';
let services = [];
let master = null;
let hold = null;
let submitting = false;
let uncertain = false;
let statusVersion = 0;
let profileOriginal = null;
let savingProfile = false;
const form = $('#review-form');
const confirmButton = $('#confirm');
const status = $('#review-status');
const holdPanel = $('#hold-panel');
const holdClock = $('#hold-clock');
const retryHold = $('#retry-hold');
const profileSave = $('#save-profile');
const profileStatus = $('#profile-status');
const profileFields = { firstName: $('#client-first'), lastName: $('#client-last'), email: $('#client-email'), phone: $('#client-phone') };

function profileValues() {
  return Object.fromEntries(Object.entries(profileFields).map(([key, field]) => [key, field.value.trim()]));
}

function profileDirty() {
  return profileOriginal !== null && JSON.stringify(profileValues()) !== profileOriginal;
}

function updateConfirm() {
  confirmButton.disabled = !hold || uncertain || submitting || savingProfile || profileDirty();
}

function setProfile(client) {
  for (const [key, field] of Object.entries(profileFields)) field.value = client[key] || '';
  profileOriginal = JSON.stringify(profileValues());
  $('#profile-actions').hidden = false;
  profileSave.disabled = true;
  updateConfirm();
}

function validateProfile() {
  clearFieldErrors(profileFields);
  const values = profileValues();
  let valid = true;
  for (const key of ['firstName', 'lastName']) {
    if (!values[key] || values[key].length > 100) { setFieldError(profileFields[key], 'Введите имя или фамилию.'); valid = false; }
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email) || values.email.length > 254) {
    setFieldError(profileFields.email, 'Проверьте e-mail.'); valid = false;
  }
  if (values.phone.length > 32) { setFieldError(profileFields.phone, 'Проверьте телефон.'); valid = false; }
  return valid;
}

for (const field of Object.values(profileFields)) field.addEventListener('input', () => {
  setFieldError(field, '');
  profileStatus.hidden = true;
  profileSave.disabled = !profileDirty() || savingProfile;
  updateConfirm();
});

profileSave.addEventListener('click', async () => {
  if (!profileDirty() || savingProfile) return;
  if (!validateProfile()) {
    Object.values(profileFields).find((field) => field.getAttribute('aria-invalid') === 'true')?.focus();
    return;
  }
  savingProfile = true;
  profileSave.disabled = true;
  profileStatus.hidden = true;
  profileStatus.classList.remove('is-error');
  for (const field of Object.values(profileFields)) field.disabled = true;
  updateConfirm();
  try {
    const values = profileValues();
    const result = await updateCurrentClient({ ...values, phone: values.phone || null });
    setProfile(result.user);
    profileStatus.textContent = 'Данные профиля сохранены.';
    profileStatus.hidden = false;
  } catch (error) {
    profileStatus.classList.add('is-error');
    showApiError(error, profileFields, profileStatus);
  } finally {
    savingProfile = false;
    for (const field of Object.values(profileFields)) field.disabled = false;
    profileSave.disabled = !profileDirty();
    updateConfirm();
  }
});

function saveDraft() {
  setServiceIds(serviceIds);
  setMasterId(masterId);
  setBookingDate(date);
  setBookingTime(startsAt);
}

function route(name, includeTime = false) {
  const query = new URLSearchParams({ services: serviceIds.join(',') });
  if (name !== 'services.html') query.set('master', String(masterId));
  if (includeTime) { query.set('date', date); query.set('time', startsAt); }
  return `${name}?${query}`;
}

function updateLinks() {
  for (const id of ['#edit-step-services', '#edit-services']) $(id).href = route('services.html');
  for (const id of ['#edit-step-master', '#edit-master']) $(id).href = route('master-selection.html');
  for (const id of ['#back-time', '#edit-step-time', '#edit-time']) $(id).href = route('date-time.html', true);
}

function renderVisit() {
  $('#review-master').textContent = [master.firstName, master.lastName].filter(Boolean).join(' ');
  $('#review-specialty').textContent = master.specialization || '';
  $('#review-date').textContent = formatDate(date);
  $('#review-time').textContent = formatTime(startsAt, timezone);
  renderServiceRows($('#review-services'), services);
  $('#review-duration').textContent = formatDuration(services.reduce((sum, item) => sum + item.durationMinutes, 0));
  $('#review-price').textContent = formatMoney(services.reduce((sum, item) => sum + item.priceMinor, 0));
  updateLinks();
}

function clearStatus() {
  statusVersion += 1;
  status.hidden = true;
  $('#status-actions').replaceChildren();
}

function showStatus(title, message) {
  clearStatus();
  $('#status-title').textContent = title;
  $('#status-message').textContent = message;
  status.hidden = false;
  return statusVersion;
}

function actionLink(label, href, release = false) {
  const link = document.createElement('a');
  link.className = 'btn btn-secondary';
  link.textContent = label;
  link.href = href;
  if (release) link.dataset.release = '';
  return link;
}

async function releaseCurrent(keepalive = false) {
  const current = hold || getStoredHold();
  hold = null;
  confirmButton.disabled = true;
  if (!current?.holdToken) return;
  try {
    await releaseHold(current.holdToken, keepalive);
    if (getStoredHold()?.holdToken === current.holdToken) setStoredHold(null);
  } catch (error) {
    if ([401, 403, 404].includes(error.status) && getStoredHold()?.holdToken === current.holdToken) setStoredHold(null);
    else if (!keepalive) throw error;
  }
}

function renderTimer() {
  if (!hold) return;
  const remaining = Math.max(0, Math.ceil((Date.parse(hold.expiresAt) - Date.now()) / 1000));
  holdClock.textContent = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
  holdPanel.classList.toggle('warning', remaining < 60);
  if (remaining === 0) {
    hold = null;
    setStoredHold(null);
    confirmButton.disabled = true;
    $('#hold-description').textContent = 'Удержание истекло. Запросите его снова, чтобы подтвердить запись.';
    retryHold.hidden = false;
  }
}

function showAuth(message) {
  $('#auth-prompt').hidden = false;
  if (message) $('#auth-message').textContent = message;
  $('#client-fields').hidden = true;
  $('.note-field').hidden = true;
  $('#profile-actions').hidden = true;
  $('#client-note').disabled = true;
  $('#hold-description').textContent = 'Для удержания времени нужен вход в аккаунт.';
  holdClock.textContent = '—';
  retryHold.hidden = true;
  confirmButton.disabled = true;
}

window.addEventListener('client-auth-changed', (event) => {
  if (event.detail?.authenticated) return;
  hold = null;
  profileOriginal = null;
  for (const field of Object.values(profileFields)) field.value = '';
  $('#client-note').value = '';
  showAuth('Требуется вход');
});

async function alternativesFromApi() {
  const candidates = [];
  for (let distance = 0; distance <= 30 && (distance <= 1 || candidates.length < 5); distance += 1) {
    const offsets = distance === 0 ? [0] : [-distance, distance];
    for (const offset of offsets) {
      const result = await getAvailability(masterId, shiftDate(date, offset), serviceIds);
      if (result.timezone) timezone = result.timezone;
      candidates.push(...(result.available || []).filter((slot) => slot.startsAt !== startsAt));
    }
  }
  return candidates;
}

async function showConflict(error) {
  const version = showStatus('Время недоступно', error.message);
  const actions = $('#status-actions');
  const calendar = actionLink('Выбрать другое время', route('date-time.html', true), true);
  actions.append(calendar);
  const loading = document.createElement('span');
  loading.textContent = 'Ищем ближайшие варианты…';
  actions.prepend(loading);
  try {
    const supplied = Array.isArray(error.data?.availableSlots) ? error.data.availableSlots : [];
    const candidates = supplied.length ? supplied : await alternativesFromApi();
    if (version !== statusVersion) return;
    loading.remove();
    const closest = [...candidates].filter((slot) => slot.startsAt && slot.endsAt)
      .sort((a, b) => Math.abs(Date.parse(a.startsAt) - Date.parse(startsAt)) - Math.abs(Date.parse(b.startsAt) - Date.parse(startsAt)))
      .slice(0, 5);
    for (const slot of closest.reverse()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-secondary';
      button.textContent = `${formatDate(dateInZone(slot.startsAt, timezone))} · ${formatTime(slot.startsAt, timezone)}`;
      button.addEventListener('click', () => {
        date = dateInZone(slot.startsAt, timezone);
        startsAt = slot.startsAt;
        saveDraft();
        renderVisit();
        acquireHold();
      });
      actions.prepend(button);
    }
  } catch (lookupError) {
    if (version !== statusVersion) return;
    loading.textContent = lookupError.message;
  }
}

async function acquireHold() {
  clearStatus();
  retryHold.hidden = true;
  holdPanel.classList.remove('warning');
  holdClock.textContent = '—';
  $('#hold-description').textContent = 'Запрашиваем удержание…';
  confirmButton.disabled = true;
  try {
    await releaseCurrent();
    const result = await createHold({ masterId, date, startsAt, serviceIds });
    if (!result.holdToken || !Number.isFinite(Date.parse(result.expiresAt))) throw new Error('Сервер не вернул данные удержания.');
    hold = result;
    setStoredHold(result);
    $('#hold-description').textContent = 'Это время временно закреплено за вами.';
    updateConfirm();
    renderTimer();
  } catch (error) {
    $('#hold-description').textContent = 'Время не удерживается.';
    retryHold.hidden = false;
    if (error.status === 401) {
      clearBearerToken();
      showAuth(error.message);
    } else if (error.status === 409) {
      await showConflict(error);
    } else {
      showStatus('Не удалось удержать время', error.message);
    }
  }
}

async function init() {
  $('#review-loading').hidden = false;
  $('#review-load-error').hidden = true;
  if (!serviceIds.length || !masterId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(startsAt))) {
    $('#review-loading').hidden = true;
    $('#missing-context').hidden = false;
    return;
  }
  saveDraft();
  try {
    if (getStoredHold()) await releaseCurrent();
    const [serviceResult, masterResult, availability] = await Promise.all([
      getServices(), getMasters(serviceIds), getAvailability(masterId, date, serviceIds),
    ]);
    services = (serviceResult.services || []).filter((item) => serviceIds.includes(item.id));
    master = (masterResult.masters || []).find((item) => item.id === masterId);
    if (services.length !== serviceIds.length || !master) {
      $('#missing-text').textContent = 'Выбранные услуги или мастер больше недоступны. Выберите их заново.';
      $('#missing-context').hidden = false;
      return;
    }
    timezone = availability.timezone || timezone;
    renderVisit();
    form.hidden = false;
    if (!getBearerToken()) { showAuth(); return; }
    let client;
    try { client = (await getCurrentClient()).user; } catch (error) {
      if (error.status === 401) { clearBearerToken(); showAuth(error.message); return; }
      throw error;
    }
    if (!client?.roles?.includes('client')) { showAuth('Для записи нужен аккаунт клиента.'); return; }
    setProfile(client);
    await acquireHold();
  } catch (error) {
    $('#review-load-error-text').textContent = error.message || 'Не удалось загрузить данные записи.';
    $('#review-load-error').hidden = false;
  } finally {
    $('#review-loading').hidden = true;
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!hold || submitting || uncertain || savingProfile || profileDirty()) return;
  renderTimer();
  if (!hold) return;
  submitting = true;
  confirmButton.disabled = true;
  confirmButton.textContent = 'Подтверждаем…';
  clearStatus();
  try {
    const result = await createBooking({
      masterId, startsAt, serviceIds, holdToken: hold.holdToken,
      clientNote: $('#client-note').value.trim() || null,
    });
    if (!result.booking?.id) throw new Error('Сервер не вернул созданную запись.');
    const id = result.booking.id;
    hold = null;
    setStoredHold(null);
    setBookingResult({ booking: result.booking, timezone });
    clearBookingSelection();
    window.location.assign(`booking-created.html?id=${encodeURIComponent(id)}`);
  } catch (error) {
    if (error.status === 409) {
      try { await releaseCurrent(); } catch { /* The hold expires on the server. */ }
      $('#hold-description').textContent = 'Время не удерживается.';
      holdClock.textContent = '—';
      retryHold.hidden = false;
      await showConflict(error);
    } else if (error.status === 401) {
      clearBearerToken();
      setStoredHold(null);
      hold = null;
      showAuth(error.message);
    } else if (!error.status) {
      uncertain = true;
      showStatus('Статус записи неизвестен', 'Ответ о создании записи не получен. Проверьте личный кабинет перед повторной попыткой.');
      $('#status-actions').append(actionLink('Проверить личный кабинет', 'client-account.html'));
    } else {
      showStatus('Не удалось подтвердить запись', error.message);
    }
  } finally {
    submitting = false;
    confirmButton.textContent = 'Подтвердить запись';
    updateConfirm();
  }
});

document.addEventListener('click', async (event) => {
  const link = event.target.closest('a[data-release]');
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  try { await releaseCurrent(); } catch { /* The hold expires on the server. */ }
  window.location.assign(link.href);
});
window.addEventListener('pagehide', () => { if (hold) void releaseCurrent(true); });
window.addEventListener('pageshow', (event) => { if (event.persisted) window.location.reload(); });
retryHold.addEventListener('click', acquireHold);
$('#retry-load').addEventListener('click', init);
setInterval(renderTimer, 1000);
init();
