import { getAvailability, getBooking, getMasters, getServices, rescheduleBooking } from './api.js';
import { dateInZone, formatDate as formatVisitDate, formatTime } from './booking-format.js';
import { getBookingDate, getBookingTime, getMasterId, getServiceIds, setBookingDate, setBookingTime } from './store.js';

const rawBookingId = new URLSearchParams(location.search).get('bookingId');
const bookingId = /^\d+$/.test(rawBookingId || '') && Number(rawBookingId) > 0 ? Number(rawBookingId) : null;
const rescheduling = rawBookingId !== null;
if (rescheduling) {
  document.querySelector('.date-page').setAttribute('data-auth-content', '');
  window.addEventListener('client-auth-changed', (event) => {
    if (!event.detail?.authenticated) window.location.reload();
  });
}
let serviceIds = rescheduling ? [] : getServiceIds();
let masterId = rescheduling ? null : getMasterId();
let oldBooking = null;
let savingMove = false;
const $ = (selector) => document.querySelector(selector);
const calendarGrid = $('#calendar-grid');
const calendarTitle = $('#calendar-title');
const calendarView = $('#calendar-view');
const calendarLoading = $('#calendar-loading');
const calendarSkeleton = $('#calendar-skeleton');
const calendarError = $('#calendar-error');
const calendarErrorText = $('#calendar-error-text');
const slotGrid = $('#slot-grid');
const slotLoading = $('#slot-loading');
const noSlotsDay = $('#no-slots-day');
const chooseDay = $('#choose-day');
const selectedNote = $('#selected-slot-note');
const continueButton = $('#continue');
const cache = new Map();
const stepMinutes = 15;
const dayStartMinute = 9 * 60;
const dayEndMinute = 18 * 60;
const weekdayNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const monthFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' });
const dateFormat = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
let timezone = 'Asia/Yekaterinburg';
let monthOffset = 0;
let selectedDate = rescheduling ? '' : getBookingDate();
let selectedStart = rescheduling ? '' : getBookingTime();
let selectedEnd = '';
let requestVersion = 0;
let slotRequestVersion = 0;

function pad(value) { return String(value).padStart(2, '0'); }
function dateKey(date) { return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; }
function dateFromKey(key) { const [year, month, day] = key.split('-').map(Number); return new Date(year, month - 1, day); }
function shiftDate(date, days) { const copy = new Date(date); copy.setDate(copy.getDate() + days); return copy; }
function salonToday() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function hhmm(iso) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}
function durationLabel(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours && rest ? `${hours} ч ${rest} мин` : hours ? `${hours} ч` : `${rest} мин`;
}
function plural(n, one, few, many) {
  const lastTwo = n % 100;
  const last = n % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}
function paramsForDate(date) { return getAvailability(masterId, date, serviceIds, bookingId); }
function serviceUrl() { return `services.html?services=${encodeURIComponent(serviceIds.join(','))}`; }
function masterUrl() { return `master-selection.html?services=${encodeURIComponent(serviceIds.join(','))}&master=${encodeURIComponent(masterId)}`; }

async function loadDay(date) {
  if (cache.has(date)) return cache.get(date);
  const result = await paramsForDate(date);
  if (result.timezone) timezone = result.timezone;
  const slots = result.available || [];
  cache.set(date, slots);
  return slots;
}

async function mapWithLimit(items, limit, callback) {
  const result = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      result[index] = await callback(items[index]);
    }
  });
  await Promise.all(workers);
  return result;
}

function visibleMonth() {
  const today = dateFromKey(salonToday());
  return new Date(today.getFullYear(), today.getMonth() + monthOffset, 1);
}

async function ensureMonth(month) {
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const today = salonToday();
  const dates = Array.from({ length: daysInMonth }, (_, i) => dateKey(new Date(month.getFullYear(), month.getMonth(), i + 1)))
    .filter((date) => date >= today && !cache.has(date));
  await mapWithLimit(dates, 6, loadDay);
}

