ALTER TABLE bookings
  ADD COLUMN intentional_overlap INTEGER NOT NULL DEFAULT 0
  CHECK (intentional_overlap IN (0, 1));

DROP TRIGGER IF EXISTS bookings_no_overlap_insert;
DROP TRIGGER IF EXISTS bookings_no_overlap_update;

CREATE TRIGGER bookings_no_overlap_insert
BEFORE INSERT ON bookings
WHEN NEW.status IN ('pending', 'confirmed')
 AND NEW.intentional_overlap = 0
 AND EXISTS (
   SELECT 1 FROM bookings b
   WHERE b.master_id = NEW.master_id
     AND b.status IN ('pending', 'confirmed')
     AND b.starts_at < NEW.ends_at
     AND b.ends_at > NEW.starts_at
 )
BEGIN
  SELECT RAISE(ABORT, 'booking_overlap');
END;

CREATE TRIGGER bookings_no_overlap_update
BEFORE UPDATE OF master_id, starts_at, ends_at, status, intentional_overlap ON bookings
WHEN NEW.status IN ('pending', 'confirmed')
 AND NEW.intentional_overlap = 0
 AND EXISTS (
   SELECT 1 FROM bookings b
   WHERE b.id <> NEW.id
     AND b.master_id = NEW.master_id
     AND b.status IN ('pending', 'confirmed')
     AND b.starts_at < NEW.ends_at
     AND b.ends_at > NEW.starts_at
 )
BEGIN
  SELECT RAISE(ABORT, 'booking_overlap');
END;
