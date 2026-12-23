import { apiRequest, clearBearerToken, getBearerToken, getUnreadNotificationCount } from './api.js';

const roots = [...document.querySelectorAll('#client-header-root, [data-client-header]')];

function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function createBrand() {
  const brand = make('a', 'client-header-brand');
  brand.href = 'landing-nogotochki.html';
  brand.setAttribute('aria-label', 'Ноготочки — на главную');
  brand.append(make('span', 'client-header-brand-mark', 'н.'));
  brand.append(make('span', 'client-header-brand-name', 'Ноготочки'));
  return brand;
}

function createHeader(root) {
  const header = make('header', 'client-header');
  const inner = make('div', 'client-header-inner');
  inner.append(createBrand());
  const right = make('div', 'client-header-right');
  inner.append(right);
  header.append(inner);
  root.replaceChildren(header);
  return right;
}

function renderGuest(root) {
  const right = createHeader(root);
  const actions = make('div', 'client-header-actions');
  const login = make('a', 'client-header-button client-header-button-secondary', 'Войти');
  login.href = 'login.html';
  const register = make('a', 'client-header-button client-header-button-primary', 'Регистрация');
  register.href = 'registration.html';
  actions.append(login, register);
  right.append(actions);
}

function renderProfile(root, user) {
  const right = createHeader(root);
  const profile = make('div', 'client-header-profile');
  profile.setAttribute('data-auth-content', '');
  const first = user.firstName?.trim() || '';
  const last = user.lastName?.trim() || '';
  const initials = `${first[0] || ''}${last[0] || ''}`.toLocaleUpperCase('ru-RU') || 'К';
  profile.append(make('span', 'client-header-avatar', initials));
  const copy = make('span', 'client-header-copy');
  copy.append(make('strong', '', [first, last].filter(Boolean).join(' ') || 'Клиент'));
  copy.append(make('span', '', user.email || ''));
  profile.append(copy);

  const logout = make('button', 'client-header-logout', 'Выйти');
  logout.type = 'button';
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    clearHeaderFeedback(right);
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
      clearBearerToken();
      renderGuest(root);
    } catch (error) {
      if (error.status === 401) {
        clearBearerToken();
        renderGuest(root);
      } else {
        showHeaderFeedback(right, error.message);
        logout.disabled = false;
      }
    }
  });
  if (user.roles?.includes('admin')) {
    const adminLink = make('a', 'client-header-button client-header-button-secondary', 'Администратор');
    adminLink.href = '/admin';
    right.append(adminLink);
  }
  if (document.querySelector('#tab-notifications')) {
    const notifications = make('a', 'client-header-button client-header-notifications');
    notifications.href = 'client-account.html?tab=notifications';
    notifications.setAttribute('data-auth-content', '');
    notifications.hidden = true;
    right.append(notifications);
    updateNotificationCount(notifications, getUnreadNotificationCount());
  }
  right.append(profile, logout);
}

function updateNotificationCount(link, count) {
  link.hidden = !Number.isInteger(count);
  if (!link.hidden) {
    link.textContent = `Уведомления: ${count}`;
    link.setAttribute('aria-label', `Уведомления, непрочитанных: ${count}`);
  }
}
window.addEventListener('notifications-count-changed', (event) => {
  document.querySelectorAll('.client-header-notifications').forEach(link => updateNotificationCount(link, event.detail?.count));
});

function clearHeaderFeedback(right) {
  right.querySelector('.client-header-feedback')?.remove();
}

function showHeaderFeedback(right, message) {
  clearHeaderFeedback(right);
  right.append(make('p', 'client-header-feedback', message));
}

function renderLoadError(root, message) {
  const right = createHeader(root);
  showHeaderFeedback(right, message);
  const retry = make('button', 'client-header-logout', 'Повторить');
  retry.type = 'button';
  retry.addEventListener('click', () => loadClientHeader(root));
  right.append(retry);
}

async function loadClientHeader(root) {
  if (!getBearerToken()) {
    renderGuest(root);
    return;
  }
  try {
    const result = await apiRequest('/me');
    if (!result.user?.roles?.includes('client')) {
      renderLoadError(root, 'Этот раздел доступен клиентам.');
      return;
    }
    renderProfile(root, result.user);
  } catch (error) {
    if (error.status === 401) {
      clearBearerToken();
      renderGuest(root);
    } else {
      renderLoadError(root, error.message);
    }
  }
}

for (const root of roots) loadClientHeader(root);
window.addEventListener('client-auth-changed', (event) => {
  if (!event.detail?.authenticated) roots.forEach(renderGuest);
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) roots.forEach(loadClientHeader);
});
