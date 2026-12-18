const SERVICE_KEY = 'nogotochki.booking.services';
const MASTER_KEY = 'nogotochki.booking.master';
const DATE_KEY = 'nogotochki.booking.date';
const TIME_KEY = 'nogotochki.booking.time';
const HOLD_KEY = 'nogotochki.booking.hold';
const RESULT_KEY = 'nogotochki.booking.result';

function uniqueIds(values) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.map(Number).filter((value) => Number.isSafeInteger(value) && value > 0))];
}

export function getServiceIds(search = window.location.search) {
  const params = new URLSearchParams(search);
  if (params.has('services')) {
    return uniqueIds(params.get('services').split(','));
  }
  try {
    return uniqueIds(JSON.parse(sessionStorage.getItem(SERVICE_KEY) || '[]'));
  } catch {
    return [];
  }
}

export function setServiceIds(values) {
  const ids = uniqueIds(values);
  const previous = getServiceIds('');
  try {
    sessionStorage.setItem(SERVICE_KEY, JSON.stringify(ids));
    if (JSON.stringify(previous) !== JSON.stringify(ids)) {
      sessionStorage.removeItem(MASTER_KEY);
      sessionStorage.removeItem(DATE_KEY);
      sessionStorage.removeItem(TIME_KEY);
    }
    return true;
  } catch {
    return false;
  }
}

export function getMasterId(search = window.location.search) {
  const fromUrl = new URLSearchParams(search).get('master');
  const value = fromUrl ?? (() => {
    try { return sessionStorage.getItem(MASTER_KEY); } catch { return null; }
  })();
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function setMasterId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) return false;
  try {
    if (safeGet(MASTER_KEY) !== String(id)) {
      sessionStorage.removeItem(DATE_KEY);
      sessionStorage.removeItem(TIME_KEY);
    }
    sessionStorage.setItem(MASTER_KEY, String(id));
    return true;
  } catch {
    return false;
  }
}

export function clearMasterId() {
  try { sessionStorage.removeItem(MASTER_KEY); } catch { /* Storage is unavailable. */ }
}

export function getBookingDate(search = window.location.search) {
  return new URLSearchParams(search).get('date') || safeGet(DATE_KEY) || '';
}

export function getBookingTime(search = window.location.search) {
  return new URLSearchParams(search).get('time') || safeGet(TIME_KEY) || '';
}

export function setBookingDate(value) {
  return safeSet(DATE_KEY, value);
}

export function setBookingTime(value) {
  return safeSet(TIME_KEY, value);
}

export function getStoredHold() { return readObject(HOLD_KEY); }
export function setStoredHold(value) { return writeObject(HOLD_KEY, value); }
export function getBookingResult() { return readObject(RESULT_KEY); }
export function setBookingResult(value) { return writeObject(RESULT_KEY, value); }

export function clearBookingSelection() {
  for (const key of [SERVICE_KEY, MASTER_KEY, DATE_KEY, TIME_KEY, HOLD_KEY]) safeSet(key, '');
}

function readObject(key) {
  try { return JSON.parse(safeGet(key) || 'null'); } catch { return null; }
}

function writeObject(key, value) {
  return safeSet(key, value ? JSON.stringify(value) : '');
}

function safeGet(key) {
  try { return sessionStorage.getItem(key) || ''; } catch { return ''; }
}

function safeSet(key, value) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
    return true;
  } catch { return false; }
}
