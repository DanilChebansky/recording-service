import { apiRequest, clearBearerToken, getBearerToken, getMasters, getServices } from './api.js';

const serviceList = document.querySelector('#service-list');
const serviceMessage = document.querySelector('#service-message');
const masterList = document.querySelector('#master-list');
const authLink = document.querySelector('#auth-link');
const mobileAuthLink = document.querySelector('#mobile-auth-link');
const mobileMenu = document.querySelector('.mobile-menu');
const desktopMenu = window.matchMedia('(min-width: 761px)');
function syncMenuLayout() {
  mobileMenu.open = desktopMenu.matches;
}
desktopMenu.addEventListener('change', syncMenuLayout);
syncMenuLayout();
const authMessage = document.querySelector('#auth-check-message');

const icons = { manicure: '✳', brows: '⌁', other: '◇' };
const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 });

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function durationLabel(minutes) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (hours && remainder) return `${hours} ч ${remainder} мин`;
  if (hours) return `${hours} ч`;
  return `${remainder} мин`;
}

function renderServices(services) {
  serviceList.replaceChildren();
  for (const service of services) {
    const card = element('article', 'service-card');
    card.append(element('div', 'service-mark', icons[service.category] || icons.other));
    card.append(element('h3', '', service.name));
    card.append(element('p', '', service.description || ''));

    const meta = element('div', 'service-meta');
    meta.append(element('span', 'duration', `◷ ${durationLabel(service.durationMinutes)}`));
    meta.append(element('span', 'price', rubles.format(service.priceMinor / 100)));
    card.append(meta);

    const action = element('div', 'service-bottom');
    const link = element('a', 'btn btn-secondary', 'Выбрать');
    link.href = 'services.html';
    action.append(link);
    card.append(action);
    serviceList.append(card);
  }
  if (!services.length) serviceMessage.textContent = 'Сейчас нет доступных услуг.';
  serviceList.setAttribute('aria-busy', 'false');
}

function renderMasters(masters) {
  masterList.replaceChildren();
  for (const master of masters) {
    const card = element('article', 'master-card');
    const initials = `${master.firstName?.[0] || ''}${master.lastName?.[0] || ''}`.toLocaleUpperCase('ru-RU');
    const avatar = element('div', 'avatar', initials);
    avatar.setAttribute('aria-hidden', 'true');
    if (master.photoUrl) {
      const photo = document.createElement('img');
      photo.className = 'avatar-photo';
      photo.src = master.photoUrl;
      photo.alt = `${master.firstName} ${master.lastName}`;
      avatar.replaceChildren(photo);
      avatar.removeAttribute('aria-hidden');
    } else if (masters.indexOf(master) % 2 === 1) {
      avatar.classList.add('alt');
    }

    const details = document.createElement('div');
    details.append(element('h3', '', `${master.firstName} ${master.lastName}`.trim()));
    details.append(element('p', '', master.specialization));
    const link = element('a', 'master-link', 'Выбрать мастера →');
    link.href = 'services.html';
    details.append(link);
    card.append(avatar, details);
    masterList.append(card);
  }
  if (!masters.length) masterList.append(element('p', 'load-message', 'Сейчас нет доступных для записи мастеров.'));
  masterList.setAttribute('aria-busy', 'false');
}

function showLoadError(container, message) {
  container.replaceChildren(element('p', 'load-error', message));
  container.setAttribute('aria-busy', 'false');
}

async function loadServices() {
  try {
    const { services } = await getServices();
    renderServices(Array.isArray(services) ? services : []);
  } catch (error) {
    showLoadError(serviceList, error.message);
  }
}

async function loadMasters() {
  try {
    const { masters } = await getMasters();
    renderMasters(Array.isArray(masters) ? masters : []);
  } catch (error) {
    showLoadError(masterList, error.message);
  }
}

async function updateAuthLink() {
  if (!getBearerToken()) {
    authLink.href = 'login.html';
    authLink.textContent = 'Войти';
    mobileAuthLink.href = authLink.href;
    mobileAuthLink.textContent = authLink.textContent;
    authMessage.hidden = true;
    return;
  }

  authLink.href = 'client-account.html';
  authLink.textContent = 'Личный кабинет';
  mobileAuthLink.href = authLink.href;
  mobileAuthLink.textContent = authLink.textContent;
  authMessage.hidden = true;
  try {
    const { user } = await apiRequest('/me');
    if (user.roles?.includes('admin')) {
      authLink.href = '/admin';
      authLink.textContent = 'Администратор';
      mobileAuthLink.href = authLink.href;
      mobileAuthLink.textContent = authLink.textContent;
    }
  } catch (error) {
    if (error.status === 401) {
      clearBearerToken();
      authLink.href = 'login.html';
      authLink.textContent = 'Войти';
      mobileAuthLink.href = authLink.href;
      mobileAuthLink.textContent = authLink.textContent;
      return;
    }
    authMessage.textContent = error.message;
    authMessage.hidden = false;
  }
}

loadServices();
loadMasters();
updateAuthLink();
document.querySelectorAll('.mobile-menu .nav a').forEach((link) => link.addEventListener('click', () => {
  if (!desktopMenu.matches) mobileMenu.open = false;
}));
window.addEventListener('client-auth-changed', (event) => { if (!event.detail?.authenticated) updateAuthLink(); });
window.addEventListener('pageshow', (event) => {
  if (event.persisted) updateAuthLink();
});
