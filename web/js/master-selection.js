import { getMasters, getServices } from './api.js';
import { clearMasterId, getMasterId, getServiceIds, setMasterId } from './store.js';

const serviceIds = getServiceIds();
const summaryContent = document.querySelector('#service-summary-content');
const summaryEmpty = document.querySelector('#service-summary-empty');
const durationOutput = document.querySelector('#summary-duration');
const loadingLabel = document.querySelector('#loading-label');
const loadingList = document.querySelector('#loading-list');
const list = document.querySelector('#master-list');
const noServices = document.querySelector('#no-services-state');
const noMasters = document.querySelector('#no-masters-state');
const errorBox = document.querySelector('#master-error');
const errorText = document.querySelector('#master-error-text');
const next = document.querySelector('#next');
const continueHelp = document.querySelector('#continue-help');
let selectedMaster = getMasterId();
let eligibleIds = new Set();

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function duration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours && rest) return `${hours} ч ${rest} мин`;
  if (hours) return `${hours} ч`;
  return `${rest} мин`;
}

function initials(master) {
  return `${master.firstName?.[0] || ''}${master.lastName?.[0] || ''}`.toUpperCase();
}

function displayName(master) {
  return [master.firstName, master.lastName].filter(Boolean).join(' ') || 'Мастер';
}

function updateNext() {
  const enabled = selectedMaster !== null && eligibleIds.has(selectedMaster);
  next.setAttribute('aria-disabled', String(!enabled));
  if (enabled) {
    const params = new URLSearchParams({ services: serviceIds.join(','), master: String(selectedMaster) });
    next.href = `date-time.html?${params}`;
    continueHelp.textContent = 'Мастер выбран. Можно перейти к выбору даты и времени.';
  } else {
    next.href = 'date-time.html';
    continueHelp.textContent = 'Выберите мастера, чтобы перейти к выбору даты и времени.';
  }
}

function renderMasters(masters) {
  list.replaceChildren();
  for (const master of masters) {
    const canDoAll = eligibleIds.has(master.id);
    const chosen = canDoAll && selectedMaster === master.id;
    const card = node('article', `master-card${chosen ? ' is-selected' : ''}${canDoAll ? '' : ' is-unavailable'}`);
    if (master.photoUrl) {
      const photo = node('img', 'master-photo');
      photo.src = master.photoUrl;
      photo.alt = '';
      photo.loading = 'lazy';
      card.append(photo);
    } else {
      card.append(node('div', 'master-avatar', initials(master)));
    }
    const info = node('div', 'master-info');
    info.append(node('h3', '', displayName(master)));
    if (master.specialization) info.append(node('p', '', master.specialization));
    info.append(node('p', 'master-fit', canDoAll ? 'Выполняет все выбранные услуги' : 'Не выполняет все выбранные услуги'));
    card.append(info);
    const button = node('button', 'select-master', chosen ? 'Выбран' : canDoAll ? 'Выбрать мастера' : 'Недоступен');
    button.type = 'button';
    button.disabled = !canDoAll;
    button.setAttribute('aria-pressed', String(chosen));
    button.addEventListener('click', () => {
      selectedMaster = chosen ? null : master.id;
      if (selectedMaster) setMasterId(selectedMaster);
      else clearMasterId();
      renderMasters(masters);
      updateNext();
    });
    card.append(button);
    list.append(card);
  }
  list.hidden = false;
  noMasters.hidden = eligibleIds.size > 0;
  updateNext();
}

document.querySelector('#retry-masters').addEventListener('click', load);
document.querySelector('#back-to-services').addEventListener('click', (event) => {
  event.preventDefault();
  window.location.href = `services.html?services=${encodeURIComponent(serviceIds.join(','))}`;
});
document.querySelector('#change-services').addEventListener('click', (event) => {
  event.preventDefault();
  window.location.href = `services.html?services=${encodeURIComponent(serviceIds.join(','))}`;
});
next.addEventListener('click', (event) => {
  if (next.getAttribute('aria-disabled') === 'true') event.preventDefault();
});

async function load() {
  errorBox.hidden = true;
  if (!serviceIds.length) {
    loadingLabel.hidden = true;
    loadingList.hidden = true;
    noServices.hidden = false;
    summaryEmpty.hidden = false;
    summaryContent.replaceChildren();
    next.setAttribute('aria-disabled', 'true');
    return;
  }
  noServices.hidden = true;
  noMasters.hidden = true;
  list.hidden = true;
  loadingLabel.hidden = false;
  loadingList.hidden = false;
  try {
    const [serviceResult, allResult, matchingResult] = await Promise.all([
      getServices(), getMasters(), getMasters(serviceIds),
    ]);
    const services = (serviceResult.services || []).filter((service) => serviceIds.includes(service.id));
    const validIds = new Set(services.map((service) => service.id));
    const existing = serviceIds.filter((id) => validIds.has(id));
    if (existing.length !== serviceIds.length) {
      window.location.href = `services.html?services=${encodeURIComponent(existing.join(','))}`;
      return;
    }
    summaryContent.replaceChildren();
    for (const service of services) summaryContent.append(node('span', 'summary-chip', service.name));
    summaryEmpty.hidden = true;
    durationOutput.textContent = duration(services.reduce((sum, service) => sum + service.durationMinutes, 0));
    eligibleIds = new Set((matchingResult.masters || []).map((master) => master.id));
    if (!selectedMaster || !eligibleIds.has(selectedMaster)) {
      selectedMaster = null;
      clearMasterId();
    }
    loadingLabel.hidden = true;
    loadingList.hidden = true;
    renderMasters(allResult.masters || []);
  } catch (error) {
    loadingLabel.hidden = true;
    loadingList.hidden = true;
    errorText.textContent = error.message || 'Не удалось загрузить мастеров.';
    errorBox.hidden = false;
  }
}

load();
