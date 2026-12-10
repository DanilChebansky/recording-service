CREATE TABLE people (
  id INTEGER PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  person_id INTEGER NOT NULL UNIQUE REFERENCES people(id),
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE user_roles (
  user_id INTEGER NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('client', 'admin', 'master')),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE masters (
  id INTEGER PRIMARY KEY,
  person_id INTEGER NOT NULL UNIQUE REFERENCES people(id),
  specialization TEXT NOT NULL,
  photo_url TEXT,
  is_bookable INTEGER NOT NULL DEFAULT 1 CHECK (is_bookable IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE services (
  id INTEGER PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('manicure', 'brows', 'other')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE service_versions (
  id INTEGER PRIMARY KEY,
  service_id INTEGER NOT NULL REFERENCES services(id),
  version_no INTEGER NOT NULL CHECK (version_no > 0),
  name TEXT NOT NULL,
  description TEXT,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  price_minor INTEGER NOT NULL CHECK (price_minor >= 0),
  created_at TEXT NOT NULL,
  UNIQUE (service_id, version_no)
);

CREATE TABLE master_services (
  master_id INTEGER NOT NULL REFERENCES masters(id),
  service_id INTEGER NOT NULL REFERENCES services(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (master_id, service_id)
);

CREATE TABLE master_working_intervals (
  id INTEGER PRIMARY KEY,
  master_id INTEGER NOT NULL REFERENCES masters(id),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL CHECK (end_time > start_time),
  valid_from TEXT NOT NULL,
  valid_until TEXT CHECK (valid_until IS NULL OR valid_until >= valid_from),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE master_schedule_overrides (
  master_id INTEGER NOT NULL REFERENCES masters(id),
  work_date TEXT NOT NULL,
  note TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (master_id, work_date)
);

CREATE TABLE master_schedule_override_intervals (
  id INTEGER PRIMARY KEY,
  master_id INTEGER NOT NULL,
  work_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL CHECK (end_time > start_time),
  FOREIGN KEY (master_id, work_date)
    REFERENCES master_schedule_overrides(master_id, work_date)
    ON DELETE CASCADE
);

CREATE TABLE schedule_blocks (
  id INTEGER PRIMARY KEY,
  master_id INTEGER NOT NULL REFERENCES masters(id),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL CHECK (ends_at > starts_at),
  kind TEXT NOT NULL CHECK (kind IN ('break', 'time_off', 'other')),
  note TEXT,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE bookings (
  id INTEGER PRIMARY KEY,
  public_code TEXT NOT NULL UNIQUE,
  client_person_id INTEGER NOT NULL REFERENCES people(id),
  master_id INTEGER NOT NULL REFERENCES masters(id),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL CHECK (ends_at > starts_at),
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'cancelled', 'completed')),
  client_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  cancelled_at TEXT,
  cancelled_by_user_id INTEGER REFERENCES users(id)
);

CREATE TRIGGER bookings_no_overlap_insert
BEFORE INSERT ON bookings
WHEN NEW.status IN ('pending', 'confirmed')
 AND EXISTS (
   SELECT 1 FROM bookings b
   WHERE b.master_id = NEW.master_id
     AND b.status IN ('pending', 'confirmed')
     AND b.starts_at < NEW.ends_at
     AND NEW.starts_at < b.ends_at
 )
BEGIN
  SELECT RAISE(ABORT, 'booking_overlap');
END;

CREATE TRIGGER bookings_no_overlap_update
BEFORE UPDATE OF master_id, starts_at, ends_at, status ON bookings
WHEN NEW.status IN ('pending', 'confirmed')
 AND EXISTS (
   SELECT 1 FROM bookings b
   WHERE b.id <> NEW.id
     AND b.master_id = NEW.master_id
     AND b.status IN ('pending', 'confirmed')
     AND b.starts_at < NEW.ends_at
     AND NEW.starts_at < b.ends_at
 )
BEGIN
  SELECT RAISE(ABORT, 'booking_overlap');
END;

CREATE TABLE booking_services (
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  service_version_id INTEGER NOT NULL REFERENCES service_versions(id),
  position INTEGER NOT NULL CHECK (position >= 1),
  PRIMARY KEY (booking_id, position),
  UNIQUE (booking_id, service_version_id)
);

CREATE TABLE password_reset_tokens (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  booking_id INTEGER REFERENCES bookings(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('booking_created', 'booking_changed', 'booking_cancelled', 'general')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);

CREATE TABLE salon_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Yekaterinburg',
  slot_step_minutes INTEGER NOT NULL DEFAULT 15 CHECK (slot_step_minutes > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_bookings_master_starts ON bookings(master_id, starts_at);
CREATE INDEX idx_bookings_client_starts ON bookings(client_person_id, starts_at DESC);
CREATE INDEX idx_bookings_status_starts ON bookings(status, starts_at);
CREATE INDEX idx_schedule_blocks_master_range ON schedule_blocks(master_id, starts_at, ends_at);
CREATE INDEX idx_override_intervals_date ON master_schedule_override_intervals(master_id, work_date, start_time);
CREATE INDEX idx_overrides_date_master ON master_schedule_overrides(work_date, master_id);
CREATE INDEX idx_working_intervals_day ON master_working_intervals(master_id, weekday, valid_from, valid_until);
CREATE UNIQUE INDEX uq_working_interval_start
  ON master_working_intervals(master_id, weekday, start_time, valid_from);
CREATE INDEX idx_services_category_active ON services(category, is_active);
CREATE INDEX idx_booking_services_version ON booking_services(service_version_id);
CREATE INDEX idx_reset_tokens_user_expiry ON password_reset_tokens(user_id, expires_at);
CREATE INDEX idx_notifications_user_read_created ON notifications(user_id, read_at, created_at DESC);
