
const statusNames = { pending: 'Ожидает подтверждения', confirmed: 'Подтверждена', cancelled: 'Отменена', completed: 'Завершена' };
export const deviceTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function element(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function bookingStatus(booking) {
  if (booking.status === 'cancelled' && booking.cancelledByRole === 'client') return 'Отменена клиентом';
  if (booking.status === 'cancelled' && booking.cancelledByRole === 'admin') return 'Отменена администратором';
  return statusNames[booking.status] || booking.status;
}
export function isUpcoming(booking) {
  return ['pending', 'confirmed'].includes(booking.status) && Date.parse(booking.starts_at) > Date.now();
}
export function masterName(booking) {
  return [booking.master?.firstName, booking.master?.lastName].filter(Boolean).join(' ');
}
export function serviceNames(booking) { return (booking.services || []).map((service) => service.name).join(', '); }
export function visitDate(iso) {
  return new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));
}
export function visitTime(iso) {
  return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}
export function detailUrl(id) { return `booking-details.html?id=${encodeURIComponent(id)}`; }
export function rescheduleUrl(id) { return `date-time.html?bookingId=${encodeURIComponent(id)}`; }

export function cancelUrl(id) { return `booking-cancel.html?id=${encodeURIComponent(id)}`; }
