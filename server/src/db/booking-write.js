/** Persist a booking and its service versions inside the caller's transaction. */
export function writeBooking(database, {
  id = null,
  publicCode,
  clientPersonId,
  masterId,
  startsAt,
  endsAt,
  status = 'confirmed',
  intentionalOverlap = false,
  clientNote = null,
  createdAt,
  updatedAt,
  cancelledAt = null,
  cancelledByUserId = null,
  serviceVersionIds,
}) {
  let bookingId = id;
  if (bookingId === null) {
    const result = database.prepare(`
      INSERT INTO bookings
        (public_code, client_person_id, master_id, starts_at, ends_at, status,
         intentional_overlap, client_note, created_at, updated_at, cancelled_at, cancelled_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(publicCode, clientPersonId, masterId, startsAt, endsAt, status, +intentionalOverlap,
      clientNote, createdAt, updatedAt, cancelledAt, cancelledByUserId);
    bookingId = Number(result.lastInsertRowid);
  } else {
    database.prepare(`
      UPDATE bookings SET client_person_id=?, master_id=?, starts_at=?, ends_at=?, status=?,
        intentional_overlap=?, client_note=?, updated_at=?, cancelled_at=?, cancelled_by_user_id=?
      WHERE id=?
    `).run(clientPersonId, masterId, startsAt, endsAt, status, +intentionalOverlap,
      clientNote, updatedAt, cancelledAt, cancelledByUserId, bookingId);
    database.prepare('DELETE FROM booking_services WHERE booking_id=?').run(bookingId);
  }
  serviceVersionIds.forEach((versionId, index) => {
    database.prepare('INSERT INTO booking_services(booking_id, service_version_id, position) VALUES(?, ?, ?)')
      .run(bookingId, versionId, index + 1);
  });
  return bookingId;
}
