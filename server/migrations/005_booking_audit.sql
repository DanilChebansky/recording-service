ALTER TABLE bookings ADD COLUMN cancel_reason TEXT;
CREATE TABLE booking_reschedules (
 id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id),
 from_starts_at TEXT NOT NULL, from_ends_at TEXT NOT NULL,
 to_starts_at TEXT NOT NULL, to_ends_at TEXT NOT NULL,
 changed_by_user_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL
);
