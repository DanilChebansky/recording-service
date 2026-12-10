INSERT OR IGNORE INTO salon_settings (
  id, name, timezone, slot_step_minutes, created_at, updated_at
) VALUES (
  1, 'Тестовый салон', 'Asia/Yekaterinburg', 15,
  '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z'
);

INSERT OR IGNORE INTO people (id, first_name, last_name, created_at, updated_at) VALUES
  (1, 'Тест', 'Мастер', '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z'),
  (2, 'Тестовый', 'Клиент', '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z');

INSERT OR IGNORE INTO masters (
  id, person_id, specialization, is_bookable, is_active, created_at, updated_at
) VALUES (
  1, 1, 'Тестовая специализация', 1, 1,
  '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z'
);

INSERT OR IGNORE INTO services (id, category, is_active, created_at, updated_at) VALUES
  (1, 'manicure', 1, '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z');

INSERT OR IGNORE INTO service_versions (
  id, service_id, version_no, name, description, duration_minutes, price_minor, created_at
) VALUES (
  1, 1, 1, 'Тестовая услуга', 'Демонстрационная запись для локальной разработки.',
  60, 100000, '2030-01-01T00:00:00Z'
);

INSERT OR IGNORE INTO master_services (master_id, service_id, created_at) VALUES
  (1, 1, '2030-01-01T00:00:00Z');

INSERT OR IGNORE INTO master_working_intervals (
  id, master_id, weekday, start_time, end_time, valid_from, created_at, updated_at
) VALUES (
  1, 1, 0, '09:00', '18:00', '2030-01-01',
  '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z'
);

INSERT OR IGNORE INTO bookings (
  id, public_code, client_person_id, master_id, starts_at, ends_at, status,
  created_at, updated_at
) VALUES (
  1, 'DEMO-BOOKING-001', 2, 1, '2030-01-07T05:00:00Z', '2030-01-07T06:00:00Z',
  'confirmed', '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z'
);

INSERT OR IGNORE INTO booking_services (booking_id, service_version_id, position) VALUES
  (1, 1, 1);
