const API_BASE = '/api';
const TOKEN_KEY = 'bookingToken';
let memoryToken = null;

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

export function clearBearerToken() {
  memoryToken = null;
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Nothing else to clear when browser storage is unavailable.
  }
}

export class ApiError extends Error {
  constructor(message, { status, data } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data || {};
  }
}

export async function apiRequest(path, { method = 'GET', body, token, auth = true } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const bearer = token || (auth ? getBearerToken() : null);
  if (bearer) headers.Authorization = `Bearer ${bearer}`;

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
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
    throw new ApiError(data.error || `Ошибка сервера (${response.status}). Попробуйте ещё раз.`, { status: response.status, data });
  }

  return data;
}

export const getServices = () => apiRequest('/services');
export const getMasters = () => apiRequest('/masters');
export const login = (body) => apiRequest('/auth/login', { method: 'POST', body, auth: false });
export const register = (body) => apiRequest('/auth/register', { method: 'POST', body, auth: false });
