export function formatMoney(minor) {
  return new Intl.NumberFormat('ru-RU', {
    style: 'currency', currency: 'RUB', minimumFractionDigits: 0, maximumFractionDigits: 2,
  }).format(minor / 100);
}

export function formatDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours && rest ? `${hours} ч ${rest} мин` : hours ? `${hours} ч` : `${rest} мин`;
}

export function dateInZone(iso, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(iso));
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function formatDate(key) {
  const [year, month, day] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function formatTime(iso, timezone) {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(iso));
}

export function shiftDate(key, amount) {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + amount));
  return date.toISOString().slice(0, 10);
}

export function renderServiceRows(container, services) {
  container.replaceChildren();
  for (const service of services) {
    const row = document.createElement('div');
    row.className = 'review-service';
    const copy = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = service.name;
    const duration = document.createElement('small');
    duration.textContent = formatDuration(service.durationMinutes ?? service.duration_minutes);
    const price = document.createElement('strong');
    price.className = 'service-price';
    price.textContent = formatMoney(service.priceMinor ?? service.price_minor);
    copy.append(name, duration);
    row.append(copy, price);
    container.append(row);
  }
}