function renderCalendar() {
  const month = visibleMonth();
  calendarTitle.textContent = monthFormat.format(month);
  calendarGrid.replaceChildren();
  weekdayNames.forEach((name) => {
    const label = document.createElement('span');
    label.className = 'weekday';
    label.textContent = name;
    label.setAttribute('aria-hidden', 'true');
    calendarGrid.append(label);
  });
  const offset = (month.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  for (let i = 0; i < offset; i += 1) {
    const blank = document.createElement('span');
    blank.className = 'date-cell outside';
    blank.setAttribute('aria-hidden', 'true');
    calendarGrid.append(blank);
  }
  let hasOpenDate = false;
  const today = salonToday();
  for (let day = 1; day <= days; day += 1) {
    const date = new Date(month.getFullYear(), month.getMonth(), day);
    const key = dateKey(date);
    const past = key < today;
    const slots = cache.get(key) || [];
    const availableCount = slots.length;
    const enabled = !past && availableCount > 0;
    if (enabled) hasOpenDate = true;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `date-cell${selectedDate === key ? ' selected' : ''}${!enabled ? (past ? ' past' : ' no-slots') : ''}`;
    button.disabled = !enabled;
    button.setAttribute('aria-pressed', String(selectedDate === key));
    button.setAttribute('aria-label', `${dateFormat.format(date)}: ${past ? 'дата прошла' : enabled ? `${availableCount} свободных ${plural(availableCount, 'слот', 'слота', 'слотов')}` : 'нет свободного времени'}`);
    const number = document.createElement('strong');
    number.textContent = String(day);
    const status = document.createElement('small');
    status.textContent = past ? 'Прошло' : enabled ? `${availableCount} ${plural(availableCount, 'слот', 'слота', 'слотов')}` : 'Нет окон';
    button.append(number, status);
    if (enabled) button.addEventListener('click', () => selectDate(key));
    calendarGrid.append(button);
  }
  while (calendarGrid.children.length % 7 !== 0) {
    const blank = document.createElement('span');
    blank.className = 'date-cell outside';
    blank.setAttribute('aria-hidden', 'true');
    calendarGrid.append(blank);
  }
  $('#empty-month').hidden = hasOpenDate;
  $('#prev-month').disabled = monthOffset <= 0;
  $('#next-month').disabled = monthOffset >= 5;
}

function renderSlotGrid(slots) {
  slotGrid.replaceChildren();
  const freeByTime = new Map(slots.map((slot) => [hhmm(slot.startsAt), slot]));
  for (let minute = dayStartMinute; minute < dayEndMinute; minute += stepMinutes) {
    const label = `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
    const slot = freeByTime.get(label);
    const current = Boolean(rescheduling && slot?.startsAt === oldBooking?.starts_at);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `slot${slot ? '' : ' busy'}${current ? ' current-slot' : ''}${slot && selectedStart === slot.startsAt ? ' selected' : ''}`;
    button.textContent = current ? `${label} · текущее` : slot ? label : `${label} · занято`;
    button.disabled = !slot || current;
    button.setAttribute('aria-pressed', String(Boolean(slot && selectedStart === slot.startsAt)));
    button.setAttribute('aria-label', current ? `${label}, текущее время` : slot ? `Выбрать ${label}` : `${label}, время недоступно`);
    if (slot && !current) button.addEventListener('click', () => selectSlot(slot));
    slotGrid.append(button);
  }
  slotGrid.hidden = false;
  $('#slot-hint').hidden = false;
}

function selectSlot(slot) {
  selectedStart = slot.startsAt;
  selectedEnd = slot.endsAt;
  if (!rescheduling) {
    setBookingDate(selectedDate);
    setBookingTime(selectedStart);
  }
  selectedNote.textContent = `Визит закончится в ${hhmm(selectedEnd)}.`;
  selectedNote.hidden = false;
  continueButton.disabled = false;
  renderSlotGrid(cache.get(selectedDate) || []);
}

async function findNearest(afterDate) {
  for (let offset = 1; offset <= 90; offset += 1) {
    const date = dateKey(shiftDate(dateFromKey(afterDate), offset));
    const slots = await loadDay(date);
    if (slots.length) return [date, [...slots].sort((a, b) => a.startsAt.localeCompare(b.startsAt))];
  }
  return null;
}

async function showNoSlots(date, slots) {
  const version = slotRequestVersion;
  noSlotsDay.hidden = false;
  slotGrid.hidden = true;
  $('#slot-hint').hidden = true;
  selectedNote.hidden = true;
  continueButton.disabled = true;
  selectedStart = '';
  selectedEnd = '';
  if (!rescheduling) setBookingTime('');
  const nearestLink = $('#nearest-link');
  const nearestCopy = $('#nearest-copy');
  nearestLink.hidden = true;
  nearestCopy.textContent = 'Ищем ближайшее свободное время…';
  try {
    const found = await findNearest(date);
    if (version !== slotRequestVersion || selectedDate !== date) return;
    if (found) {
      const [key, nextSlots] = found;
      nearestCopy.textContent = `Ближайшее свободное время: ${dateFormat.format(dateFromKey(key))}, ${hhmm(nextSlots[0].startsAt)}.`;
      nearestLink.textContent = 'Показать эту дату';
      nearestLink.href = '#calendar-title';
      nearestLink.hidden = false;
      nearestLink.onclick = (event) => { event.preventDefault(); goToDate(key); };
    } else {
      nearestCopy.textContent = 'В ближайшие 90 дней свободного времени не найдено. Попробуйте изменить услуги или мастера.';
    }
  } catch (error) {
    if (version !== slotRequestVersion || selectedDate !== date) return;
    nearestCopy.textContent = `Не удалось найти ближайшее время: ${error.message}`;
  }
}

async function selectDate(key, preserveSelection = false) {
  const version = ++slotRequestVersion;
  selectedDate = key;
  if (!preserveSelection) {
    selectedStart = '';
    selectedEnd = '';
  }
  selectedNote.hidden = true;
  continueButton.disabled = true;
  if (!rescheduling) {
    setBookingDate(key);
    if (!preserveSelection) setBookingTime('');
  }
  $('#selected-date-label').textContent = dateFormat.format(dateFromKey(key));
  chooseDay.hidden = true;
  noSlotsDay.hidden = true;
  slotGrid.hidden = true;
  $('#slot-hint').hidden = true;
  $('#slot-error').hidden = true;
  slotLoading.hidden = false;
  renderCalendar();
  try {
    const slots = await loadDay(key);
    if (version !== slotRequestVersion || selectedDate !== key) return;
    slotLoading.hidden = true;
    if (!slots.length) {
      await showNoSlots(key, slots);
    } else {
      const restored = preserveSelection ? slots.find((slot) => slot.startsAt === selectedStart) : null;
      if (restored) {
        selectedEnd = restored.endsAt;
        selectedNote.textContent = `Визит закончится в ${hhmm(selectedEnd)}.`;
        selectedNote.hidden = false;
        continueButton.disabled = false;
      } else if (preserveSelection && selectedStart) {
        selectedStart = '';
        selectedEnd = '';
        if (!rescheduling) setBookingTime('');
      }
      renderSlotGrid(slots);
    }
  } catch (error) {
    if (version !== slotRequestVersion || selectedDate !== key) return;
    slotLoading.hidden = true;
    $('#slot-error-text').textContent = error.message || 'Не удалось загрузить свободное время.';
    $('#slot-error').hidden = false;
  }
}

function goToDate(key) {
  const date = dateFromKey(key);
  const today = dateFromKey(salonToday());
  monthOffset = (date.getFullYear() - today.getFullYear()) * 12 + date.getMonth() - today.getMonth();
  selectedDate = key;
  renderCalendar();
  selectDate(key);
  $('#calendar-content').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function showMonth() {
  const version = ++requestVersion;
  calendarError.hidden = true;
  calendarView.hidden = true;
  calendarLoading.hidden = false;
  calendarSkeleton.hidden = false;
  try {
    await ensureMonth(visibleMonth());
    if (version !== requestVersion) return;
    calendarLoading.hidden = true;
    calendarSkeleton.hidden = true;
    calendarView.hidden = false;
    renderCalendar();
    if (selectedDate && selectedDate.slice(0, 7) === dateKey(visibleMonth()).slice(0, 7)) {
      await selectDate(selectedDate, true);
    }
  } catch (error) {
    if (version !== requestVersion) return;
    calendarLoading.hidden = true;
    calendarSkeleton.hidden = true;
    calendarErrorText.textContent = error.message || 'Не удалось загрузить расписание.';
    calendarError.hidden = false;
    calendarView.hidden = true;
  }
}

function changeMonth(offset) {
  monthOffset = Math.max(0, Math.min(5, monthOffset + offset));
  selectedDate = '';
  selectedStart = '';
  selectedEnd = '';
  selectedNote.hidden = true;
  continueButton.disabled = true;
  if (!rescheduling) {
    setBookingDate('');
    setBookingTime('');
  }
  chooseDay.hidden = false;
  noSlotsDay.hidden = true;
  slotGrid.hidden = true;
  $('#slot-hint').hidden = true;
  $('#slot-error').hidden = true;
  slotLoading.hidden = true;
  $('#selected-date-label').textContent = 'Сначала выберите дату';
  showMonth();
}

async function init() {
  calendarLoading.hidden = false;
  calendarSkeleton.hidden = false;
  calendarView.hidden = true;
  if (rescheduling) {
    $('.progress').hidden = true;
    $('.intro .eyebrow').textContent = 'Изменение записи';
    $('.intro h1').textContent = 'Выберите новое время';
    $('.intro p').textContent = 'Услуги и мастер зафиксированы. Текущая запись действует до подтверждения переноса.';
    $('.top-step').textContent = 'Клиент · перенос записи';
    $('#back-master').textContent = '← К деталям';
    $('#back-master-bottom').textContent = '← К деталям';
    $('#back-services-bottom').hidden = true;
    $('.search-hints').hidden = true;
    continueButton.textContent = 'Подтвердить перенос';
    if (!bookingId) {
      calendarLoading.hidden = true;
      calendarSkeleton.hidden = true;
      $('#calendar-content').hidden = true;
      $('#action-row').hidden = true;
      $('#missing-context').hidden = false;
      $('#missing-context p').textContent = 'В ссылке нет номера записи. Откройте перенос из личного кабинета.';
      return;
    }
    const detail = `booking-details.html?id=${bookingId}`;
    for (const selector of ['#back-master', '#back-master-bottom']) {
      $(selector).href = detail;
    }
    try {
      oldBooking = (await getBooking(bookingId)).booking;
      if (!oldBooking || !['pending', 'confirmed'].includes(oldBooking.status) || Date.parse(oldBooking.starts_at) <= Date.now()) {
        throw new Error('Перенос доступен для предстоящей активной записи.');
      }
      serviceIds = oldBooking.services.map((service) => service.serviceId);
      masterId = oldBooking.master_id;
      const schedule = await getAvailability(masterId, oldBooking.starts_at.slice(0, 10), serviceIds, bookingId);
      timezone = schedule.timezone || timezone;
      selectedDate = dateInZone(oldBooking.starts_at, timezone);
      const today = dateFromKey(salonToday());
      const oldDate = dateFromKey(selectedDate);
      monthOffset = Math.max(0, Math.min(5, (oldDate.getFullYear() - today.getFullYear()) * 12 + oldDate.getMonth() - today.getMonth()));
      $('#old-visit').textContent = `${formatVisitDate(selectedDate)} · ${formatTime(oldBooking.starts_at, timezone)}–${formatTime(oldBooking.ends_at, timezone)}`;
      $('#locked-visit').textContent = `${oldBooking.services.map((service) => service.name).join(', ')} · ${[oldBooking.master?.firstName, oldBooking.master?.lastName].filter(Boolean).join(' ')}`;
      $('#reschedule-summary').hidden = false;
      $('#context-items').hidden = true;
      $('.context-strip:not(#reschedule-summary)').hidden = true;
      $('#total-duration').textContent = durationLabel(oldBooking.totalDurationMinutes);
      await showMonth();
    } catch (error) {
      calendarLoading.hidden = true;
      calendarSkeleton.hidden = true;
      $('#calendar-content').hidden = true;
      $('#action-row').hidden = true;
      $('#missing-context').hidden = false;
      $('#missing-context p').textContent = error.message;
      $('#missing-to-services').hidden = true;
      $('#missing-to-master').href = detail;
      $('#missing-to-master').textContent = 'К деталям записи';
    }
    return;
  }
  $('#progress-services').href = serviceUrl();
  $('#hint-services').href = serviceUrl();
  $('#missing-services').href = serviceUrl();
  $('#back-services-bottom').href = serviceUrl();
  $('#progress-master').href = masterUrl();
  $('#back-master').href = masterUrl();
  $('#back-master-bottom').href = masterUrl();
  $('#hint-master').href = masterUrl();
  $('#missing-master').href = masterUrl();
  if (!serviceIds.length || !masterId) {
    $('#context-items').hidden = true;
    $('#calendar-content').hidden = true;
    $('#action-row').hidden = true;
    $('#missing-context').hidden = false;
    return;
  }
  try {
    const [serviceResult, masterResult] = await Promise.all([getServices(), getMasters(serviceIds)]);
    const services = (serviceResult.services || []).filter((service) => serviceIds.includes(service.id));
    const master = (masterResult.masters || []).find((item) => item.id === masterId);
    if (services.length !== serviceIds.length || !master) throw new Error('Выбранные услуги или мастер больше недоступны. Вернитесь к предыдущим шагам.');
    const contextItems = $('#context-items');
    for (const service of services) {
      const chip = document.createElement('span');
      chip.className = 'summary-chip';
      chip.textContent = service.name;
      contextItems.append(chip);
    }
    const masterChip = document.createElement('span');
    masterChip.className = 'summary-chip';
    masterChip.textContent = [master.firstName, master.lastName].filter(Boolean).join(' ');
    contextItems.append(masterChip);
    const minutes = services.reduce((sum, service) => sum + service.durationMinutes, 0);
    $('#total-duration').textContent = durationLabel(minutes);
    if (selectedDate) {
      const selected = dateFromKey(selectedDate);
      const today = dateFromKey(salonToday());
      const offset = (selected.getFullYear() - today.getFullYear()) * 12 + selected.getMonth() - today.getMonth();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate) || offset < 0 || offset > 5) {
        selectedDate = '';
        selectedStart = '';
        setBookingDate('');
        setBookingTime('');
      } else {
        monthOffset = offset;
      }
    }
    await showMonth();
  } catch (error) {
    $('#missing-context').hidden = false;
    $('#calendar-content').hidden = true;
    $('#action-row').hidden = true;
    const paragraph = $('#missing-context p');
    paragraph.textContent = error.message || 'Не удалось восстановить выбор. Вернитесь к предыдущим шагам.';
  }
}

$('#prev-month').addEventListener('click', () => changeMonth(-1));
$('#next-month').addEventListener('click', () => changeMonth(1));
$('#retry-calendar').addEventListener('click', () => showMonth());
$('#retry-slots').addEventListener('click', () => selectDate(selectedDate));
continueButton.addEventListener('click', async () => {
  if (!selectedStart || !selectedDate) return;
  if (rescheduling) {
    if (savingMove || !oldBooking || selectedStart === oldBooking.starts_at) return;
    savingMove = true;
    continueButton.disabled = true;
    const result = $('#reschedule-result');
    result.classList.remove('error-state');
    result.hidden = false;
    result.textContent = 'Сохраняем перенос…';
    try {
      const updated = (await rescheduleBooking(bookingId, selectedStart)).booking;
      result.replaceChildren();
      const message = document.createElement('p');
      message.textContent = `Запись перенесена. Новое время · ${formatVisitDate(dateInZone(updated.starts_at, timezone))}, ${formatTime(updated.starts_at, timezone)}.`;
      const link = document.createElement('a');
      link.className = 'btn btn-secondary';
      link.href = `booking-details.html?id=${bookingId}`;
      link.textContent = 'К деталям записи';
      result.append(message, link);
      $('#calendar-content').hidden = true;
      $('#action-row').hidden = true;
    } catch (error) {
      result.textContent = error.message;
      result.classList.add('error-state');
      if (error.status === 409) {
        cache.clear();
        selectedStart = '';
        selectedEnd = '';
        selectedNote.hidden = true;
        await showMonth();
      }
    } finally {
      savingMove = false;
      continueButton.disabled = !selectedStart;
    }
    return;
  }
  const query = new URLSearchParams({ services: serviceIds.join(','), master: String(masterId), date: selectedDate, time: selectedStart });
  window.location.href = `booking-review.html?${query}`;
});

init();
