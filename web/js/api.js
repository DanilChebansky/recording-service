const API_BASE = '/api';
const TOKEN_KEY = 'bookingToken';
const LOGOUT_KEY = 'nogotochki.auth.signed-out';
let memoryToken = null;
let unreadNotifications = null;
export const getUnreadNotificationCount = () => unreadNotifications;

export function getBearerToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) || memoryToken;
  } catch {
    return memoryToken;
  }
}

export function setBearerToken(token) {
  if (typeof token !== 'string' || !token) throw new TypeError('Сервер не вернул bearer-токен.');
  memoryToken = token;
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
  } catch {
    // Keep the token in memory for this page if browser storage is unavailable.
  }
}

export function clearBearerToken({ broadcast = true } = {}) {
  const hadToken = Boolean(getBearerToken());
  memoryToken = null;
  unreadNotifications = null;
  window.dispatchEvent(new CustomEvent('notifications-count-changed', {detail: {count: null}}));
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Nothing else to clear when browser storage is unavailable.
  }
  if (!hadToken) return;
  try {
    sessionStorage.removeItem('nogotochki.booking.result');
    sessionStorage.removeItem('nogotochki.booking.hold');
  } catch { /* Storage may be unavailable. */ }
  document.querySelectorAll('[data-auth-content]').forEach((node) => { node.hidden = true; });
  window.dispatchEvent(new CustomEvent('client-auth-changed', { detail: { authenticated: false } }));
  if (broadcast) {
    try { localStorage.setItem(LOGOUT_KEY, `${Date.now()}-${Math.random()}`); } catch { /* Storage may be unavailable. */ }
  }
}

window.addEventListener('storage', (event) => {
  if (event.key === LOGOUT_KEY && event.newValue) clearBearerToken({ broadcast: false });
});

// Prevent private content from reappearing from the back/forward cache.
window.addEventListener('pagehide', () => {
  document.querySelectorAll('[data-auth-content]').forEach((node) => { node.hidden = true; });
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted && document.querySelector('[data-auth-content]')) window.location.reload();
});

export class ApiError extends Error {
  constructor(message, { status, data } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data || {};
  }
}

export async function apiRequest(path, { method = 'GET', body, token, auth = true, keepalive = false } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const bearer = token || (auth ? getBearerToken() : null);
  if (bearer) headers.Authorization = `Bearer ${bearer}`;

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      keepalive,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Не удалось связаться с сервером. Проверьте соединение и попробуйте ещё раз.');
  }

  let data = {};
  try {
    data = await response.json();
  } catch {
    // Keep an empty response object when the server does not return JSON.
  }

  if (!response.ok) {
    if (response.status === 401 && auth && bearer && getBearerToken() === bearer) clearBearerToken();
    const message = response.status === 401 && (auth || /bearer|токен|сесси/i.test(data.error || ''))
      ? 'Требуется вход' : data.error || `Ошибка сервера (${response.status}). Попробуйте ещё раз.`;
    throw new ApiError(message, { status: response.status, data });
  }

  if (auth && bearer && getBearerToken() !== bearer) {
    throw new ApiError('Требуется вход', { status: 401 });
  }

  return data;
}

export const getServices = () => apiRequest('/services');
export const getMasters = (serviceIds = []) => {
  const query = new URLSearchParams();
  serviceIds.forEach((id) => query.append('serviceId', String(id)));
  return apiRequest(`/masters${query.size ? `?${query}` : ''}`);
};
export const getAvailability = (masterId, date, serviceIds, excludeBookingId = null) => {
  const query = new URLSearchParams({ masterId: String(masterId), date });
  serviceIds.forEach((id) => query.append('serviceId', String(id)));
  if (excludeBookingId) query.set('excludeBookingId', String(excludeBookingId));
  return apiRequest(`/availability?${query}`);
};
export const getCurrentClient = () => apiRequest('/me');
export const updateCurrentClient = (body) => apiRequest('/me', { method: 'PATCH', body });
export const createHold = (body) => apiRequest('/holds', { method: 'POST', body });
export const releaseHold = (token, keepalive = false) => apiRequest(`/holds/${encodeURIComponent(token)}`, { method: 'DELETE', keepalive });
export const createBooking = (body) => apiRequest('/bookings', { method: 'POST', body });
export const getBooking = (id) => apiRequest(`/bookings/${encodeURIComponent(id)}`);
export const getBookings = () => apiRequest('/bookings');
export const cancelBooking = (id) => apiRequest(`/bookings/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
export const rescheduleBooking = (id, startsAt) => apiRequest(`/bookings/${encodeURIComponent(id)}/reschedule`, { method: 'POST', body: { startsAt } });
export const login = (body) => apiRequest('/auth/login', { method: 'POST', body, auth: false });
export const register = (body) => apiRequest('/auth/register', { method: 'POST', body, auth: false });

export const adminServices = () => apiRequest('/admin/services');
export const adminMasters = () => apiRequest('/admin/masters');
export const saveAdminService = (id, body) => apiRequest(id ? `/admin/services/${id}` : '/admin/services', { method: id ? 'PATCH' : 'POST', body });
export const saveAdminMaster = (id, body) => apiRequest(id ? `/admin/masters/${id}` : '/admin/masters', { method: id ? 'PATCH' : 'POST', body });
export const deleteAdminService = (id) => apiRequest(`/admin/services/${id}`, { method: 'DELETE' });
export const deleteAdminMaster = (id) => apiRequest(`/admin/masters/${id}`, { method: 'DELETE' });

export const adminBookings = () => apiRequest('/admin/bookings');
export const adminClients = () => apiRequest('/admin/clients');
export const adminSchedule = (date, masterId = null) => {
  const query = new URLSearchParams({date});
  if (masterId !== null) query.set('masterId', String(masterId));
  return apiRequest(`/admin/schedule?${query}`);
};
export const adminLocalTime = (date,time) => apiRequest(`/admin/local-time?${new URLSearchParams({date,time})}`);
export const adminCreateBooking = body => apiRequest('/admin/bookings',{method:'POST',body});
export const adminMoveBooking = (id,startsAt) => apiRequest(`/admin/bookings/${id}`,{method:'PATCH',body:{startsAt}});
export const adminCancelBooking = (id,reason) => apiRequest(`/admin/bookings/${id}/cancel`,{method:'POST',body:{reason}});
export const adminBlockTime = body => apiRequest('/admin/schedule/blocks',{method:'POST',body});

export const adminDeleteBlock = id => apiRequest(`/admin/schedule/blocks/${encodeURIComponent(id)}`, {method:'DELETE'});

export const getNotifications = async () => {
  try {
    const result = await apiRequest('/notifications');
    unreadNotifications = result.unreadCount;
    window.dispatchEvent(new CustomEvent('notifications-count-changed', {detail: {count: unreadNotifications}}));
    return result;
  } catch (error) {
    unreadNotifications = null;
    window.dispatchEvent(new CustomEvent('notifications-count-changed', {detail: {count: null}}));
    throw error;
  }
};
export const markNotificationRead = id => apiRequest(`/notifications/${encodeURIComponent(id)}/read`, {method:'POST'});

export const loginYandex = () => apiRequest('/auth/yandex', { method: 'POST', body: {}, auth: false });
export const recoveryInfo = (email) => apiRequest('/auth/recovery-info', { method: 'POST', body: { email }, auth: false });
