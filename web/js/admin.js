import { apiRequest, clearBearerToken, getBearerToken } from './api.js';

const status = document.querySelector('#status');
const panel = document.querySelector('[data-auth-content]');
const logout = document.querySelector('#logout');

function showError(message) {
  panel.hidden = true;
  status.textContent = message;
  status.hidden = false;
}

async function load() {
  if (!getBearerToken()) {
    showError('Войдите, чтобы открыть раздел администратора.');
    const link = document.createElement('a');
    link.href = '/login.html';
    link.textContent = ' Войти';
    status.append(link);
    return;
  }
  try {
    const { user } = await apiRequest('/me');
    if (!user?.roles?.includes('admin')) {
      showError('Этот раздел только для администраторов');
      return;
    }
    status.hidden = true;
    panel.hidden = false;
  } catch (error) {
    showError(error.status === 403 ? 'Этот раздел только для администраторов' : error.message);
  }
}
logout.addEventListener('click', async () => {
  logout.disabled = true;
  try {
    await apiRequest('/auth/logout', { method: 'POST' });
    clearBearerToken();
    window.location.assign('/login.html');
  } catch (error) {
    if (error.status === 401) { clearBearerToken(); window.location.assign('/login.html'); return; }
    showError(error.message);
    logout.disabled = false;
  }
});
window.addEventListener('client-auth-changed', (event) => { if (!event.detail?.authenticated) window.location.assign('/login.html'); });
load();
