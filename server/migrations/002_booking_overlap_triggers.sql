-- Keep the active-booking overlap guard in the database on upgraded databases too.
DROP TRIGGER IF EXISTS bookings_no_overlap_insert;
DROP TRIGGER IF EXISTS bookings_no_overlap_update;

CREATE TRIGGER bookings_no_overlap_insert
BEFORE INSERT ON bookings
WHEN NEW.status IN ('pending', 'confirmed')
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
BEFORE UPDATE OF master_id, starts_at, ends_at, status ON bookings
WHEN NEW.status IN ('pending', 'confirmed')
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
